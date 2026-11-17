import { prisma } from "../../prisma";
import { Prisma, jobstatus } from "../../generated/prisma";
import type { JobConfig, JobLog } from "../../generated/prisma";

/** Port of ConfigService.get_job. */
export async function getJob(jobName: string): Promise<JobConfig | null> {
  return prisma.jobConfig.findUnique({ where: { jobName } });
}

/** Port of ConfigService.mark_job_ran — single source of truth for
 * JobConfig.last_run_at, called by wrapJobExecution on every execution path
 * (beat-fired or manually dispatched), mirroring Python's own comment on why
 * this must not be a manual-dispatch-only call. */
export async function markJobRan(jobName: string): Promise<void> {
  await prisma.jobConfig.updateMany({ where: { jobName }, data: { lastRunAt: new Date() } });
}

/** Port of ConfigService.log_job_start. */
export async function logJobStart(jobName: string, taskId?: string | null): Promise<JobLog> {
  return prisma.jobLog.create({
    data: { jobName, status: "RUNNING", taskId: taskId ?? null },
  });
}

/** Port of ConfigService.log_job_end. duration_ms is computed the same way
 * Python does — ended_at minus started_at, in whole milliseconds. */
export async function logJobEnd(
  logId: number,
  status: "SUCCESS" | "FAILED" | "SKIPPED",
  options: { error?: string | null; result?: Record<string, unknown> | null } = {},
): Promise<void> {
  const log = await prisma.jobLog.findUnique({ where: { id: logId } });
  if (!log) return;
  const endedAt = new Date();
  const durationMs = log.startedAt ? endedAt.getTime() - log.startedAt.getTime() : null;
  await prisma.jobLog.update({
    where: { id: logId },
    data: {
      status,
      errorMessage: options.error ?? null,
      resultSummary: ({...(log.resultSummary && typeof log.resultSummary === "object" && !Array.isArray(log.resultSummary) ? log.resultSummary : {}), ...(options.result ?? {})} as Prisma.InputJsonValue),
      endedAt,
      durationMs,
    },
  });
}

/** Port of ConfigService.sweep_stale_running_jobs — marks RUNNING job_logs
 * rows older than timeoutSeconds as FAILED (a worker crash/kill mid-task
 * never reaches logJobEnd's finally block, so the row would otherwise stay
 * RUNNING forever). Returns the number of rows marked. */
export async function sweepStaleRunningJobs(timeoutSeconds: number): Promise<number> {
  const cutoff = new Date(Date.now() - timeoutSeconds * 1000);
  const pending=await prisma.jobLog.findMany({where:{status:"PENDING",startedAt:{lt:cutoff}}});
  if(pending.length){
    const {analysisQueue}=await import("../ai/analysisJobs");
    const {scheduledJobsQueue}=await import("./queues");
    for(const log of pending){
      const queue=log.jobName==="asset_ai_analysis"?analysisQueue:scheduledJobsQueue;
      const job=log.taskId?await queue.getJob(log.taskId):null;
      const state=job?await job.getState():"missing";
      if(["completed","failed","missing"].includes(state))await prisma.jobLog.update({where:{id:log.id},data:{status:state==="completed"?"SUCCESS":"FAILED",endedAt:new Date(),errorMessage:state==="completed"?null:job?.failedReason || "Queue entry missing; retry the job explicitly"}});
    }
  }
  const stale = await prisma.jobLog.findMany({ where: { status: "RUNNING", startedAt: { lt: cutoff } } });
  if (stale.length === 0) return 0;

  const now = new Date();
  await prisma.$transaction(
    stale.map((log) =>
      prisma.jobLog.update({
        where: { id: log.id },
        data: {
          status: "FAILED",
          errorMessage: `Marked FAILED by stale-job sweep — still RUNNING after ${timeoutSeconds}s with no completion (worker likely crashed or was restarted mid-task)`,
          endedAt: now,
          durationMs: log.startedAt ? now.getTime() - log.startedAt.getTime() : null,
        },
      }),
    ),
  );
  return stale.length;
}

/** Port of ConfigService.get_job_logs. job_name=null queries across all jobs
 * (backs GET /config/jobs/logs — must stay registered before the
 * /jobs/:job_name dynamic route, see routes/settings/jobs.ts). */
export async function getJobLogs(jobName: string | null, limit: number, offset: number, status?: string): Promise<JobLog[]> {
  return prisma.jobLog.findMany({
    where: {...(jobName ? { jobName } : {}), ...(status ? {status: status as jobstatus} : {})},
    orderBy: { startedAt: "desc" },
    take: limit,
    skip: offset,
  });
}

/** Port of ConfigService.get_job_logs' total count. */
export async function countJobLogs(jobName: string | null, status?: string): Promise<number> {
  return prisma.jobLog.count({ where: {...(jobName ? { jobName } : {}), ...(status ? {status: status as jobstatus} : {})} });
}

/** Port of ConfigService.update_job. */
export async function updateJob(jobName: string, enabled: boolean): Promise<void> {
  await prisma.jobConfig.updateMany({ where: { jobName }, data: { enabled } });
}

/** Port of ConfigService.get_last_successful_run — most recent SUCCESS
 * JobLog for job_name, independent of whether a later run failed. Used where
 * "days since it last actually worked" matters more than "status of the most
 * recent attempt" (GET /portfolio/sync/status). */
export async function getLastSuccessfulRun(jobName: string): Promise<{ started_at: string | null; ended_at: string | null } | null> {
  const log = await prisma.jobLog.findFirst({ where: { jobName, status: "SUCCESS" }, orderBy: { startedAt: "desc" } });
  if (!log) return null;
  return { started_at: log.startedAt ? log.startedAt.toISOString() : null, ended_at: log.endedAt ? log.endedAt.toISOString() : null };
}
