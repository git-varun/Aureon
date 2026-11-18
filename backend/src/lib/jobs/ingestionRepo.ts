import { v4 as uuidv4, v5 as uuidv5 } from "uuid";
import {invalidatePortfolioCaches} from "../portfolioCache";
import {invalidateQuoteCache} from "../marketProviders/redisRateLimit";
import { prisma } from "../../prisma";
import { Prisma } from "../../generated/prisma";
import type { Provider, Asset } from "../../generated/prisma";
import type { NormalizedQuote } from "../marketProviders/types";

export interface PriceHistoryRow {
  id: string;
  assetId: string;
  symbol: string;
  price: number;
  volume: number | null;
  timestamp: Date;
}

type Tx = Prisma.TransactionClient;

const UUID_NAMESPACE_DNS = "6ba7b810-9dad-11d1-80b4-00c04fd430c8";

/** Port of IngestionRepository.get_or_create_provider. Provider.id is a
 * random uuid4 (UUIDMixin default) — unlike Asset's deterministic uuid5(symbol),
 * there's no natural key to derive it from. */
export async function getOrCreateProvider(tx: Tx, providerName: string): Promise<Provider> {
  const existing = await tx.provider.findUnique({ where: { name: providerName } });
  if (existing) return existing;
  const now = new Date();
  return tx.provider.create({
    data: { id: uuidv4(), name: providerName, isEnabled: true, createdAt: now, updatedAt: now },
  });
}

/** Port of IngestionRepository.track_usage. */
export async function trackUsage(tx: Tx, providerId: string, endpoint: string): Promise<void> {
  const now = new Date();
  await tx.providerUsage.create({
    data: {
      id: uuidv4(),
      providerId,
      endpoint,
      requestCount: 1,
      costEstimate: 0,
      recordedAt: now,
      createdAt: now,
      updatedAt: now,
    },
  });
}

/** Deletes provider_usage rows older than `retentionDays` (BUG-S). One row
 * is written per get_quote call (trackUsage, above) and nothing anywhere
 * reads the table, so it grew unbounded since creation — this is the only
 * reader/deleter. `recordedAt` is nullable in the schema but trackUsage
 * always sets it, so the `lt` filter covering only non-NULL rows is
 * deliberate, not an oversight. Returns the number of rows deleted. */
export async function pruneProviderUsage(retentionDays: number): Promise<number> {
  const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);
  const { count } = await prisma.providerUsage.deleteMany({ where: { recordedAt: { lt: cutoff } } });
  return count;
}

/** Port of IngestionRepository.mark_provider_healthy — deliberately its own
 * mini-transaction after save_quote's main commit, matching Python (a
 * failure here must not roll back the quote write that already succeeded). */
export async function markProviderHealthy(providerId: string): Promise<void> {
  await prisma.provider.update({
    where: { id: providerId },
    data: { lastSuccessAt: new Date(), healthStatus: "healthy" },
  });
}

/** Port of IngestionRepository.mark_provider_degraded. */
export async function markProviderDegraded(providerId: string): Promise<void> {
  await prisma.provider.update({ where: { id: providerId }, data: { healthStatus: "degraded" } });
}

/** Port of IngestionRepository.get_or_create_asset — narrower than
 * assets.ts's ensureAssetExists (market service's ensure_asset_exists port):
 * this one never touches asset_snapshot, matching Python's separate,
 * simpler ingestion-repository version used only by ingest_quote. */
export async function getOrCreateAsset(tx: Tx, symbol: string): Promise<Asset> {
  const existing = await tx.asset.findUnique({ where: { symbol } });
  if (existing) return existing;
  const now = new Date();
  return tx.asset.create({
    data: { id: uuidv5(symbol, UUID_NAMESPACE_DNS), symbol, name: symbol, assetClass: "equity", createdAt: now, updatedAt: now },
  });
}

/** Port of IngestionRepository.ensure_tracked_asset — creates the Asset if
 * missing (is_tracked=true from the start), or flips is_tracked true on an
 * already-existing one (e.g. already held/watchlisted). A plain
 * create-if-missing would silently skip real, currently-untracked rows.
 * Used by seed_tracked_universes' equity/crypto seeding. */
export async function ensureTrackedAsset(symbol: string, name: string, assetClass: string): Promise<Asset> {
  const existing = await prisma.asset.findUnique({ where: { symbol } });
  if (existing) {
    if (!existing.isTracked) {
      return prisma.asset.update({ where: { id: existing.id }, data: { isTracked: true } });
    }
    return existing;
  }
  const now = new Date();
  return prisma.asset.create({
    data: { id: uuidv5(symbol, UUID_NAMESPACE_DNS), symbol, name, assetClass, isTracked: true, createdAt: now, updatedAt: now },
  });
}

/** Port of IngestionRepository.upsert_quote. */
export async function upsertQuote(tx: Tx, quote: NormalizedQuote, assetId: string, repairLegacyTimestamp = false): Promise<boolean> {
  if (!Number.isFinite(quote.price) || quote.price <= 0 || !Number.isFinite(quote.timestamp.getTime())) throw new Error("Invalid market quote");
  const written = await tx.$executeRaw`
    INSERT INTO market.latest_quotes (symbol,asset_id,price,volume,provider,created_at,updated_at)
    VALUES (${quote.symbol},${assetId}::uuid,${quote.price},${quote.volume},${quote.provider},${quote.timestamp.toISOString()}::timestamp,${quote.timestamp.toISOString()}::timestamp)
    ON CONFLICT (symbol) DO UPDATE SET asset_id=EXCLUDED.asset_id,price=EXCLUDED.price,
      volume=EXCLUDED.volume,provider=EXCLUDED.provider,updated_at=EXCLUDED.updated_at
    WHERE RIGHT(market.latest_quotes.provider,7) = '_import'
       OR (${repairLegacyTimestamp} AND market.latest_quotes.provider = EXCLUDED.provider)
       OR market.latest_quotes.updated_at < EXCLUDED.updated_at
       OR (market.latest_quotes.updated_at = EXCLUDED.updated_at AND
         (market.latest_quotes.price IS DISTINCT FROM EXCLUDED.price OR market.latest_quotes.volume IS DISTINCT FROM EXCLUDED.volume OR market.latest_quotes.provider IS DISTINCT FROM EXCLUDED.provider))`;
  return written > 0;
}

/** Port of IngestionRepository.record_failure. */
export async function recordFailure(tx: Tx, providerName: string, symbol: string, error: string): Promise<void> {
  const now = new Date();
  await tx.failedIngestion.create({
    data: {
      id: uuidv4(),
      provider: providerName,
      payload: { symbol },
      error,
      attempts: 1,
      isExhausted: false,
      createdAt: now,
      updatedAt: now,
    },
  });
}

/** Port of IngestionRepository.record_price_history — deterministic id
 * (symbol + date), upserted so the same day can be corrected without creating
 * another deterministic daily row. */
export async function recordPriceHistory(tx: Tx, assetId: string, symbol: string, price: number, timestamp: Date, volume?: number | null): Promise<void> {
  const dateStr = timestamp.toISOString().slice(0, 10);
  const id = uuidv5(`${symbol}-${dateStr}`, UUID_NAMESPACE_DNS);
  await tx.priceHistory.upsert({where:{id}, create:{id,assetId,symbol,price,timestamp,volume}, update:{price,timestamp,...(volume !== undefined ? {volume} : {})}});
}

/** Port of QuoteIngestionService.save_quote — the shared write path used by
 * both ingestQuote (per-symbol) and the tracked-crypto bulk refresh, so the
 * two never diverge on what a "saved quote" looks like. Returns the asset id. */
export async function saveQuote(providerName: string, quote: NormalizedQuote): Promise<string> {
  const { assetId, providerId, accepted } = await prisma.$transaction(async (tx) => {
    const provider = await getOrCreateProvider(tx, providerName);
    await trackUsage(tx, provider.id, "get_quote");
    const asset = await getOrCreateAsset(tx, quote.symbol);
    // A one-time same-provider correction is needed for adapters that previously stored fetch time.
    // Once provenance exists, older observations cannot replace the canonical quote.
    const legacyTimestamp = ["finnhub","twelvedata","alphavantage","coingecko","binance_price","nse_direct"].includes(quote.provider)
      && !((asset.metadata as Record<string,unknown> | null)?.market_observation);
    const accepted = await upsertQuote(tx, quote, asset.id, legacyTimestamp);
    if (accepted) {
      if (!quote.provider.endsWith("_import") && !quote.symbol.startsWith("MANUAL-")) await recordPriceHistory(tx,asset.id,quote.symbol,quote.price,quote.timestamp,quote.volume);
      const payload = { ...((asset.metadata as Record<string, unknown>) ?? {}), ...(quote.currency ? {currency:quote.currency} : {}),
        market_observation: {provider:quote.provider, observed_at:quote.timestamp.toISOString(), retrieved_at:(quote.retrievedAt ?? new Date()).toISOString(), price_kind:quote.priceKind ?? "quote",timestamp_basis:quote.timestampBasis ?? "provider_observation"} };
      await tx.asset.update({ where: { id: asset.id }, data: { metadata: payload } });
    }
    return { assetId: asset.id, providerId: provider.id, accepted };
  });

  if (accepted) {
    await invalidateQuoteCache(quote.symbol);
    const portfolios = await prisma.position.findMany({where:{OR:[{assetId},{symbol:quote.symbol}]},select:{portfolioId:true},distinct:["portfolioId"]});
    await Promise.all(portfolios.map(p => invalidatePortfolioCaches(p.portfolioId)));
  }

  try {
    await markProviderHealthy(providerId);
  } catch {
    // Matches Python: a health-mark failure must not roll back the quote write.
  }

  return assetId;
}

/** Port of IngestionRepository.is_symbol_held — true if `symbol` is held in
 * at least one portfolio position, used to gate the features/signals/scores
 * evaluation chain so it only ever runs for assets actually owned, not
 * merely watchlisted. */
export async function isSymbolHeld(symbol: string): Promise<boolean> {
  const held = await prisma.position.findFirst({ where: { symbol }, select: { symbol: true } });
  return held !== null;
}

/** Port of IngestionRepository.list_tracked_symbols_for_refresh — (symbol,
 * asset_class) for is_tracked assets NOT already covered by
 * listSymbolsForQuoteIngestion's held/watchlisted hot path — kept disjoint
 * on purpose so a large tracked universe never adds load to the hourly
 * held/watchlisted refresh. */
export async function listTrackedSymbolsForRefresh(): Promise<Array<{ symbol: string; assetClass: string | null }>> {
  const [positions, watchlisted] = await Promise.all([
    prisma.position.findMany({ select: { symbol: true }, distinct: ["symbol"] }),
    prisma.watchlistSymbol.findMany({ select: { symbol: true }, distinct: ["symbol"] }),
  ]);
  const excluded = new Set([...positions.map((p) => p.symbol), ...watchlisted.map((w) => w.symbol)]);

  const assets = await prisma.asset.findMany({
    where: { isTracked: true },
    select: { symbol: true, assetClass: true },
    distinct: ["symbol"],
  });
  return assets.filter((a) => !excluded.has(a.symbol)).map((a) => ({ symbol: a.symbol, assetClass: a.assetClass }));
}

/** Port of IngestionRepository.list_mutual_fund_assets_with_quotes —
 * (asset_id, symbol) for every mutual_fund asset, used by the daily AMFI
 * NAV task. Not gated on an existing LatestQuote: mutual_fund Assets are
 * only ever created via a real holdings import. */
export async function listMutualFundAssetsWithQuotes(): Promise<Array<{ id: string; symbol: string }>> {
  const [assets,positions,watchlist]=await Promise.all([
    prisma.asset.findMany({where:{assetClass:"mutual_fund"},select:{id:true,symbol:true,metadata:true,isTracked:true}}),
    prisma.position.findMany({select:{symbol:true},distinct:["symbol"]}),
    prisma.watchlistSymbol.findMany({select:{symbol:true},distinct:["symbol"]}),
  ]);
  const active=new Set([...positions,...watchlist].map(a=>a.symbol));
  return assets.filter(a=>a.isTracked || active.has(a.symbol) || !["mfapi","amfi"].includes(String((a.metadata as Record<string,unknown>|null)?.catalog_source))).map(a=>({id:a.id,symbol:a.symbol}));
}

/** (asset_id, symbol, name, metadata) for every mutual_fund asset actually
 * held in at least one portfolio position — same held-ness definition as
 * isSymbolHeld (a Position row exists for that symbol, no quantity-sign
 * filtering). Used by backfillMutualFundNavHistory so a one-time backfill
 * never wastes mfapi.in calls on Asset rows nobody holds. */
export async function listHeldMutualFundAssets(): Promise<
  Array<{ id: string; symbol: string; name: string; metadata: Record<string, unknown> | null }>
> {
  const positions = await prisma.position.findMany({ select: { symbol: true }, distinct: ["symbol"] });
  const heldSymbols = positions.map((p) => p.symbol);
  if (heldSymbols.length === 0) return [];

  const assets = await prisma.asset.findMany({
    where: { assetClass: "mutual_fund", symbol: { in: heldSymbols } },
    select: { id: true, symbol: true, name: true, metadata: true },
  });
  return assets.map((a) => ({ id: a.id, symbol: a.symbol, name: a.name, metadata: (a.metadata as Record<string, unknown> | null) ?? null }));
}

/** Only enrich the active set; catalog discovery can add thousands of identities. */
export async function listAssetsForEnrichment(): Promise<Asset[]> {
  const [positions, watchlisted] = await Promise.all([
    prisma.position.findMany({select: {symbol: true}, distinct: ["symbol"]}),
    prisma.watchlistSymbol.findMany({select: {symbol: true}, distinct: ["symbol"]}),
  ]);
  return prisma.asset.findMany({where: {OR: [{isTracked: true}, {symbol: {in: [...positions, ...watchlisted].map(a => a.symbol)}}]}});
}

/** Port of IngestionRepository.list_equity_assets_with_quotes — (asset_id,
 * symbol) for every quoted equity, used by the daily fundamentals task.
 * Python does this as one INNER JOIN across LatestQuote/Asset/AssetSnapshot;
 * Prisma has no relation wired between LatestQuote and Asset (assetId is a
 * plain field, not a relation — see schema.prisma), so this fetches the
 * three sets separately and intersects in JS, same approach already used by
 * listTrackedSymbolsForRefresh above. */
export async function listEquityAssetsWithQuotes(): Promise<Array<{ id: string; symbol: string }>> {
  const equityAssets = await prisma.asset.findMany({
    where: { assetClass: "equity" },
    select: { id: true, symbol: true },
  });
  if (equityAssets.length === 0) return [];

  const assetIds = equityAssets.map((a) => a.id);
  const quoted = await prisma.latestQuote.findMany({ where: { assetId: { in: assetIds } }, select: { assetId: true } });
  const quotedIds = new Set(quoted.map((q) => q.assetId));
  return equityAssets.filter((a) => quotedIds.has(a.id));
}

/** Port of IngestionRepository.update_asset_sector — merges sector/industry
 * into Asset.metadata without clobbering other keys already there. Only
 * writes when at least one of the two is real (never writes a placeholder
 * key). */
export async function updateAssetSector(assetId: string, sector: string | null | undefined, industry: string | null | undefined): Promise<void> {
  if (sector == null && industry == null) return;
  const asset = await prisma.asset.findUnique({ where: { id: assetId } });
  if (!asset) return;
  const payload = { ...((asset.metadata as Record<string, unknown> | null) ?? {}) };
  if (sector != null) payload.sector = sector;
  if (industry != null) payload.industry = industry;
  await prisma.asset.update({ where: { id: assetId }, data: { metadata: payload as Prisma.InputJsonValue } });
}

/** Port of MarketRepository.bulk_insert_price_history. */
export async function bulkInsertPriceHistory(rows: PriceHistoryRow[]): Promise<void> {
  if (rows.length === 0) return;
  for (let i=0;i<rows.length;i+=100) await prisma.$transaction(rows.slice(i,i+100).map(row=>prisma.priceHistory.upsert({where:{id:row.id},create:row,update:{price:row.price,volume:row.volume,timestamp:row.timestamp}})));
}

/** Port of IngestionRepository.list_quoted_symbols — up to `limit` symbols
 * for fetchNewsTask to fetch this cycle, prioritized by staleness
 * (never-attempted symbols first, via a NULLS-FIRST ascending sort on
 * Asset.last_news_fetch_at). `crypto_quota` reserves that many slots for
 * asset_class == 'crypto' so it isn't starved by the larger equity pool. Raw
 * SQL: LatestQuote has no Prisma relation object to Asset (assetId is a bare
 * scalar FK), so a NULLS-FIRST order on the joined table isn't expressible
 * through the fluent query API.
 *
 * Held/watchlisted equity or crypto symbols get first claim on the budget
 * (fed by a separate query, before the crypto/other split below) whenever
 * they've gone stale past fetch_news's own 4-hourly cadence — otherwise they
 * only get a slot by winning the whole-universe staleness rotation, which
 * starved every held equity for weeks (sentiment_score never repopulates, so
 * scoreAndMaterialize can never produce a recommendation for what's actually
 * owned). Restricted to asset_class equity/crypto because those are the only
 * classes scoreAndMaterialize's requiredFactors gate actually needs
 * sentiment_score for — a held mutual_fund/stablecoin/crypto_futures/etc.
 * symbol would otherwise out-compete the equities this fix targets, being
 * typically even more stale, for a slot that can't produce a recommendation
 * either way. The 4-hour threshold, not "always first", caps how much of the
 * budget a held backlog can claim once it's caught up, so the general
 * rotation still moves. */
export async function listQuotedSymbols(limit: number, cryptoQuota = 4): Promise<string[]> {
  const heldSymbols = (
    await prisma.$queryRaw<Array<{ symbol: string }>>(Prisma.sql`
      SELECT lq.symbol
      FROM market.latest_quotes lq
      LEFT JOIN market.assets a ON a.id = lq.asset_id
      WHERE a.asset_class IN ('equity', 'crypto')
        AND (a.last_news_fetch_at IS NULL OR a.last_news_fetch_at < now() - interval '4 hours')
        AND (
          EXISTS (SELECT 1 FROM portfolio.positions p WHERE p.symbol = lq.symbol)
          OR EXISTS (SELECT 1 FROM watchlist.watchlist_symbols ws WHERE ws.symbol = lq.symbol)
        )
      ORDER BY a.last_news_fetch_at ASC NULLS FIRST
      LIMIT ${limit}
    `)
  ).map((r) => r.symbol);

  const remaining = limit - heldSymbols.length;
  const excludeHeld = heldSymbols.length > 0 ? Prisma.sql`AND lq.symbol NOT IN (${Prisma.join(heldSymbols)})` : Prisma.empty;

  const pick = async (classFilter: Prisma.Sql, n: number): Promise<string[]> => {
    if (n <= 0) return [];
    const rows = await prisma.$queryRaw<Array<{ symbol: string }>>(Prisma.sql`
      SELECT lq.symbol
      FROM market.latest_quotes lq
      LEFT JOIN market.assets a ON a.id = lq.asset_id
      WHERE ${classFilter} ${excludeHeld}
      ORDER BY a.last_news_fetch_at ASC NULLS FIRST
      LIMIT ${n}
    `);
    return rows.map((r) => r.symbol);
  };

  const cryptoSymbols = await pick(Prisma.sql`a.asset_class = 'crypto'`, Math.min(cryptoQuota, remaining));
  const otherSymbols = await pick(
    Prisma.sql`(a.asset_class != 'crypto' OR a.asset_class IS NULL)`,
    remaining - cryptoSymbols.length,
  );
  return [...heldSymbols, ...cryptoSymbols, ...otherSymbols];
}

/** Port of IngestionRepository.mark_news_fetch_attempted — stamped
 * regardless of fetch outcome (including zero articles found) so
 * listQuotedSymbols' staleness ordering treats "we tried and found nothing"
 * as attempted, not permanently "never fetched" (see 469b110 and 146ac79 for
 * the held-symbol rotation and NSE/BSE news-gap fixes this staleness
 * tracking exists to support). */
export async function markNewsFetchAttempted(symbol: string): Promise<void> {
  await prisma.asset.updateMany({ where: { symbol }, data: { lastNewsFetchAt: new Date() } });
}
