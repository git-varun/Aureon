import { prisma } from "../prisma";
import { resolvePositionsPriceMap } from "./prices";
import { getFxRates, convertWithFx } from "./fx";
import { clampTrendDates, getPortfolioStateAtDate, indexPriceHistoryByAsset } from "./ai/intelligence";

export interface SnapshotResult {
  portfolio_id: string;
  market_value: number | null;
  cash_balance: number | null;
  daily_return: number | null;
  total_return: number | null;
  realized_pnl: number | null;
  updated_at: string;
  coverage?: {positions:number;unpriced_symbols:string[];cost_basis_complete:boolean;known_market_value:number};
}

/** Port of PortfolioService.generate_portfolio_snapshot. Computes market
 * value / cost basis per position (with the futures_coinm/futures_usdm
 * margin-based valuation Python uses instead of qty*price), normalizes every
 * position's native currency to INR before summing, then upserts the single
 * per-portfolio snapshots row. Also upserts a same-day row into
 * snapshot_history (portfolio_id, captured_on) so daily valuations
 * accumulate into a real trend series instead of only ever holding the
 * latest value — a same-day re-run overwrites that day's row rather than
 * accumulating intraday noise. */
export async function generatePortfolioSnapshot(portfolioId: string): Promise<SnapshotResult> {
  const positions = await prisma.position.findMany({ where: { portfolioId } });
  const prices = await resolvePositionsPriceMap(positions);

  const fxRates = await getFxRates();
  const convertToInr = (amount:number,currency:string) => convertWithFx(amount,currency,fxRates);
  let marketValue = 0;
  let totalInvested = 0;
  const unpriced=new Set<string>();let costComplete=true;

  for (const pos of positions) {
    const pp = prices.get(pos.id)!;
    const price = pp.price;
    if(!pos.wallet.startsWith("futures_") && (price==null || !Number.isFinite(price) || pp.price_source==="cost_basis")){unpriced.add(pos.symbol);costComplete=false;continue;}
    if(["statement","epf_estimated","imported"].includes(pp.price_source) || Number(pos.avgBuyPrice)<=0)costComplete=false;
    const qty = Number(pos.quantity);
    let val: number;
    let cost: number;

    if (pos.wallet === "futures_coinm") {
      const margin = pos.marginUsd !== null ? Number(pos.marginUsd) : 0;
      val = margin + Number(pos.unrealizedPnl ?? 0);
      cost = margin;
    } else if (pos.wallet === "futures_usdm") {
      const leverage = pos.leverage ? Number(pos.leverage) : 1.0;
      const margin = Math.abs(qty * Number(pos.avgBuyPrice)) / leverage;
      val = margin + Number(pos.unrealizedPnl ?? 0);
      cost = margin;
    } else {
      val = price !== null ? qty * price : 0;
      cost = qty * Number(pos.avgBuyPrice);
    }

    marketValue += convertToInr(val, pp.currency);
    totalInvested += convertToInr(cost, pp.currency);
  }

  // All-time realized futures PnL/funding/commission — summed here rather
  // than stored as a running total on Position, since Position rows are
  // rebuilt from Binance's live state on every sync (see syncFuturesPositions
  // in brokerSync.ts) and shouldn't hold a durable running total themselves.
  // Scoped to wallet: "futures_usdm" only — COIN-M (`futures_coinm`) income
  // rows are settlement-coin-denominated (e.g. BTC/ETH quantities, not USD),
  // so summing them alongside USDM's USD-stablecoin amounts would silently
  // corrupt the aggregate; converting COIN-M correctly needs a per-row
  // historical price lookup, out of scope this wave. COIN-M income stays
  // visible in the Transaction ledger, just excluded from this figure.
  const REALIZED_PNL_TYPES = ["REALIZED_PNL", "FUNDING_FEE", "COMMISSION"];
  const incomeAgg = await prisma.transaction.aggregate({
    _sum: { quantity: true },
    where: { portfolioId, kind: "broker_income", wallet: "futures_usdm", transactionType: { in: REALIZED_PNL_TYPES } },
  });
  const realizedPnlUsd = Number(incomeAgg._sum.quantity ?? 0);
  const realizedPnlInr = convertToInr(realizedPnlUsd, "USD");

  const totalValue = unpriced.size ? null : marketValue;
  const totalReturn = unpriced.size || !costComplete ? null : marketValue - totalInvested + realizedPnlInr;
  const dailyReturn = null; // Daily performance is unavailable without a cash-flow-aware return series.
  const now = new Date();

  const saved = await prisma.snapshots.upsert({
    where: { portfolio_id: portfolioId },
    create: {
      portfolio_id: portfolioId,
      market_value: totalValue,
      cash_balance: null,
      daily_return: dailyReturn,
      total_return: totalReturn,
      realized_pnl: realizedPnlInr,
      created_at: now,
      updated_at: now,
    },
    update: {
      market_value: totalValue,
      cash_balance: null,
      daily_return: dailyReturn,
      total_return: totalReturn,
      realized_pnl: realizedPnlInr,
      updated_at: now,
    },
  });

  // Deliberately UTC-dated, not session-timezone (getSessionTimeZone in
  // tz.ts, used by lastTransactionAt) — the only scheduled writer is the
  // 17:00 UTC / 22:30 IST daily job (queue.ts), so the UTC and IST calendar
  // dates agree at that call time. A manual run or broker sync between
  // 00:00-05:29 IST (still "yesterday" in UTC) would record that day under
  // yesterday's captured_on instead — accepted for this pass; revisit if
  // manual/sync-triggered runs turn out to matter for the trend series.
  const capturedOn = new Date(now.toISOString().slice(0, 10));
  await prisma.snapshot_history.upsert({
    where: { portfolio_id_captured_on: { portfolio_id: portfolioId, captured_on: capturedOn } },
    create: {
      portfolio_id: portfolioId,
      captured_on: capturedOn,
      market_value: totalValue,
      cash_balance: null,
      total_return: totalReturn,
      realized_pnl: realizedPnlInr,
    },
    update: {
      market_value: totalValue,
      cash_balance: null,
      total_return: totalReturn,
      realized_pnl: realizedPnlInr,
    },
  });

  return {
    portfolio_id: saved.portfolio_id,
    market_value: saved.market_value==null?null:Number(saved.market_value),
    cash_balance: saved.cash_balance !== null ? Number(saved.cash_balance) : null,
    daily_return: saved.daily_return == null ? null : Number(saved.daily_return),
    total_return: saved.total_return==null?null:Number(saved.total_return),
    realized_pnl: saved.realized_pnl !== null ? Number(saved.realized_pnl) : null,
    updated_at: saved.updated_at.toISOString(),
    coverage:{positions:positions.length,unpriced_symbols:[...unpriced],cost_basis_complete:costComplete,known_market_value:marketValue},
  };
}

/** Port of PortfolioService._serialize_snapshot_for_cache. */
export function serializeSnapshotForCache(snapshot: SnapshotResult): Record<string, unknown> {
  return {
    portfolio_id: snapshot.portfolio_id,
    market_value: snapshot.market_value,
    cash_balance: snapshot.cash_balance,
    daily_return: snapshot.daily_return,
    total_return: snapshot.total_return,
    realized_pnl: snapshot.realized_pnl,
    updated_at: snapshot.updated_at,
    coverage:snapshot.coverage,
  };
}

/** Port of PortfolioService.get_history, retargeted onto the same
 * day-by-day reconstruction the (already-fixed) health/diversification
 * trend endpoints use — see getPortfolioStateAtDate in ai/intelligence.ts
 * for its FX conversion, crypto_futures exclusion and broker_snapshot
 * override logic. The original implementation only ever replayed
 * kind: "trade" rows, which is zero rows for every broker-synced
 * portfolio (broker-synced trades are kind: "broker_trade"), so this
 * always returned an empty series for real data. */
export async function getPortfolioHistory(portfolioId: string, days: number): Promise<{ snapshots: { ts: string; value: number }[] }> {
  const transactions = await prisma.transaction.findMany({ where: { portfolioId }, orderBy: { transactionDate: "asc" } });
  const dates = clampTrendDates(days, transactions);

  const symbols = [...new Set(transactions.map((t) => t.symbol))];
  const assets = symbols.length > 0 ? await prisma.asset.findMany({ where: { symbol: { in: symbols } } }) : [];
  const assetsBySymbol = new Map(assets.map((a) => [a.symbol, a]));
  const assetIds = assets.map((a) => a.id);

  const priceHistory = assetIds.length > 0 ? await prisma.priceHistory.findMany({ where: { assetId: { in: assetIds } } }) : [];
  const priceHistoryByAsset = indexPriceHistoryByAsset(priceHistory);

  const snapshotsOut: { ts: string; value: number }[] = [];
  for (const d of dates) {
    const state = await getPortfolioStateAtDate(d, transactions, priceHistoryByAsset, assetsBySymbol, true);
    if (state.total_value > 0 && state.missing_prices.length === 0) {
      snapshotsOut.push({ ts: d.toISOString().slice(0, 10), value: Math.round(state.total_value * 100) / 100 });
    }
  }

  // Captured valuations also support portfolios without a replayable trade ledger.
  const cutoff = new Date(); cutoff.setUTCDate(cutoff.getUTCDate() - days); cutoff.setUTCHours(0, 0, 0, 0);
  const recorded = await prisma.snapshot_history.findMany({where: {portfolio_id: portfolioId, captured_on: {gte: cutoff, lte: new Date()}}, orderBy: {captured_on: "asc"}});
  const merged = new Map(snapshotsOut.map(s => [s.ts, s.value]));
  for (const row of recorded) if (row.market_value !== null) merged.set(row.captured_on.toISOString().slice(0, 10), Number(row.market_value));
  return { snapshots: [...merged].sort(([a], [b]) => a.localeCompare(b)).map(([ts, value]) => ({ts, value})) };
}
