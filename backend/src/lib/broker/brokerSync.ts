import { v4 as uuidv4 } from "uuid";
import type { Prisma } from "../../generated/prisma";
import { prisma } from "../../prisma";
import { ensureAssetExists } from "../assets";
import { recalculatePosition, applyTradeCostBasis } from "../positions";
import { getHistoricalPriceUsd } from "../market/historicalPrice";
import { STABLECOIN_ASSETS, WALLET_SUFFIXES, splitQuoteAsset } from "./binanceConstants";
import type { ZerodhaHolding } from "./zerodha/client";
import type { GrowwHolding } from "./groww/client";
import type { BinanceClient, BinanceSyncData } from "./binance/client";
import { logger } from "../logger";
import { ProviderError } from "../errors";
import { lockLedgerImport } from "../importers/ledgerImportLock";

type Tx = Prisma.TransactionClient;

export interface BrokerRow {
  symbol: string;
  quantity: number;
  avg_price: number;
  name: string;
  asset_class: string;
  isin?: string;
}

export interface SyncResult {
  status: "success";
  synced_holdings: number;
  removed: number;
  imported_trades?: number;
}

const STABLECOIN_SET = new Set<string>(STABLECOIN_ASSETS);

// Non-trade `spot:` brokerReference sub-namespaces. Real spot trades are
// `spot:<PAIR>:<tradeId>` (see importBrokerTrades, ~line 288), but these three
// templates put an event-type literal in the second segment instead:
//   `spot:transfer:<type>:<txId>`   (importBrokerTransfers)
//   `spot:dust:{buy,sell}:<id>:<asset>` (importBrokerDust)
//   `spot:dividend:<tranId>`         (importBrokerDividends)
// `spot:income:` cannot occur — importBrokerIncome is only ever called with a
// futures wallet. backfillBinanceSpot's resume-optimisation seeding must skip
// these when harvesting candidate trading pairs from `parts[1]`, or it feeds
// "dividend"/"dust" to getSpotTradesPage → Binance HTTP 400 → whole job FAILS
// (BUG-Q).
const NON_TRADE_SPOT_REF_KINDS = new Set(["transfer", "dust", "dividend"]);

/** The trading pair encoded in a real `spot:<PAIR>:<tradeId>` brokerReference,
 * or null for a non-trade `spot:` event reference (transfer/dust/dividend) or a
 * malformed one. Used to seed backfillBinanceSpot's resume candidate set — see
 * NON_TRADE_SPOT_REF_KINDS (BUG-Q). */
export function spotRefTradingPair(brokerReference: string): string | null {
  const parts = brokerReference.split(":");
  if (parts.length >= 3 && !NON_TRADE_SPOT_REF_KINDS.has(parts[1])) return parts[1];
  return null;
}

/** Port of PortfolioService._sync_broker_snapshot. Idempotent upsert of
 * normalized broker holdings into Position/Transaction, one broker_snapshot
 * Transaction row per symbol — only affects symbols with no manual
 * (non-broker_snapshot) transactions (recalculatePosition's existing
 * fallback logic prefers manual history whenever it exists). Rows with
 * quantity <= 0 are skipped (fully-sold/empty). */
export async function syncBrokerSnapshot(tx: Tx, portfolioId: string, broker: string, rows: BrokerRow[], wallet = "spot"): Promise<SyncResult> {
  await lockLedgerImport(tx, portfolioId);
  const seenSymbols = new Set<string>();

  for (const row of rows) {
    const { symbol, quantity, avg_price: avgPrice } = row;
    if (quantity <= 0) continue;

    const assetId = await ensureAssetExists(tx, symbol);

    const asset = await tx.asset.findUnique({ where: { symbol } });
    const rowAssetClass = row.asset_class || "equity";
    if (!asset) {
      await tx.asset.create({
        data: {
          id: assetId,
          symbol,
          name: row.name || symbol,
          assetClass: rowAssetClass,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      });
    } else if (asset.assetClass !== rowAssetClass) {
      // Keeps a pre-existing Asset row's classification in sync with what the
      // broker sync now knows (e.g. a stablecoin synced before "stablecoin"
      // was a distinct asset_class from "crypto").
      await tx.asset.update({ where: { symbol }, data: { assetClass: rowAssetClass, updatedAt: new Date() } });
    }
    if (row.isin) {
      const metadata = asset?.metadata && typeof asset.metadata === 'object' && !Array.isArray(asset.metadata) ? asset.metadata : {};
      await tx.asset.update({where:{symbol},data:{metadata:{...metadata,isin:row.isin}}});
    }

    const existing = await tx.transaction.findFirst({
      where: { portfolioId, symbol, kind: "broker_snapshot", broker, wallet },
    });
    if (existing) {
      await tx.transaction.update({
        where: { id: existing.id },
        data: { quantity, price: avgPrice, transactionDate: new Date(), updatedAt: new Date() },
      });
    } else {
      await tx.transaction.create({
        data: {
          id: uuidv4(),
          portfolioId,
          symbol,
          assetId,
          transactionType: "BUY",
          quantity,
          price: avgPrice,
          transactionDate: new Date(),
          fees: 0,
          taxes: 0,
          broker,
          kind: "broker_snapshot",
          wallet,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      });
    }

    seenSymbols.add(symbol);
  }

  // Fully-sold holdings: remove the stale broker_snapshot so
  // recalculatePosition drops the Position.
  const stale = await tx.transaction.findMany({
    where: {
      portfolioId,
      broker,
      kind: "broker_snapshot",
      wallet,
      symbol: { notIn: [...seenSymbols] },
    },
  });
  const removedSymbols = new Set<string>();
  for (const t of stale) {
    removedSymbols.add(t.symbol);
    await tx.transaction.delete({ where: { id: t.id } });
  }

  for (const sym of new Set([...seenSymbols, ...removedSymbols])) {
    await recalculatePosition(tx, portfolioId, sym, wallet);
  }

  return { status: "success", synced_holdings: seenSymbols.size, removed: removedSymbols.size };
}

const EXCHANGE_SUFFIX: Record<string, string> = { NSE: ".NS", BSE: ".BO" };

/** Port of PortfolioService.sync_zerodha_holdings. */
export async function syncZerodhaHoldings(tx: Tx, portfolioId: string, holdings: ZerodhaHolding[]): Promise<SyncResult> {
  const rows: BrokerRow[] = [];
  for (const h of holdings) {
    const rawSymbol = String(h.tradingsymbol ?? "").toUpperCase().trim();
    if (!rawSymbol) continue;
    const suffix = EXCHANGE_SUFFIX[String(h.exchange ?? "").toUpperCase()] ?? "";
    const symbol = rawSymbol.endsWith(suffix) || !suffix ? rawSymbol : `${rawSymbol}${suffix}`;
    rows.push({
      symbol,
      quantity: Number(h.quantity ?? 0),
      avg_price: Number(h.average_price ?? 0),
      name: rawSymbol,
      asset_class: "equity",
    });
  }
  return syncBrokerSnapshot(tx, portfolioId, "zerodha", rows);
}

/** Port of PortfolioService.sync_groww_holdings. */
export async function syncGrowwHoldings(tx: Tx, portfolioId: string, holdings: GrowwHolding[]): Promise<SyncResult> {
  const rows: BrokerRow[] = [];
  for (const h of holdings) {
    const rawSymbol = String(h.trading_symbol ?? "").toUpperCase().trim();
    if (!rawSymbol) continue;
    const symbol = rawSymbol.endsWith(".NS") || rawSymbol.endsWith(".BO") ? rawSymbol : `${rawSymbol}.NS`;
    rows.push({
      symbol,
      quantity: Number(h.quantity ?? 0),
      avg_price: Number(h.average_price ?? 0),
      name: rawSymbol,
      asset_class: "equity",
      ...(typeof h.isin === 'string' && /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/.test(h.isin) ? {isin:h.isin} : {}),
    });
  }
  return syncBrokerSnapshot(tx, portfolioId, "groww", rows);
}

/** Port of PortfolioService._sync_spot_with_cost_basis. Atomic unit for
 * Spot/Earn: syncs the live balance snapshot, imports trade history, then
 * reapplies cost basis from that history — in that exact order, every time
 * (snapshot sync resets avg_buy_price via recalculatePosition, so cost basis
 * must be (re)applied *after* both snapshot sync and trade import, on every
 * call, not just when a new trade appears). */
async function syncSpotWithCostBasis(
  tx: Tx,
  portfolioId: string,
  broker: string,
  rows: BrokerRow[],
  spotTrades: Array<Record<string, unknown>>,
  wallet = "spot",
): Promise<SyncResult> {
  const result = await syncBrokerSnapshot(tx, portfolioId, broker, rows, wallet);
  const importedTrades = await importBrokerTrades(tx, portfolioId, broker, spotTrades, wallet);
  for (const row of rows) {
    await applyTradeCostBasis(tx, portfolioId, row.symbol, wallet);
  }
  return { ...result, imported_trades: importedTrades };
}

/** Port of PortfolioService._sync_futures_positions. Upserts Position rows
 * directly from Binance's positionRisk snapshot (USDⓈ-M or COIN-M). Bypasses
 * recalculatePosition's BUY/SELL transaction replay since a futures position
 * isn't a cost-basis ledger — it's a live, signed snapshot Binance itself
 * already nets out. */
async function syncFuturesPositions(tx: Tx, portfolioId: string, broker: string, wallet: string, positions: Array<Record<string, unknown>>): Promise<void> {
  const suffix = WALLET_SUFFIXES[wallet];
  const seenSymbols = new Set<string>();

  for (const p of positions) {
    const positionAmt = Number(p.positionAmt ?? 0);
    if (positionAmt === 0) continue;
    const rawSymbol = String(p.symbol ?? "").toUpperCase().trim();
    if (!rawSymbol) continue;
    const symbol = `${rawSymbol}-${suffix}`;
    seenSymbols.add(symbol);

    const assetId = await ensureAssetExists(tx, symbol, rawSymbol, "crypto_futures");
    // Repair identities created by the old default-equity call above.
    await tx.asset.updateMany({where:{symbol,assetClass:{not:"crypto_futures"}},data:{assetClass:"crypto_futures",updatedAt:new Date()}});

    let side = String(p.positionSide ?? "").toUpperCase();
    if (side !== "LONG" && side !== "SHORT") side = positionAmt > 0 ? "LONG" : "SHORT";

    const pos = await tx.position.findFirst({ where: { portfolioId, symbol } });

    let marginUsd: number | null = null;
    let unrealizedPnl: number | null = null;
    if (wallet === "futures_coinm") {
      // COIN-M's positionAmt is contracts, not coins, and unRealizedProfit is
      // settlement-coin-denominated, not USD — qty*entryPrice/leverage
      // (correct for USDⓈ-M) is meaningless here. contractSize is a fixed
      // USD notional per contract, so qty*contractSize/leverage is already a
      // real USD margin figure with no markPrice conversion needed.
      const contractSize = p.contractSize;
      const markPrice = p.markPrice;
      const leverage = p.leverage ? Number(p.leverage) : 1.0;
      if (contractSize !== null && contractSize !== undefined && markPrice !== null && markPrice !== undefined) {
        marginUsd = (Math.abs(positionAmt) * Number(contractSize)) / leverage;
        unrealizedPnl = Number(p.unRealizedProfit ?? 0) * Number(markPrice);
      } else {
        // Can't honestly compute either figure without contractSize/markPrice
        // — don't fabricate a wrong-unit number.
        marginUsd = null;
        unrealizedPnl = null;
      }
    } else {
      marginUsd = null;
      unrealizedPnl = Number(p.unRealizedProfit ?? 0);
    }

    const data = {
      quantity: positionAmt,
      avgBuyPrice: Number(p.entryPrice ?? 0),
      leverage: p.leverage !== null && p.leverage !== undefined ? Number(p.leverage) : null,
      liquidationPrice: p.liquidationPrice !== null && p.liquidationPrice !== undefined ? Number(p.liquidationPrice) : null,
      side,
      assetId,
      marginUsd,
      unrealizedPnl,
      updatedAt: new Date(),
    };

    if (pos) {
      await tx.position.update({ where: { id: pos.id }, data });
    } else {
      await tx.position.create({
        data: { id: uuidv4(), portfolioId, symbol, wallet, createdAt: new Date(), ...data },
      });
    }
  }

  const stale = await tx.position.findMany({
    where: {
      portfolioId,
      wallet,
      ...(seenSymbols.size > 0 ? { symbol: { notIn: [...seenSymbols] } } : {}),
    },
  });
  for (const pos of stale) {
    await tx.position.delete({ where: { id: pos.id } });
  }
}

/** Port of PortfolioService._import_broker_trades. Inserts Binance
 * trade-history rows as kind="broker_trade" Transactions (never used for
 * quantity — only via applyTradeCostBasis), deduped by
 * (portfolio_id, broker, broker_reference). Only Spot trades feed cost
 * basis; Futures positions are snapshot-synced separately. */
export async function importBrokerTrades(tx: Tx, portfolioId: string, broker: string, trades: Array<Record<string, unknown>>, wallet: string): Promise<number> {
  const candidates: Array<{ t: Record<string, unknown>; rawSymbol: string; brokerRef: string }> = [];
  for (const t of trades) {
    const tradeId = t.id ?? t.tradeId;
    const rawSymbol = String(t.symbol ?? "").toUpperCase().trim();
    if (!rawSymbol) continue;
    if (tradeId === undefined || tradeId === null || tradeId === "") {
      throw new ProviderError("Binance trade history omitted a fill ID. Retry the sync or review the tradebook before importing.");
    }
    // Binance trade ids are only unique per symbol/market, not globally — the
    // dedup key must include wallet + the raw exchange symbol/pair, not just
    // the id.
    const brokerRef = `${wallet}:${rawSymbol}:${tradeId}`;
    candidates.push({ t, rawSymbol, brokerRef });
  }
  if (candidates.length === 0) return 0;

  await lockLedgerImport(tx, portfolioId);
  const existingRows = await tx.transaction.findMany({
    where: { portfolioId, broker, kind: "broker_trade", brokerReference: { in: candidates.map((c) => c.brokerRef) } },
    select: { brokerReference: true },
  });
  const existingRefs = new Set(existingRows.map((r) => r.brokerReference));

  let committed = 0;
  const seenThisCall = new Set<string>();
  for (const { t, rawSymbol, brokerRef } of candidates) {
    if (existingRefs.has(brokerRef) || seenThisCall.has(brokerRef)) continue;
    seenThisCall.add(brokerRef);

    let symbol: string;
    let transactionType: string;
    if (wallet === "spot") {
      // Normalise to the same "{ASSET}-USD" symbol the balance sync uses, so
      // trade history reinforces the same Position instead of creating a
      // shadow one. Only pairs quoted in a USD stablecoin can be treated as
      // USD-priced directly; BTC/ETH/BNB-quoted pairs are explicitly skipped
      // here (still available via the CSV importer).
      const [base] = splitQuoteAsset(rawSymbol, STABLECOIN_ASSETS);
      if (base === null) continue;
      symbol = `${base}-USD`;
      transactionType = t.isBuyer ? "BUY" : "SELL";
    } else {
      const suffix = WALLET_SUFFIXES[wallet];
      symbol = `${rawSymbol}-${suffix}`;
      const side = String(t.side ?? "").toUpperCase();
      transactionType = side === "BUY" ? "BUY" : "SELL";
    }

    const assetId = await ensureAssetExists(tx, symbol);
    await tx.transaction.create({
      data: {
        id: uuidv4(),
        portfolioId,
        symbol,
        assetId,
        transactionType,
        quantity: Number(t.qty ?? t.quantity ?? 0),
        price: Number(t.price ?? 0),
        transactionDate: new Date(Number(t.time ?? 0)),
        fees: Number(t.commission ?? 0),
        taxes: 0,
        broker,
        brokerReference: brokerRef,
        kind: "broker_trade",
        // Deliberately NOT `wallet` (the real futures_usdm/futures_coinm/spot
        // wallet this trade came from) — Python's Transaction(...) call here
        // never sets wallet either (portfolio.py:1859-1871), so every
        // broker_trade row lands on the schema default "spot" regardless of
        // which wallet it's actually from. Harmless in both backends today —
        // _apply_trade_cost_basis's broker_trade query filters by symbol
        // only, no wallet, and futures/spot symbols never collide — but a
        // portfolio can accumulate broker_trade rows from both backends
        // across a rollout, so this must match Python's actual stored value
        // byte-for-byte, not just its functional effect.
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    committed += 1;
  }

  // Spot/Earn quantity must stay driven by the live balance snapshot
  // (authoritative), not by this trade ledger — see syncSpotWithCostBasis,
  // which applies cost basis for every synced spot symbol afterward, not
  // just ones with a newly-imported trade this round.
  return committed;
}

interface BrokerEventCandidate {
  symbol: string;
  transactionType: string;
  quantity: number;
  price: number;
  transactionDate: Date;
  fees: number;
  brokerRef: string;
  assetClass: string;
}

/** Shared dedup+create for the new ledger-event kinds (broker_income,
 * broker_transfer, broker_dust, broker_dividend) — same
 * (portfolio_id, broker, broker_reference) dedup pattern as
 * importBrokerTrades, generalized since each event kind's raw Binance shape
 * is different enough that a single mapping function per kind (rather than
 * one shared mapper) keeps each one readable. */
async function importBrokerEvents(
  tx: Tx,
  portfolioId: string,
  broker: string,
  kind: string,
  wallet: string,
  candidates: BrokerEventCandidate[],
): Promise<number> {
  if (candidates.length === 0) return 0;

  await lockLedgerImport(tx, portfolioId);
  const existingRows = await tx.transaction.findMany({
    where: { portfolioId, broker, kind, wallet, brokerReference: { in: candidates.map((c) => c.brokerRef) } },
    select: { brokerReference: true, symbol: true, transactionType: true },
  });
  // An exchange reference may identify several legs, e.g. a commission and
  // realized profit from the same fill. Historical rows retain their raw refs.
  const eventKey = (ref: string | null, symbol: string, type: string) => JSON.stringify([ref, symbol, type]);
  const seen = new Set(existingRows.map(r => eventKey(r.brokerReference, r.symbol, r.transactionType)));

  let committed = 0;
  for (const c of candidates) {
    const key = eventKey(c.brokerRef, c.symbol, c.transactionType);
    if (seen.has(key)) continue;
    seen.add(key);

    const assetId = await ensureAssetExists(tx, c.symbol, c.symbol, c.assetClass);
    await tx.transaction.create({
      data: {
        id: uuidv4(),
        portfolioId,
        symbol: c.symbol,
        assetId,
        transactionType: c.transactionType,
        quantity: c.quantity,
        price: c.price,
        transactionDate: c.transactionDate,
        fees: c.fees,
        taxes: 0,
        broker,
        brokerReference: c.brokerRef,
        kind,
        wallet,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    committed += 1;
  }
  return committed;
}

/** Futures realized PnL / funding fee / commission / other income events
 * (kind="broker_income"). Every incomeType Binance sends is imported
 * unfiltered — generatePortfolioSnapshot decides which types count toward
 * displayed P&L, not ingestion. Legacy price=1 marks settlement asset units;
 * it is not a historical USD quote. transactionPolicy hides that marker for
 * non-stablecoin income until a dated conversion is available. */
export async function importBrokerIncome(
  tx: Tx,
  portfolioId: string,
  broker: string,
  incomeRows: Array<Record<string, unknown>>,
  wallet: string,
): Promise<number> {
  const candidates: BrokerEventCandidate[] = [];
  for (const r of incomeRows) {
    const asset = String(r.asset ?? "").toUpperCase().trim();
    const tranId = r.tranId;
    if (!asset || tranId === undefined || tranId === null) continue;
    candidates.push({
      symbol: `${asset}-USD`,
      transactionType: String(r.incomeType ?? "UNKNOWN"),
      quantity: Number(r.income ?? 0),
      price: 1,
      transactionDate: new Date(Number(r.time ?? 0)),
      fees: 0,
      brokerRef: `${wallet}:income:${tranId}`,
      assetClass: STABLECOIN_SET.has(asset) ? "stablecoin" : "crypto",
    });
  }
  return importBrokerEvents(tx, portfolioId, broker, "broker_income", wallet, candidates);
}

/** External deposits/withdrawals (kind="broker_transfer"). Spot only —
 * matches applyTradeCostBasis's spot-only cost-basis wiring. Stamps a
 * historical USD price at ingestion time, taken from the `transferPrices`
 * map resolved by resolveTransferPrices before the transaction opened, so
 * applyTradeCostBasis (Task 7) can treat these exactly like a BUY/SELL
 * trade row without any dynamic lookup of its own. A deposit/withdrawal
 * whose price can't be established (lookup failure) is still imported —
 * with price=0 — so it doesn't silently vanish from the ledger, but it will
 * not distort avgBuyPrice since applyTradeCostBasis skips zero-price rows
 * from the running average (see Task 7). */
function parseTimeMs(value: unknown): number {
  const asNumber = Number(value);
  if (Number.isFinite(asNumber) && asNumber > 0) return asNumber;
  const parsed = Date.parse(String(value ?? ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

/** The shape a transfer row reduces to for pricing purposes. Shared by
 * resolveTransferPrices (the pre-pass) and importBrokerTransfers so the map
 * key can never drift between producer and consumer — a mismatch would
 * silently price every transfer at 0. */
function parseTransferRow(
  r: Record<string, unknown>,
  transactionType: "DEPOSIT" | "WITHDRAWAL",
): { asset: string; symbol: string; assetClass: string; date: Date; amount: number; txId: unknown; priceKey: string } | null {
  const asset = String(r.coin ?? "").toUpperCase().trim();
  const txId = r.txId ?? r.id;
  const timeMs = parseTimeMs(transactionType === "DEPOSIT" ? r.insertTime : (r.applyTime ?? r.insertTime));
  const amount = Number(r.amount ?? 0);
  if (!asset || txId === undefined || txId === null || !amount || !timeMs) return null;

  const symbol = `${asset}-USD`;
  const date = new Date(timeMs);
  return {
    asset,
    symbol,
    assetClass: STABLECOIN_SET.has(asset) ? "stablecoin" : "crypto",
    date,
    amount,
    txId,
    priceKey: `${symbol}|${date.toISOString().slice(0, 10)}`,
  };
}

/** Resolves the historical USD price for every (symbol, day) a
 * deposit/withdrawal row needs, BEFORE the sync transaction opens.
 *
 * getHistoricalPriceUsd can do a real network fetch (CoinGecko, 15s timeout)
 * throttled to a small per-minute budget; running it once per transfer row
 * inside prisma.$transaction (5s default timeout) reliably blew the
 * transaction clock. Hoisting it out removes that race entirely. A
 * (symbol, day) that still can't be resolved is simply absent from the map,
 * and importBrokerTransfers degrades it to price 0 exactly as before — no
 * fabricated prices. */
export async function resolveTransferPrices(
  deposits: Array<Record<string, unknown>>,
  withdrawals: Array<Record<string, unknown>>,
): Promise<Map<string, number>> {
  const prices = new Map<string, number>();
  const wanted = new Map<string, { symbol: string; assetClass: string; date: Date }>();

  for (const [rows, type] of [[deposits, "DEPOSIT"], [withdrawals, "WITHDRAWAL"]] as const) {
    for (const r of rows) {
      const parsed = parseTransferRow(r, type);
      if (parsed && !wanted.has(parsed.priceKey)) {
        wanted.set(parsed.priceKey, { symbol: parsed.symbol, assetClass: parsed.assetClass, date: parsed.date });
      }
    }
  }

  for (const [key, { symbol, assetClass, date }] of wanted) {
    const assetId = await ensureAssetExists(prisma, symbol, symbol, assetClass);
    const price = await getHistoricalPriceUsd(assetId, symbol, date);
    if (price !== null) prices.set(key, price);
  }

  if (wanted.size > 0) {
    logger.info(
      { operation: "resolve_transfer_prices", requested: wanted.size, resolved: prices.size, unresolved: wanted.size - prices.size },
      "historical transfer prices resolved",
    );
  }
  return prices;
}

export async function importBrokerTransfers(
  tx: Tx,
  portfolioId: string,
  broker: string,
  deposits: Array<Record<string, unknown>>,
  withdrawals: Array<Record<string, unknown>>,
  transferPrices: Map<string, number>,
): Promise<number> {
  const candidates: BrokerEventCandidate[] = [];

  async function buildCandidate(
    r: Record<string, unknown>,
    transactionType: "DEPOSIT" | "WITHDRAWAL",
  ): Promise<BrokerEventCandidate | null> {
    const parsed = parseTransferRow(r, transactionType);
    if (!parsed) return null;
    const { symbol, assetClass, date, amount, txId } = parsed;

    const price = transferPrices.get(parsed.priceKey) ?? 0;

    return {
      symbol,
      transactionType,
      quantity: amount,
      price,
      transactionDate: date,
      fees: transactionType === "WITHDRAWAL" ? Number(r.transactionFee ?? 0) : 0,
      brokerRef: `spot:transfer:${transactionType}:${txId}`,
      assetClass,
    };
  }

  for (const r of deposits) {
    const c = await buildCandidate(r, "DEPOSIT");
    if (c) candidates.push(c);
  }
  for (const r of withdrawals) {
    const c = await buildCandidate(r, "WITHDRAWAL");
    if (c) candidates.push(c);
  }

  return importBrokerEvents(tx, portfolioId, broker, "broker_transfer", "spot", candidates);
}

/** Dust-conversion auto-sweeps (kind="broker_dust"). Each flattened dust-log
 * detail (see BinanceClient.getDustLog) produces two rows sharing the same
 * broker_reference prefix: a SELL of fromAsset and a BUY of the operation's
 * targetAsset (BNB or USDT, per-detail share of the conversion, not the
 * operation total) — mirroring how a manual "sell small dust, buy
 * BNB/USDT" trade pair would be recorded. Both legs are keyed on
 * (transId, fromAsset): a single dust operation can convert many source
 * assets into the same target, so keying the BUY leg on targetAsset alone
 * would still collapse multiple real rows into one. */
export async function importBrokerDust(
  tx: Tx,
  portfolioId: string,
  broker: string,
  dustRows: Array<Record<string, unknown>>,
): Promise<number> {
  const candidates: BrokerEventCandidate[] = [];
  for (const r of dustRows) {
    const fromAsset = String(r.fromAsset ?? "").toUpperCase().trim();
    const transId = r.transId;
    const operateTime = Number(r.operateTime ?? 0);
    const fromAmount = Number(r.amount ?? 0);
    const bnbAmount = Number(r.transferedAmount ?? 0);
    const serviceCharge = Number(r.serviceChargeAmount ?? 0);
    if (!fromAsset || transId === undefined || transId === null || !operateTime) continue;
    const date = new Date(operateTime);
    const targetAsset = String(r.targetAsset ?? "BNB").toUpperCase().trim() || "BNB";

    if (fromAmount > 0) {
      candidates.push({
        symbol: `${fromAsset}-USD`,
        transactionType: "SELL",
        quantity: fromAmount,
        price: 0, // the dust conversion rate isn't a real market price; recorded as 0 rather than fabricating one
        transactionDate: date,
        fees: serviceCharge,
        brokerRef: `spot:dust:sell:${transId}:${fromAsset}`,
        assetClass: STABLECOIN_SET.has(fromAsset) ? "stablecoin" : "crypto",
      });
    }
    if (bnbAmount > 0) {
      candidates.push({
        symbol: `${targetAsset}-USD`,
        transactionType: "BUY",
        quantity: bnbAmount,
        price: 0,
        transactionDate: date,
        fees: 0,
        // Keyed on fromAsset (not targetAsset): a single dust operation can
        // convert many source assets into the SAME target (BNB or USDT), so
        // (transId, targetAsset) alone still collapses multiple real BUY legs
        // into one row. (transId, fromAsset) is the dimension independently
        // confirmed unique per detail row in this account's real dust log.
        brokerRef: `spot:dust:buy:${transId}:${fromAsset}`,
        assetClass: STABLECOIN_SET.has(targetAsset) ? "stablecoin" : "crypto",
      });
    }
  }
  return importBrokerEvents(tx, portfolioId, broker, "broker_dust", "spot", candidates);
}

/** Airdrops/dividends (kind="broker_dividend"). */
export async function importBrokerDividends(
  tx: Tx,
  portfolioId: string,
  broker: string,
  dividendRows: Array<Record<string, unknown>>,
): Promise<number> {
  const candidates: BrokerEventCandidate[] = [];
  for (const r of dividendRows) {
    const asset = String(r.asset ?? "").toUpperCase().trim();
    const tranId = r.tranId ?? r.id;
    const amount = Number(r.amount ?? 0);
    const timeMs = Number(r.divTime ?? 0);
    if (!asset || tranId === undefined || tranId === null || !amount || !timeMs) continue;
    candidates.push({
      symbol: `${asset}-USD`,
      transactionType: "DIVIDEND",
      quantity: amount,
      price: 0,
      transactionDate: new Date(timeMs),
      fees: 0,
      brokerRef: `spot:dividend:${tranId}`,
      assetClass: STABLECOIN_SET.has(asset) ? "stablecoin" : "crypto",
    });
  }
  return importBrokerEvents(tx, portfolioId, broker, "broker_dividend", "spot", candidates);
}

/** Display-only snapshot of futures wallet cash/margin balance
 * (broker_wallet_balances) — not fed into any P&L calculation, since margin
 * balance is account-level per asset, not per-symbol like Position. */
export async function upsertBrokerWalletBalances(
  tx: Tx,
  portfolioId: string,
  broker: string,
  wallet: string,
  balances: Array<Record<string, unknown>>,
): Promise<void> {
  for (const b of balances) {
    const asset = String(b.asset ?? "").toUpperCase().trim();
    const balance = Number(b.balance ?? 0);
    if (!asset) continue;
    await tx.broker_wallet_balances.upsert({
      where: { portfolio_id_broker_wallet_asset: { portfolio_id: portfolioId, broker, wallet, asset } },
      create: {
        id: uuidv4(),
        portfolio_id: portfolioId,
        broker,
        wallet,
        asset,
        balance,
        updated_at: new Date(),
      },
      update: { balance, updated_at: new Date() },
    });
  }
}

/** Port of PortfolioService.sync_binance_holdings. Spot and Earn are synced
 * as separate Positions (wallet="spot" / wallet="earn") sharing the same
 * symbol/Asset, since Earn is a real, distinct holding rather than merely
 * "the same coin as spot". Futures positions are leveraged derivatives with
 * no cost-basis ledger, so they're upserted directly from Binance's own
 * position snapshot. */
export async function syncBinanceHoldings(
  tx: Tx,
  portfolioId: string,
  holdings: BinanceSyncData,
  // Required, deliberately not defaulted: an omitted map would price every
  // transfer at 0, and dedup would make that permanent.
  transferPrices: Map<string, number>,
): Promise<SyncResult> {
  const spotQuantities = new Map<string, number>();
  for (const b of holdings.spot ?? []) {
    let asset = String(b.asset ?? "").toUpperCase().trim();
    if (!asset) continue;
    // Simple Earn Flexible auto-subscribes free spot balance and holds it as
    // a distinct SPOT asset code prefixed "LD" (e.g. "LDBTC"), a
    // 1:1-redeemable receipt token for the real "BTC" — strip it so the
    // balance merges into the same Position as the real spot holding.
    if (asset.startsWith("LD") && asset.length > 2) asset = asset.slice(2);
    spotQuantities.set(asset, (spotQuantities.get(asset) ?? 0) + Number(b.free ?? 0) + Number(b.locked ?? 0));
  }

  const earnQuantities = new Map<string, number>();
  for (const e of holdings.earn ?? []) {
    const asset = String(e.asset ?? "").toUpperCase().trim();
    if (!asset) continue;
    const amount = Number(e.totalAmount ?? e.amount ?? 0);
    earnQuantities.set(asset, (earnQuantities.get(asset) ?? 0) + amount);
  }

  function toRows(quantities: Map<string, number>): BrokerRow[] {
    const rows: BrokerRow[] = [];
    for (const [asset, qty] of quantities) {
      if (qty <= 0) continue;
      rows.push({
        symbol: `${asset}-USD`,
        quantity: qty,
        avg_price: 0.0,
        name: asset,
        asset_class: STABLECOIN_SET.has(asset) ? "stablecoin" : "crypto",
      });
    }
    return rows;
  }

  const trades = holdings.trades ?? { spot: [], futures_usdm: [], futures_coinm: [] };
  const result = await syncSpotWithCostBasis(tx, portfolioId, "binance", toRows(spotQuantities), trades.spot ?? [], "spot");
  const earnResult = await syncSpotWithCostBasis(tx, portfolioId, "binance", toRows(earnQuantities), [], "earn");
  result.synced_holdings += earnResult.synced_holdings;
  result.removed += earnResult.removed;
  result.imported_trades = (result.imported_trades ?? 0) + (earnResult.imported_trades ?? 0);

  await syncFuturesPositions(tx, portfolioId, "binance", "futures_usdm", holdings.futures_usdm ?? []);
  await syncFuturesPositions(tx, portfolioId, "binance", "futures_coinm", holdings.futures_coinm ?? []);
  result.imported_trades += await importBrokerTrades(tx, portfolioId, "binance", trades.futures_usdm ?? [], "futures_usdm");
  result.imported_trades += await importBrokerTrades(tx, portfolioId, "binance", trades.futures_coinm ?? [], "futures_coinm");

  const income = holdings.income ?? { futures_usdm: [], futures_coinm: [] };
  result.imported_trades += await importBrokerIncome(tx, portfolioId, "binance", income.futures_usdm ?? [], "futures_usdm");
  result.imported_trades += await importBrokerIncome(tx, portfolioId, "binance", income.futures_coinm ?? [], "futures_coinm");
  result.imported_trades += await importBrokerTransfers(tx, portfolioId, "binance", holdings.deposits ?? [], holdings.withdrawals ?? [], transferPrices);
  result.imported_trades += await importBrokerDust(tx, portfolioId, "binance", holdings.dust ?? []);
  result.imported_trades += await importBrokerDividends(tx, portfolioId, "binance", holdings.dividends ?? []);

  // Deposits/withdrawals affect spot cost basis — reapply per symbol touched
  // by a transfer this run (a literal "reapply cost basis for spot" call
  // makes no sense — applyTradeCostBasis operates on one symbol at a time).
  const transferSymbols = new Set<string>();
  for (const r of holdings.deposits ?? []) {
    const asset = String(r.coin ?? "").toUpperCase().trim();
    if (asset) transferSymbols.add(`${asset}-USD`);
  }
  for (const r of holdings.withdrawals ?? []) {
    const asset = String(r.coin ?? "").toUpperCase().trim();
    if (asset) transferSymbols.add(`${asset}-USD`);
  }
  for (const symbol of transferSymbols) {
    await applyTradeCostBasis(tx, portfolioId, symbol, "spot");
  }

  const walletBalances = holdings.wallet_balances ?? { futures_usdm: [], futures_coinm: [] };
  await upsertBrokerWalletBalances(tx, portfolioId, "binance", "futures_usdm", walletBalances.futures_usdm ?? []);
  await upsertBrokerWalletBalances(tx, portfolioId, "binance", "futures_coinm", walletBalances.futures_coinm ?? []);

  return result;
}

/** Port of PortfolioService.count_broker_positions. Python's join has no
 * wallet condition (Transaction.portfolio_id/symbol match Position's, but
 * not wallet), then DISTINCTs on the full Position row — since Position.id
 * is that row's primary key, DISTINCT p.id is equivalent. */
export async function countBrokerPositions(broker: string): Promise<number> {
  const rows = await prisma.$queryRaw<Array<{ count: bigint }>>`
    SELECT COUNT(*) as count FROM (
      SELECT DISTINCT p.id
      FROM portfolio.positions p
      JOIN portfolio.transactions t
        ON t.portfolio_id = p.portfolio_id AND t.symbol = p.symbol
      WHERE t.broker = ${broker} AND t.kind = 'broker_snapshot'
    ) x
  `;
  return Number(rows[0]?.count ?? 0);
}

/** Port of PortfolioService.backfill_binance_spot. One-time full-history
 * Spot trade backfill, resumable via BinanceBackfillProgress checkpoints.
 * Spot only — Binance's futures trade-history endpoints don't feed any read
 * path today.
 *
 * Unlike the other sync functions in this file, this one takes `prisma`
 * directly and commits progressively (one short transaction per fetched
 * page), matching Python's per-page `self.session.commit()` inside the while
 * loop — not one big transaction, since this walks potentially many pages of
 * network calls (client.getSpotTradesPage) per symbol and a single
 * long-lived DB transaction across all of them would hold a connection open
 * for the entire backfill and risk a transaction timeout. */
export async function backfillBinanceSpot(portfolioId: string, client: BinanceClient): Promise<Record<string, unknown>> {
  const existingRefs = await prisma.transaction.findMany({
    where: { portfolioId, broker: "binance", brokerReference: { startsWith: "spot:" } },
    select: { brokerReference: true },
  });
  const knownSymbols = new Set<string>();
  for (const { brokerReference } of existingRefs) {
    if (!brokerReference) continue;
    const pair = spotRefTradingPair(brokerReference);
    if (pair) knownSymbols.add(pair);
  }

  const symbols = await getBackfillSymbolUniverse(client, knownSymbols);

  let symbolsProcessed = 0;
  let symbolsSkipped = 0;
  let tradesFetchedTotal = 0;
  let tradesImportedTotal = 0;
  const touchedAppSymbols = new Set<string>();

  for (const symbol of symbols) {
    let progress = await prisma.binance_backfill_progress.findUnique({
      where: { portfolio_id_symbol: { portfolio_id: portfolioId, symbol } },
    });
    if (!progress) {
      progress = await prisma.binance_backfill_progress.create({
        data: { id: uuidv4(), portfolio_id: portfolioId, symbol, trades_fetched: 0, trades_imported: 0, done: false, created_at: new Date(), updated_at: new Date() },
      });
    }

    if (progress.done) {
      symbolsSkipped += 1;
      continue;
    }

    symbolsProcessed += 1;
    let fromId = progress.last_from_id !== null ? Number(progress.last_from_id) + 1 : 0;

    for (;;) {
      const page = await client.getSpotTradesPage(symbol, fromId, 1000);
      if (page.length === 0) {
        progress = await prisma.binance_backfill_progress.update({ where: { id: progress.id }, data: { done: true, updated_at: new Date() } });
        break;
      }

      const progressId: string = progress.id;
      const progressTradesFetched: number = progress.trades_fetched;
      const progressTradesImported: number = progress.trades_imported;
      const lastId: number = Math.max(...page.map((t) => Number(t.id ?? 0)));
      const done: boolean = page.length < 1000;

      const imported = await prisma.$transaction(async (tx) => {
        const n = await importBrokerTrades(tx, portfolioId, "binance", page, "spot");
        await tx.binance_backfill_progress.update({
          where: { id: progressId },
          data: {
            last_from_id: lastId,
            trades_fetched: progressTradesFetched + page.length,
            trades_imported: progressTradesImported + n,
            done,
            updated_at: new Date(),
          },
        });
        return n;
      });

      tradesFetchedTotal += page.length;
      tradesImportedTotal += imported;
      progress = await prisma.binance_backfill_progress.findUniqueOrThrow({ where: { id: progressId } });

      const [base] = splitQuoteAsset(symbol, STABLECOIN_ASSETS);
      if (base) touchedAppSymbols.add(`${base}-USD`);

      if (progress.done) break;
      fromId = lastId + 1;
    }
  }

  for (const appSymbol of touchedAppSymbols) {
    await prisma.$transaction(async (tx) => {
      await lockLedgerImport(tx, portfolioId);
      await applyTradeCostBasis(tx, portfolioId, appSymbol);
    });
  }

  return {
    symbols_total: symbols.length,
    symbols_processed: symbolsProcessed,
    symbols_skipped_already_done: symbolsSkipped,
    trades_fetched: tradesFetchedTotal,
    trades_imported: tradesImportedTotal,
    scope: "spot_only",
    note:
      "Checks discovered Binance Spot pairs only. Lifetime coverage is unverified; sold/delisted pairs may be missing, non-stablecoin quote trades are not imported, and futures history uses separate unimplemented backfill streams.",
  };
}

/** Port of BinanceBrokerProvider.get_backfill_symbol_universe. */
async function getBackfillSymbolUniverse(client: BinanceClient, extraSymbols: Set<string>): Promise<string[]> {
  const spot = await client.getBalances();
  const earnFlexible = await client.getEarnFlexiblePositions().catch((e: Error) => {
    logger.warn({ provider: "binance", operation: "backfill_earn_flexible", err: e }, "Simple Earn flexible unavailable (likely missing API key permission)");
    return [] as Array<Record<string, unknown>>;
  });
  const earnLocked = await client.getEarnLockedPositions().catch((e: Error) => {
    logger.warn({ provider: "binance", operation: "backfill_earn_locked", err: e }, "Simple Earn locked unavailable (likely missing API key permission)");
    return [] as Array<Record<string, unknown>>;
  });
  const earn = [...earnFlexible, ...earnLocked];

  const heldAssets = new Set<string>();
  for (const b of spot) {
    const asset = String(b.asset ?? "").toUpperCase();
    if (asset) heldAssets.add(asset);
  }
  for (const e of earn) {
    const asset = String(e.asset ?? "").toUpperCase();
    if (asset) heldAssets.add(asset);
  }

  const candidates = new Set<string>(heldAssets.size > 0 ? await client.getCandidateSpotSymbols(heldAssets) : []);
  for (const s of extraSymbols) candidates.add(s);
  return [...candidates].sort();
}

/** Port of PortfolioService.get_binance_backfill_status. */
export async function getBinanceBackfillStatus(portfolioId: string): Promise<Record<string, unknown>> {
  const rows = await prisma.binance_backfill_progress.findMany({ where: { portfolio_id: portfolioId } });
  const run = await prisma.jobLog.findFirst({where:{jobName:"backfill_binance_spot",resultSummary:{path:["portfolio_id"],equals:portfolioId}},orderBy:{startedAt:"desc"}});
  return {
    task_status: run?.status ?? null,
    task_id: run?.taskId ?? null,
    error: run?.errorMessage ?? null,
    symbols_total: rows.length,
    symbols_done: rows.filter((r) => r.done).length,
    trades_fetched: rows.reduce((sum, r) => sum + r.trades_fetched, 0),
    trades_imported: rows.reduce((sum, r) => sum + r.trades_imported, 0),
    symbols: rows.map((r) => ({ symbol: r.symbol, done: r.done, trades_fetched: r.trades_fetched, trades_imported: r.trades_imported })),
    scope: "spot_only",
    note: "Discovered Spot pairs only; lifetime coverage unverified. Completed pairs are skipped on rerun. Futures and other event streams are not covered.",
  };
}
