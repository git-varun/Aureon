import { dailyBar, historyDays, type DailyHistoryRow } from "./history";
import { positivePrice, observationTime } from "./normalization";
import { marketFetch } from "./providerHttp";
import { ProviderError } from "../errors";
import type { NormalizedQuote } from "./types";

// Port of app/core/binance.py's WALLET_SUFFIXES — the two suffix strings
// crypto_futures Asset.symbol values are built from (e.g. "BTCUSDT-USDM",
// "BTCUSD_PERP-COINM").
const FAPI_URL = "https://fapi.binance.com";
const DAPI_URL = "https://dapi.binance.com";
const BASE_URL_BY_SUFFIX: Record<string, string> = { USDM: FAPI_URL, COINM: DAPI_URL };

const PROVIDER_NAME = "binance_price";

/** Port of _split_futures_symbol. "BTCUSDT-USDM" -> ("BTCUSDT", fapi base);
 * "BTCUSD_PERP-COINM" -> ("BTCUSD_PERP", dapi base). */
function splitFuturesSymbol(symbol: string): [string, string] {
  for (const [suffix, baseUrl] of Object.entries(BASE_URL_BY_SUFFIX)) {
    if (symbol.endsWith(`-${suffix}`)) return [symbol.slice(0, -(suffix.length + 1)), baseUrl];
  }
  throw new Error(`Not a recognized Binance futures symbol: ${symbol}`);
}

/** Public futures quote reader; only explicit -USDM / -COINM instrument identities. */
export async function getQuote(symbol: string): Promise<NormalizedQuote> {
  const [contract, baseUrl] = splitFuturesSymbol(symbol);
  const path = baseUrl === FAPI_URL ? "/fapi/v1/ticker/price" : "/dapi/v1/ticker/price";
  try {
    const url = new URL(`${baseUrl}${path}`);
    url.searchParams.set("symbol", contract);
    const res = await marketFetch("binance_price", url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as Record<string, unknown> | Array<Record<string, unknown>>;
    const row = Array.isArray(data) ? data[0] : data;
    const price = row?.price;
    if (price == null) throw new ProviderError(`No price returned by Binance for symbol ${contract}`);
    return {
      symbol,
      provider: PROVIDER_NAME,
      timestamp: observationTime(row.time, "milliseconds"),
      retrievedAt: new Date(),
      priceKind: "trade",
      price: positivePrice(price),
      volume: null,
      // USDM settlement varies by contract; keep unresolved rather than claiming a fiat unit.
      currency: baseUrl === FAPI_URL ? null : "USD",
    };
  } catch (e) {
    if (e instanceof ProviderError) throw e;
    throw new ProviderError(`Binance futures get_quote failed for ${symbol}: ${(e as Error).message}`);
  }
}

export async function healthCheck(): Promise<boolean> {
  try {
    const res = await marketFetch("binance_price", `${FAPI_URL}/fapi/v1/ping`, { signal: AbortSignal.timeout(5_000) });
    return res.status === 200;
  } catch {
    return false;
  }
}

/** Public futures daily klines; never route a spot ticker to a futures contract. */
export async function getPriceHistory(symbol:string,period="1y",interval="1d"):Promise<DailyHistoryRow[]> {
  if (interval !== "1d") throw new ProviderError("Binance history supports daily bars only");
  const [contract,base] = splitFuturesSymbol(symbol);
  const prefix = base === FAPI_URL ? "/fapi/v1" : "/dapi/v1";
  const end = Date.now();
  let start = end - historyDays(period) * 86400_000;
  const rows = new Map<number,DailyHistoryRow>();
  // COIN-M limits each requested span; 180 days also keeps response weight bounded.
  while (start < end) {
    const stop = Math.min(end,start + 180 * 86400_000 - 1);
    const url = new URL(`${base}${prefix}/klines`);
    for (const [key,value] of Object.entries({symbol:contract,interval:"1d",startTime:start,endTime:stop,limit:200})) url.searchParams.set(key,String(value));
    const response = await marketFetch("binance_price",url,{signal:AbortSignal.timeout(5000)});
    if (!response.ok) throw new ProviderError(`Binance history HTTP ${response.status}`);
    const data:unknown = await response.json();
    if (!Array.isArray(data)) throw new ProviderError("Binance returned no kline list");
    for (const raw of data) {
      if (!Array.isArray(raw) || Number(raw[6]) >= end) continue;
      // COIN-M volume column 5 is contracts, not asset units; use base-asset volume (7).
      const row = dailyBar(raw[0],raw[4],raw[base === DAPI_URL ? 7 : 5],raw[1],raw[2],raw[3]);
      if (row) rows.set(row.timestamp.getTime(),row);
    }
    start = stop + 1;
  }
  return [...rows.values()].sort((a,b) => a.timestamp.getTime()-b.timestamp.getTime());
}
