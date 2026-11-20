import { prisma } from "../../prisma";

/** All periodic schedules registered by startWorker. Monthly uses the longest
 * calendar interval (31 days); manual-only jobs are deliberately excluded. */
const SCHEDULED_JOBS: Array<{ jobName: string; intervalMinutes: number }> = [
  { jobName: "sweep_stale_job_logs", intervalMinutes: 30 },
  { jobName: "refresh_tracked_universe", intervalMinutes: 24 * 60 },
  { jobName: "refresh_mutual_fund_navs", intervalMinutes: 24 * 60 },
  { jobName: "refresh_prices", intervalMinutes: 60 },
  { jobName: "daily_briefing", intervalMinutes: 24*60 },
  { jobName: "weekly_briefing", intervalMinutes: 7*24*60 },
  { jobName: "monthly_briefing", intervalMinutes: 31*24*60 },
  { jobName: "refresh_fundamentals", intervalMinutes: 24*60 },
  { jobName: "fetch_news", intervalMinutes: 4*60 },
  { jobName: "generate_snapshot_history", intervalMinutes: 24*60 },
];

/** Multiplier applied to intervalMinutes to decide "stale". 1.5x gives room
 * for a job that's merely running a bit long or slightly late without
 * false-alarming, while still catching the missed-cycle gap this exists to
 * catch (confirmed live: upsertJobScheduler skipped two full cycles — an
 * ~88min gap on a 30min schedule — after a worker restart against warm
 * Redis state; see taskforcesh/bullmq#3048, #3197, #3381, #3430, #2466). */
const STALENESS_MULTIPLIER = 1.5;

export interface ScheduledJobHealth {
  job_name: string;
  status: "healthy" | "stale" | "never_run" | "disabled";
  minutes_since_last_success: number | null;
  expected_interval_minutes: number;
}

/** Real check against config.job_logs — no synthetic/assumed-healthy
 * fallback. A job that has never recorded a SUCCESS row reports
 * "never_run", not "healthy". */
export async function getScheduledJobHealth(): Promise<ScheduledJobHealth[]> {
  const results: ScheduledJobHealth[] = [];

  const configs=await prisma.jobConfig.findMany({select:{jobName:true,enabled:true}});
  const disabled=new Set(configs.filter(c=>!c.enabled).map(c=>c.jobName));
  const successes=await prisma.jobLog.groupBy({by:['jobName'],where:{jobName:{in:SCHEDULED_JOBS.map(j=>j.jobName)},status:'SUCCESS'},_max:{startedAt:true}});
  const byJob=new Map(successes.map(row=>[row.jobName,row._max.startedAt]));
  for (const { jobName, intervalMinutes } of SCHEDULED_JOBS) {
    if(disabled.has(jobName)){results.push({job_name:jobName,status:"disabled",minutes_since_last_success:null,expected_interval_minutes:intervalMinutes});continue;}
    const lastSuccess = byJob.get(jobName);

    if (!lastSuccess) {
      results.push({
        job_name: jobName,
        status: "never_run",
        minutes_since_last_success: null,
        expected_interval_minutes: intervalMinutes,
      });
      continue;
    }

    const minutesSince = (Date.now() - lastSuccess.getTime()) / 60_000;
    const staleThreshold = intervalMinutes * STALENESS_MULTIPLIER;

    results.push({
      job_name: jobName,
      status: minutesSince > staleThreshold ? "stale" : "healthy",
      minutes_since_last_success: Math.round(minutesSince * 10) / 10,
      expected_interval_minutes: intervalMinutes,
    });
  }

  return results;
}

/** Collapses getScheduledJobHealth() into one status string, matching the
 * style of monitoring.ts's other dependency checks (e.g. checkBullmqWorkers)
 * so it slots into getDependenciesStatus/getHealth's existing shape. */
export async function checkScheduledJobsHealth(): Promise<string> {
  const jobs = await getScheduledJobHealth();
  const problems = jobs.filter((j) => j.status !== "healthy" && j.status !== "disabled");
  if (problems.length === 0) return "healthy";
  return problems
    .map((j) =>
      j.status === "never_run"
        ? `${j.job_name}: never run`
        : `${j.job_name}: stale (${j.minutes_since_last_success}min since last success, expected <=${Math.round(j.expected_interval_minutes * STALENESS_MULTIPLIER)}min)`,
    )
    .join("; ");
}
