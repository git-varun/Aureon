import { ProviderError } from "../lib/errors";
import { refreshAssetFundamentals } from "../lib/marketProviders/fundamentals";
import { listEquityAssetsWithQuotes } from "../lib/jobs/ingestionRepo";
import { wrapJobExecution, skipIfDisabled } from "../lib/jobs/wrapJobExecution";
import { logger } from "../lib/logger";

/** Scheduled and on-demand refresh share the same field mapping, fallback,
 * partial-update and provenance rules. One unavailable asset does not abort
 * successful refreshes; total provider failure fails the job explicitly. */
async function refreshFundamentals(): Promise<void> {
  const assets = await listEquityAssetsWithQuotes();
  if (assets.length === 0) {
    logger.warn({ job: "refresh_fundamentals" }, "no quoted equities found");
    return;
  }

  const failed: string[] = [];
  for (const { id, symbol } of assets) {
    try {
      await refreshAssetFundamentals(symbol, id, "equity");
    } catch (e) {
      logger.warn({ job: "refresh_fundamentals", symbol, err: e }, "failed for symbol");
      failed.push(symbol);
    }
  }

  if (failed.length === assets.length) {
    throw new ProviderError(`refresh_fundamentals_task: all ${assets.length} symbol(s) had total provider failure this cycle`);
  }
}

/** Port of refresh_fundamentals_task (the @_skip_if_disabled / @shared_task
 * decorator pair). Beat-scheduled in Python (crontab(hour=6, minute=0) UTC)
 * — cut over to a real BullMQ repeatable schedule, see scripts/startWorker.ts
 * and queue.ts's SCHEDULED_JOB_HANDLERS. */
export async function refreshFundamentalsTask(logId: number | null = null): Promise<void> {
  if (await skipIfDisabled("refresh_fundamentals", logId)) return;
  await wrapJobExecution("refresh_fundamentals", logId, refreshFundamentals);
}
