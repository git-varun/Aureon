import { prisma } from "../prisma";
import type { Asset, LatestQuote, Position } from "../generated/prisma";
import { inferCurrency } from "./currency";
import { toInr } from "./fx";
import { getSessionTimeZone, naiveToUtc, toPythonIsoString } from "./tz";

// Same live/fresh/stale bands as the Python backend's
// app/modules/portfolio/services/portfolio.py (kept in sync intentionally).
const QUOTE_LIVE_SECONDS = 5 * 60;
const QUOTE_FRESH_SECONDS = 15 * 60;
const NAV_ASSET_CLASSES = new Set(["mutual_fund", "nps"]);
const NAV_LIVE_SECONDS = 24 * 60 * 60;
const NAV_FRESH_SECONDS = 48 * 60 * 60;

export interface PositionPrice {
  price: number | null;
  price_source: string;
  quote_age_status: string | null;
  quote_updated_at: Date | null;
  epf_estimate_basis: Record<string, unknown> | null;
  currency: string;
  unavailable_reason: string | null;
}

function quoteAgeStatus(updatedAtUtc: Date, assetClass: string | null): string {
  const ageSeconds = (Date.now() - updatedAtUtc.getTime()) / 1000;
  let liveSeconds = QUOTE_LIVE_SECONDS;
  let freshSeconds = QUOTE_FRESH_SECONDS;
  if (assetClass && NAV_ASSET_CLASSES.has(assetClass)) {
    liveSeconds = NAV_LIVE_SECONDS;
    freshSeconds = NAV_FRESH_SECONDS;
  }
  if (ageSeconds < liveSeconds) return "live";
  if (ageSeconds < freshSeconds) return "fresh";
  return "stale";
}

const EPF_RATE_PROVIDER_NAME = "epf_interest_rates";

function fyLabel(d: Date): string {
  const month = d.getUTCMonth() + 1; // 1-12, matches Python's d.month
  const startYear = month >= 4 ? d.getUTCFullYear() : d.getUTCFullYear() - 1;
  return `${startYear}-${startYear + 1}`;
}

/** A financial year "YYYY-YYYY" whose 31 March end has not yet passed as of
 * `now` — EPFO only declares a year's rate at/after its end, so any configured
 * rate for such a year is a provisional placeholder, not a declared figure. */
export function fyNotYetEnded(fyLabel: string, now: Date): boolean {
  const endYear = Number(fyLabel.split("-")[1]);
  return now < new Date(Date.UTC(endYear, 3, 1)); // 1 April of the closing year
}

function monthStart(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
}

function nextMonth(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
}

function monthKey(d: Date): string {
  return `${d.getUTCFullYear()}-${d.getUTCMonth() + 1}`;
}

export interface EpfAccrualResult {
  estimatedBalance: number;
  appliedRates: Record<string, number>;
  rateMissingForFy: string | null;
}

/** Pure monthly-interest-accrual core of _estimate_epf_price — no DB/tz I/O,
 * so it's cheap to test exhaustively. Walks each month strictly after the
 * statement month up to (and including) the current month, applying that
 * FY's rate to the running principal and crediting the year's accumulated
 * interest at FY-end (March, 0-based month index 2). A contribution recorded
 * in a given month is added to principal *after* that month's interest is
 * computed — it doesn't earn interest in its own deposit month. Returns
 * rateMissingForFy (rather than throwing) the first time a needed FY has no
 * configured rate — there is deliberately no fallback to a neighboring
 * year's rate. */
export function computeEpfAccrual(
  principalStart: number,
  statementDate: Date,
  now: Date,
  contributions: Array<{ date: Date; amount: number }>,
  rates: Record<string, number>,
): EpfAccrualResult {
  const contributionsByMonth: Record<string, number> = {};
  for (const c of contributions) {
    if (c.date > now) continue;
    const key = monthKey(c.date);
    contributionsByMonth[key] = (contributionsByMonth[key] ?? 0) + c.amount;
  }

  let principal = principalStart;
  const fyAccumulator: Record<string, number> = {};
  const appliedRates: Record<string, number> = {};

  let month = nextMonth(monthStart(statementDate));
  const lastMonth = monthStart(now);

  while (month <= lastMonth) {
    const fy = fyLabel(month);
    if (!(fy in rates)) {
      return { estimatedBalance: 0, appliedRates, rateMissingForFy: fy };
    }
    const rate = Number(rates[fy]);
    appliedRates[fy] = rate;
    const interest = (principal * rate) / 100.0 / 12.0;
    fyAccumulator[fy] = (fyAccumulator[fy] ?? 0) + interest;
    principal += contributionsByMonth[monthKey(month)] ?? 0;
    if (month.getUTCMonth() === 2) {
      // FY-end (March): credit the year's accumulated interest.
      principal += fyAccumulator[fy];
      fyAccumulator[fy] = 0;
    }
    month = nextMonth(month);
  }

  const estimatedBalance = principal + Object.values(fyAccumulator).reduce((a, b) => a + b, 0);
  return { estimatedBalance, appliedRates, rateMissingForFy: null };
}

/** Port of _estimate_epf_price. See the Python docstring for the full EPFO
 * mechanics (monthly interest on opening balance, annual FY-end lump-sum
 * credit, no silent fallback to a neighboring year's rate). */
async function estimateEpfPrice(pos: Position, tzName: string): Promise<PositionPrice> {
  // Python uses session.scalar(), which raises on >1 row; we assume the same
  // real-world invariant (one broker_snapshot per portfolio/symbol/broker)
  // holds and take the first match.
  const snapshot = await prisma.transaction.findFirst({
    where: { portfolioId: pos.portfolioId, symbol: pos.symbol, broker: "epf", kind: "broker_snapshot" },
  });
  if (!snapshot) {
    return { price: null, price_source: "unavailable", quote_age_status: null, quote_updated_at: null, epf_estimate_basis: null, currency: "INR", unavailable_reason: null };
  }

  const provider = await prisma.providerConfig.findUnique({ where: { providerName: EPF_RATE_PROVIDER_NAME } });
  let rates: Record<string, number> = {};
  if (provider && provider.config) {
    try {
      const parsed = JSON.parse(provider.config);
      rates = (parsed && parsed.rates) || {};
    } catch {
      rates = {};
    }
  }

  const rawStatementDate = snapshot.transactionDate;
  const statementDate = rawStatementDate; // Imported statement dates are stored as UTC calendar dates.
  const now = new Date();

  const contributions = await prisma.transaction.findMany({
    where: {
      portfolioId: pos.portfolioId,
      symbol: pos.symbol,
      broker: "epf",
      kind: "broker_trade",
      transactionDate: { gt: rawStatementDate },
    },
  });

  const tzContributions = contributions.map((c) => ({ date: naiveToUtc(c.transactionDate, tzName), amount: (c.transactionType==="SELL"?-1:1)*Number(c.price) }));
  const accrual = computeEpfAccrual(Number(snapshot.price), statementDate, now, tzContributions, rates);

  if (accrual.rateMissingForFy) {
    return { price: Number(snapshot.price), price_source: "statement", quote_age_status: "stale", quote_updated_at: statementDate, epf_estimate_basis: {statement_balance:Number(snapshot.price),statement_date:statementDate.toISOString(),missing_rate_fy:accrual.rateMissingForFy,note:"Last reported balance only; no interest estimate was applied because the published rate is missing."}, currency: "INR", unavailable_reason: null };
  }

  if(!Object.keys(accrual.appliedRates).length)return {price:Number(snapshot.price),price_source:"statement",quote_age_status:"stale",quote_updated_at:statementDate,epf_estimate_basis:null,currency:"INR",unavailable_reason:null};
  const ratesApplied = Object.entries(accrual.appliedRates)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([financial_year, rate_pct]) =>
      fyNotYetEnded(financial_year, now)
        ? { financial_year, rate_pct, provisional: true }
        : { financial_year, rate_pct },
    );
  const provisionalFys = ratesApplied.filter((r) => "provisional" in r).map((r) => r.financial_year);

  const basis = {
    as_of: toPythonIsoString(now),
    statement_date: toPythonIsoString(statementDate),
    rates_applied: ratesApplied,
    note:
      (provisionalFys.length > 0
        ? `The FY ${provisionalFys.join(", ")} rate is provisional — EPFO has not ` +
          "declared it yet, so the configured value is a placeholder and the " +
          "finally-credited figure may differ. "
        : "") +
      "Estimate applies interest to the reported employee and employer EPF balance; EPS pension is excluded. " +
      "Also assumes every contribution was recorded via statement upload — " +
      "any missed contributions between uploads will understate the total.",
  };

  return { price: accrual.estimatedBalance, price_source: "epf_estimated", quote_age_status: null, quote_updated_at: null, epf_estimate_basis: basis, currency: "INR", unavailable_reason: null };
}

function isManualAsset(asset: Asset | null): boolean {
  const metadata = asset?.metadata;
  return !!(
    asset &&
    typeof metadata === "object" &&
    metadata !== null &&
    !Array.isArray(metadata) &&
    (metadata as Record<string, unknown>).sector === "Manual"
  );
}

/** Port of _position_price_from_data. */
function positionPriceFromData(
  pos: Position,
  asset: Asset | null,
  quote: LatestQuote | null,
): PositionPrice {
  const currency = inferCurrency(asset?.assetClass ?? null, pos.symbol, asset?.metadata ?? null);
  const isManual = isManualAsset(asset);

  if (quote) {
    if (isManual) {
      return { price: Number(quote.price), price_source: "manual", quote_age_status: null, quote_updated_at: null, epf_estimate_basis: null, currency, unavailable_reason: null };
    }
    if (Number(quote.price) === 0) {
      return { price: null, price_source: "unavailable", quote_age_status: null, quote_updated_at: null, epf_estimate_basis: null, currency, unavailable_reason: null };
    }
    if (quote.provider?.endsWith('_statement')) return {price:Number(quote.price),price_source:'statement',quote_age_status:'stale',quote_updated_at:quote.updatedAt,epf_estimate_basis:null,currency,unavailable_reason:null};
    if (quote.provider?.endsWith('_import')) return {price:Number(quote.price),price_source:'imported',quote_age_status:null,quote_updated_at:null,epf_estimate_basis:null,currency,unavailable_reason:'Undated imported valuation; market observation time unknown'};
    const updatedAt = quote.updatedAt; // Quote writes store UTC fields; do not reinterpret them in the DB session timezone.
    const assetClass = asset?.assetClass ?? null;
    return { price: Number(quote.price), price_source: "market", quote_age_status: quoteAgeStatus(updatedAt, assetClass), quote_updated_at: updatedAt, epf_estimate_basis: null, currency, unavailable_reason: null };
  }
  if (isManual) {
    return { price: Number(pos.avgBuyPrice), price_source: "manual", quote_age_status: null, quote_updated_at: null, epf_estimate_basis: null, currency, unavailable_reason: null };
  }
  return { price: Number(pos.avgBuyPrice), price_source: "cost_basis", quote_age_status: null, quote_updated_at: null, epf_estimate_basis: null, currency, unavailable_reason: null };
}

/** Port of resolve_position_price. */
export async function resolvePositionPrice(pos: Position): Promise<PositionPrice> {
  const asset = pos.assetId ? await prisma.asset.findUnique({ where: { id: pos.assetId } }) : null;
  const tzName = await getSessionTimeZone();
  if (asset && asset.assetClass === "epf") {
    return estimateEpfPrice(pos, tzName);
  }
  const quote = await prisma.latestQuote.findUnique({ where: { symbol: pos.symbol } });
  return positionPriceFromData(pos, asset, quote);
}

/** Cost basis and absent derivative margin/P&L are not observed valuation inputs. */
export function hasValuationInput(pos:Position,pp:PositionPrice):boolean {
  const finite=(v:unknown)=>v!=null && Number.isFinite(Number(v));
  if(pos.wallet==='futures_coinm')return finite(pos.marginUsd)&&finite(pos.unrealizedPnl);
  if(pos.wallet==='futures_usdm')return finite(pos.leverage)&&Number(pos.leverage)>0&&finite(pos.avgBuyPrice)&&finite(pos.quantity)&&finite(pos.unrealizedPnl);
  return pp.price!=null&&Number.isFinite(pp.price)&&pp.price>=0&&!['cost_basis','unavailable'].includes(pp.price_source);
}

/** Native-currency market value of a position, kept identical to
 * generatePortfolioSnapshot's per-position valuation (snapshot.ts:35-47):
 * margin + unrealized PnL for the futures wallets, quantity * price
 * otherwise. Pair with the position's PositionPrice.currency + toInr (or use
 * positionMarketValueInr) to get an INR figure — this is deliberately sync
 * and I/O-free so it can be unit-tested without Redis. */
export function positionMarketValueNative(pos: Position, pp: PositionPrice): number {
  const qty = Number(pos.quantity);
  if (pos.wallet === "futures_coinm") {
    const margin = pos.marginUsd !== null ? Number(pos.marginUsd) : 0;
    return margin + Number(pos.unrealizedPnl ?? 0);
  }
  if (pos.wallet === "futures_usdm") {
    const leverage = pos.leverage ? Number(pos.leverage) : 1.0;
    const margin = Math.abs(qty * Number(pos.avgBuyPrice)) / leverage;
    return margin + Number(pos.unrealizedPnl ?? 0);
  }
  return pp.price !== null ? qty * pp.price : 0;
}

/** positionMarketValueNative converted to INR via the position's native
 * currency — the value that must be summed across positions, since a book
 * mixes INR-native (NSE/MF/EPF) and USD-native (crypto/futures) holdings. */
export async function positionMarketValueInr(pos: Position, pp: PositionPrice): Promise<number> {
  return toInr(positionMarketValueNative(pos, pp), pp.currency);
}

/** Port of resolve_positions_price_map — bulk-loads assets/quotes once each
 * instead of resolvePositionPrice's per-position queries. EPF positions still
 * fall back to the single-position path (rare, own statement-derived query). */
export async function resolvePositionsPriceMap(positionsList: Position[]): Promise<Map<string, PositionPrice>> {
  const assetIds = [...new Set(positionsList.map((p) => p.assetId).filter((id): id is string => !!id))];
  const assetsById = new Map<string, Asset>();
  if (assetIds.length > 0) {
    for (const a of await prisma.asset.findMany({ where: { id: { in: assetIds } } })) {
      assetsById.set(a.id, a);
    }
  }

  const symbols = [...new Set(positionsList.map((p) => p.symbol))];
  const quotesBySymbol = new Map<string, LatestQuote>();
  if (symbols.length > 0) {
    for (const q of await prisma.latestQuote.findMany({ where: { symbol: { in: symbols } } })) {
      quotesBySymbol.set(q.symbol, q);
    }
  }

  const tzName = await getSessionTimeZone();

  const result = new Map<string, PositionPrice>();
  for (const pos of positionsList) {
    const asset = pos.assetId ? (assetsById.get(pos.assetId) ?? null) : null;
    if (asset && asset.assetClass === "epf") {
      result.set(pos.id, await estimateEpfPrice(pos, tzName));
      continue;
    }
    result.set(pos.id, positionPriceFromData(pos, asset, quotesBySymbol.get(pos.symbol) ?? null));
  }
  return result;
}
