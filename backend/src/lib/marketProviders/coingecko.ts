import { dailyBar, historyDays, type DailyHistoryRow } from "./history";
import { RequestCache } from "./requestCache";
import { positivePrice, nonnegativeVolume, observationTime } from "./normalization";
import { marketFetch } from "./providerHttp";
import {logger} from "../logger";
import {ProviderError} from "../errors";
import {
    cacheCryptoContext, cacheCoinGeckoMarkets, getCachedCoinGeckoMarket,
    getCachedCryptoContext,
    isProviderCoolingDown,
    setProviderCooldown,
    tryConsumeProviderBudget,
    tryConsumeMonthlyBudget
} from "./redisRateLimit";
import type {NormalizedQuote} from "./types";

const BASE_URL = "https://api.coingecko.com/api/v3";

// No key required — but the free/anonymous tier is far tighter than commonly
// assumed: live-tested unguarded bursts both drew a real 429 on the 3rd call
// in a fresh 60s window (2 calls succeeded each time) — 2/minute is what's
// actually supported right now; raising it is not justified by live testing,
// only lowering it is.
const BUDGET_LIMIT = 2;
const BUDGET_WINDOW_SECONDS = 60;

// CoinGecko's real cooldown after a 429 is relative to the moment it was
// drawn (its own Retry-After header), not aligned to the fixed wall-clock
// budget window. Fallback used only if a 429 response omits Retry-After.
const DEFAULT_RETRY_AFTER_SECONDS = 60;

// CoinGecko ticker symbols are NOT unique (18k+ listed coins — e.g. "BTC"
// matches "batcat" before "bitcoin") — a derived/lowercased lookup would
// silently resolve to the wrong coin. Curated map for coins Aureon
// realistically holds via Binance spot/earn, not an exhaustive list.
// MATIC and POL are both listed separately post-2024 migration with
// different live prices — kept as distinct entries deliberately.
export const SYMBOL_TO_COINGECKO_ID: Record<string, string> = {
  BTC: "bitcoin", ETH: "ethereum", SOL: "solana", BNB: "binancecoin",
  XRP: "ripple", ADA: "cardano", DOGE: "dogecoin", DOT: "polkadot",
  LTC: "litecoin", LINK: "chainlink", MATIC: "matic-network",
  POL: "polygon-ecosystem-token", AVAX: "avalanche-2", TRX: "tron",
  CRV: "curve-dao-token", ATOM: "cosmos", UNI: "uniswap", BCH: "bitcoin-cash",
  ETC: "ethereum-classic", XLM: "stellar", FIL: "filecoin",
  NEAR: "near", APT: "aptos", ARB: "arbitrum", OP: "optimism",
  SUI: "sui", TON: "the-open-network", SHIB: "shiba-inu",
  PEPE: "pepe", USDT: "tether", USDC: "usd-coin", BUSD: "binance-usd",
  DAI: "dai", FDUSD: "first-digital-usd", ZEC: "zcash",
  // Added for held Binance positions that were falling through to
  // cost_basis (avgBuyPrice 0 for these) with no curated id at all —
  // confirmed live against CoinGecko's /search and /coins/{id} endpoints.
  AAVE: "aave", ROSE: "oasis-network", RENDER: "render-token",
  BNSOL: "binance-staked-sol", S: "sonic-3", SKY: "sky", SXT: "space-and-time",
};

/** Port of _coin_id. Tracked-universe coins outside the curated 33 are
 * stored with the symbol already being their real CoinGecko id (e.g.
 * "shiba-inu-USD") rather than a guessed ticker — ids are lowercase/
 * kebab-case by construction and globally unique, unlike tickers. */
function coinId(providerName: string, symbol: string): string {
  const raw = symbol.endsWith("-USD") ? symbol.slice(0, -4) : symbol;
  const curated = SYMBOL_TO_COINGECKO_ID[raw.toUpperCase()];
  if (curated) return curated;
  if (raw === raw.toLowerCase()) return raw;
  throw new ProviderError(`${providerName}: no curated CoinGecko id mapping for symbol ${symbol}`);
}

const PROVIDER_NAME = "coingecko";

async function checkBudget(): Promise<void> {
  const demoKey = process.env.COINGECKO_DEMO_API_KEY?.trim();
  if (await isProviderCoolingDown(PROVIDER_NAME)) {
    throw new ProviderError(`${PROVIDER_NAME}: cooling down after a real 429, skipping rather than draw another`);
  }
  if (demoKey && !(await tryConsumeMonthlyBudget("coingecko_demo",10000))) throw new ProviderError("CoinGecko Demo monthly allowance exhausted");
  if (!(await tryConsumeProviderBudget(demoKey ? "coingecko_demo" : PROVIDER_NAME, demoKey ? 100 : BUDGET_LIMIT, BUDGET_WINDOW_SECONDS))) {
    throw new ProviderError(
      `${PROVIDER_NAME}: local call budget (${BUDGET_LIMIT}/${BUDGET_WINDOW_SECONDS}s) exhausted for this window, skipping rather than draw a real 429`,
    );
  }
}

/** Port of _get — parses a real 429's Retry-After header into a cooldown. */
async function get(path: string, params: Record<string, string | number>): Promise<Response> {
  const url = new URL(`${BASE_URL}${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
  const demoKey = process.env.COINGECKO_DEMO_API_KEY?.trim();
  const res = await marketFetch("coingecko", url, { headers: demoKey ? {"x-cg-demo-api-key":demoKey} : undefined, signal: AbortSignal.timeout(8000) });
  if (res.status === 429) {
    const retryAfter = res.headers.get("Retry-After");
    const seconds = retryAfter && !Number.isNaN(Number(retryAfter)) ? Number(retryAfter) : DEFAULT_RETRY_AFTER_SECONDS;
    await setProviderCooldown(PROVIDER_NAME, seconds);
    throw new ProviderError(`${PROVIDER_NAME}: 429 rate limited, cooling down for ${seconds}s`);
  }
  if (!res.ok) throw new ProviderError(`${PROVIDER_NAME}: HTTP ${res.status}`);
  return res;
}


type MarketCoin = Record<string, unknown> & { id: string; current_price?: number; total_volume?: number; last_updated?: string };
const marketRequests = new RequestCache<MarketCoin[]>(60_000);
async function marketCoins(ids: string[]): Promise<MarketCoin[]> {
  const key = [...new Set(ids)].sort().join(",");
  return marketRequests.get(key, async () => {
    await checkBudget();
    const response = await get("/coins/markets", {vs_currency:"usd", ids:key, per_page:ids.length, page:1});
    const rows: unknown = await response.json();
    if (!Array.isArray(rows)) throw new ProviderError("CoinGecko returned no market list");
    return rows as MarketCoin[];
  });
}
export async function getQuote(symbol: string): Promise<NormalizedQuote> {
  const id = coinId(PROVIDER_NAME, symbol);
  try {
    const cached=await getCachedCoinGeckoMarket(id);
    const data = cached?[cached as MarketCoin]:await marketCoins([id]);
    if (!data.length) throw new ProviderError(`No price returned by CoinGecko for symbol ${symbol}`);
    const coin = data[0];
    if (!coin.current_price) throw new ProviderError(`No price returned by CoinGecko for symbol ${symbol}`);
    return {
      symbol,
      provider: PROVIDER_NAME,
      timestamp: observationTime(coin.last_updated, "iso"),
      retrievedAt: new Date(),
      priceKind: "quote",
      price: positivePrice(coin.current_price),
      volume: nonnegativeVolume(coin.total_volume),
      currency: "USD",
    };
  } catch (e) {
    if (e instanceof ProviderError) throw e;
    throw new ProviderError(`CoinGecko get_quote failed for ${symbol}: ${(e as Error).message}`);
  }
}

export async function getFundamentals(symbol: string): Promise<Record<string, unknown>> {
  const id = coinId(PROVIDER_NAME, symbol);
  try {
    const data = await marketCoins([id]);
    if (!data.length) throw new ProviderError(`No fundamentals returned by CoinGecko for symbol ${symbol}`);
    const coin = data[0];
    return {
      field_observed_at: Object.fromEntries(["market_cap","circulating_supply","total_supply","max_supply"].map(field => [field,coin.last_updated ?? null])),
      market_cap: coin.market_cap ?? null,
      circulating_supply: coin.circulating_supply ?? null,
      total_supply: coin.total_supply ?? null,
      max_supply: coin.max_supply ?? null,
      ath: coin.ath ?? null,
      atl: coin.atl ?? null,
    };
  } catch (e) {
    if (e instanceof ProviderError) throw e;
    throw new ProviderError(`CoinGecko get_fundamentals failed for ${symbol}: ${(e as Error).message}`);
  }
}

// /coins/markets accepts a comma-separated `ids` list in one call — used by
// getQuotesByIds to refresh many tracked coins per budget-guarded call
// instead of one call per coin. Kept well under CoinGecko's practical
// per-call id-list ceiling (URL-length driven, not officially documented).
const BULK_IDS_PER_CALL = 200;

/** Port of get_quotes_by_ids — bulk quote refresh for many CoinGecko ids,
 * spending one budget-guarded call per BULK_IDS_PER_CALL ids instead of one
 * call per coin (the per-symbol path shared a single 2-calls/60s local
 * budget across the whole batch, so only ~2 of a ~100-coin tracked universe
 * ever won the budget race each cycle — see refresh_tracked_universe_task).
 * Returns {coin_id: {price, volume}} only for ids CoinGecko actually priced
 * this call — a missing id means "no quote this cycle", not a hard error for
 * the whole batch. */
export async function getQuotesByIds(coinIds: string[]): Promise<Record<string, { price: number; volume: number | null; timestamp: Date }>> {
  if (coinIds.length === 0) return {};
  const results: Record<string, { price: number; volume: number | null; timestamp: Date }> = {};
  for (let i = 0; i < coinIds.length; i += BULK_IDS_PER_CALL) {
    const batch = coinIds.slice(i, i + BULK_IDS_PER_CALL);
    try {
      const data = await marketCoins(batch);
      await cacheCoinGeckoMarkets(data);
      for (const coin of data) {
        if (typeof coin.current_price !== "number" || !Number.isFinite(coin.current_price) || coin.current_price <= 0) continue;
        try {
          results[coin.id] = {price:coin.current_price, volume:nonnegativeVolume(coin.total_volume), timestamp:observationTime(coin.last_updated,"iso")};
        } catch { /* An undated coin must not prevent other valid observations. */ }
      }
    } catch (e) {
      if (e instanceof ProviderError) throw e;
      throw new ProviderError(`CoinGecko get_quotes_by_ids failed: ${(e as Error).message}`);
    }
  }
  return results;
}

export interface TopMarketCapCoin {
  id: string;
  symbol: string;
  name: string | null;
  price: number | null;
  market_cap: number | null;
}

/** Port of CoinGeckoAdapter.get_top_market_cap_coins — live top-`limit`-by-
 * market-cap coins in one /coins/markets call (confirmed live: a single
 * page=1&per_page=100 call returns the full top 100, well within the
 * 2-calls/60s local budget), used by seed_tracked_universes so the crypto
 * universe is discovered from real live ranking rather than a 6th hardcoded
 * static list. */
export async function getTopMarketCapCoins(limit = 100): Promise<TopMarketCapCoin[]> {
  await checkBudget();
  try {
    const res = await get("/coins/markets", { vs_currency: "usd", order: "market_cap_desc", per_page: limit, page: 1 });
    const data = (await res.json()) as Array<{ id: string; symbol: string; name?: string; current_price?: number; market_cap?: number }>;
    return data.map((c) => ({
      id: c.id,
      symbol: c.symbol.toUpperCase(),
      name: c.name ?? null,
      price: c.current_price ?? null,
      market_cap: c.market_cap ?? null,
    }));
  } catch (e) {
    if (e instanceof ProviderError) throw e;
    throw new ProviderError(`CoinGecko get_top_market_cap_coins failed: ${(e as Error).message}`);
  }
}

export async function healthCheck(): Promise<boolean> {
  try {
    await checkBudget();
    const response = await get("/ping",{});
    const data = await response.json() as {gecko_says?:string};
    return typeof data.gecko_says === "string" && data.gecko_says.length > 0;
  } catch { return false; }
}

/** Point-in-time price via /coins/{id}/history — unlike getPriceHistory
 * (a rolling period/interval window), this returns the single close price
 * CoinGecko recorded for `date`. CoinGecko's date param is DD-MM-YYYY, not
 * ISO. */
export async function getHistoricalPrice(symbol: string, date: Date): Promise<number> {
  const id = coinId(PROVIDER_NAME, symbol);
  const dd = String(date.getUTCDate()).padStart(2, "0");
  const mm = String(date.getUTCMonth() + 1).padStart(2, "0");
  const yyyy = date.getUTCFullYear();
  await checkBudget();
  try {
    const res = await get(`/coins/${id}/history`, { date: `${dd}-${mm}-${yyyy}`, localization: "false" });
    const data = (await res.json()) as { market_data?: { current_price?: Record<string, number> } };
    const price = data.market_data?.current_price?.usd;
    if (!price) throw new ProviderError(`No historical price returned by CoinGecko for ${symbol} on ${dd}-${mm}-${yyyy}`);
    return price;
  } catch (e) {
    if (e instanceof ProviderError) throw e;
    throw new ProviderError(`CoinGecko get_historical_price failed for ${symbol}: ${(e as Error).message}`);
  }
}

export interface TrendingCoin {
    id: string;
    symbol: string;
    name: string | null;
    market_cap_rank: number | null;
    price_usd: number | null;
    price_change_pct_24h_usd: number | null;
    // Pre-formatted by CoinGecko (e.g. "$50,354,424") — /search/trending has
    // no raw numeric USD market cap field, only this string and a BTC-
    // denominated number; passed through as-is rather than re-parsed.
    market_cap_usd_formatted: string | null;
    thumb: string | null;
}

export interface CryptoContext {
    coverage?: {global:{stale:boolean;fetched_at:string|null;available:boolean};trending:{stale:boolean;fetched_at:string|null;available:boolean}};
    warnings?:string[];
    trending: TrendingCoin[];
    global: {
        active_cryptocurrencies: number | null;
        markets: number | null;
        total_market_cap_usd: number | null;
        total_volume_usd: number | null;
        market_cap_change_pct_24h_usd: number | null;
        btc_dominance_pct: number | null;
        eth_dominance_pct: number | null;
        updated_at: string | null;
    };
}

/** Coalesce page loads and preserve independently fetched sections. */
let contextRequest:Promise<CryptoContext>|null=null;
export function getCryptoContext():Promise<CryptoContext>{
    if(!contextRequest)contextRequest=fetchCryptoContext().finally(()=>{contextRequest=null;});
    return contextRequest;
}

async function fetchCryptoContext(): Promise<CryptoContext> {
    const warnings:string[]=[];
    async function section(name:'global'|'trending',path:string){
        const cached=await getCachedCryptoContext(name);
        if(cached)return {data:cached,stale:false};
        try{
            await checkBudget();
            const response=await get(path,{});
            const data=await response.json() as Record<string,unknown>;
            if(name==='global'&&(!data.data||typeof data.data!=='object'))throw new ProviderError('CoinGecko global response has no data');
            if(name==='trending'&&!Array.isArray(data.coins))throw new ProviderError('CoinGecko trending response has no coin list');
            await cacheCryptoContext(data,name);
            return {data:{...data,fetched_at:new Date().toISOString()},stale:false};
        }catch(error){
            const last=await getCachedCryptoContext(name,true);
            warnings.push(`${name==='global'?'Global metrics':'Trending coins'} could not refresh. ${last?'Showing the last available observation.':'Retry after the provider call limit resets.'}`);
            logger.warn({event:'crypto.context_section_failed',section:name,last_available:!!last,err:error},'Crypto context section unavailable');
            return {data:last,stale:!!last};
        }
    }
    // Global context is useful even when trending cannot consume a second slot.
    const globalPart=await section('global','/global');
    const trendingPart=await section('trending','/search/trending');
    if(!globalPart.data&&!trendingPart.data)throw new ProviderError('Crypto context is temporarily unavailable from CoinGecko. The shared call limit may be in use; retry shortly.');
    const trendingData=(trendingPart.data||{coins:[]}) as {
        coins?: Array<{
            item: {
                id: string; symbol: string; name?: string; market_cap_rank?: number | null; thumb?: string;
                data?: { price?: number; price_change_percentage_24h?: Record<string, number>; market_cap?: string };
            };
        }>;
    };
    const trending: TrendingCoin[] = (trendingData.coins ?? []).filter(c=>c?.item && typeof c.item.id==='string').map((c) => ({
        id: c.item.id,
        symbol: c.item.symbol?.toUpperCase() ?? c.item.id,
        name: c.item.name ?? null,
        market_cap_rank: c.item.market_cap_rank ?? null,
        price_usd: c.item.data?.price ?? null,
        price_change_pct_24h_usd: c.item.data?.price_change_percentage_24h?.usd ?? null,
        market_cap_usd_formatted: c.item.data?.market_cap ?? null,
        thumb: c.item.thumb ?? null,
    }));

    const globalData=(globalPart.data||{}) as {data?:{active_cryptocurrencies?:number;markets?:number;total_market_cap?:Record<string,number>;total_volume?:Record<string,number>;market_cap_change_percentage_24h_usd?:number;market_cap_percentage?:Record<string,number>;updated_at?:number}};
    const g = globalData.data;
    const result: CryptoContext = {
        trending,
        warnings,
        coverage:{global:{stale:globalPart.stale,available:!!globalPart.data,fetched_at:globalPart.data?.fetched_at as string || null},trending:{stale:trendingPart.stale,available:!!trendingPart.data,fetched_at:trendingPart.data?.fetched_at as string || null}},
        global: {
            active_cryptocurrencies: g?.active_cryptocurrencies ?? null,
            markets: g?.markets ?? null,
            total_market_cap_usd: g?.total_market_cap?.usd ?? null,
            total_volume_usd: g?.total_volume?.usd ?? null,
            market_cap_change_pct_24h_usd: g?.market_cap_change_percentage_24h_usd ?? null,
            btc_dominance_pct: g?.market_cap_percentage?.btc ?? null,
            eth_dominance_pct: g?.market_cap_percentage?.eth ?? null,
            updated_at: g?.updated_at ? new Date(g.updated_at * 1000).toISOString() : null,
        },
    };

    logger.info({event:"crypto.context_loaded",global_available:!!globalPart.data,trending_available:!!trendingPart.data,partial:warnings.length>0},"Crypto context loaded");
    return result;
}

export const coingeckoProvider = {
  getQuote,
  getFundamentals,
  getQuotesByIds,
  getTopMarketCapCoins,
  healthCheck,
  getHistoricalPrice,
    getCryptoContext,
};

/** Genuine daily observations, not synthetic OHLC. Non-curated IDs are supported. */
export async function getPriceHistory(symbol:string,period="1y",interval="1d"):Promise<DailyHistoryRow[]> {
  if (interval !== "1d") throw new ProviderError("CoinGecko history supports daily observations only");
  const days = historyDays(period);
  await checkBudget();
  const response = await get(`/coins/${encodeURIComponent(coinId(PROVIDER_NAME,symbol))}/market_chart`,{vs_currency:"usd",days,interval:"daily"});
  const data = await response.json() as {prices?:unknown[][];total_volumes?:unknown[][]};
  if (!Array.isArray(data.prices)) throw new ProviderError("CoinGecko returned no historical prices");
  const volumes = new Map((data.total_volumes ?? []).map(row => [Number(row[0]),row[1]]));
  const today = new Date().setUTCHours(0,0,0,0);
  const rows = new Map<number,DailyHistoryRow>();
  for (const raw of data.prices) {
    // Do not treat today's rolling current-price point as a completed daily close.
    if (Number(raw[0]) >= today) continue;
    const row = dailyBar(raw[0],raw[1],volumes.get(Number(raw[0])));
    if (row) rows.set(row.timestamp.getTime(),row);
  }
  return [...rows.values()].sort((a,b) => a.timestamp.getTime()-b.timestamp.getTime());
}
