import {beforeEach,afterEach,describe,it,expect,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
const download=vi.hoisted(()=>vi.fn());vi.mock('./backfillHistory',()=>({backfillHistory:download}));
import {prisma} from '../../prisma';
import {scheduledJobsQueue} from '../jobs/queues';
import {queueAssetHistory,runAssetHistory,assetHistoryStatus} from './historyJobs';
let id:string,symbol:string;
beforeEach(async()=>{id=randomUUID();symbol=('JOB-'+id).toUpperCase();const now=new Date();await prisma.asset.create({data:{id,symbol,name:symbol,assetClass:'equity',createdAt:now,updatedAt:now}});vi.spyOn(scheduledJobsQueue,'getWorkers').mockResolvedValue([{}] as never);vi.spyOn(scheduledJobsQueue,'add').mockResolvedValue({} as never);download.mockResolvedValue(10);});
afterEach(async()=>{vi.restoreAllMocks();await prisma.jobLog.deleteMany({where:{jobName:'asset_price_history',resultSummary:{path:['asset_id'],equals:id}}});await prisma.asset.delete({where:{id}});});
describe('observable price-history jobs',()=>{
 it('queues a real task ID and returns its persisted status',async()=>{
  const queued=await queueAssetHistory(symbol.toLowerCase());const status=await assetHistoryStatus(symbol,queued.task_id);
  expect(status.status).toBe('PENDING');expect(scheduledJobsQueue.add).toHaveBeenCalledWith('assetPriceHistory',expect.objectContaining({symbol:symbol.toUpperCase()}),expect.objectContaining({jobId:queued.task_id}));
 });
 it('records successful downloads with insufficient samples without claiming an RSI exists',async()=>{
  // Stored observations reflect the downloader output, including newly listed assets.
  symbol=symbol.toUpperCase();await prisma.asset.update({where:{id},data:{symbol}});
  await prisma.priceHistory.createMany({data:Array.from({length:10},(_,i)=>({id:randomUUID(),assetId:id,symbol,price:100+i,timestamp:new Date(Date.UTC(2026,0,i+1))}))});
  const job=await queueAssetHistory(symbol);const log=await prisma.jobLog.findFirstOrThrow({where:{taskId:job.task_id}});
  await runAssetHistory(log.id,symbol);
  expect(await assetHistoryStatus(symbol,job.task_id)).toMatchObject({status:'SUCCESS',result:{daily_observations:10,signal_ready:false,required_daily_closes:15}});
 });
 it('marks an empty provider response failed instead of reporting a completed backfill',async()=>{
  symbol=symbol.toUpperCase();await prisma.asset.update({where:{id},data:{symbol}});download.mockResolvedValue(0);
  const job=await queueAssetHistory(symbol),log=await prisma.jobLog.findFirstOrThrow({where:{taskId:job.task_id}});
  await expect(runAssetHistory(log.id,symbol)).rejects.toThrow('No historical observations');
  expect((await assetHistoryStatus(symbol,job.task_id)).status).toBe('FAILED');
 });
});
