import {requestContext} from "../requestContext";
import { v4 as uuidv4 } from "uuid";
import Redis from "ioredis";
import { getJob, logJobStart, logJobEnd } from "../jobs/config";
import { ConflictError, NotFoundError, ConfigurationError, ValidationError } from "../errors";
import { prisma } from "../../prisma";
import { refreshPricesTask } from "../../jobs/refreshPrices";
import { refreshMutualFundNavsTask } from "../../jobs/refreshMutualFundNavs";
import { seedPriceHistoryTask } from "../../jobs/seedPriceHistory";
import { refreshTrackedUniverseTask } from "../../jobs/refreshTrackedUniverse";
import { sweepStaleJobLogsTask } from "../../jobs/sweepStaleJobLogs";
import { fetchNewsTask } from "../../jobs/fetchNews";
import { syncZerodhaTask } from "../../jobs/syncZerodha";
import { syncGrowwTask } from "../../jobs/syncGroww";
import { syncBinanceTask } from "../../jobs/syncBinance";
import { dailyBriefingTask } from "../../jobs/dailyBriefing";
import { weeklyBriefingTask } from "../../jobs/weeklyBriefing";
import { monthlyBriefingTask } from "../../jobs/monthlyBriefing";
import { refreshFundamentalsTask } from "../../jobs/refreshFundamentals";
import { validateDataQualityTask } from "../../jobs/validateDataQuality";
import { backfillMutualFundNavHistoryTask } from "../../jobs/backfillMutualFundNavHistory";
import { generateSnapshotHistoryTask } from "../../jobs/generateSnapshotHistory";
import { scheduledJobsQueue } from "../jobs/queues";
import { logger } from "../logger";

const redis = new Redis(process.env.REDIS_URL!);
redis.on("error", (err) => logger.error({ err }, "jobDispatch: redis connection error"));

// Port of ConfigService._TASK_MAPPING, restricted to jobs with a real Node
// runner today (see Task 3 header note) — every other _DEFAULT_JOBS entry is
// still seeded into job_configs (GET /jobs shows the full roadmap) but has
// no entry here, so dispatch fails loudly instead of silently no-op-ing.
// backfill_binance_spot is deliberately NOT listed here — it requires a
// portfolio_id only a portfolio-scoped caller can supply (REQUIRES_PORTFOLIO_ID
// below), and is dispatched via dispatchPortfolioJob instead of this map.
const JOB_RUNNERS: Record<string, (logId: number) => Promise<void>> = {
  refresh_prices: refreshPricesTask,
  refresh_mutual_fund_navs: refreshMutualFundNavsTask,
  seed_price_history: seedPriceHistoryTask,
  refresh_tracked_universe: refreshTrackedUniverseTask,
  sweep_stale_job_logs: sweepStaleJobLogsTask,
  fetch_news: fetchNewsTask,
  sync_zerodha: syncZerodhaTask,
  sync_groww: syncGrowwTask,
  sync_binance: syncBinanceTask,
  daily_briefing: dailyBriefingTask,
  weekly_briefing: weeklyBriefingTask,
  monthly_briefing: monthlyBriefingTask,
  refresh_fundamentals: refreshFundamentalsTask,
  validate_data_quality: validateDataQualityTask,
  backfill_mutual_fund_nav_history: backfillMutualFundNavHistoryTask,
  generate_snapshot_history: generateSnapshotHistoryTask,
};

// Durable jobs carry the same task ID and JobLog through pending, running
// and completion. A stopped worker leaves an observable PENDING entry.
const QUEUED_JOBS: Record<string, string> = {
  seed_tracked_universes: "seedTrackedUniverses",
  discover_asset_catalog: "discoverAssetCatalog",
  refresh_market_data: "refreshMarketData",
};

// Port of ConfigService._PROVIDER_REQUIRED_JOBS — dispatch_job checks the
// provider is configured *before* running the job, so an unconfigured
// provider surfaces as one clean "not configured" job log entry instead of a
// job that reaches the runner only to fail.
const PROVIDER_REQUIRED_JOBS: Record<string, string> = {
  sync_zerodha: "zerodha",
  sync_binance: "binance",
  sync_groww: "groww",
  backfill_binance_spot: "binance",
};

// Port of ConfigService._JOB_LOCK_TTL_SECONDS.
const JOB_LOCK_TTL_SECONDS: Record<string, number> = {
  sync_zerodha: 600,
  sync_binance: 600,
  sync_groww: 600,
  backfill_binance_spot: 3600,
};

const REQUIRES_PORTFOLIO_ID = new Set(["backfill_binance_spot"]);

function jobLockKey(jobName: string): string {
  return `job_lock:${jobName}`;
}

// Port of try_acquire_job_lock — SET NX EX, no error swallowing (a Redis
// outage must surface, not silently let every dispatch through unlocked).
async function tryAcquireJobLock(jobName: string, token: string, ttlSeconds: number): Promise<boolean> {
  const result = await redis.set(jobLockKey(jobName), token, "EX", ttlSeconds, "NX");
  return result === "OK";
}

async function releaseJobLock(jobName: string, token: string): Promise<void> {
  await redis.eval("if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('DEL',KEYS[1]) else return 0 end",1,jobLockKey(jobName),token);
}

// Shared dispatch plumbing: job-lock acquire (for PROVIDER_REQUIRED_JOBS),
// JobLog start, provider-configured check, fire-and-forget runner call with
// lock release on completion. Used by both dispatchJob (generic jobs) and
// dispatchPortfolioJob (backfill_binance_spot's portfolio-scoped variant).
//
// Order matches Python's dispatch_job (app/core/api/config.py:693-745)
// exactly: acquire lock -> log_job_start -> provider check -> on failure,
// release lock + log_job_end(FAILED, message) + raise. logJobStart must run
// BEFORE the provider check (not after) so a dispatch rejected for an
// unconfigured/disabled provider still leaves a FAILED JobLog row with an
// explanatory message — GET /config/jobs/logs (Job History in the UI) would
// otherwise silently lose an entry Python would have shown.
async function dispatchWithRunner(jobName: string, runner: (logId: number) => Promise<void>): Promise<string> {
  const taskId = uuidv4();
  const requiredProvider = PROVIDER_REQUIRED_JOBS[jobName];
  {
    const ttl = JOB_LOCK_TTL_SECONDS[jobName] ?? 7200;
    const acquired = await tryAcquireJobLock(jobName, taskId, ttl);
    if (!acquired) throw new ConflictError(`Job '${jobName}' is already running — rejected duplicate dispatch`);
  }

  let log;
  try {
    log=await logJobStart(jobName,taskId);
    logger.info({event:"job.dispatched",job:jobName,task_id:taskId,log_id:log.id},"Background job dispatched");
    if(requiredProvider){
      const cfg=await prisma.providerConfig.findUnique({where:{providerName:requiredProvider}});
      if(!cfg || !cfg.enabled || ['PLANNED','DISABLED'].includes(cfg.status))throw new ConfigurationError(`Provider '${requiredProvider}' is not configured — job not dispatched`);
    }
  }catch(error){
    if(log)try{await logJobEnd(log.id,'FAILED',{error:error instanceof Error?error.message:'Dispatch failed'});}catch(logError){logger.error({event:'job.dispatch_log_failed',job:jobName,err:logError},'Could not persist dispatch rejection');}
    try{await releaseJobLock(jobName,taskId);}catch(lockError){logger.error({event:'job.lock_release_failed',job:jobName,err:lockError},'Lock cleanup failed; TTL will expire it');}
    throw error;
  }

  // Preserve a dispatch-level failure event and prevent an unhandled rejection.
  void runner(log.id)
    .catch(error => {logger.error({event:"job.runner_failed",job:jobName,task_id:taskId,log_id:log.id,err:error},"Background runner rejected");})
    .finally(() => {
      void releaseJobLock(jobName, taskId).catch(err=>logger.error({event:"job.lock_release_failed",job:jobName,err},"Could not release job lock; TTL will expire it"));
    });

  return taskId;
}

// Port of ConfigService.dispatch_job, adapted for in-process direct dispatch
// (see plan Global Constraints — no BullMQ queue-per-job in this phase).
// Fires the job without awaiting completion (matches Python's async
// send_task-then-return-task_id semantics) — the job's own wrapJobExecution
// call closes out the JobLog on success/failure.
export async function dispatchJob(jobName: string): Promise<string> {
  const job = await getJob(jobName);
  if (!job) throw new NotFoundError(`Job ${jobName} not found`);
  if (!job.enabled) throw new ConflictError(`Job '${jobName}' is disabled — not dispatched`);
  if (REQUIRES_PORTFOLIO_ID.has(jobName)) {
    throw new ConfigurationError(`Job '${jobName}' requires a portfolio_id — trigger it from its portfolio-scoped endpoint instead`);
  }

  const queuedHandler = QUEUED_JOBS[jobName];
  if (queuedHandler) {
    if (jobName === "refresh_market_data") { const active = await prisma.jobLog.findFirst({where:{jobName,status:{in:["PENDING","RUNNING"]},startedAt:{gte:new Date(Date.now()-7200000)}},orderBy:{id:"desc"}}); if(active?.taskId)return active.taskId; }
    const taskId = uuidv4();
    const log = await prisma.jobLog.create({data: {jobName, taskId, status: "PENDING"}});
    try {
      await scheduledJobsQueue.add(queuedHandler, {logId: log.id,requestId:requestContext.getStore()?.requestId}, {jobId: taskId});
      logger.info({event:"job.queued",job:jobName,task_id:taskId,log_id:log.id},"Background job queued");
    } catch (e) {
      try{await logJobEnd(log.id,"FAILED",{error:e instanceof Error?e.message:"Queue dispatch failed"});}
      catch(logError){logger.error({event:"job.dispatch_log_failed",job:jobName,task_id:taskId,err:logError},"Could not persist queue dispatch failure");}
      throw e;
    }
    return taskId;
  }

  const runner = JOB_RUNNERS[jobName];
  if (!runner) {
    throw new ConfigurationError(`Job '${jobName}' has no dispatchable runner in the Node backend yet`);
  }

  return dispatchWithRunner(jobName, runner);
}

// Port of dispatch_job's extra_kwargs={"portfolio_id": ...} path — the only
// caller today is POST /portfolios/{id}/sync/binance/backfill
// (backfill_binance_spot is in REQUIRES_PORTFOLIO_ID, so the generic
// dispatchJob above always rejects it).
export async function dispatchPortfolioJob(jobName: string, portfolioId: string): Promise<string> {
  if (!REQUIRES_PORTFOLIO_ID.has(jobName)) {
    throw new ValidationError(`Job '${jobName}' does not take a portfolio_id — use dispatchJob instead`);
  }
  const job = await getJob(jobName);
  if (!job) throw new NotFoundError(`Job ${jobName} not found`);
  if (!job.enabled) throw new ConflictError(`Job '${jobName}' is disabled — not dispatched`);

  if (jobName === "backfill_binance_spot") {
    const { backfillBinanceSpotTask } = await import("../../jobs/backfillBinanceSpot");
    return dispatchWithRunner(jobName, async (logId) => {
      await prisma.jobLog.update({where:{id:logId},data:{resultSummary:{portfolio_id:portfolioId}}});
      await backfillBinanceSpotTask(logId, portfolioId);
    });
  }
  throw new ConfigurationError(`Job '${jobName}' has no dispatchable runner in the Node backend yet`);
}
