import { marketFetch } from "./marketProviders/providerHttp";
import { ProviderError } from "./errors";
import Redis from "ioredis";
import { logger } from "./logger";
import { prisma } from "../prisma";
import { v4 as uuidv4 } from "uuid";

// Own client, same pattern as portfolioCache.ts / queue.ts.
const redis = new Redis(process.env.REDIS_URL!);
redis.on("error", (err) => logger.error({ err }, "fx: redis connection error"));

// Only observed rates may value a portfolio. Last-known rates retain their source date.
const CURRENCIES = ["INR","USD","EUR","GBP","AED","JPY","HKD","CHF","SEK","DKK","NOK"];
type FxSource = "cached" | "live" | "stale" | "unavailable";
interface FxObservation { rates: Record<string,number>; observed_at: string; }
const FX_KEY = "fx:observed_rates:v2";
const MAX_STALE_MS = 7 * 86400_000;
let pending: Promise<FxObservation & {source:FxSource}> | undefined;

function validObservation(raw: unknown): FxObservation | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as FxObservation;
  const age = Date.now() - new Date(value.observed_at).getTime();
  if (!Number.isFinite(age) || age < -300_000 || age > MAX_STALE_MS || !value.rates || value.rates.INR !== 1) return null;
  const rates = Object.fromEntries(Object.entries(value.rates).filter(([,rate]) => typeof rate === "number" && Number.isFinite(rate) && rate > 0));
  return Object.keys(rates).length > 1 ? {...value,rates} : null;
}
async function readObservation(key: string): Promise<FxObservation | null> {
  try { const raw = await redis.get(key); return raw ? validObservation(JSON.parse(raw)) : null; }
  catch { return null; }
}
async function loadFxRates(): Promise<FxObservation & {source:FxSource}> {
  const cached = await readObservation(FX_KEY);
  if (cached) return {...cached,source:"cached"};
  try {
    const res = await marketFetch("exchange_rate", "https://open.er-api.com/v6/latest/INR", {signal:AbortSignal.timeout(5000)});
    if (!res.ok) throw new ProviderError(`FX provider HTTP ${res.status}`);
    const data = await res.json() as {result?:string; rates?:Record<string,number>;time_last_update_unix?:number};
    const rates: Record<string,number> = {INR:1};
    for (const currency of CURRENCIES) {
      const rate = data.rates?.[currency];
      if (currency !== "INR" && typeof rate === "number" && Number.isFinite(rate) && rate > 0) rates[currency] = 1 / rate;
    }
    const observed = data.time_last_update_unix ? new Date(data.time_last_update_unix * 1000).toISOString() : "";
    const value = data.result === "success" ? validObservation({rates,observed_at:observed}) : null;
    if (!value) throw new ProviderError("FX provider returned no dated rates");
    try {
      await Promise.all([redis.setex(FX_KEY,3600,JSON.stringify(value)),redis.setex(`${FX_KEY}:last`,7*86400,JSON.stringify(value))]);
    } catch { logger.warn({event:"fx.cache_write_failed"},"Could not cache observed FX rates"); }
    return {...value,source:"live"};
  } catch {
    const last = await readObservation(`${FX_KEY}:last`);
    logger.warn({event:"fx.live_failed",last_available:!!last},"Live FX unavailable");
    return last ? {...last,source:"stale"} : {rates:{INR:1},observed_at:"",source:"unavailable"};
  }
}
export async function getFxRatesWithSource(): Promise<FxObservation & {source:FxSource}> {
  if (!pending) pending = loadFxRates().finally(() => {pending=undefined;});
  return pending;
}
export async function getFxRates(): Promise<Record<string,number>> { return (await getFxRatesWithSource()).rates; }

export function convertWithFx(amount:number,currency:string,rates:Record<string,number>):number {
  if (amount === 0) return 0;
  const rate = currency === "INR" ? 1 : rates[currency];
  if (!Number.isFinite(rate) || rate <= 0) throw new ProviderError(`No observed FX rate available for ${currency}`);
  return amount * rate;
}
export async function toInr(amount:number,currency:string):Promise<number> {
  if (currency === "INR" || amount === 0) return amount;
  return convertWithFx(amount,currency,await getFxRates());
}
export async function getFxRatesForClient():Promise<{base:"INR";rates:Record<string,number>;source:FxSource;observed_at:string|null}> {
  const observation = await getFxRatesWithSource();
  return {base:"INR",rates:Object.fromEntries(Object.entries(observation.rates).map(([ccy,rate]) => [ccy,1/rate])),source:observation.source,observed_at:observation.observed_at || null};
}

/** Point-in-time INR rate for `currency` on `date` — unlike toInr (always
 * today's live/cached rate), this looks up what the rate actually was on a
 * specific past date, via Frankfurter (free, no key, ECB rates back to
 * 1999, includes INR). Persisted into fx_rate_history for reuse. Returns
 * null (never throws) if the date has no rate (e.g. before Frankfurter's
 * coverage starts, or a weekend/holiday with no ECB fixing) or the request
 * fails — callers must degrade explicitly, not assume a rate exists. */
export async function getHistoricalFxToInr(currency: string, date: Date): Promise<number | null> {
  if (currency === "INR") return 1.0;

  const dateOnly = date.toISOString().slice(0, 10);
  try {
    const existing = await prisma.fx_rate_history.findUnique({
      where: { currency_date: { currency, date: new Date(dateOnly) } },
    });
    if (existing) return Number(existing.rate_to_inr);

    const res = await marketFetch("frankfurter", `https://api.frankfurter.app/${dateOnly}?from=${currency}&to=INR`, {
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as { rates?: Record<string, number> };
    const rate = data.rates?.INR;
    if (!rate) throw new Error(`Frankfurter returned no INR rate for ${currency} on ${dateOnly}`);

    await prisma.fx_rate_history.create({
      data: { id: uuidv4(), currency, date: new Date(dateOnly), rate_to_inr: rate, created_at: new Date() },
    });
    return rate;
  } catch (e) {
    logger.warn({ operation: "get_historical_fx_to_inr", currency, date: dateOnly, err: e }, "historical_fx_lookup_failed");
    return null;
  }
}
