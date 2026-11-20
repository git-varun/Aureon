import {afterEach,describe,it,expect,vi} from 'vitest';
import {prisma} from '../../prisma';
import {getScheduledJobHealth,checkScheduledJobsHealth} from './scheduleHealth';
afterEach(()=>vi.restoreAllMocks());
describe('scheduled coverage',()=>{
 it('covers all ten periodic jobs and keeps disabled work out of stale alarms with batched reads',async()=>{
  vi.spyOn(prisma.jobConfig,'findMany').mockResolvedValue([{jobName:'monthly_briefing',enabled:false}] as never);
  const group=vi.spyOn(prisma.jobLog,'groupBy').mockResolvedValue([{jobName:'refresh_prices',_max:{startedAt:new Date()}}] as never);
  const rows=await getScheduledJobHealth();expect(rows).toHaveLength(10);
  expect(rows.find(r=>r.job_name==='monthly_briefing')?.status).toBe('disabled');expect(rows.find(r=>r.job_name==='refresh_prices')?.status).toBe('healthy');
  expect(rows.find(r=>r.job_name==='fetch_news')?.status).toBe('never_run');expect(group).toHaveBeenCalledTimes(1);
  expect(await checkScheduledJobsHealth()).not.toContain('monthly_briefing');
 });
});
