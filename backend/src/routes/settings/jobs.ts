import {integerQuery,objectBody} from "../../lib/validation";
import {RequestValidationError} from "../../lib/errors";
import { Router } from "express";
import { getJob, updateJob, getJobLogs, countJobLogs } from "../../lib/jobs/config";
import { dispatchJob } from "../../lib/settings/jobDispatch";
import { NotFoundError } from "../../lib/errors";
import { prisma } from "../../prisma";
import type { JobLog } from "../../generated/prisma";

export const jobsRouter = Router();

// Port of ConfigService.get_job_logs's dict shape (services/config.py:621-635).
function jobLogToDict(log: JobLog) {
  return {
    id: log.id,
    job_name: log.jobName,
    status: log.status,
    task_id: log.taskId,
    error_message: log.errorMessage,
    started_at: log.startedAt ? log.startedAt.toISOString() : null,
    ended_at: log.endedAt ? log.endedAt.toISOString() : null,
    duration_ms: log.durationMs,
    result_summary: log.resultSummary,
  };
}

const JOB_SCHEDULES: Record<string,string> = {
 sweep_stale_job_logs: 'Every 30 minutes · UTC', refresh_tracked_universe: 'Daily 04:00 UTC',
 refresh_mutual_fund_navs: 'Daily 23:00 UTC', refresh_prices: 'Hourly · UTC',
 daily_briefing: 'Daily 08:00 UTC', weekly_briefing: 'Mon 08:30 UTC', monthly_briefing: '1st 09:00 UTC',
 refresh_fundamentals: 'Daily 06:00 UTC', fetch_news: 'Every 4 hours · UTC', generate_snapshot_history: 'Daily 17:00 UTC',
};
async function jobToDict(jobName: string, enabled: boolean, jobTier: string, lastRunAt: Date | null) {
  const lastLog = await prisma.jobLog.findFirst({ where: { jobName }, orderBy: { startedAt: "desc" } });
  return {
    job_name: jobName,
    schedule_display: JOB_SCHEDULES[jobName] ?? "Manual only",
    internal: jobName === "sweep_stale_job_logs",
    enabled,
    job_tier: jobTier,
    last_status: lastLog?.status ?? null,
    last_run_at: lastRunAt ? lastRunAt.toISOString() : null,
  };
}

jobsRouter.get("/jobs", async (_req, res) => {
  const jobs = await prisma.jobConfig.findMany();
  res.json({ jobs: await Promise.all(jobs.map((j) => jobToDict(j.jobName, j.enabled, j.jobTier, j.lastRunAt))) });
});

// Registered before /jobs/:job_name — a static "/jobs/logs" path must come
// first or Express matches job_name="logs" against the dynamic route below.
jobsRouter.get("/jobs/logs", async (req, res) => {
  const limit = integerQuery(req.query.limit,"limit",50,1,100);
  const offset = integerQuery(req.query.offset,"offset",0);
  const status = typeof req.query.status === "string" ? req.query.status.toUpperCase() : undefined;
  if(status && !["PENDING","RUNNING","SUCCESS","FAILED","SKIPPED"].includes(status)) throw new RequestValidationError("Invalid job status");
  const logs = await getJobLogs(null, Math.min(100, Math.max(1, limit)), Math.max(0, offset), status);
  res.json({ logs: logs.map(jobLogToDict), total: await countJobLogs(null, status) });
});

jobsRouter.put("/jobs/:name", async (req, res) => {
  const job = await getJob(req.params.name);
  if (!job) throw new NotFoundError(`Job ${req.params.name} not found`);
  const body=objectBody(req.body);
  if(typeof body.enabled !== "boolean")throw new RequestValidationError("enabled must be a boolean");
  await updateJob(req.params.name, body.enabled);
  const jobs = await prisma.jobConfig.findMany();
  res.json({ jobs: await Promise.all(jobs.map((j) => jobToDict(j.jobName, j.enabled, j.jobTier, j.lastRunAt))) });
});

jobsRouter.post("/jobs/:name/run", async (req, res) => {
  const job = await getJob(req.params.name);
  if (!job) throw new NotFoundError(`Job ${req.params.name} not found`);
  const taskId = await dispatchJob(req.params.name);
  res.json({ status: "triggered", job_name: req.params.name, task_id: taskId });
});

jobsRouter.get("/jobs/:name/logs", async (req, res) => {
  const limit = integerQuery(req.query.limit,"limit",50,1,100);
  const offset = integerQuery(req.query.offset,"offset",0);
  const logs = await getJobLogs(req.params.name, limit, offset);
  res.json({ job_name: req.params.name, logs: logs.map(jobLogToDict) });
});
