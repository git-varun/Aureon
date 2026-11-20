import {logger} from "../../lib/logger";
import {previewStatementWithClaude,commitStatementReview,loadStatementReview} from "../../lib/importers/statementAi";
import {previewRetirementHistory,persistRetirementHistory} from "../../lib/importers/retirementHistory";
import {createHash} from "node:crypto";
import { Router, type Request, type Response } from "express";
import { v4 as uuidv4, v5 as uuidv5 } from "uuid";
import { prisma } from "../../prisma";
import { NotFoundError, ValidationError, RequestValidationError } from "../../lib/errors";
import { parseApiDate, objectBody, requireUuidParam } from "../../lib/validation";
import { ensureAssetExists } from "../../lib/assets";
import { recalculatePosition } from "../../lib/positions";
import { invalidatePortfolioCaches } from "../../lib/portfolioCache";
import { upload } from "../../lib/uploadMiddleware";
import { createManualAsset, updateManualValuation } from "../../lib/importers/manualAsset";
import { parseTransactionFile, type ParsedTxnRow } from "../../lib/importers/csvImport";
import { lockLedgerImport } from "../../lib/importers/ledgerImportLock";
import { parseCdslCas } from "../../lib/importers/casImport";
import { parseNpsStatement } from "../../lib/importers/npsImport";
import { parseEpfStatement } from "../../lib/importers/epfImport";
import { parseGrowwStocksHoldings, parseGrowwMfHoldings, type GrowwHoldingPayload } from "../../lib/importers/growwHoldings";
import type { Prisma, Transaction } from "../../generated/prisma";

export const importsRouter = Router();

type Tx = Prisma.TransactionClient;

function extOf(filename: string): "csv" | "xlsx" | "xls" | "pdf" {
  const parts = filename.split(".");
  const ext = parts.length > 1 ? parts[parts.length - 1].toLowerCase() : "csv";
  if (ext === "xlsx" || ext === "xls" || ext === "pdf") return ext;
  return "csv";
}

async function findPortfolioOrThrow(id: string) {
  const portfolio = await prisma.portfolio.findUnique({ where: { id } });
  if (!portfolio) throw new NotFoundError("Portfolio not found");
  return portfolio;
}

/** Port of PortfolioService._track_import_run — creates the import_runs row
 * up front, runs `body`, and finalizes status/rows_committed/rows_skipped on
 * success or FAILED on any thrown error (still committed on its own via a
 * fresh write, matching Python's re-add-after-rollback behavior). */
async function trackImportRun<T>(
  portfolioId: string,
  source: string,
  filename: string,
  body: (runId: string) => Promise<{ rowsCommitted: number; rowsSkipped: number; errorSummary?: string | null; result: T }>,
): Promise<T> {
  const runId = uuidv4();
  const startedAt = new Date();
  await prisma.import_runs.create({
    data: {
      id: runId,
      portfolio_id: portfolioId,
      source,
      filename,
      status: "RUNNING",
      rows_committed: 0,
      rows_skipped: 0,
      started_at: startedAt,
      duration_ms: 0,
      created_at: startedAt,
      updated_at: startedAt,
    },
  });

  logger.info({event:"import.started",run_id:runId,source},"Statement import started");
  try {
    const { rowsCommitted, rowsSkipped, errorSummary, result } = await body(runId);
    await prisma.import_runs.update({
      where: { id: runId },
      data: {
        status: errorSummary ? "PARTIAL" : "SUCCESS",
        rows_committed: rowsCommitted,
        rows_skipped: rowsSkipped,
        error_summary: errorSummary ?? null,
        duration_ms: Date.now() - startedAt.getTime(),
        updated_at: new Date(),
      },
    });
    logger.info({event:"import.completed",run_id:runId,source,status:errorSummary?"partial":"completed",rows_committed:rowsCommitted,rows_skipped:rowsSkipped,duration_ms:Date.now()-startedAt.getTime()},"Statement import finished");
    return result;
  } catch (err) {
    logger.error({event:"import.failed",run_id:runId,source,err},"Statement import failed");
    try{
    await prisma.import_runs.update({
      where: { id: runId },
      data: {
        status: "FAILED",
        error_summary: err instanceof Error ? err.message : String(err),
        duration_ms: Date.now() - startedAt.getTime(),
        updated_at: new Date(),
      },
    });
    }catch(persistError){logger.error({event:"import.failure_persistence_failed",run_id:runId,err:persistError},"Original import error preserved in logs");}
    throw err;
  }
}

/** Upserts the one-row-per-symbol broker_snapshot pattern shared by CAS/NPS/EPF
 * holdings imports (Python's import_cdsl_cas/import_nps_statement/
 * import_epf_statement all repeat this exact upsert shape). */
async function upsertBrokerSnapshot(
  tx: Tx,
  portfolioId: string,
  runId: string,
  broker: string,
  symbol: string,
  quantity: number,
  price: number,
  transactionDate: Date,
  wallet = "spot",
): Promise<void> {
  // Resolve the asset so the row carries assetId — read-time currency inference
  // (inferCurrency in transactions.ts) keys off the asset's assetClass, and
  // suffix-less symbols (EPF/NPS/CAS mutual funds) otherwise fall through to USD.
  const asset = await tx.asset.findUnique({ where: { symbol: symbol.toUpperCase().trim() } });
  const existing = await tx.transaction.findFirst({
    where: { portfolioId, symbol, kind: "broker_snapshot", broker, wallet },
  });
  if (existing) {
    await tx.transaction.update({
      where: { id: existing.id },
      data: { quantity, price, transactionDate, importRunId: runId, assetId: asset?.id ?? null, updatedAt: new Date() },
    });
  } else {
    await tx.transaction.create({
      data: {
        id: uuidv4(),
        portfolioId,
        symbol,
        assetId: asset?.id ?? null,
        transactionType: "BUY",
        quantity,
        price,
        transactionDate,
        fees: 0,
        taxes: 0,
        broker,
        kind: "broker_snapshot",
        wallet,
        importRunId: runId,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
  }
}

/** Port of PortfolioService._import_groww_holdings_payloads — shared
 * broker_snapshot upsert for both Groww holdings-snapshot parsers, same
 * pattern as upsertBrokerSnapshot above but also opportunistically writes
 * current_price into LatestQuote when the export includes a closing/current
 * value column. Returns the count of payloads processed. */
async function importGrowwHoldingsPayloads(
  tx: Tx,
  portfolioId: string,
  payloads: GrowwHoldingPayload[],
  broker: string,
  runId: string,
): Promise<number> {
  await lockLedgerImport(tx, portfolioId);
  const symbolsToRecalc = new Set<string>();
  for (const p of payloads) {
    const assetId = await ensureAssetExists(tx, p.symbol, p.name, p.asset_type);
    await upsertBrokerSnapshot(tx, portfolioId, runId, broker, p.symbol, p.quantity, p.avg_buy_price, new Date());

    if (p.current_price) {
      await tx.latestQuote.upsert({
        where: { symbol: p.symbol },
        create: { symbol: p.symbol, assetId, price: p.current_price, volume: null, provider: `${broker}_import`, createdAt: new Date(), updatedAt: new Date() },
        update: {}, // An undated export must not overwrite an existing dated market observation.
      });
    }

    symbolsToRecalc.add(p.symbol);
  }
  for (const sym of symbolsToRecalc) await recalculatePosition(tx, portfolioId, sym);
  return payloads.length;
}

function csvTransactionId(portfolioId: string, row: ParsedTxnRow, fileHash: string, index: number) {
  // Exchange fill IDs can repeat for different instruments, exchanges or trading days.
  const identity = row.trade_id
    ? ["fill", row.symbol, row.exchange, row.date.toISOString().slice(0, 10), row.trade_id]
    : ["file-row", fileHash, index];
  return uuidv5(JSON.stringify(["tradebook-v1", row.broker, ...identity]), portfolioId);
}

function fillAttributes(symbol: string, type: string, date: Date, quantity: number, price: number) {
  return JSON.stringify([symbol, type, date.toISOString(), quantity, price]);
}

// ── POST /:id/import (CSV/XLSX/PDF transaction log) ────────────────────────
importsRouter.post("/:id/import", upload.single("file"), async (req: Request<{ id: string }>, res) => {
  requireUuidParam(req.params.id, "portfolio_id");
  const portfolio = await findPortfolioOrThrow(req.params.id);
  if (!req.file) throw new RequestValidationError("file is required");
  const broker = typeof req.body?.broker === "string" ? req.body.broker : undefined;
  const filename = req.file.originalname || "import.csv";

  const result = await trackImportRun(portfolio.id, broker || "csv", filename, async (runId) => {
    const { rows, errors } = await parseTransactionFile(req.file!.buffer, extOf(filename), broker);
    if (rows.length === 0 && errors.length > 0) {
      const shown = errors.slice(0, 5);
      const more = errors.length > 5 ? `; and ${errors.length - 5} more` : "";
      throw new ValidationError(`File parsing errors: ${shown.join("; ")}${more}`);
    }
    if (rows.length === 0) {
      throw new ValidationError(
        "No transactions found in file — check that the file format/columns match a recognised broker export (Zerodha, Groww, or Binance).",
      );
    }

    const fileHash = createHash("sha256").update(req.file!.buffer).digest("hex");
    const candidates = rows.map((row, index) => ({
      row, id: csvTransactionId(portfolio.id, row, fileHash, index),
      refs: [row.trade_id, row.order_id, row.exchange_order_id].filter((ref): ref is string => !!ref),
    }));
    const ids = candidates.map(c => c.id);
    const refs = [...new Set(candidates.flatMap(c => c.refs))];
    const brokerName = rows[0].broker; // A tradebook has one explicitly supplied or detected broker.
    const warnings: string[] = [];
    if (rows.some(row => !row.trade_id)) {
      warnings.push("Some rows have no fill ID. Reimporting the same file is safe. A different file covering the same trades can add duplicates.");
    }

    let committed = 0;
    let skipped = 0;
    const symbolsToRecalc = new Set<string>();

    await prisma.$transaction(async (tx) => {
      await lockLedgerImport(tx, portfolio.id);
      const existing = await tx.transaction.findMany({
        where: {portfolioId: portfolio.id, broker: brokerName, kind: "trade", wallet: "spot", OR: [
          {id: {in: ids}}, {brokerReference: {in: refs}},
          {brokerReference: null, importRun: {filename}},
        ]},
        select: {id: true, symbol: true, transactionType: true, quantity: true, price: true,
          transactionDate: true, brokerReference: true, importRun: {select: {filename: true}}},
      });
      const existingIds = new Set(existing.map(t => t.id));
      const seenAttributes=new Map(existing.map(t=>[t.id,fillAttributes(t.symbol,t.transactionType,t.transactionDate,Number(t.quantity),Number(t.price))]));
      let conflictingFill=false;
      // Older CSV imports used random v4 transaction IDs and stored just one raw reference.
      const legacyByFill = new Map<string, typeof existing>();
      for (const t of existing) {
        if (t.id[14] === "5") continue;
        const key = fillAttributes(t.symbol, t.transactionType, t.transactionDate, Number(t.quantity), Number(t.price));
        const sameFill = legacyByFill.get(key) ?? [];
        sameFill.push(t);
        legacyByFill.set(key, sameFill);
      }
      // An association lets a retry recognize the original row without rewriting its ID,
      // reference or import provenance. Joining the ledger also respects later deletions.
      const claims = await tx.$queryRaw<Array<{input_id: string; legacy_id: string}>>`
        SELECT m.key AS input_id, m.value AS legacy_id FROM portfolio.import_runs r
        CROSS JOIN LATERAL jsonb_each_text(CASE WHEN jsonb_typeof(r.review_payload->'csv_legacy_matches') = 'object'
          THEN r.review_payload->'csv_legacy_matches' ELSE '{}'::jsonb END) AS m
        JOIN portfolio.transactions t ON t.id::text = m.value AND t.portfolio_id = r.portfolio_id
        WHERE r.portfolio_id = ${portfolio.id}::uuid AND t.broker = ${brokerName}
          AND (m.key = ANY(${ids}::text[]) OR m.value = ANY(${[...existingIds]}::text[]))`;
      const claimed = new Set(claims.map(c => c.legacy_id));
      for (const claim of claims) existingIds.add(claim.input_id);
      const newClaims: Record<string, string> = {};
      let uncertainLegacy = false;

      for (const {row, id, refs: rowRefs} of candidates) {
        if (existingIds.has(id)) {
          const known=seenAttributes.get(id);
          if(known!==undefined && known!==fillAttributes(row.symbol,row.type,row.date,row.quantity,row.price))conflictingFill=true;
          skipped++;
          continue;
        }
        existingIds.add(id);
        seenAttributes.set(id,fillAttributes(row.symbol,row.type,row.date,row.quantity,row.price));
        const sameFill = legacyByFill.get(fillAttributes(row.symbol, row.type, row.date, row.quantity, row.price));
        const match = sameFill?.find(t => !claimed.has(t.id) && (
          (row.trade_id !== null && t.brokerReference === row.trade_id) ||
          (t.importRun?.filename === filename &&
            (t.brokerReference ? rowRefs.includes(t.brokerReference) : rowRefs.length === 0))
        ));
        if (match) {
          claimed.add(match.id);
          newClaims[id] = match.id;
          skipped++;
          continue;
        }

        if (sameFill?.some(t => t.brokerReference && rowRefs.includes(t.brokerReference))) uncertainLegacy = true;
        const assetId = await ensureAssetExists(tx, row.symbol, row.name ?? undefined, row.asset_type ?? "equity");
        await tx.transaction.create({
          data: {
            id,
            portfolioId: portfolio.id,
            symbol: row.symbol,
            assetId,
            transactionType: row.type,
            quantity: row.quantity,
            price: row.price,
            transactionDate: row.date,
            fees: 0,
            taxes: 0,
            broker: brokerName,
            brokerReference: row.trade_id ?? row.order_id ?? row.exchange_order_id,
            kind: "trade",
            wallet: "spot",
            importRunId: runId,
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        });
        committed += 1;
        symbolsToRecalc.add(row.symbol);
      }

      if(conflictingFill)warnings.push("A known fill ID has changed trade details. The stored fill was preserved; review the conflicting source before making a correction.");
      if (uncertainLegacy) {
        warnings.push("An older row shares fill details and a reference. Its source could not be matched with certainty, so the supplied fill was retained. Review the overlap.");
      }
      if (Object.keys(newClaims).length || warnings.length) {
        await tx.import_runs.update({where: {id: runId}, data: {review_payload: {csv_legacy_matches: newClaims,csv_warnings:warnings}}});
      }
      for (const sym of symbolsToRecalc) await recalculatePosition(tx, portfolio.id, sym);
    }, {maxWait: 10000, timeout: 120000});

    await invalidatePortfolioCaches(portfolio.id);
    return { rowsCommitted: committed, rowsSkipped: skipped,errorSummary:errors.length?`${errors.length} source rows could not be parsed; review returned row errors`:null, result: { committed, skipped, errors, warnings } };
  });

  res.json(result);
});

// ── POST /:id/import/cdsl (CDSL CAS PDF) ────────────────────────────────────
importsRouter.post("/:id/import/cdsl", upload.single("file"), async (req: Request<{ id: string }>, res) => {
  requireUuidParam(req.params.id, "portfolio_id");
  const portfolio = await findPortfolioOrThrow(req.params.id);
  if (!req.file) throw new RequestValidationError("file is required");
  const password = typeof req.body?.password === "string" ? req.body.password : undefined;
  const filename = req.file.originalname || "cas.pdf";

  const result = await trackImportRun(portfolio.id, "cdsl_cas", filename, async (runId) => {
    const { holdings, summary } = await parseCdslCas(req.file!.buffer, password);

    await prisma.$transaction(async (tx) => {
      await lockLedgerImport(tx, portfolio.id);
      for (const p of holdings) {
        await ensureAssetExists(tx, p.symbol, p.name, p.asset_type);
        await upsertBrokerSnapshot(tx, portfolio.id, runId, "cas_cdsl", p.symbol, p.quantity, p.avg_buy_price, new Date(), p.wallet);
        await recalculatePosition(tx, portfolio.id, p.symbol, p.wallet);
      }
    });

    await invalidatePortfolioCaches(portfolio.id);
    return {
      rowsCommitted: holdings.length,
      rowsSkipped: 0,
      result: { status: "success", imported_holdings: holdings.length, summary },
    };
  });

  res.json(result);
});

// ── POST /:id/import/groww/holdings (Groww Stocks Holdings Statement XLSX) ─
importsRouter.post("/:id/import/groww/holdings", upload.single("file"), async (req: Request<{ id: string }>, res) => {
  requireUuidParam(req.params.id, "portfolio_id");
  const portfolio = await findPortfolioOrThrow(req.params.id);
  if (!req.file) throw new RequestValidationError("file is required");
  const filename = req.file.originalname || "groww_holdings.xlsx";

  const result = await trackImportRun(portfolio.id, "groww_holdings", filename, async (runId) => {
    const { payloads, summary } = await parseGrowwStocksHoldings(req.file!.buffer);
    const imported = await prisma.$transaction((tx) => importGrowwHoldingsPayloads(tx, portfolio.id, payloads, "groww_holdings", runId));

    await invalidatePortfolioCaches(portfolio.id);
    return { rowsCommitted: imported, rowsSkipped: 0, result: { status: "success", imported_holdings: imported, summary } };
  });

  res.json(result);
});

// ── POST /:id/import/groww/mf-holdings (Groww Mutual Funds holdings XLSX) ──
importsRouter.post("/:id/import/groww/mf-holdings", upload.single("file"), async (req: Request<{ id: string }>, res) => {
  requireUuidParam(req.params.id, "portfolio_id");
  const portfolio = await findPortfolioOrThrow(req.params.id);
  if (!req.file) throw new RequestValidationError("file is required");
  const filename = req.file.originalname || "groww_mf_holdings.xlsx";

  const result = await trackImportRun(portfolio.id, "groww_mf_holdings", filename, async (runId) => {
    const { payloads, summary } = await parseGrowwMfHoldings(req.file!.buffer);
    const imported = await prisma.$transaction((tx) => importGrowwHoldingsPayloads(tx, portfolio.id, payloads, "groww_mf_holdings", runId));

    await invalidatePortfolioCaches(portfolio.id);
    return { rowsCommitted: imported, rowsSkipped: 0, result: { status: "success", imported_holdings: imported, summary } };
  });

  res.json(result);
});

// Claude extraction saves source reviews/usage; it does not write the trade ledger.
importsRouter.post("/:id/import/cdsl/ocr-preview",upload.single("file"),async(req:Request<{id:string}>,res)=>{
  requireUuidParam(req.params.id,"portfolio_id");
  await findPortfolioOrThrow(req.params.id);
  if(!req.file)throw new RequestValidationError("file is required");
  const password=typeof req.body?.password === "string" ? req.body.password : undefined;
  const startPage=Number(req.body?.start_page||1);
  res.json(await previewStatementWithClaude(req.file.buffer,password,req.params.id,startPage));
});

importsRouter.post("/:id/import/cdsl/ai-commit",async(req:Request<{id:string}>,res)=>{
  requireUuidParam(req.params.id,"portfolio_id");await findPortfolioOrThrow(req.params.id);
  const ids=req.body?.generation_ids;
  if(!Array.isArray(ids)||!ids.every(id=>typeof id === "string"))throw new RequestValidationError("generation_ids are required");
  for(const id of ids)requireUuidParam(id,"generation_id");
  res.json(await commitStatementReview(req.params.id,ids,String(req.body?.filename||"CAS AI statement").slice(0,255),req.body?.preview === true));
});

importsRouter.get("/:id/import/ai-review/:runId",async(req,res)=>{
  requireUuidParam(req.params.id,"portfolio_id");requireUuidParam(req.params.runId,"run_id");
  res.json(await loadStatementReview(req.params.id,req.params.runId));
});

// NPS/EPF support a read-only preview before any ImportRun or ledger write.
const importRetirementStatement = (source: "nps" | "epf") => async (req:Request<{id:string}>,res:Response)=>{
    requireUuidParam(req.params.id,"portfolio_id");
    const portfolio=await findPortfolioOrThrow(req.params.id);
    if(!req.file)throw new RequestValidationError("file is required");
    const filename=req.file.originalname || `${source}.pdf`;
    const password=typeof req.body?.password === "string" ? req.body.password : undefined;
    const statement=source === "nps" ? await parseNpsStatement(req.file.buffer,extOf(filename),password) : await parseEpfStatement(req.file.buffer,password);
    if(req.body?.preview === "true") {
      res.json(await previewRetirementHistory(prisma,portfolio.id,source,statement));
      return;
    }
    const result=await trackImportRun(portfolio.id,source,filename,async runId=>{
      const result=await prisma.$transaction(tx=>persistRetirementHistory(tx,portfolio.id,runId,source,{...statement,source_sha256:createHash("sha256").update(req.file!.buffer).digest("hex")}),{maxWait:10000,timeout:120000});
      await invalidatePortfolioCaches(portfolio.id);
      return {rowsCommitted:result.holdings_imported+result.transactions_committed,rowsSkipped:result.transactions_skipped+result.older_snapshots_skipped,result};
    });
    res.json(result);
};
importsRouter.post("/:id/import/nps", upload.single("file"), importRetirementStatement("nps"));
importsRouter.post("/:id/import/epf", upload.single("file"), importRetirementStatement("epf"));

// ── POST /:id/manual-assets ─────────────────────────────────────────────
interface ManualAssetBody {
  name?: unknown;
  asset_class?: unknown;
  symbol?: unknown;
  quantity?: unknown;
  price?: unknown;
  current_value?: unknown;
  valuation_date?: unknown;
  notes?: unknown;
  tier?: unknown;
}

importsRouter.post("/:id/manual-assets", async (req, res) => {
  requireUuidParam(req.params.id, "portfolio_id");
  const portfolio = await findPortfolioOrThrow(req.params.id);
  const body = objectBody(req.body) as ManualAssetBody;

  if (typeof body.name !== "string" || !body.name) throw new RequestValidationError("name is required");
  if (typeof body.asset_class !== "string" || !body.asset_class) throw new RequestValidationError("asset_class is required");

  let transactionDate: Date | undefined;
  if (typeof body.valuation_date === "string" && body.valuation_date) {
    const parsed = parseApiDate(body.valuation_date,"valuation_date");
    if (Number.isNaN(parsed.getTime())) throw new RequestValidationError(`Invalid valuation_date: ${JSON.stringify(body.valuation_date)}`);
    transactionDate = parsed;
  }

  const { symbol } = await prisma.$transaction((tx) =>
    createManualAsset(tx, portfolio.id, {
      name: body.name as string,
      assetClass: body.asset_class as string,
      symbol: typeof body.symbol === "string" ? body.symbol : undefined,
      quantity: typeof body.quantity === "number" ? body.quantity : undefined,
      price: typeof body.price === "number" ? body.price : undefined,
      currentValue: typeof body.current_value === "number" ? body.current_value : undefined,
      transactionDate,
      notes: typeof body.notes === "string" ? body.notes : undefined,
      tier: typeof body.tier === "number" ? body.tier : undefined,
    }),
  );

  await invalidatePortfolioCaches(portfolio.id);
  res.json({ status: "success", symbol });
});

// ── PUT /:id/manual-assets/:symbol/valuation ────────────────────────────
interface UpdateManualValuationBody {
  new_value?: unknown;
  notes?: unknown;
}

importsRouter.put("/:id/manual-assets/:symbol/valuation", async (req, res) => {
  requireUuidParam(req.params.id, "portfolio_id");
  const portfolio = await findPortfolioOrThrow(req.params.id);
  const body = objectBody(req.body) as UpdateManualValuationBody;
  if (typeof body.new_value !== "number") throw new RequestValidationError("new_value must be a number");

  const newPrice = await prisma.$transaction((tx) =>
    updateManualValuation(tx, portfolio.id, req.params.symbol, body.new_value as number, typeof body.notes === "string" ? body.notes : undefined),
  );
  await invalidatePortfolioCaches(portfolio.id);
  res.json({ status: "success", new_price: newPrice });
});

// ── Import history ─────────────────────────────────────────────────────
function serializeImportRun(run: {
  id: string;
  portfolio_id: string;
  source: string;
  filename: string;
  status: string;
  rows_committed: number;
  rows_skipped: number;
  error_summary: string | null;
  review_payload?:unknown;
  started_at: Date;
  duration_ms: number;
  created_at: Date;
}) {
  return {
    id: run.id,
    portfolio_id: run.portfolio_id,
    source: run.source,
    filename: run.filename,
    status: run.status,
    rows_committed: run.rows_committed,
    rows_skipped: run.rows_skipped,
    error_summary: run.error_summary,
    has_review: !!run.review_payload,
    started_at: run.started_at,
    duration_ms: run.duration_ms,
    created_at: run.created_at,
  };
}

importsRouter.get("/:id/import/history", async (req, res) => {
  requireUuidParam(req.params.id, "portfolio_id");
  const portfolio = await findPortfolioOrThrow(req.params.id);
  const runs = await prisma.import_runs.findMany({
    where: { portfolio_id: portfolio.id },
    orderBy: { started_at: "desc" },
  });
  res.json(runs.map(serializeImportRun));
});

function serializeTransaction(t: Transaction) {
  return {
    id: t.id,
    portfolio_id: t.portfolioId,
    symbol: t.symbol,
    transaction_type: t.transactionType,
    quantity: Number(t.quantity),
    price: Number(t.price),
    transaction_date: t.transactionDate,
    fees: Number(t.fees),
    taxes: Number(t.taxes),
    notes: t.notes,
    broker: t.broker,
    broker_reference: t.brokerReference,
    kind: t.kind,
    created_at: t.createdAt,
  };
}

importsRouter.get("/:id/import/history/:runId/review",async(req,res)=>{
  requireUuidParam(req.params.id,"portfolio_id");requireUuidParam(req.params.runId,"run_id");
  const run=await prisma.import_runs.findFirst({where:{id:req.params.runId,portfolio_id:req.params.id},select:{review_payload:true}});
  if(!run?.review_payload)throw new NotFoundError("No structured review was saved for this import");
  res.json(run.review_payload);
});

importsRouter.get("/:id/import/history/:runId/transactions", async (req, res) => {
  requireUuidParam(req.params.id, "portfolio_id");
  requireUuidParam(req.params.runId, "run_id");
  const portfolio = await findPortfolioOrThrow(req.params.id);
  const run = await prisma.import_runs.findFirst({ where: { id: req.params.runId, portfolio_id: portfolio.id } });
  if (!run) throw new NotFoundError("Import run not found");

  const txns = await prisma.transaction.findMany({
    where: { importRunId: run.id },
    orderBy: { transactionDate: "asc" },
  });
  res.json(txns.map(serializeTransaction));
});
