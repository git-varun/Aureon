import {logger} from "../../lib/logger";
import {parseApiDate} from "../../lib/validation";
import {portfolioMetadata} from "../../lib/portfolioMetadata";
import { Router } from "express";
import { v4 as uuidv4 } from "uuid";
import { prisma, recoveryDatabase } from "../../prisma";
import { DEFAULT_USER_ID } from "../../lib/users";
import { storeBackupReceipt } from "../../lib/settings/resetRedis";
import { RequestValidationError } from "../../lib/errors";
import multer from "multer";
import { ensureAssetWithSnapshot } from "../../lib/assets";
import { recalculatePosition, applyTradeCostBasis } from "../../lib/positions";
import { invalidatePortfolioCaches } from "../../lib/portfolioCache";
import { MAX_BACKUP_BYTES, LEGACY_WARNING, VERSION } from "../../lib/backup/contract";
import { exportPersonalBackup, restorePersonalBackup } from "../../lib/backup/personalBackup";
import { validateLegacy, preflightLegacy } from "../../lib/backup/legacy";
import { lockPersonalDataWrites } from "../../lib/settings/destructiveWrite";

export const backupRouter = Router();
// Busboy signals the file-size limit on equality. One extra byte makes the
// largest export (exactly 25 MiB) a valid upload.
const upload = multer({storage: multer.memoryStorage(), limits: {fileSize: MAX_BACKUP_BYTES + 1, files: 1, fields: 0}});

/** Legacy offset-less backup timestamps are UTC, with real calendar validation. */
export function parseBackupDate(value:string):Date {return parseApiDate(value,"backup date");}

backupRouter.get("/backup", async (_req, res) => {
  const backup = await exportPersonalBackup(prisma);
  const serialized = JSON.stringify(backup);
  if (Buffer.byteLength(serialized) > MAX_BACKUP_BYTES) throw new RequestValidationError("This backup exceeds the 25 MiB JSON recovery limit");
  const receipt = uuidv4();
  await storeBackupReceipt(receipt);

  const filename = `aureon_backup_${new Date().toISOString().slice(0, 10).replace(/-/g, "")}.json`;
  res.setHeader("Content-Disposition", `attachment; filename=${filename}`);
  res.setHeader("X-Backup-Receipt", receipt);
  res.type("json").send(serialized);
});

interface BackupTransaction {
  id?: string; symbol: string; type: string; qty: number; price: number; date: string;
  fees?: number; taxes?: number; notes?: string; broker?: string; broker_reference?: string;
  kind?: string; wallet?: string; recommendation_id?: string; created_at?: string; updated_at?: string;
}
interface BackupPortfolioEntry {
  base_currency?:string|null;portfolio_type?:string|null;
  is_archived?: boolean; name: string; transactions: BackupTransaction[] }

backupRouter.post("/restore", upload.single("file"), async (req, res) => {
  const user = {id: DEFAULT_USER_ID};
  if (req.query.confirm !== undefined && req.query.confirm !== "true" && req.query.confirm !== "false") {
    throw new RequestValidationError("confirm must be true or false");
  }
  const confirm = req.query.confirm === "true";
  if (!req.file) throw new RequestValidationError("file is required");
  let data;
  try {
    data = JSON.parse(new TextDecoder("utf-8", {fatal:true}).decode(req.file.buffer));
  } catch {
    throw new RequestValidationError("Backup must contain valid UTF-8 JSON");
  }
  if(!data || typeof data!=="object" || Array.isArray(data))throw new RequestValidationError("Backup must be a JSON object");
  if (data.version === VERSION) {
    const result = await restorePersonalBackup(prisma,data,confirm);
    if(confirm)for(const p of result.portfolios_to_replace){
      try{await invalidatePortfolioCaches(String(p.id));}
      catch(err){logger.warn({event:'restore.cache_invalidation_failed',err},'Restore committed; cache cleanup failed');result.warnings.push('Restore committed. Some cached views may require a refresh.');}
    }
    res.json(result);
    return;
  }
  validateLegacy(data);
  const portfolioEntries: BackupPortfolioEntry[] = data.portfolios ?? [];

  if (!confirm) {
    await prisma.$transaction(tx=>preflightLegacy(tx,data),{isolationLevel:"RepeatableRead"});
    const portfoliosToReplace = portfolioEntries.map(entry => ({
      name: entry.name, existing_transactions_count: 0, incoming_transactions_count: entry.transactions.length,
    }));
    res.json({
      status: "dry_run", warnings:[LEGACY_WARNING],
      transactions_count: portfolioEntries.reduce((sum, p) => sum + (p.transactions ?? []).length, 0),
      portfolios_count: portfolioEntries.length,
      portfolios_to_replace: portfoliosToReplace,
      existing_transactions_to_delete: 0,
      watchlists_count: (data.watchlists ?? []).length,
      ai_generations_count: (data.ai_generations ?? []).length,
      ai_evaluations_count: (data.ai_evaluations ?? []).length,
      ai_feedback_count: (data.ai_feedback ?? []).length,
      ai_briefings_count: (data.ai_briefings ?? []).length,
      recommendations_count: (data.recommendations ?? []).length,
      recommendation_explanations_count: (data.recommendation_explanations ?? []).length,
      recommendation_outcomes_count: (data.recommendation_outcomes ?? []).length,
      market_themes_count: (data.market_themes ?? []).length,
      theme_weights_count: (data.theme_weights ?? []).length,
    });
    return;
  }

  // V3 recommendations precede ledger records, followed by their outcomes.
  let txnCount = 0;
  let portfoliosCount = 0;
  let watchlistsCount = 0;
  const portfolioIdsTouched = new Set<string>();

  await recoveryDatabase(prisma).$transaction(async (tx) => {
    await lockPersonalDataWrites(tx);
    const targets=await preflightLegacy(tx,data);
    await tx.user.upsert({where:{id:user.id},update:{},create:{id:user.id,email:"local@aureon.app",isActive:true,createdAt:new Date(),updatedAt:new Date()}});
    for (const r of data.recommendations ?? []) {
      const recId = r.id ?? uuidv4();
      const payload = {
        asset_id: r.asset_id,
        recommendation_state: r.recommendation_state,
        confidence_score: r.confidence_score,
        status: r.status ?? "active",
        version: r.version ?? "v2.0.0",
        ...(r.created_at ? { created_at: parseBackupDate(r.created_at) } : {}),
        ...(r.updated_at ? { updated_at: parseBackupDate(r.updated_at) } : {}),
      };
      await tx.recommendations.create({ data: { id: recId, created_at: new Date(), updated_at: new Date(), ...payload } });
    }

    for (const e of data.recommendation_explanations ?? []) {
      await tx.recommendation_explanations.upsert({
        where: { recommendation_id: e.recommendation_id },
        create: {
          recommendation_id: e.recommendation_id, rules_matched: e.rules_matched,
          reasoning: e.reasoning, confidence_factors: e.confidence_factors,
        },
        update: { rules_matched: e.rules_matched, reasoning: e.reasoning, confidence_factors: e.confidence_factors },
      });
    }

    for (const entry of portfolioEntries) {
      let portfolio = targets.has(entry.name) ? await tx.portfolio.findUnique({where:{id:targets.get(entry.name)!}}) : null;
      if (!portfolio) {
        portfolio = await tx.portfolio.create({
          data: { id: uuidv4(), name: entry.name, ...portfolioMetadata(entry), isArchived: entry.is_archived ?? false, createdAt: new Date(), updatedAt: new Date() },
        });
      }
      const portfolioId = portfolio.id;
      if (entry.base_currency !== undefined || entry.portfolio_type !== undefined) await tx.portfolio.update({where:{id:portfolio.id},data:portfolioMetadata(entry)});
      if (entry.is_archived !== undefined) await tx.portfolio.update({where:{id:portfolio.id},data:{isArchived:entry.is_archived}});
      portfoliosCount += 1;
      portfolioIdsTouched.add(portfolioId);

      const symbolsTouched = new Set<string>();
      for (const t of entry.transactions ?? []) {
        const {id: assetId, symbol} = await ensureAssetWithSnapshot(tx, t.symbol);
        await tx.transaction.create({
          data: {
            id: t.id ?? uuidv4(), portfolioId, symbol, assetId,
            transactionType: t.type.toUpperCase().trim(), quantity: t.qty, price: t.price,
            transactionDate: parseBackupDate(t.date), fees: t.fees ?? 0, taxes: t.taxes ?? 0,
            notes: t.notes ?? null, broker: t.broker ?? null, brokerReference: t.broker_reference ?? null,
            // wallet must round-trip: broker-sync dedup keys on
            // broker_reference alone, so a restored row that silently
            // defaulted to "spot" would never be re-synced and its wrong
            // wallet would be permanent.
            kind: t.kind ?? "trade", wallet: t.wallet ?? "spot", recommendationId: t.recommendation_id ?? null,
            createdAt: t.created_at ? parseBackupDate(t.created_at) : new Date(),
            updatedAt: t.updated_at ? parseBackupDate(t.updated_at) : new Date(),
          },
        });
        symbolsTouched.add(symbol);
        txnCount += 1;
      }

      for (const symbol of symbolsTouched) {
        await recalculatePosition(tx, portfolioId, symbol);
        // recalculatePosition falls back to the latest broker_snapshot row for
        // broker-synced symbols, but that row's price is a live-balance
        // placeholder, not a real cost basis — restore must derive
        // avg_buy_price from the broker_trade rows the same way broker sync
        // does, or it corrupts avg_buy_price to the placeholder.
        await applyTradeCostBasis(tx, portfolioId, symbol);
      }
    }

    for (const o of data.recommendation_outcomes ?? []) {
      const payload = {
        status: o.status,
        action_taken_at: o.action_taken_at ? parseBackupDate(o.action_taken_at) : new Date(),
        dismiss_reason: o.dismiss_reason ?? null,
        ledger_transaction_id: o.ledger_transaction_id ?? null,
        predicted_impact: o.predicted_impact ?? null,
        realized_impact: o.realized_impact ?? null,
      };
      await tx.recommendation_outcomes.upsert({
        where: { recommendation_id: o.recommendation_id },
        create: { recommendation_id: o.recommendation_id, ...payload },
        update: payload,
      });
    }

    for (const w of data.watchlists ?? []) {
      let wl = await tx.watchlists.findFirst({ where: { user_id: user.id, name: w.name } });
      if (!wl) {
        wl = await tx.watchlists.create({
          data: { id: uuidv4(), user_id: user.id, name: w.name, created_at: new Date(), updated_at: new Date() },
        });
      }
      for (const symEntry of w.symbols ?? []) {
        // Tolerate both the old export shape (bare symbol strings) and the
        // current one (dicts with alert fields).
        const symDict = typeof symEntry === "object" && symEntry !== null ? symEntry : { symbol: symEntry };
        const sym = String(symDict.symbol ?? "").toUpperCase().trim();
        if (!sym) continue;
        const exists = await tx.watchlistSymbol.findFirst({ where: { watchlistId: wl.id, symbol: sym } });
        if (exists) continue;
        await tx.watchlistSymbol.create({
          data: {
            id: uuidv4(), watchlistId: wl.id, symbol: sym,
            alertPrice: symDict.alert_price ?? null, alertDirection: symDict.alert_direction ?? null,
            alertTriggered: Boolean(symDict.alert_triggered ?? false), createdAt: new Date(),
          },
        });
      }
      watchlistsCount += 1;
    }

    for (const g of data.ai_generations ?? []) {
      const id = g.id ?? uuidv4();
      const payload = {
        user_id: g.user_id ?? null, feature_name: g.feature_name, provider: g.provider, model: g.model,
        prompt_version: g.prompt_version ?? null, prompt_text: g.prompt_text, context_payload: g.context_payload ?? null,
        retrieval_metadata: g.retrieval_metadata ?? null, response_text: g.response_text,
        prompt_tokens: g.prompt_tokens ?? null, completion_tokens: g.completion_tokens ?? null,
        total_tokens: g.total_tokens ?? null, latency_ms: g.latency_ms ?? null,
        execution_trace: g.execution_trace ?? null, error_message: g.error_message ?? null,
        generation_parameters: g.generation_parameters ?? {}, prompt_sha256: g.prompt_sha256 ?? null,
        data_classification: g.data_classification ?? null, payload_retention_state: g.payload_retention_state ?? "full",
        ...(g.created_at ? { created_at: parseBackupDate(g.created_at) } : {}),
        ...(g.updated_at ? { updated_at: parseBackupDate(g.updated_at) } : {}),
      };
      await tx.ai_generations.create({ data: { id, created_at: new Date(), updated_at: new Date(), ...payload } });
    }

    for (const e of data.ai_evaluations ?? []) {
      const id = e.id ?? uuidv4();
      const payload = {
        generation_id: e.generation_id, faithfulness_score: e.faithfulness_score ?? null,
        relevance_score: e.relevance_score ?? null,
        data_reference_validated: e.data_reference_validated ?? true,
        validation_details: e.validation_details ?? null,
      };
      await tx.ai_evaluations.create({ data: { id, created_at: e.created_at ? parseBackupDate(e.created_at) : new Date(), updated_at: e.updated_at ? parseBackupDate(e.updated_at) : new Date(), ...payload } });
    }

    for (const f of data.ai_feedback ?? []) {
      const id = f.id ?? uuidv4();
      const payload = { generation_id: f.generation_id, user_id: f.user_id ?? null, rating: f.rating, comment: f.comment ?? null };
      await tx.ai_feedback.create({ data: { id, created_at: f.created_at ? parseBackupDate(f.created_at) : new Date(), updated_at: f.updated_at ? parseBackupDate(f.updated_at) : new Date(), ...payload } });
    }

    for (const b of data.ai_briefings ?? []) {
      const id = b.id ?? uuidv4();
      const payload = {
        briefing_type: b.briefing_type, symbol: b.symbol ?? null, content: b.content,
        model_used: b.model_used, prompt_tokens: b.prompt_tokens ?? null,
      };
      await tx.ai_briefings.create({data: {
        id, ...payload, created_at: b.created_at ? parseBackupDate(b.created_at) : new Date(),
        updated_at: b.updated_at ? parseBackupDate(b.updated_at) : new Date(),
      }});

    }

    for (const t of data.market_themes ?? []) {
      const payload = {
        name: t.name, desc: t.desc, symbols: t.symbols ?? [], ret1m: t.ret1m ?? 0, owner_id: user.id,
        forked_from: t.forked_from ?? null, inception_date: t.inception_date ?? null,
        is_public: t.is_public ?? false, updated_at: t.updated_at ? parseBackupDate(t.updated_at) : new Date(),
      };
      await tx.market_themes.create({ data: { id: t.id ?? uuidv4(), theme_id: t.theme_id, created_at: t.created_at ? parseBackupDate(t.created_at) : new Date(), ...payload } });
    }

    for (const w of data.theme_weights ?? []) {
      const id = w.id ?? uuidv4();
      const payload = {
        theme_id: w.theme_id, symbol: w.symbol, weight: w.weight,
        effective_date: w.effective_date, mcap_at_set: w.mcap_at_set ?? null,
      };
      await tx.theme_weights.create({ data: { id, created_at: w.created_at ? parseBackupDate(w.created_at) : new Date(), ...payload } });
    }
  }, { timeout: 30_000 });

  for (const pid of portfolioIdsTouched) {
    await invalidatePortfolioCaches(pid);
  }

  res.json({
    status: "success", warnings:[LEGACY_WARNING],
    imported_transactions: txnCount,
    deleted_transactions: 0,
    imported_portfolios: portfoliosCount,
    imported_watchlists: watchlistsCount,
    imported_ai_generations: (data.ai_generations ?? []).length,
    imported_ai_evaluations: (data.ai_evaluations ?? []).length,
    imported_ai_feedback: (data.ai_feedback ?? []).length,
    imported_ai_briefings: (data.ai_briefings ?? []).length,
    imported_recommendations: (data.recommendations ?? []).length,
    imported_recommendation_explanations: (data.recommendation_explanations ?? []).length,
    imported_recommendation_outcomes: (data.recommendation_outcomes ?? []).length,
    imported_market_themes: (data.market_themes ?? []).length,
    imported_theme_weights: (data.theme_weights ?? []).length,
  });
});
