import { isNonUsExchangeSymbol } from "./routing";
import * as twelvedata from "./twelvedata";
import { logger } from "../logger";
import { resolveAssetIdentity } from "../market/assetIdentity";
import { prisma } from "../../prisma";
import { ProviderError } from "../errors";
import { Prisma, type Asset, type AssetFundamentals, type AssetSnapshot, type AssetScore, type asset_features } from "../../generated/prisma";
import * as yahoo from "./yahoo";
import * as finnhub from "./finnhub";
import * as alphavantage from "./alphavantage";
import * as coingecko from "./coingecko";

const CRYPTO_ASSET_CLASSES = new Set(["crypto", "stablecoin"]);
export const FUNDAMENTAL_FIELDS = {
  trailing_pe: "trailingPe", price_to_book: "priceToBook", roe: "roe",
  debt_to_equity: "debtToEquity", profit_margin: "profitMargin", revenue_growth: "revenueGrowth",
  dividend_yield: "dividendYield", current_ratio: "currentRatio", quick_ratio: "quickRatio",
  gross_margin: "grossMargin", operating_margin: "operatingMargin", eps: "eps",
  beta: "beta", high_52w: "high52w", low_52w: "low52w", market_cap: "marketCap",
  circulating_supply: "circulatingSupply", total_supply: "totalSupply", max_supply: "maxSupply", ath: "ath", atl: "atl",
} as const;
const EQUITY_ONLY = new Set(["trailing_pe", "price_to_book", "roe", "debt_to_equity", "profit_margin", "revenue_growth", "dividend_yield", "current_ratio", "quick_ratio", "gross_margin", "operating_margin", "eps", "beta", "high_52w", "low_52w"]);
const CRYPTO_ONLY = new Set(["circulating_supply", "total_supply", "max_supply", "ath", "atl"]);
export function fundamentalApplicable(key: string, assetClass: string): boolean {
  if (assetClass === "equity") return !CRYPTO_ONLY.has(key);
  if (CRYPTO_ASSET_CLASSES.has(assetClass)) return !EQUITY_ONLY.has(key);
  return false;
}

export interface FieldObservation { source: string; retrieved_at: string; observed_at: string | null }
export function fieldObservations(value: unknown): Record<string, FieldObservation> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, FieldObservation>;
}

/** Shared by scheduled refresh, explicit asset refresh, and AI preparation.
 * A partial response updates only observed numbers, preserving the provenance
 * of older fields. Provider failure is recorded and surfaced, never relabelled
 * as a successful refresh. Fundamentals belong to Asset, not its evaluation. */
export async function refreshAssetFundamentals(symbol: string, assetId: string, assetClass: string): Promise<void> {
  if (assetClass !== "equity" && !CRYPTO_ASSET_CLASSES.has(assetClass)) return;
  const now = new Date();
  const existing = await prisma.assetFundamentals.findUnique({ where: { assetId } });
  const metadata = fieldObservations(existing?.fieldMetadata);
  const values: Record<string, number> = {};
  const sources = new Set<string>();
  const failures: string[] = [];
  let name: string | null = null;
  let sector: string | null = null;
  let industry: string | null = null;
  async function collect(source: string, fetcher: () => Promise<Record<string, unknown>>) {
    try {
      const config = await prisma.providerConfig.findUnique({where: {providerName: source}});
      if (config && (!config.enabled || ["PLANNED","DISABLED"].includes(config.status))) return;
      const raw = await fetcher();
      let supplied = false;
      for (const [key, column] of Object.entries(FUNDAMENTAL_FIELDS)) {
        const value = raw[key];
        if (fundamentalApplicable(key, assetClass) && typeof value === "number" && Number.isFinite(value) && values[column] === undefined) {
          values[column] = value;
          const dates = raw.field_observed_at as Record<string, unknown> | undefined;
          const date = dates?.[key];
          const observed = typeof date === "string" && Number.isFinite(new Date(date).getTime()) ? new Date(date).toISOString() : null;
          const retrieved = typeof raw.retrieved_at === "string" && Number.isFinite(new Date(raw.retrieved_at).getTime()) ? new Date(raw.retrieved_at).toISOString() : now.toISOString();
          metadata[column] = { source, retrieved_at: retrieved, observed_at: observed };
          supplied = true;
        }
      }
      if (supplied) sources.add(source);
      if (typeof raw.name === "string" && !name) name = raw.name;
      if (typeof raw.sector === "string" && !sector) sector = raw.sector;
      if (typeof raw.industry === "string" && !industry) industry = raw.industry;
    } catch (err) {
      if (!(err instanceof ProviderError)) throw err;
      failures.push(source);
      logger.warn({event:"fundamentals.provider_failed", provider:source, symbol},"Fundamentals provider could not enrich this asset");
    }
  }
  if (CRYPTO_ASSET_CLASSES.has(assetClass)) {
    await collect("coingecko", () => coingecko.getFundamentals(symbol));
  } else {
    await collect("yahoo", () => yahoo.getFundamentals(symbol));
    const incomplete = () => Object.entries(FUNDAMENTAL_FIELDS).some(([key, col]) => fundamentalApplicable(key, assetClass) && values[col] === undefined);
    if (!isNonUsExchangeSymbol(symbol)) {
      if (incomplete()) await collect("finnhub", () => finnhub.getFundamentals(symbol));
      if (incomplete()) await collect("twelvedata", () => twelvedata.getFundamentals(symbol));
      if (incomplete()) await collect("alphavantage", () => alphavantage.getFundamentals(symbol));
    }
  }
  const empty = Object.keys(values).length === 0;
  const error = empty ? "No supported fundamentals returned by available providers" : failures.length ? `Partial fundamentals refresh failed for: ${failures.join(", ")}` : null;
  await prisma.assetFundamentals.upsert({
    where: { assetId },
    create: { assetId, ...values, source: [...sources].join("+") || null, fieldMetadata: metadata as unknown as Prisma.InputJsonValue, lastRefreshAt: now, lastRefreshError: error, createdAt: now, updatedAt: now },
    update: { ...values, ...(sources.size ? { source: [...sources].join("+") } : {}), fieldMetadata: metadata as unknown as Prisma.InputJsonValue, lastRefreshAt: now, lastRefreshError: error, ...(empty ? {} : { updatedAt: now }) },
  });
  if (name || sector || industry) {
    const asset = await prisma.asset.findUniqueOrThrow({ where: { id: assetId } });
    const prior = asset.metadata && typeof asset.metadata === "object" && !Array.isArray(asset.metadata) ? asset.metadata : {};
    await prisma.asset.update({ where: { id: assetId }, data: { ...(name && [asset.symbol, asset.symbol.replace(/\.(NS|BO)$/, "")].includes(asset.name) ? {name} : {}), metadata: { ...prior, ...(sector ? { sector } : {}), ...(industry ? { industry } : {}) } } });
  }
  if (empty) throw new ProviderError(`${symbol}: ${error}`);
}

/** Port of AssetsService.get_fundamentals. Reads asset_snapshot + asset_scores
 * + asset_fundamentals; pe_ratio prefers fund.trailing_pe over the older,
 * frequently-null snap.pe_ratio; de_ratio/dividend_yield are /100-normalized
 * to true fractions (yfinance's raw convention — see yahoo.ts's dividend_yield
 * comment for why Node's adapter re-scales *100 before storage so this
 * read-time /100 stays correct regardless of which backend refreshed the row).
 * vol_30d and graham_number stay hardcoded null (no backing source anywhere
 * in Aureon today). */
export async function getFundamentals(symbolRaw: string, refresh = false): Promise<Record<string, unknown>> {
  const asset = await resolveAssetIdentity(symbolRaw);
  const symbol = asset.symbol;
  const assetId = asset.id;

  if (refresh) await refreshAssetFundamentals(symbol, assetId, asset.assetClass);

  const snap = assetId ? await prisma.assetSnapshot.findUnique({ where: { assetId } }) : null;
  const score = assetId
    ? await prisma.assetScore.findFirst({ where: { assetId }, orderBy: { generatedAt: "desc" } })
    : null;
  const fund = assetId ? await prisma.assetFundamentals.findUnique({ where: { assetId } }) : null;
  const features = await prisma.asset_features.findUnique({where: {asset_id: assetId}});

  return serializeStoredFundamentals(asset,snap,score,fund,features);
}

export function serializeStoredFundamentals(asset: Pick<Asset,'symbol'|'assetClass'>, snap:AssetSnapshot|null, score:AssetScore|null, fund:AssetFundamentals|null, features:asset_features|null): Record<string,unknown> {
  const symbol = asset.symbol;
  const peRatio =
    fund?.trailingPe != null ? Number(fund.trailingPe) : snap?.peRatio != null ? Number(snap.peRatio) : null;

  let dataSource: string | null;
  if (fund !== null) dataSource = fund.lastRefreshError ? "partial" : "stored";
  else if (snap !== null || score !== null) dataSource = "partial";
  else dataSource = null;

  return {
    symbol,
    pe_ratio: peRatio,
    rsi: snap?.rsi != null ? Number(snap.rsi) : null,
    market_cap: fund?.marketCap != null ? Number(fund.marketCap) : snap?.marketCap != null ? Number(snap.marketCap) : null,
    momentum_score: snap?.momentumScore != null ? Number(snap.momentumScore) : null,
    volatility_score: snap?.volatilityScore != null ? Number(snap.volatilityScore) : null,
    sentiment_score: features?.sentiment_score != null ? Number(features.sentiment_score) : snap?.sentimentScore != null ? Number(snap.sentimentScore) : null,
    quality_score: score?.qualityScore != null ? Number(score.qualityScore) : null,
    valuation_score: score?.valuationScore != null ? Number(score.valuationScore) : null,
    pb_ratio: fund?.priceToBook != null ? Number(fund.priceToBook) : null,
    roe: fund?.roe != null ? Number(fund.roe) : null,
    de_ratio: fund?.debtToEquity != null ? Number(fund.debtToEquity) / 100 : null,
    dividend_yield: fund?.dividendYield != null ? Number(fund.dividendYield) / 100 : null,
    current_ratio: fund?.currentRatio != null ? Number(fund.currentRatio) : null,
    quick_ratio: fund?.quickRatio != null ? Number(fund.quickRatio) : null,
    gross_margin: fund?.grossMargin != null ? Number(fund.grossMargin) : null,
    operating_margin: fund?.operatingMargin != null ? Number(fund.operatingMargin) : null,
    profit_margin: fund?.profitMargin != null ? Number(fund.profitMargin) : null,
    revenue_growth: fund?.revenueGrowth != null ? Number(fund.revenueGrowth) : null,
    max_supply: fund?.maxSupply != null ? Number(fund.maxSupply) : null,
    eps: fund?.eps != null ? Number(fund.eps) : null,
    beta: fund?.beta != null ? Number(fund.beta) : null,
    vol_30d: null,
    high_52w: fund?.high52w != null ? Number(fund.high52w) : null,
    low_52w: fund?.low52w != null ? Number(fund.low52w) : null,
    graham_number: null,
    circulating_supply: fund?.circulatingSupply != null ? Number(fund.circulatingSupply) : null,
    total_supply: fund?.totalSupply != null ? Number(fund.totalSupply) : null,
    ath: fund?.ath != null ? Number(fund.ath) : null,
    atl: fund?.atl != null ? Number(fund.atl) : null,
    data_source: dataSource,
    provider: fund?.source ?? null,
    updated_at: fund?.updatedAt.toISOString() ?? null,
    last_refresh_at: fund?.lastRefreshAt?.toISOString() ?? null,
    last_refresh_error: fund?.lastRefreshError ?? null,
    coverage: Object.fromEntries(Object.entries(FUNDAMENTAL_FIELDS).map(([key, column]) => {
      const obs = fieldObservations(fund?.fieldMetadata)[column];
      const present = fund?.[column] != null;
      const date = obs?.retrieved_at ?? fund?.updatedAt.toISOString() ?? null;
      const stale = !obs || !date || Date.now() - new Date(date).getTime() > 86400000 || (!!fund?.lastRefreshError && obs?.retrieved_at !== fund.lastRefreshAt?.toISOString());
      return [key, { state: !fundamentalApplicable(key, asset.assetClass) ? "not_applicable" : !present ? (fund?.lastRefreshError ? "error" : "missing") : stale ? "stale" : "available", source: obs?.source ?? fund?.source ?? null, retrieved_at: date, observed_at: obs?.observed_at ?? null }];
    })),
  };
}
