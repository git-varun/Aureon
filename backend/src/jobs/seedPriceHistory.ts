import { v5 as uuidv5 } from "uuid";
import { fetchDailyHistory } from "../lib/market/backfillHistory";
import { resolveQuoteProvider, skipQuoteIngestion } from "../lib/marketProviders/routing";
import { listAssetsForEnrichment, bulkInsertPriceHistory, type PriceHistoryRow } from "../lib/jobs/ingestionRepo";
import { wrapJobExecution, skipIfDisabled } from "../lib/jobs/wrapJobExecution";
import { logger } from "../lib/logger";

const UUID_NAMESPACE_DNS = "6ba7b810-9dad-11d1-80b4-00c04fd430c8";

/** Port of MarketSeedService.seed_price_history. Routed through the same
 * yahoo/nse_direct adapters get_quote uses (not a bare provider-less call)
 * so a broken provider fails this job loudly rather than silently seeding
 * nothing. */
async function seedPriceHistory(): Promise<{ totalRows: number }> {
  const assets = await listAssetsForEnrichment();
  if (assets.length === 0) {
    logger.warn({ job: "seed_price_history" }, "no assets found — nothing held or watchlisted yet");
    return { totalRows: 0 };
  }

  let totalRows = 0;
  for (const asset of assets) {
    if (skipQuoteIngestion(asset.symbol, asset.assetClass)) continue;
    try {
      const histRows = await fetchDailyHistory(asset.symbol,resolveQuoteProvider(asset.symbol,asset.assetClass));
      if (histRows.length === 0) {
        logger.warn({ job: "seed_price_history", symbol: asset.symbol }, "no history for symbol");
        continue;
      }

      const rows: PriceHistoryRow[] = histRows.map((r) => ({
        id: uuidv5(`${asset.symbol}-${r.timestamp.toISOString().slice(0, 10)}`, UUID_NAMESPACE_DNS),
        assetId: asset.id,
        symbol: asset.symbol,
        price: r.close,
        volume: r.volume,
        timestamp: r.timestamp,
      }));

      await bulkInsertPriceHistory(rows);
      totalRows += rows.length;
      logger.info({ job: "seed_price_history", symbol: asset.symbol, rows: rows.length }, "rows inserted");
    } catch (e) {
      logger.warn({ job: "seed_price_history", symbol: asset.symbol, err: e }, "failed for symbol");
    }
  }

  logger.info({ job: "seed_price_history", totalRows }, "completed");
  return { totalRows };
}

/** Port of seed_price_history_task (the @_skip_if_disabled / @shared_task
 * decorator pair). Manual/one-time-backfill entrypoint only this phase — no
 * BullMQ repeatable schedule is registered anywhere. */
export async function seedPriceHistoryTask(logId: number | null = null): Promise<void> {
  if (await skipIfDisabled("seed_price_history", logId)) return;
  await wrapJobExecution("seed_price_history", logId, seedPriceHistory);
}
