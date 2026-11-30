import {afterEach,describe,expect,it,vi} from 'vitest';
import {prisma} from '../../prisma';
import {quotesQueue,bulkJobsQueue,watchlistAlertsQueue} from '../jobs/queues';
import {getMarketServiceStatus} from './marketStatus';
import {withDeadline} from '../asyncDeadline';
afterEach(()=>{vi.restoreAllMocks();vi.useRealTimers();});
describe('honest bounded service diagnostics',()=>{
 it('retains healthy queue reads when one queue is unavailable',async()=>{
  vi.spyOn(quotesQueue,'getWorkers').mockRejectedValueOnce(new Error('Redis unavailable'));
  const status=await getMarketServiceStatus();
  expect(status.queues).toHaveLength(6);
  for(const queue of [bulkJobsQueue,watchlistAlertsQueue])expect(status.queues.find(q=>q.name===queue.name)).toMatchObject({status:'available',workers:expect.any(Number)});
  expect(status.status).toBe('partial');expect(status.queues.find(q=>q.name===quotesQueue.name)).toMatchObject({status:'unavailable',workers:null,active:null,waiting:null});expect(status.queues.some(q=>q.status==='available')).toBe(true);
 });
 it('distinguishes unavailable job history from a genuine empty result',async()=>{
  vi.spyOn(prisma.jobLog,'findMany').mockRejectedValueOnce(new Error('Database unavailable'));
  const status=await getMarketServiceStatus();expect(status).toMatchObject({status:'partial',jobs_status:'unavailable',jobs:[]});
 });
 it('bounds a diagnostic read without reporting fabricated zeroes',async()=>{
  vi.useFakeTimers();const result=withDeadline(new Promise<never>(()=>{}),100);const checked=expect(result).rejects.toThrow('timed out');await vi.advanceTimersByTimeAsync(100);await checked;
 });
});
