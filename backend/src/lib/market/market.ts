import {ensureRegionalCatalog} from "./regionalCatalog";
import {SEED_UNIVERSES} from "./seedUniverses";
import {getUSMovers} from "../marketProviders/usMovers";
import { getCatalogPage } from "./catalog";
import { prisma } from "../../prisma";
import { NotFoundError } from "../errors";
import { computeDayPct } from "../marketProviders/sectors";
import { getCachedAssetSnapshot, getCachedAssetFeatures } from "../marketProviders/redisRateLimit";
import { inferExchangeRegion } from "../currency";
import { classify } from "./classify";
import { SYMBOL_SECTOR_MAP, INDEX_META } from "./constants";
import { ingestQuote } from "../../jobs/ingestQuote";
import { backfillHistory } from "./backfillHistory";
import { ensureTrackedAsset } from "../jobs/ingestionRepo";
import { resolveQuoteProvider } from "../marketProviders/routing";
import { adminBackfillAssets } from "../../jobs/adminMaintenance";

/** Port of MarketService.get_asset_snapshot. */
export async function getAssetSnapshot(assetId: string): Promise<Record<string, unknown>> {
  const cached = await getCachedAssetSnapshot(assetId);
  if (cached) return cached;

  const snapshot = await prisma.assetSnapshot.findUnique({ where: { assetId } });
  if (!snapshot) throw new NotFoundError("Asset snapshot not found");

  return {
    asset_id: snapshot.assetId,
    price: snapshot.price !== null ? Number(snapshot.price) : null,
    market_cap: snapshot.marketCap !== null ? Number(snapshot.marketCap) : null,
    pe_ratio: snapshot.peRatio !== null ? Number(snapshot.peRatio) : null,
    rsi: snapshot.rsi !== null ? Number(snapshot.rsi) : null,
    momentum_score: snapshot.momentumScore !== null ? Number(snapshot.momentumScore) : null,
    volatility_score: snapshot.volatilityScore !== null ? Number(snapshot.volatilityScore) : null,
    sentiment_score: snapshot.sentimentScore !== null ? Number(snapshot.sentimentScore) : null,
    payload: snapshot.payload,
    updated_at: snapshot.updatedAt.toISOString(),
  };
}

/** Port of MarketService.get_asset_features. */
export async function getAssetFeatures(assetId: string): Promise<Record<string, unknown>> {
  const cached = await getCachedAssetFeatures(assetId);
  if (cached) return cached;

  const features = await prisma.asset_features.findUnique({ where: { asset_id: assetId } });
  if (!features) throw new NotFoundError("Asset features not found");

  return {
    asset_id: features.asset_id,
    price: features.price !== null ? Number(features.price) : null,
    market_cap: features.market_cap !== null ? Number(features.market_cap) : null,
    momentum_score: features.momentum_score !== null ? Number(features.momentum_score) : null,
    volatility_score: features.volatility_score !== null ? Number(features.volatility_score) : null,
    sentiment_score: features.sentiment_score !== null ? Number(features.sentiment_score) : null,
    updated_at: features.updated_at.toISOString(),
  };
}

export interface IndexOut {
  symbol?: string;
  sym: string;
  region: string;
  value: number;
  dayPct: number | null;
}

/** Port of MarketService.get_indices. */
export async function getIndices(): Promise<IndexOut[]> {
  const results: IndexOut[] = [];
  for (const { symbol, displayName, region } of INDEX_META) {
    const quote = await prisma.latestQuote.findUnique({ where: { symbol } });
    if (!quote) continue; // not yet ingested — skip rather than fabricate
    results.push({
      symbol,
      sym: displayName,
      region,
      value: Number(quote.price),
      dayPct: await computeDayPct(quote.assetId),
    });
  }
  return results;
}

export interface MoverOut {
  source?: string|null;
  as_of?: string;
  sym: string;
  name: string;
  price: number;
  dayPct: number | null;
  ex: string;
  region: string;
  class: string;
  sector: string;
}

/** Port of MarketService.get_movers. */
export async function getMovers(region = "ALL"): Promise<{ gainers: MoverOut[]; losers: MoverOut[]; coverage:{source:string;as_of:string|null;warning:string|null} }> {
  // Resolve the previous trading-day sample in one indexed lateral join.
  // Quote prices and timestamps come from the same snapshot; stale or
  // missing comparisons never become synthetic zero-percent movers.
  const rows = await prisma.$queryRaw<Array<{
    symbol: string; name: string; assetClass: string; metadata: unknown;
    price: unknown; previous: unknown; updatedAt: Date; provider: string | null;
  }>>`
    SELECT a.symbol, a.name, a.asset_class AS "assetClass", a.metadata,
           q.price, prior.price AS previous, q.updated_at AS "updatedAt", q.provider
    FROM market.assets a
    JOIN market.latest_quotes q ON q.asset_id = a.id
    JOIN LATERAL (
      SELECT h.price FROM market.price_history h
      WHERE h.asset_id = a.id AND h.timestamp < CASE
        WHEN a.asset_class IN ('crypto', 'stablecoin') THEN q.updated_at - interval '24 hours'
        ELSE date_trunc('day', q.updated_at) END
        AND h.price > 0 AND h.price <> 'NaN'::numeric
      ORDER BY h.timestamp DESC LIMIT 1
    ) prior ON true
    WHERE a.asset_class IN ('equity', 'etf', 'crypto', 'stablecoin')
      AND q.price > 0 AND q.price <> 'NaN'::numeric
      AND q.updated_at >= NOW() - interval '7 days'
  `;
  const scored = rows.flatMap(row => {
    const location = inferExchangeRegion(row.symbol);
    if (region !== "ALL" && location.region !== region) return [];
    const price = Number(row.price), previous = Number(row.previous);
    if (!Number.isFinite(price) || !Number.isFinite(previous) || previous <= 0) return [];
    const metadata = isPlainObject(row.metadata) ? row.metadata : {};
    return [{sym: row.symbol, name: row.name, price, dayPct: (price - previous) / previous,
      ex: typeof metadata.exchange === "string" ? metadata.exchange : location.exchange,
      region: location.region, class: classify(row.assetClass, row.symbol),
      sector: typeof metadata.sector === "string" ? metadata.sector : SYMBOL_SECTOR_MAP[row.symbol] ?? "General",
      as_of: row.updatedAt.toISOString(), source: row.provider,
    }];
  });
  const snapshot=region==="US"||region==="ALL"?await getUSMovers():null;
  const merged=new Map(scored.map(a=>[a.sym,a as MoverOut]));
  for(const row of snapshot?.rows||[])merged.set(row.sym,row);
  const ranked=[...merged.values()];
  return {
    gainers: ranked.filter(a => a.dayPct != null && a.dayPct > 0).sort((a,b)=>b.dayPct!-a.dayPct!).slice(0,5),
    losers: ranked.filter(a => a.dayPct != null && a.dayPct < 0).sort((a,b)=>a.dayPct!-b.dayPct!).slice(0,5),
    coverage:{source:snapshot?.rows.length?"Yahoo predefined US screening snapshots plus stored observations":"Stored observations with prior trading-day comparisons",as_of:ranked.map(a=>a.as_of||"").sort().at(-1)||null,warning:snapshot?.warning||null},
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export interface SearchResultOut {
  currency?: string;
  price_as_of?: string|null;
  quote_source?: string|null;
  mcap?: string|null;
  sym: string;
  name: string;
  price: number | null;
  dayPct: number | null;
  ex: string;
  region: string;
  class: string;
  sector: string;
}

/** Port of MarketService.search. */
export async function searchMarket(qRaw: string): Promise<SearchResultOut[]> {
  return (await getCatalogPage({search:qRaw,pageSize:25})).items;
}

/** Compatibility helper for service callers; HTTP uses the paginated envelope. */
export async function getUniverse(search = "", region = "ALL"): Promise<SearchResultOut[]> {
  return (await getCatalogPage({search,region})).items;
}

/** Port of POST /market/refresh's Celery dispatch (refresh_prices_task.delay()).
 * BullMQ has no single-batch "task id" the way Celery's AsyncResult does —
 * frontend's apiService.refreshMarket()/AdminPanel button never reads
 * task_id (fire-and-forget UI state only), so null here is not a
 * regression, just an honest reflection of what actually exists. */
export async function refreshMarket(logId?: number) {
  await ensureRegionalCatalog();
  const results: Array<{symbol: string; status: string; error?: string}> = [];
  const watchlisted = await prisma.watchlistSymbol.findMany({select:{symbol:true}});
  const tracked = await prisma.asset.findMany({where: {OR: [{isTracked: true}, {symbol:{in:watchlisted.map(w=>w.symbol)}}, {id: {in: (await prisma.position.findMany({select:{assetId:true}})).flatMap(p=>p.assetId?[p.assetId]:[])}}]}});
  const regional = [...SEED_UNIVERSES.europe_stoxx100.slice(0,4),...SEED_UNIVERSES.japan_topix100.slice(0,4),...SEED_UNIVERSES.hongkong_hsi.slice(0,4)].map(symbol=>({symbol,name:symbol,assetClass:"equity"}));
  const targets = new Map<string, {symbol: string; name: string; assetClass: string}>([...INDEX_META.map(i=>[i.symbol,{symbol:i.symbol,name:i.displayName,assetClass:'index'}] as const),...regional.map(a=>[a.symbol,a] as const),...tracked.map(a=>[a.symbol,a] as const)]);
  for (const asset of targets.values()) {
    try {
      const stored = await ensureTrackedAsset(asset.symbol,asset.name,asset.assetClass);
      const provider = asset.assetClass === 'index' ? 'yahoo' : resolveQuoteProvider(asset.symbol,asset.assetClass);
      if (!await ingestQuote(provider,asset.symbol)) throw new Error('All enabled quote providers failed');
      await backfillHistory(stored.id,asset.symbol,provider);
      results.push({symbol:asset.symbol,status:'updated'});
    } catch(e) {results.push({symbol:asset.symbol,status:'failed',error:e instanceof Error?e.message:'Refresh failed'});}
    if (logId) await prisma.jobLog.update({where:{id:logId},data:{resultSummary:{total:targets.size,processed:results.length,updated:results.filter(r=>r.status==='updated').length,failed:results.filter(r=>r.status==='failed').length}}});
  }
  return {status: results.every(r=>r.status==='updated')?'completed':'partial', results};
}

/** Port of MarketService's POST /market/symbols/{symbol}/backfill handler
 * (market.py:142, trigger_backfill). Python resolves the asset by
 * `symbol.upper().strip()`, 404s if not found, then fires
 * `admin_backfill_assets.delay([str(asset.id)])` without awaiting it. Task
 * 10 (2026-08-16 backend/ deletion cutover) ports the route itself —
 * `adminBackfillAssets` (backend/src/jobs/adminMaintenance.ts) already
 * existed as a ready-to-call runner but had no HTTP route until now. Same
 * `task_id: null` honesty as refreshMarket() above — the frontend
 * (AssetDetail.jsx's handleBackfill) never reads the response body. */
export async function triggerBackfill(symbol: string): Promise<{ status: string; symbol: string; task_id: null }> {
  const normalized = symbol.toUpperCase().trim();
  const asset = await prisma.asset.findUnique({ where: { symbol: normalized } });
  if (!asset) throw new NotFoundError("Asset not found");
  adminBackfillAssets([asset.id]);
  return { status: "queued", symbol, task_id: null };
}
