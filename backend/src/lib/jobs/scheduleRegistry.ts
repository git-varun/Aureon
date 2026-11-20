/** All periodic schedules registered by startWorker. Monthly uses the longest
 * calendar interval (31 days); manual-only jobs are deliberately excluded. */
export const SCHEDULED_JOBS: Array<{ jobName: string; intervalMinutes: number }> = [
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
