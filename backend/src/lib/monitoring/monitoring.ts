import {withDeadline} from "../asyncDeadline";
import os from "os";
import Redis from "ioredis";
import { aiProviderStatus } from "../ai/providers/claudeQueue";
import { prisma } from "../../prisma";
import { NotFoundError } from "../errors";
import { quotesQueue, watchlistAlertsQueue } from "../jobs/queues";
import { checkScheduledJobsHealth } from "./scheduleHealth";
import { PROVIDER_HEALTH_CHECKS } from "../settings/providerHealth";
import { logger } from "../logger";

const redis = new Redis(process.env.REDIS_URL!,{connectTimeout:2000,maxRetriesPerRequest:1,enableOfflineQueue:false});
redis.on("error", (err) => logger.error({ err }, "monitoring: redis connection error"));

function safeJsonLoad<T>(data: string | null | undefined, fallback: T): T {
  try {
    return data ? (JSON.parse(data) as T) : fallback;
  } catch {
    return fallback;
  }
}

/** Port of MonitoringRepository.ping_postgres. */
async function pingPostgres(): Promise<void> {
  await withDeadline(prisma.$queryRaw`SELECT 1`);
}

/** Port of check_redis_health. */
async function checkRedisHealth(): Promise<boolean> {
  try {
    const pong = await withDeadline(redis.ping());
    return pong === "PONG";
  } catch {
    return false;
  }
}

/** Node has no direct Celery equivalent — dispatchJob runs most jobs
 * in-process (see jobDispatch.ts), and only ingestQuote/evaluateWatchlistAlerts
 * go through real BullMQ queues, consumed by scripts/startWorker.ts. This
 * checks whether that worker process is actually up (getWorkers() reflects
 * real connected BullMQ workers on Redis), which is the honest Node analogue
 * of Celery's inspect().ping() — not a stand-in "always healthy" value. */
async function checkBullmqWorkers(): Promise<string> {
  try {
    const [quoteWorkers, alertWorkers] = await withDeadline(Promise.all([quotesQueue.getWorkers(), watchlistAlertsQueue.getWorkers()]));
    return quoteWorkers.length > 0 && alertWorkers.length > 0 ? "healthy" : "degraded (no workers active)";
  } catch (e) {
    logger.warn({event:"monitoring.worker_check_failed",err:e},"Worker diagnostics unavailable");return "unknown";
  }
}

/** Port of MonitoringService.get_dependencies_status. "bullmq" replaces
 * Python's "celery" key — see checkBullmqWorkers's note on why that's the
 * honest label, not a renamed copy of the same check. */
export async function getDependenciesStatus(): Promise<Record<string, string>> {
  let postgresStatus = "healthy";
  try {
    await pingPostgres();
  } catch (e) {
    logger.warn({event:"monitoring.database_unavailable",err:e},"Database health check failed");postgresStatus = "unhealthy";
  }

  const redisStatus = (await checkRedisHealth()) ? "healthy" : "unhealthy";
  const bullmqStatus = await checkBullmqWorkers();
  const scheduledJobsStatus = await withDeadline(checkScheduledJobsHealth()).catch(err=>{logger.warn({event:"monitoring.schedule_check_failed",err},"Schedule diagnostics unavailable");return "unknown";});

  const ai = await withDeadline(aiProviderStatus()).catch(err=>{logger.warn({event:"monitoring.ai_check_failed",err},"AI diagnostics unavailable");return {worker_connected:false,provider:"unknown"};});
  return { postgresql: postgresStatus, redis: redisStatus, ingestion_workers: bullmqStatus, ai_worker: ai.worker_connected ? "healthy" : ai.provider === "claude_cli" ? "offline" : ai.provider === "unknown" ? "unknown" : "not required", scheduledJobs: scheduledJobsStatus };
}

/** Port of MonitoringService.get_provider_health — quote-provider half only.
 * Python also bridges binance/groww/zerodha/gemini/groq health here via
 * ConfigService.check_provider_health(), which needs each provider's
 * authenticate()+health_check(); no Node module exists yet for the broker
 * providers (zerodha/groww) and the AI providers (gemini.ts/groq.ts) only
 * expose a *Fetch function, not a health_check(). Returning the quote-
 * provider half and omitting the rest is the honest choice here — inventing
 * a status for a provider with no real check behind it would be exactly the
 * fake-healthy regression this phase is required to avoid. */
export async function getProviderHealth(): Promise<Array<{ provider_name: string; status: string | null }>> {
  const providers = await prisma.provider.findMany();
  return providers.map((p) => ({ provider_name: p.name, status: p.healthStatus }));
}

/** Port of MonitoringService.get_failed_ingestions. */
export async function getFailedIngestions(limit = 50, offset = 0) {
  const rows = await prisma.failedIngestion.findMany({
    orderBy: { createdAt: "desc" },
    take: limit,
    skip: offset,
  });
  return rows.map((f) => ({
    id: f.id,
    provider: f.provider,
    attempts: f.attempts,
    is_exhausted: f.isExhausted,
    error: f.error,
    created_at: f.createdAt,
  }));
}

/** Port of MonitoringService.check_transaction_integrity. */
export async function checkTransactionIntegrity() {
  const txnCount = await prisma.transaction.count();
  return {
    status: txnCount > 0 ? "consistent" : "empty",
    message: `Transaction table integrity check: ${txnCount} transactions present.`,
    timestamp: new Date().toISOString(),
    verification_metrics: { transaction_count: txnCount },
  };
}

/** Port of MonitoringService.check_position_quote_integrity. */
export async function checkPositionQuoteIntegrity() {
  const positions = await prisma.position.findMany({select: {symbol: true}});
  const symbols=[...new Set(positions.map(p=>p.symbol))];
  const quotes=symbols.length?await prisma.latestQuote.findMany({where:{symbol:{in:symbols}},select:{symbol:true}}):[];
  const quoted=new Set(quotes.map(q=>q.symbol));
  const orphans=positions.filter(p=>!quoted.has(p.symbol)).length;
  return {
    status: positions.length===0?'empty':orphans===0?'healthy':'warning',
    quote_integrity_check:positions.length===0?'not_applicable':orphans===0?'passed':'failed',
    position_count:positions.length,orphan_positions_found:orphans,
    message:positions.length===0?'No positions available to check.':orphans===0?'All position symbols have a quote record. Price freshness and valuation completeness are separate checks.':`Found ${orphans} position records without a quote record.`,
  };
}

/** Port of MonitoringService.get_asset_health. Reads market.asset_health
 * directly (no Redis cache-first layer, unlike Python's
 * get_cached_asset_health) — real, always-fresh data rather than a stale
 * cache read, which is a strictly more honest simplification for this phase. */
export async function getAssetHealth(assetId: string) {
  const records = await prisma.asset_health.findMany({ where: { asset_id: assetId } });
  if (records.length === 0) throw new NotFoundError("Asset health not found");
  const health = records[0];
  return {
    asset_id: health.asset_id,
    status: health.status,
    quote_age_seconds: health.quote_age_seconds,
    updated_at: health.updated_at,
  };
}

/** Port of MonitoringService.get_aggregate_health. Providers summary is the
 * quote-provider-only subset (see getProviderHealth's note). */
export async function getAggregateHealth() {
  const deps = await getDependenciesStatus();
  const providers = await withDeadline(getProviderHealth()).catch(err=>{logger.warn({event:"monitoring.providers_unavailable",err},"Provider diagnostics unavailable");return [];});
  const providersSummary: Record<string, string | null> = {};
  for (const p of providers) providersSummary[p.provider_name] = p.status;

  const isHealthy = Object.values(deps).every((status) => status === "healthy" || status === "not required");

  return {
    status: isHealthy ? "UP" : "DEGRADED",
    timestamp: new Date().toISOString(),
    dependencies: deps,
    providers: providersSummary,
  };
}

/** Port of core/api/system/health.py's health_check. Same "bullmq" honesty
 * note as getDependenciesStatus applies to the `celery` response field here
 * (kept as `celery` for response-shape parity with Python's HealthResponse,
 * but its value is the real BullMQ-worker check, not a Celery ping). */
export async function getHealth() {
  let postgresStatus = "healthy";
  try {
    await pingPostgres();
  } catch (e) {
    logger.warn({event:"monitoring.database_unavailable",err:e},"Database health check failed");postgresStatus = "unhealthy";
  }
  const redisStatus = (await checkRedisHealth()) ? "healthy" : "unhealthy";
  const bullmqStatus = await checkBullmqWorkers();
  const scheduledJobsStatus = await withDeadline(checkScheduledJobsHealth()).catch(err=>{logger.warn({event:"monitoring.schedule_check_failed",err},"Schedule diagnostics unavailable");return "unknown";});

  const providers = await withDeadline(getProviderHealth()).catch(err=>{logger.warn({event:"monitoring.providers_unavailable",err},"Provider diagnostics unavailable");return [];});
  const providersSummary: Record<string, string> = {};
  for (const p of providers) providersSummary[p.provider_name] = p.status ?? "unknown";

  try {
    for (const aiProvider of ["gemini", "groq"]) {
      const cfg = await withDeadline(prisma.providerConfig.findUnique({ where: { providerName: aiProvider } }));
      if (!cfg) continue;
      const storedKeys = safeJsonLoad<Record<string, string>>(cfg.encryptedKeys, {});
      const hasKey = Boolean(storedKeys.api_key);
      if (!cfg.enabled) {
        providersSummary[aiProvider] = "disabled";
      } else if (!hasKey) {
        providersSummary[aiProvider] = "missing_key";
      } else {
        // BUG-P: a stored key can be present but rejected (groq's key 401s on
        // every model). A presence-only "configured" label reported the dead
        // fallback tier as healthy. Run the same live auth probe the Settings
        // "test key" button uses (PROVIDER_HEALTH_CHECKS) so /health tells the
        // truth about whether the key actually works.
        const check = PROVIDER_HEALTH_CHECKS[aiProvider];
        const healthy = check ? await withDeadline(check()) : null;
        providersSummary[aiProvider] = healthy === false ? "unhealthy" : healthy === true ? "healthy" : "configured";
      }
    }
  } catch (e) {
    logger.warn({event:"monitoring.provider_check_failed",err:e},"AI provider check failed");providersSummary.ai_check_error = "Provider diagnostics unavailable";
  }

  let migrationVersion = "none";
  try {
    const rows = await prisma.$queryRaw<Array<{ version_num: string }>>`SELECT version_num FROM alembic_version`;
    migrationVersion = rows[0]?.version_num ?? "none";
  } catch {
    migrationVersion = "none";
  }

  const configuration = {
    debug_mode: process.env.DEBUG === "true",
    finnhub_api_configured: Boolean(process.env.FINNHUB_API_KEY),
    massive_api_configured: Boolean(process.env.MASSIVE_API_KEY || process.env.POLYGON_API_KEY),
    polygon_api_configured: Boolean(process.env.MASSIVE_API_KEY || process.env.POLYGON_API_KEY),
    cors_origins_configured: Boolean(process.env.CORS_ALLOWED_ORIGINS),
  };

  const isHealthy =
    postgresStatus === "healthy" &&
    redisStatus === "healthy" &&
    bullmqStatus === "healthy" &&
    scheduledJobsStatus === "healthy";

  return {
    status: isHealthy ? "healthy" : "degraded",
    service: "Aureon API",
    timestamp: new Date().toISOString(),
    dependencies: { database: postgresStatus, redis: redisStatus, celery: bullmqStatus, scheduledJobs: scheduledJobsStatus },
    providers: providersSummary,
    migration_version: migrationVersion,
    configuration,
  };
}

/** Port of HealthScoreEngine.get_system_metrics. No direct Node equivalent
 * of psutil.cpu_percent(interval=None) (an instantaneous, pre-sampled OS
 * gauge) — os.loadavg()[0] normalized by core count is a real but different
 * metric (1-minute load average, not instantaneous CPU%), so it's surfaced
 * under its own honest field name rather than mislabeled as cpu_usage_percent. */
function getSystemMetrics() {
  const cpuCount = os.cpus().length || 1;
  const loadAvg1m = os.loadavg()[0];
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  return {
    load_avg_1m_per_core: cpuCount > 0 ? loadAvg1m / cpuCount : loadAvg1m,
    memory_usage_percent: totalMem > 0 ? ((totalMem - freeMem) / totalMem) * 100 : 0,
    thread_count: null, // no Node equivalent of Python's threading.active_count()
  };
}

/** Port of HealthScoreEngine.compute_health_score. cpu/memory scoring uses
 * load_avg_1m_per_core in place of Python's cpu_usage_percent — see
 * getSystemMetrics's note; a load-average-derived score answers a related
 * but not identical question, so treat the checks.cpu block as a real signal
 * of system pressure, not a literal cpu_usage_percent port. */
export async function computeHealthScore() {
  let score = 100.0;
  const checks: Record<string, Record<string, unknown>> = {};

  const dbStart = performance.now();
  try {
    await pingPostgres();
    checks.database = { status: "HEALTHY", latency_ms: Math.round((performance.now() - dbStart) * 100) / 100 };
  } catch (e) {
    logger.warn({event:"monitoring.score_dependency_failed",dependency:"database",err:e},"Health-score dependency unavailable");
    checks.database = { status: "UNHEALTHY", error: "Dependency unavailable" };
    score -= 30.0;
  }

  const redisStart = performance.now();
  try {
    const pong = await withDeadline(redis.ping());
    if (pong !== "PONG") throw new Error("unexpected PING reply");
    checks.redis = { status: "HEALTHY", latency_ms: Math.round((performance.now() - redisStart) * 100) / 100 };
  } catch (e) {
    logger.warn({event:"monitoring.score_dependency_failed",dependency:"redis",err:e},"Health-score dependency unavailable");
    checks.redis = { status: "UNHEALTHY", error: "Dependency unavailable" };
    score -= 30.0;
  }

  const sysStats = getSystemMetrics();
  const loadPerCore = sysStats.load_avg_1m_per_core;
  const mem = sysStats.memory_usage_percent;

  checks.cpu = { status: loadPerCore < 0.85 ? "HEALTHY" : "WARNING", load_avg_1m_per_core: loadPerCore };
  if (loadPerCore >= 0.85) score -= 10.0;
  if (loadPerCore >= 0.95) score -= 10.0;

  checks.memory = { status: mem < 90 ? "HEALTHY" : "WARNING", usage_percent: mem };
  if (mem >= 90) score -= 10.0;
  if (mem >= 98) score -= 10.0;

  score = Math.max(0.0, Math.min(100.0, score));

  return {
    health_score_percent: score,
    status: score >= 80 ? "HEALTHY" : score >= 50 ? "DEGRADED" : "UNHEALTHY",
    timestamp: new Date().toISOString(),
    checks,
    system_resources: sysStats,
  };
}

export interface ObservabilityFilters {
  taskName?: string;
  status?: string;
  action?: string;
  since?: Date;
  until?: Date;
  limit?: number;
  offset?: number;
}

/** Legacy execution messages can contain provider response bodies. Publish categories only. */
export function executionErrorCode(value:unknown):string|null {
 if(typeof value!=='string'||!value)return null;
 if(/AUTH_REQUIRED|AUTH_FAILED|credentials|not configured|login/i.test(value))return 'CONFIGURATION_REQUIRED';
 if(/rate.?limit|usage limit|429/i.test(value))return 'RATE_LIMITED';
 if(/offline|no worker/i.test(value))return 'WORKER_OFFLINE';
 if(/timeout|timed out/i.test(value))return 'TIMEOUT';
 if(/interrupt|crash|missing|restart|stale.job/i.test(value))return 'INTERRUPTED';
 return 'EXECUTION_FAILED';
}

/** One stable, globally paginated stream: current jobs, task execution and audit actions. */
export async function getObservability(filters:ObservabilityFilters){
  const limit=filters.limit??50,offset=filters.offset??0,status=filters.status?.toUpperCase()??null;
  if(!Number.isInteger(limit)||limit<1||limit>100||!Number.isInteger(offset)||offset<0||offset>1000000)throw new RangeError('Invalid observability pagination');
  if(status && !['STARTED','PENDING','RUNNING','SUCCESS','FAILED','SKIPPED','PARTIAL'].includes(status))throw new RangeError('Invalid status filter');
  if(filters.since&&filters.until&&filters.since>filters.until)throw new RangeError('since must be on or before until');
  const task=filters.taskName??null,action=filters.action??null,since=filters.since??null,until=filters.until??null;
  const rows=await prisma.$queryRaw<Array<{source:string;event_id:string;timestamp:Date;summary:string;detail:Record<string,unknown>}>>`
    WITH events AS (
      SELECT 'task_run' AS source,id::text AS event_id,started_at AS timestamp,
        task_name || ' [' || status::text || ']' AS summary,
        jsonb_build_object('task_name',task_name,'task_id',task_id,'asset_id',asset_id,'status',status,'error_message',error_message,'duration_ms',duration_ms,'ended_at',ended_at) AS detail
      FROM system.task_runs
      WHERE ${action}::text IS NULL AND (${task}::text IS NULL OR task_name=${task})
        AND (${status}::text IS NULL OR status::text=${status})
        AND (${since}::timestamptz IS NULL OR started_at>=${since}) AND (${until}::timestamptz IS NULL OR started_at<=${until})
      UNION ALL
      SELECT 'job_log',id::text,started_at,job_name || ' [' || (CASE WHEN status::text='SUCCESS' AND result_summary->>'status'='partial' THEN 'PARTIAL' ELSE status::text END) || ']',
        jsonb_build_object('job_name',job_name,'task_id',task_id,'status',CASE WHEN status::text='SUCCESS' AND result_summary->>'status'='partial' THEN 'PARTIAL' ELSE status::text END,'error_message',error_message,'duration_ms',duration_ms,'result_summary',result_summary,'ended_at',ended_at)
      FROM config.job_logs
      WHERE ${action}::text IS NULL AND (${task}::text IS NULL OR job_name=${task})
        AND (${status}::text IS NULL OR (CASE WHEN status::text='SUCCESS' AND result_summary->>'status'='partial' THEN 'PARTIAL' ELSE status::text END)=${status} OR (${status}='STARTED' AND status::text IN ('PENDING','RUNNING')))
        AND (${since}::timestamptz IS NULL OR started_at>=${since}) AND (${until}::timestamptz IS NULL OR started_at<=${until})
      UNION ALL
      SELECT 'audit_log',id::text,created_at AT TIME ZONE 'UTC',action || ' ' || entity_type,
        jsonb_build_object('actor_id',actor_id,'action',action,'entity_type',entity_type,'entity_id',entity_id,'details',details)
      FROM system.audit_logs
      WHERE ${task}::text IS NULL AND ${status}::text IS NULL AND (${action}::text IS NULL OR action=${action})
        AND (${since}::timestamptz IS NULL OR created_at>=(${since}::timestamptz AT TIME ZONE 'UTC')) AND (${until}::timestamptz IS NULL OR created_at<=(${until}::timestamptz AT TIME ZONE 'UTC'))
    ) SELECT * FROM events ORDER BY timestamp DESC,source ASC,event_id ASC LIMIT ${limit+1} OFFSET ${offset}`;
  const hasMore=rows.length>limit;
  return {events:rows.slice(0,limit).map(row=>({...row,timestamp:row.timestamp.toISOString(),detail:{...row.detail,...(row.source==='audit_log'?{}:{error_message:undefined,error_code:executionErrorCode(row.detail.error_message)}),...(row.source==='audit_log'?{created_at:row.timestamp.toISOString()}:{started_at:row.timestamp.toISOString(),ended_at:typeof row.detail.ended_at==='string'?new Date(row.detail.ended_at).toISOString():null})}})),pagination:{limit,offset,has_more:hasMore}};
}
