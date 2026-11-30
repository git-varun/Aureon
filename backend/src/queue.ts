import {SCHEDULED_JOBS} from "./lib/jobs/scheduleRegistry";
import { MANUAL_HANDLERS } from "./lib/settings/jobDispatch";
import { syncZerodhaTask } from "./jobs/syncZerodha";
import { syncGrowwTask } from "./jobs/syncGroww";
import { syncBinanceTask } from "./jobs/syncBinance";
import { validateDataQualityTask } from "./jobs/validateDataQuality";
import { backfillMutualFundNavHistoryTask } from "./jobs/backfillMutualFundNavHistory";
import { backfillBinanceSpotTask } from "./jobs/backfillBinanceSpot";
import {requestContext} from "./lib/requestContext";
import {logger} from "./lib/logger";
import {runAssetHistory} from "./lib/market/historyJobs";
import {refreshThemeAssetsTask} from "./jobs/refreshThemeAssets";
import {refreshMarketDataTask} from "./jobs/refreshMarketData";
import { discoverAssetCatalogTask } from "./jobs/discoverAssetCatalog";
import { prisma, withQueuedEpoch, withOperationEpoch } from "./prisma";
import { Worker, type Job } from "bullmq";
import { ingestQuote } from "./jobs/ingestQuote";
import { evaluateWatchlistAlertsTask } from "./jobs/evaluateWatchlistAlerts";
import { sweepStaleJobLogsTask } from "./jobs/sweepStaleJobLogs";
import { refreshTrackedUniverseTask } from "./jobs/refreshTrackedUniverse";
import { refreshMutualFundNavsTask } from "./jobs/refreshMutualFundNavs";
import { seedPriceHistoryTask } from "./jobs/seedPriceHistory";
import { refreshPricesTask } from "./jobs/refreshPrices";
import { dailyBriefingTask } from "./jobs/dailyBriefing";
import { weeklyBriefingTask } from "./jobs/weeklyBriefing";
import { monthlyBriefingTask } from "./jobs/monthlyBriefing";
import { refreshFundamentalsTask } from "./jobs/refreshFundamentals";
import { fetchNewsTask } from "./jobs/fetchNews";
import { seedTrackedUniversesTask } from "./jobs/seedTrackedUniverses";
import { generateSnapshotHistoryTask } from "./jobs/generateSnapshotHistory";
import {
  bullmqConnection as connection,
  QUOTES_QUEUE_NAME,
  WATCHLIST_ALERTS_QUEUE_NAME,
  SCHEDULED_JOBS_QUEUE_NAME,
  BULK_JOBS_QUEUE_NAME,
  scheduledJobsQueue,
  type IngestQuoteJobData,
  type EvaluateWatchlistAlertsJobData,
} from "./lib/jobs/queues";

export * from "./lib/jobs/queues";

/** No repeatable/cron schedule is registered for these two queues — jobs
 * only ever enter them via an explicit queue.add() call from a manual
 * trigger script. sweep_stale_job_logs (below) is the first job cut over
 * to a real repeatable BullMQ schedule; see SCHEDULED_JOBS_QUEUE_NAME. */
export function startIngestQuoteWorker(): Worker<IngestQuoteJobData, boolean> {
  return new Worker<IngestQuoteJobData, boolean>(
    QUOTES_QUEUE_NAME,
    async (job: Job<IngestQuoteJobData>) => withQueuedEpoch(job.data.epoch, () => ingestQuote(job.data.providerName, job.data.symbol)),
    { connection },
  );
}

export function startEvaluateWatchlistAlertsWorker(): Worker<EvaluateWatchlistAlertsJobData, void> {
  return new Worker<EvaluateWatchlistAlertsJobData, void>(
    WATCHLIST_ALERTS_QUEUE_NAME,
    async (job: Job<EvaluateWatchlistAlertsJobData>) => withQueuedEpoch(job.data.epoch, () => evaluateWatchlistAlertsTask(job.data.symbol)),
    { connection },
  );
}

// Matches Python's beat_schedule crontab(minute="*/30") exactly (every 30
// minutes, every hour, UTC — celery_app.py pins conf.timezone = "UTC") —
// upsertJobScheduler is idempotent: safe to call on every process start
// without creating duplicate repeatable jobs. tz is set explicitly (not
// left to the process's local TZ) since future jobs on this queue will
// have hour-pinned crontabs where that distinction actually matters.
export async function registerSweepStaleJobLogsSchedule(): Promise<void> {
  await scheduledJobsQueue.upsertJobScheduler(
    "sweep-stale-job-logs",
    { pattern: "*/30 * * * *", tz: "UTC" },
    { name: "sweepStaleJobLogs" },
  );
}

// Matches Python's beat_schedule crontab(hour=4, minute=0) exactly — daily
// at 04:00 UTC. Second job cut over per migration plan Task 3 Step 2 (picked
// as the lowest-risk of the remaining 4: daily, no live financial writes on
// refreshPrices' scale).
export async function registerRefreshTrackedUniverseSchedule(): Promise<void> {
  await scheduledJobsQueue.upsertJobScheduler(
    "refresh-tracked-universe",
    { pattern: "0 4 * * *", tz: "UTC" },
    { name: "refreshTrackedUniverse" },
  );
}

// Matches Python's beat_schedule crontab(hour=23, minute=0) exactly — daily
// at 23:00 UTC. Third job cut over per migration plan Task 3 Step 3.
export async function registerRefreshMutualFundNavsSchedule(): Promise<void> {
  await scheduledJobsQueue.upsertJobScheduler(
    "refresh-mutual-fund-navs",
    { pattern: "0 23 * * *", tz: "UTC" },
    { name: "refreshMutualFundNavs" },
  );
}

// seed_price_history was demoted to manual-only on 2026-09-07 (job-inventory
// review): 1 successful run in 3 weeks, and confirmed not a price_history
// source for the stale-quote set — ingestQuote appends price_history
// incrementally for the active set. Ported straight from Python's
// beat_schedule without re-justifying the weekly cadence. Still fully
// dispatchable via JOB_RUNNERS (jobDispatch.ts). This actively removes the
// persisted BullMQ scheduler rather than merely dropping the registration
// call: upsertJobScheduler wrote it into Redis, so without removeJobScheduler
// it would keep firing on `0 2 * * 0`. Idempotent — returns false when absent.
export async function unregisterSeedPriceHistorySchedule(): Promise<boolean> {
  return scheduledJobsQueue.removeJobScheduler("seed-price-history");
}

// Matches Python's beat_schedule crontab(minute=0, hour="*") exactly —
// hourly, on the hour, UTC. Last and highest-risk of the four (per plan
// Task 3 Step 3: highest-traffic, verify no double-enqueue of ingestQuote
// during cutover — see migration plan note; this repo has no persistent
// Python beat process running concurrently with a Node worker at any point
// during this cutover, since the Python beat_schedule entry is removed in
// the same change, so there is no window where both sides fire this job).
export async function registerRefreshPricesSchedule(): Promise<void> {
  await scheduledJobsQueue.upsertJobScheduler(
    "hourly-price-refresh",
    { pattern: "0 * * * *", tz: "UTC" },
    { name: "refreshPrices" },
  );
}

// Matches Python's beat_schedule crontab(hour=8, minute=0) exactly — daily
// at 08:00 UTC. Task 6 Step 3 — re-verified fresh against celery_app.py at
// execution time (daily-briefing/weekly-briefing/monthly-briefing were still
// present in beat_schedule, unremoved, as of this port).
export async function registerDailyBriefingSchedule(): Promise<void> {
  await scheduledJobsQueue.upsertJobScheduler(
    "daily-briefing",
    { pattern: "0 8 * * *", tz: "UTC" },
    { name: "dailyBriefing" },
  );
}

// Matches Python's beat_schedule crontab(hour=8, minute=30, day_of_week="mon")
// exactly — weekly, Monday 08:30 UTC. Cron day-of-week 1 = Monday.
export async function registerWeeklyBriefingSchedule(): Promise<void> {
  await scheduledJobsQueue.upsertJobScheduler(
    "weekly-briefing",
    { pattern: "30 8 * * 1", tz: "UTC" },
    { name: "weeklyBriefing" },
  );
}

// Matches Python's beat_schedule crontab(hour=9, minute=0, day_of_month=1)
// exactly — monthly, 1st-of-month 09:00 UTC.
export async function registerMonthlyBriefingSchedule(): Promise<void> {
  await scheduledJobsQueue.upsertJobScheduler(
    "monthly-briefing",
    { pattern: "0 9 1 * *", tz: "UTC" },
    { name: "monthlyBriefing" },
  );
}

// Matches Python's beat_schedule crontab(hour=6, minute=0) exactly — daily
// at 06:00 UTC. Task 7 — second-to-last of celery_app.py's beat_schedule
// entries (news-refresh, below, was last — Task 11) to cut over; its
// beat_schedule removal is in the same commit as this registration going
// live, same no-double-writer discipline as every job above.
export async function registerRefreshFundamentalsSchedule(): Promise<void> {
  await scheduledJobsQueue.upsertJobScheduler(
    "refresh-fundamentals",
    { pattern: "0 6 * * *", tz: "UTC" },
    { name: "refreshFundamentals" },
  );
}

// Matches Python's beat_schedule crontab(minute=0, hour="*/4") exactly —
// every 4 hours, on the hour, UTC. Last of celery_app.py's beat_schedule
// entries to cut over; its beat_schedule removal is in the same commit as
// this registration going live, same no-double-writer discipline as every
// job above (News rows this time, not a financial table).
export async function registerFetchNewsSchedule(): Promise<void> {
  await scheduledJobsQueue.upsertJobScheduler(
    "news-refresh",
    { pattern: "0 */4 * * *", tz: "UTC" },
    { name: "fetchNews" },
  );
}

// New job (no Python beat_schedule equivalent — nothing in the Python
// backend ran valuation on a timer either). Daily at 17:00 UTC (22:30 IST):
// after both equity market close and every other daily job above so each
// portfolio's snapshot reflects the day's fully-settled prices, and before
// the next day's 08:00 UTC daily-briefing.
export async function registerGenerateSnapshotHistorySchedule(): Promise<void> {
  await scheduledJobsQueue.upsertJobScheduler(
    "generate-snapshot-history",
    { pattern: "0 17 * * *", tz: "UTC" },
    { name: "generateSnapshotHistory" },
  );
}

interface ScheduledJobData { epoch?: number; logId?: number; symbol?: string; assetId?: string; requestId?: string; portfolioId?: string }
type HandlerName = (typeof MANUAL_HANDLERS)[keyof typeof MANUAL_HANDLERS] | "refreshThemeAssets" | "assetPriceHistory";
type Handler = (logId: number | null, data?: ScheduledJobData) => Promise<void>;
function requiredLogId(logId: number | null): number {
  if (logId === null) throw new Error("Manually queued job requires a run log");
  return logId;
}

const SCHEDULED_JOB_HANDLERS: Record<HandlerName, Handler> = {
  syncZerodha: id => syncZerodhaTask(requiredLogId(id)),
  syncGroww: id => syncGrowwTask(requiredLogId(id)),
  syncBinance: id => syncBinanceTask(requiredLogId(id)),
  validateDataQuality: validateDataQualityTask,
  backfillMutualFundNavHistory: backfillMutualFundNavHistoryTask,
  backfillBinanceSpot: (id, data) => {
    if (!data?.portfolioId) throw new Error("Binance backfill requires a portfolio ID");
    return backfillBinanceSpotTask(requiredLogId(id), data.portfolioId);
  },
  assetPriceHistory: (id, data) => {
    if (!data?.symbol) throw new Error("Price history job requires a symbol");
    return runAssetHistory(requiredLogId(id), data.symbol, data.assetId);
  },
  sweepStaleJobLogs: sweepStaleJobLogsTask,
  refreshTrackedUniverse: refreshTrackedUniverseTask,
  refreshMutualFundNavs: refreshMutualFundNavsTask,
  seedPriceHistory: seedPriceHistoryTask,
  refreshPrices: refreshPricesTask,
  dailyBriefing: dailyBriefingTask,
  weeklyBriefing: weeklyBriefingTask,
  monthlyBriefing: monthlyBriefingTask,
  refreshFundamentals: refreshFundamentalsTask,
  fetchNews: fetchNewsTask,
  // Manual-dispatch only — no repeatable schedule is registered for this
  // key (enabled=false by default, occasional bulk operation). It's here so
  // jobDispatch.ts can enqueue it onto q_scheduled_jobs and have the worker
  // run it, instead of the API process running it fire-and-forget in-process
  // and losing it on every restart.
  seedTrackedUniverses: seedTrackedUniversesTask,
  discoverAssetCatalog: discoverAssetCatalogTask,
  refreshMarketData: refreshMarketDataTask,
  refreshThemeAssets: refreshThemeAssetsTask,
  generateSnapshotHistory: generateSnapshotHistoryTask,
};

/** Claim a durable run exactly once. A recovered RUNNING entry can already have
 * committed effects, so an operator must review it before starting a fresh run. */
async function claimRun(logId: number, taskId: string | undefined) {
  if (!taskId) throw new Error("Queued run has no task ID");
  const claim = await prisma.jobLog.updateMany({where: {id: logId, taskId, status: "PENDING"},
    data: {status: "RUNNING", startedAt: new Date()}});
  if (claim.count) return true;

  const previous = await prisma.jobLog.findFirstOrThrow({where: {id: logId, taskId}});
  if (previous.status === "SUCCESS" || previous.status === "SKIPPED") return false;
  if (previous.status === "RUNNING") {
    const interrupted = "Worker execution was interrupted. Review partial results before retrying this job.";
    const result = await prisma.jobLog.updateMany({where: {id: logId, taskId, status: "RUNNING"},
      data: {status: "FAILED", endedAt: new Date(), errorMessage: interrupted}});
    if (result.count) {
      logger.error({event: "job.interrupted", log_id: logId, task_id: taskId}, "Worker recovered an interrupted run");
      throw new Error(interrupted);
    }
    const latest = await prisma.jobLog.findUniqueOrThrow({where: {id: logId}});
    if (latest.status === "SUCCESS" || latest.status === "SKIPPED") return false;
  }
  throw new Error("The logged job already failed. Start a new run to retry.");
}

export async function processScheduledJob(job: Pick<Job<ScheduledJobData | undefined>, "data" | "id" | "name" | "repeatJobKey">) {
  return requestContext.run({requestId: job.data?.requestId, jobId: job.id}, async () => {
    let logId = job.data?.logId ?? null;
    if(logId===null){
      const jobName=SCHEDULED_JOBS.find(entry=>MANUAL_HANDLERS[entry.jobName as keyof typeof MANUAL_HANDLERS]===job.name)?.jobName;
      if(!job.repeatJobKey || !job.id || !jobName)throw new Error('Queued job requires a valid run log or registered periodic occurrence');
      const taskId=job.id;
      const run=await prisma.$transaction(async tx=>{
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('periodic_job_run'),hashtext(${taskId}))`;
        const existing=await tx.jobLog.findFirst({where:{taskId},orderBy:{id:'desc'}});
        return existing??await tx.jobLog.create({data:{jobName,taskId,status:'PENDING'}});
      });
      logId=run.id;
    }
    if(!await claimRun(logId,job.id))return;
    try {
      if (!Object.hasOwn(SCHEDULED_JOB_HANDLERS, job.name)) {
        logger.error({event: "job.handler_missing", job: job.name, job_id: job.id}, "No scheduled job handler registered");
        throw new Error("Unknown scheduled job handler");
      }
      const run = () => SCHEDULED_JOB_HANDLERS[job.name as HandlerName](logId, job.data);
      // Periodic payloads contain no evidence. Read current state when the
      // occurrence runs; manual and child jobs retain their producer's epoch.
      if (job.repeatJobKey && job.data?.logId == null) await withOperationEpoch(run);
      else await withQueuedEpoch(job.data?.epoch, run);
    } catch (err) {
      // Covers failures before a runner enters its lifecycle wrapper. Guard the
      // update so richer terminal information already recorded by the runner survives.
      if (logId !== null) {
        try {
          await prisma.jobLog.updateMany({where: {id: logId, taskId: job.id, status: "RUNNING"},
            data: {status: "FAILED", endedAt: new Date(), errorMessage: "Worker execution failed. Check the correlated application logs."}});
        } catch (persistError) {
          logger.error({event: "job.failure_persistence_failed", log_id: logId, err: persistError}, "Could not finalize failed run");
        }
      }
      throw err;
    }
  });
}

export function startScheduledJobsWorker(): Worker<ScheduledJobData | undefined, void> {
  return new Worker<ScheduledJobData | undefined, void>(SCHEDULED_JOBS_QUEUE_NAME, processScheduledJob, {connection});
}

export function startBulkJobsWorker(): Worker<ScheduledJobData | undefined, void> {
  return new Worker<ScheduledJobData | undefined, void>(BULK_JOBS_QUEUE_NAME, processScheduledJob, {connection});
}
