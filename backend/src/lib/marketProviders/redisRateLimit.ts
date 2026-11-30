import {epochCacheKey} from "../../prisma";
import Redis from "ioredis";
import {logger} from "../logger";

// Same Redis instance/keys as the Python backend's app/core/redis.py — the
// budget/cooldown counters are deliberately shared across both backends
// (that's what stops either one from drawing a real 429, not a per-backend
// concern) and market:quote:* is the same cache the Python read path checks.
const redis = new Redis(process.env.REDIS_URL!);
redis.on("error", (err) => logger.error({ err }, "redisRateLimit: redis connection error"));

export function getProviderBudgetKey(providerName: string, windowSeconds: number): string {
  const bucket = Math.floor(Date.now() / 1000 / windowSeconds);
  return `provider_budget:${providerName}:${windowSeconds}:${bucket}`;
}

/** Port of try_consume_provider_budget. Fixed-window (INCR+EXPIRE) counter —
 * good enough for "stay under X calls per window", not exact-to-the-second.
 * No error swallowing: a Redis outage surfaces as a thrown error, same as
 * any other provider-unavailable failure, rather than letting every call
 * through unmetered. */
export async function tryConsumeProviderBudget(
  providerName: string,
  limit: number,
  windowSeconds: number,
  cost = 1,
): Promise<boolean> {
  if (!Number.isSafeInteger(cost) || cost <= 0 || cost > limit) return false;
  const key = getProviderBudgetKey(providerName, windowSeconds);
  const count = cost === 1 ? await redis.incr(key) : await redis.incrby(key,cost);
  if (count === cost) {
    await redis.expire(key, windowSeconds);
  }
  return count <= limit;
}

export function getProviderCooldownKey(providerName: string): string {
  return `provider_cooldown:${providerName}`;
}

/** Port of set_provider_cooldown — explicit cooldown set from a real 429's
 * Retry-After header, honoring the provider's actual relative cooldown
 * (unlike tryConsumeProviderBudget's fixed wall-clock window). */
export async function setProviderCooldown(providerName: string, seconds: number): Promise<void> {
  await redis.set(getProviderCooldownKey(providerName), "1", "EX", Math.max(seconds, 1));
}

export async function isProviderCoolingDown(providerName: string): Promise<boolean> {
  const exists = await redis.exists(getProviderCooldownKey(providerName));
  return exists === 1;
}

export function getQuoteCacheKey(symbol: string): string {
  return epochCacheKey(`market:quote:${symbol.toUpperCase().trim()}`);
}

export async function invalidateQuoteCache(symbol: string): Promise<void> {
  try { await redis.del(getQuoteCacheKey(symbol)); }
  catch (err) { logger.warn({err, symbol}, "quote_cache_invalidation_failed"); }
}

/** Legacy 60s quote cache helper. Canonical saveQuote invalidates this key;
 * quote API reads use the database rather than trusting a separate cached price. */
export async function cacheQuote(symbol: string, quoteData: Record<string, unknown>): Promise<void> {
  try {
    await redis.setex(getQuoteCacheKey(symbol), 60, JSON.stringify(quoteData));
  } catch {
    // Matches Python's redis.RedisError swallow — caching is best-effort.
  }
}

export async function getCachedQuote(symbol: string): Promise<Record<string, unknown> | null> {
  try {
    const data = await redis.get(getQuoteCacheKey(symbol));
    if (data) {
      const result = JSON.parse(data);
      if (result && typeof result === "object" && !Array.isArray(result)) return result;
    }
  } catch {
    // Matches Python's redis.RedisError swallow.
  }
  return null;
}

const RESET_LOCK_KEY = "reset:in_progress";

/** Port of is_reset_in_progress — checked by wrapJobExecution at the top of
 * every ingestion job, guarding against a job writing rows mid data-reset.
 * Same Redis key as Python's core/redis.py, since this must be shared. */
export async function isResetInProgress(): Promise<boolean> {
  try {
    return (await redis.exists(RESET_LOCK_KEY)) === 1;
  } catch {
    // Matches Python's redis.RedisError swallow.
    return false;
  }
}

function getAssetSnapshotKey(assetId: string): string {
  return epochCacheKey(`market:snapshot:${assetId}`);
}

/** Port of get_cached_asset_snapshot. Nothing in this backend writes this
 * key yet (cache_asset_snapshot's writer, the feature/scoring pipeline,
 * isn't ported) — reads are always a cache miss today and fall through to
 * the DB, same net effect as Python when that pipeline hasn't run. */
export async function getCachedAssetSnapshot(assetId: string): Promise<Record<string, unknown> | null> {
  try {
    const data = await redis.get(getAssetSnapshotKey(assetId));
    if (data) {
      const result = JSON.parse(data);
      if (result && typeof result === "object" && !Array.isArray(result)) return result;
    }
  } catch {
    // Matches Python's redis.RedisError swallow.
  }
  return null;
}

function getAssetFeaturesKey(assetId: string): string {
  return epochCacheKey(`market:features:${assetId}`);
}

/** Port of get_cached_asset_features. Same not-yet-written-to caveat as
 * getCachedAssetSnapshot above. */
export async function getCachedAssetFeatures(assetId: string): Promise<Record<string, unknown> | null> {
  try {
    const data = await redis.get(getAssetFeaturesKey(assetId));
    if (data) {
      const result = JSON.parse(data);
      if (result && typeof result === "object" && !Array.isArray(result)) return result;
    }
  } catch {
    // Matches Python's redis.RedisError swallow.
  }
  return null;
}

const STATEMENT_CACHE_TTL_SECONDS = 86_400;

function getStatementCacheKey(symbol: string, statementType: string): string {
  return `av:statement:${statementType}:${symbol.toUpperCase().trim()}`;
}

export async function cacheStatement(symbol: string, statementType: string, data: Record<string, unknown>): Promise<void> {
  try {
    await redis.setex(getStatementCacheKey(symbol, statementType), STATEMENT_CACHE_TTL_SECONDS, JSON.stringify(data));
  } catch {
    // Best-effort, matches cacheQuote's swallow.
  }
}

export async function getCachedStatement(symbol: string, statementType: string): Promise<Record<string, unknown> | null> {
  try {
    const data = await redis.get(getStatementCacheKey(symbol, statementType));
    if (data) {
      const result = JSON.parse(data);
      if (result && typeof result === "object" && !Array.isArray(result)) return result;
    }
  } catch {
    // Best-effort, matches getCachedQuote's swallow.
  }
  return null;
}

// Market-wide (not per-symbol), shared across every viewer of the Markets
// page — without a cache, a handful of concurrent page loads alone would
// exhaust CoinGecko's 2-calls/60s budget for everyone.
// Versioned: a warm 5min entry from a prior response-shape must not get
// served to a frontend built against a newer shape — bump the suffix on
// any CryptoContext shape change rather than let a stale cast slip through.
const CRYPTO_CONTEXT_CACHE_KEY = "coingecko:crypto_context:v2";
const CRYPTO_CONTEXT_CACHE_TTL_SECONDS = 300;
export async function cacheCryptoContext(data: Record<string, unknown>, section = 'all'): Promise<void> {
    try {
        const value=JSON.stringify({...data,fetched_at:new Date().toISOString()});
        await redis.setex(`${CRYPTO_CONTEXT_CACHE_KEY}:${section}`,CRYPTO_CONTEXT_CACHE_TTL_SECONDS,value);
        await redis.setex(`${CRYPTO_CONTEXT_CACHE_KEY}:${section}:last`,86400,value);
    } catch { /* Cache writes are best-effort; provider data still reaches the caller. */ }
}
export async function getCachedCryptoContext(section = 'all', lastKnown = false): Promise<Record<string, unknown> | null> {
    try {
        const data=await redis.get(`${CRYPTO_CONTEXT_CACHE_KEY}:${section}${lastKnown?':last':''}`);
        if(data){const result=JSON.parse(data);if(result&&typeof result==='object'&&!Array.isArray(result))return result;}
    } catch { /* A cache outage must not prevent a provider request. */ }
    return null;
}

/** CoinGecko Demo has a calendar-month allowance in addition to its minute limit. */
export async function tryConsumeMonthlyBudget(providerName:string,limit:number):Promise<boolean> {
  const now=new Date();
  const key=`provider_monthly_budget:${providerName}:${now.toISOString().slice(0,7)}`;
  const count=await redis.incr(key);
  if(count===1)await redis.expire(key,Math.ceil((Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+1,1)-now.getTime())/1000)+60);
  return count<=limit;
}

/** Short-lived raw provider observations shared with quote workers. */
export async function cacheCoinGeckoMarkets(rows:Record<string,unknown>[]):Promise<void> {
 const pipeline=redis.pipeline();
 for(const row of rows)if(typeof row.id==="string")pipeline.setex(`provider:coingecko:coin:${row.id}`,60,JSON.stringify(row));
 await pipeline.exec();
}
export async function getCachedCoinGeckoMarket(id:string):Promise<Record<string,unknown>|null> {
 const raw=await redis.get(`provider:coingecko:coin:${id}`);
 return raw?JSON.parse(raw):null;
}
