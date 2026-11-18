import { RequestCache } from "./requestCache";
import { dailyBar, historyDays, type DailyHistoryRow } from "./history";
import { finiteNumber, positivePrice, nonnegativeVolume, observationTime } from "./normalization";
import { marketFetch } from "./providerHttp";
import { ConfigurationError, ProviderError } from "../errors";
import { getDecryptedKey } from "../settings/providers";
import { tryConsumeProviderBudget } from "./redisRateLimit";
import type { NormalizedQuote } from "./types";

const BASE_URL = "https://api.twelvedata.com";
const PROVIDER_NAME = "twelvedata";

// Free tier: 8 API credits/minute — confirmed live (a 429 with "current
// limit being 8" after the 6th same-minute call), not taken from marketing
// copy. Non-US exchanges are Grow/Venture-plan-only on this tier too, so —
// same as Finnhub — this adapter has no real coverage outside US-listed
// symbols despite Twelve Data's docs suggesting otherwise.
const BUDGET_LIMIT = 8;
const BUDGET_WINDOW_SECONDS = 60;

// DB-stored key (provider_configs.encrypted_keys, set via the Settings UI)
// takes precedence; process.env is the fallback for .env-only deploys.
// getDecryptedKey returns null when no row/key exists, composing cleanly.
async function resolvedKey(): Promise<string | undefined> {
  return (await getDecryptedKey(PROVIDER_NAME, "api_key")) ?? process.env.TWELVE_DATA_API_KEY;
}

function rejectIndia(symbol: string): void {
  if (symbol.endsWith(".NS") || symbol.endsWith(".BO")) {
    throw new ProviderError(`${PROVIDER_NAME} is a global-equity provider — ${symbol} should use nse_direct/yahoo`);
  }
}

async function checkBudget(cost = 1): Promise<void> {
  const minute = Number(process.env.TWELVE_DATA_CREDITS_PER_MINUTE || BUDGET_LIMIT);
  const day = Number(process.env.TWELVE_DATA_CREDITS_PER_DAY || 800);
  if (!Number.isSafeInteger(minute) || minute < 1 || !Number.isSafeInteger(day) || day < 1) throw new ConfigurationError("Invalid Twelve Data credit limits");
  if (cost > minute || cost > day) throw new ProviderError("Twelve Data endpoint exceeds the configured plan credit allowance");
  if (!(await tryConsumeProviderBudget(PROVIDER_NAME, day, 86400, cost))) throw new ProviderError("twelvedata: daily call budget exhausted");
  if (!(await tryConsumeProviderBudget(PROVIDER_NAME, minute, BUDGET_WINDOW_SECONDS, cost))) {
    throw new ProviderError(
      `${PROVIDER_NAME}: local call budget (${BUDGET_LIMIT}/${BUDGET_WINDOW_SECONDS}s) exhausted for this window, skipping rather than draw a real 429`,
    );
  }
}

function raiseIfErrorPayload(data: Record<string, unknown>, symbol: string): void {
  if (data.status === "error" || data.code) {
    throw new ProviderError(`Twelve Data error for ${symbol}: ${data.message}`);
  }
}

export async function getQuote(symbol: string): Promise<NormalizedQuote> {
  rejectIndia(symbol);
  const apiKey = await resolvedKey();
  if (!apiKey) throw new ConfigurationError("Twelve Data API key is not configured");
  await checkBudget();
  try {
    const url = new URL(`${BASE_URL}/quote`);
    url.searchParams.set("symbol", symbol);
    url.searchParams.set("apikey", apiKey);
    const res = await marketFetch("twelvedata", url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as Record<string, unknown>;
    raiseIfErrorPayload(data, symbol);
    const price = positivePrice(data.close);
    if (!price) throw new ProviderError(`No price returned from Twelve Data for symbol ${symbol}`);
    return {
      symbol,
      provider: PROVIDER_NAME,
      timestamp: observationTime(data.last_quote_at ?? data.timestamp, "seconds"),
      retrievedAt: new Date(),
      timestampBasis: data.last_quote_at ? "provider_observation" : "interval_open",
      priceKind: "quote",
      price,
      volume: nonnegativeVolume(data.volume),
      currency: typeof data.currency === "string" ? data.currency : null,
    };
  } catch (e) {
    if (e instanceof ProviderError) throw e;
    throw new ProviderError(`Twelve Data get_quote failed for ${symbol}: ${(e as Error).message}`);
  }
}

const fundamentalsCache = new RequestCache<Record<string,unknown>>(86400_000);
export async function getFundamentals(symbol:string):Promise<Record<string,unknown>> {
  return fundamentalsCache.get(symbol,() => fetchFundamentals(symbol));
}
async function fetchFundamentals(symbol: string): Promise<Record<string, unknown>> {
  rejectIndia(symbol);
  const apiKey = await resolvedKey();
  if (!apiKey) throw new ConfigurationError("Twelve Data API key is not configured");
  // Official /statistics endpoint costs 50 credits, not one.
  await checkBudget(50);
  try {
    const url = new URL(`${BASE_URL}/statistics`);
    url.searchParams.set("symbol", symbol);
    url.searchParams.set("apikey", apiKey);
    const res = await marketFetch("twelvedata", url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as Record<string, unknown>;
    raiseIfErrorPayload(data, symbol);
    const statistics = (data.statistics as Record<string, unknown>) ?? {};
    const val = (statistics.valuations_metrics as Record<string, unknown>) ?? {};
    const meta = (data.meta as Record<string, unknown>) ?? {};
    return {
      retrieved_at: new Date().toISOString(),
      trailing_pe: finiteNumber(val.trailing_pe),
      forward_pe: finiteNumber(val.forward_pe),
      price_to_book: finiteNumber(val.price_to_book_mrq),
      market_cap: finiteNumber(val.market_capitalization),
      sector: meta.sector ?? null,
    };
  } catch (e) {
    if (e instanceof ProviderError) throw e;
    throw new ProviderError(`Twelve Data get_fundamentals failed for ${symbol}: ${(e as Error).message}`);
  }
}

export async function healthCheck(): Promise<boolean> {
  try { await getQuote("AAPL"); return true; } catch { return false; }
}

export async function getPriceHistory(symbol:string,period="1y",interval="1d"):Promise<DailyHistoryRow[]> {
  rejectIndia(symbol);
  if (interval !== "1d") throw new ProviderError("Twelve Data history supports daily bars only");
  const key = await resolvedKey();
  if (!key) throw new ConfigurationError("Twelve Data API key is not configured");
  const days = historyDays(period);
  await checkBudget();
  const url = new URL(`${BASE_URL}/time_series`);
  for (const [name,value] of Object.entries({symbol,interval:"1day",outputsize:String(days+1),timezone:"UTC",apikey:key})) url.searchParams.set(name,value);
  const response = await marketFetch(PROVIDER_NAME,url,{signal:AbortSignal.timeout(5000)});
  if (!response.ok) throw new ProviderError(`Twelve Data history HTTP ${response.status}`);
  const body = await response.json() as Record<string,unknown>;
  raiseIfErrorPayload(body,symbol);
  if (!Array.isArray(body.values)) throw new ProviderError("Twelve Data returned no daily bars");
  return body.values.map((row:Record<string,unknown>) => dailyBar(new Date(`${row.datetime}T00:00:00Z`).getTime(),row.close,row.volume,row.open,row.high,row.low))
    .filter((row):row is DailyHistoryRow => row !== null).sort((a,b) => a.timestamp.getTime()-b.timestamp.getTime());
}
