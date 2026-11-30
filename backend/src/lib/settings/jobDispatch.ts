import { randomUUID } from "node:crypto";
import { prisma, operationEpoch } from "../../prisma";
import { withDeadline } from "../asyncDeadline";
import { ConflictError, NotFoundError, ConfigurationError, ValidationError, ProviderError } from "../errors";
import { scheduledJobsQueue, bulkJobsQueue, bulkJobNames } from "../jobs/queues";
import { logger } from "../logger";
import { requestContext } from "../requestContext";

export const MANUAL_HANDLERS = {
  refresh_prices: "refreshPrices",
  refresh_mutual_fund_navs: "refreshMutualFundNavs",
  seed_price_history: "seedPriceHistory",
  refresh_tracked_universe: "refreshTrackedUniverse",
  sweep_stale_job_logs: "sweepStaleJobLogs",
  fetch_news: "fetchNews",
  sync_zerodha: "syncZerodha",
  sync_groww: "syncGroww",
  sync_binance: "syncBinance",
  daily_briefing: "dailyBriefing",
  weekly_briefing: "weeklyBriefing",
  monthly_briefing: "monthlyBriefing",
  refresh_fundamentals: "refreshFundamentals",
  validate_data_quality: "validateDataQuality",
  backfill_mutual_fund_nav_history: "backfillMutualFundNavHistory",
  generate_snapshot_history: "generateSnapshotHistory",
  seed_tracked_universes: "seedTrackedUniverses",
  discover_asset_catalog: "discoverAssetCatalog",
  refresh_market_data: "refreshMarketData",
  backfill_binance_spot: "backfillBinanceSpot",
} as const;

const REQUIRED_PROVIDERS: Record<string, string> = {
  sync_zerodha: "zerodha", sync_binance: "binance", sync_groww: "groww", backfill_binance_spot: "binance",
};

async function dispatch(jobName: string, portfolioId?: string): Promise<string> {
  const bulk = bulkJobNames.has(jobName);
  const epoch = await operationEpoch();
  const newTaskId = randomUUID();
  const originatingRequest = requestContext.getStore()?.requestId;
  const reservation = await prisma.$transaction(async tx => {
    // Serialize a short reservation, independent of how long the queue is offline or the job runs.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('manual_job_dispatch'), hashtext(${jobName}))`;
    const config = await tx.jobConfig.findUnique({where: {jobName}});
    if (!config) throw new NotFoundError(`Job ${jobName} not found`);
    if (!config.enabled) throw new ConflictError(`Job '${jobName}' is disabled — not dispatched`);
    if (!Object.hasOwn(MANUAL_HANDLERS, jobName)) {
      throw new ConfigurationError(`Job '${jobName}' has no dispatchable runner in the Node backend yet`);
    }
    if (jobName === "backfill_binance_spot" && !portfolioId) {
      throw new ConfigurationError(`Job '${jobName}' requires a portfolio_id — trigger it from its portfolio-scoped endpoint instead`);
    }

    const active = await tx.jobLog.findFirst({where: {jobName, status: {in: ["PENDING", "RUNNING"]}}, orderBy: {id: "desc"}});
    if (active) {
      if (jobName === "refresh_market_data" && active.taskId) {
        const meta = active.resultSummary;
        const context = meta && typeof meta === "object" && !Array.isArray(meta) ? meta : {};
        const original = typeof context.request_id === "string" ? context.request_id : undefined;
        return {kind: active.status === "RUNNING" ? "running" as const : "publish" as const,
          taskId: active.taskId, logId: active.id, requestId: original, bulk: context.queue === "bulk", epoch: typeof context.epoch === "number" ? context.epoch : 0};
      }
      throw new ConflictError(`Job '${jobName}' is already queued or running — rejected duplicate dispatch`);
    }
    const provider = REQUIRED_PROVIDERS[jobName];
    if (provider) {
      const cfg = await tx.providerConfig.findUnique({where: {providerName: provider}});
      if (!cfg?.enabled || ["PLANNED", "DISABLED"].includes(cfg.status)) {
        const rejection = `Provider '${provider}' is not configured — job not dispatched`;
        await tx.jobLog.create({data: {jobName, taskId: newTaskId, status: "FAILED", endedAt: new Date(), durationMs: 0, errorMessage: rejection}});
        return {kind: "rejected" as const, rejection};
      }
    }
    const meta = {epoch, ...(bulk && {queue:"bulk"}), ...(portfolioId && {portfolio_id: portfolioId}), ...(jobName === "refresh_market_data" && originatingRequest && {request_id: originatingRequest})};
    const log = await tx.jobLog.create({data: {jobName, taskId: newTaskId, status: "PENDING", resultSummary: meta}});
    return {kind: "publish" as const, taskId: newTaskId, logId: log.id, requestId: originatingRequest, epoch, bulk};
  });

  if (reservation.kind === "rejected") throw new ConfigurationError(reservation.rejection);
  const {logId, taskId, requestId} = reservation;
  if (reservation.kind === "running") return taskId; // A worker has already claimed the durable log.
  // Coalescing callers can safely publish the same PENDING reservation. BullMQ's
  // job ID is atomic, including when the first API process exits before enqueue.
  const data = {logId, portfolioId, requestId, epoch: reservation.epoch};
  const handler = MANUAL_HANDLERS[jobName as keyof typeof MANUAL_HANDLERS];
  const queue = reservation.bulk ? bulkJobsQueue : scheduledJobsQueue;
  const enqueue = async () => {
    try {
      await queue.add(handler, data, {jobId: taskId, attempts: 1,
        removeOnComplete: {age: 7 * 86400, count: 5000}, removeOnFail: {age: 7 * 86400, count: 5000}});
    } catch (err) {
      // A lost Redis reply can follow a successful enqueue. Verify before marking a run failed.
      if (await queue.getJob(taskId)) return;
      await prisma.jobLog.updateMany({where: {id: logId, status: "PENDING"}, data: {
        status: "FAILED", endedAt: new Date(), errorMessage: "The job could not be queued. Retry the dispatch.",
      }});
      logger.error({event: "job.enqueue_failed", job: jobName, task_id: taskId, log_id: logId, err}, "Queue rejected dispatch");
      throw new ProviderError("The job could not be queued. Retry the dispatch.");
    }
  };
  try {
    await withDeadline(enqueue(), 5000);
  } catch (err) {
    if (err instanceof ProviderError) throw err;
    logger.warn({event: "job.enqueue_unconfirmed", job: jobName, task_id: taskId, log_id: logId, err}, "Queue acceptance is unknown");
    throw new ProviderError(`Queue acceptance could not be confirmed. Check Run History for task ${taskId} before retrying.`);
  }
  logger.info({event: "job.queued", job: jobName, task_id: taskId, log_id: logId}, "Background job queued");
  return taskId;
}

export async function dispatchJob(jobName: string): Promise<string> {
  return dispatch(jobName);
}

export async function dispatchPortfolioJob(jobName: string, portfolioId: string): Promise<string> {
  if (jobName !== "backfill_binance_spot") throw new ValidationError(`Job '${jobName}' does not take a portfolio_id — use dispatchJob instead`);
  return dispatch(jobName, portfolioId);
}
