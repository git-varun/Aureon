import {operationEpoch} from "../../prisma";
import {findAssetIdentity,resolveAssetIdentity} from './assetIdentity';
import {requestContext} from "../requestContext";
import {randomUUID} from 'node:crypto';
import {prisma} from '../../prisma';
import {scheduledJobsQueue} from '../jobs/queues';
import {NotFoundError,ValidationError,ProviderError,ConfigurationError} from '../errors';
import {backfillHistory} from './backfillHistory';
import {resolveQuoteProvider} from '../marketProviders/routing';
import {wrapJobExecution} from '../jobs/wrapJobExecution';
const jobName='asset_price_history';
export async function queueAssetHistory(symbolRaw:string) {
 const asset=await resolveAssetIdentity(symbolRaw);
 const symbol=asset.symbol;
 if(['nps','epf'].includes(asset.assetClass)||/^(NPS-|EPF-|MANUAL-)/.test(symbol))throw new ValidationError('This holding uses statement history; daily market-price backfill is not applicable.');
 if(!(await scheduledJobsQueue.getWorkers()).length)throw new ConfigurationError('Market worker is offline. Start bun run worker.');
 const [existing]=await prisma.$queryRaw<Array<{id:number;taskId:string|null}>>`
   SELECT id,task_id AS "taskId" FROM config.job_logs WHERE job_name=${jobName} AND status IN ('PENDING','RUNNING')
     AND CASE WHEN result_summary->>'asset_id' IS NOT NULL THEN result_summary->>'asset_id'=${asset.id}
              ELSE result_summary->>'symbol'=${symbol} END
   ORDER BY started_at DESC,id DESC LIMIT 1`;
 if(existing?.taskId) {
  const queued=await scheduledJobsQueue.getJob(existing.taskId),state=await queued?.getState();
  if(state==='waiting'||state==='active'||state==='delayed')return {status:'queued',symbol,task_id:existing.taskId};
  await prisma.jobLog.update({where:{id:existing.id},data:{status:'FAILED',endedAt:new Date(),errorMessage:'Previous queue entry is no longer active; replaced by a retry.'}});
 }
 const taskId=randomUUID();
 const log=await prisma.jobLog.create({data:{jobName,taskId,status:'PENDING',resultSummary:{symbol,asset_id:asset.id}}});
 try {await scheduledJobsQueue.add('assetPriceHistory',{epoch: await operationEpoch(), logId:log.id,symbol,assetId:asset.id,requestId:requestContext.getStore()?.requestId},{jobId:taskId});}
 catch(error){await prisma.jobLog.update({where:{id:log.id},data:{status:'FAILED',endedAt:new Date(),errorMessage:'Could not queue price history; retry.'}});throw error;}
 return {status:'queued',symbol,task_id:taskId};
}
export async function runAssetHistory(logId:number,queuedSymbol:string,assetId?:string) {
 await wrapJobExecution(jobName,logId,async()=>{
  const asset=assetId ? await prisma.asset.findUniqueOrThrow({where:{id:assetId}}) : await resolveAssetIdentity(queuedSymbol);
  const symbol=asset.symbol;
  const provider=asset.assetClass==='mutual_fund'?'mfapi':resolveQuoteProvider(symbol,asset.assetClass);
  const rows=await backfillHistory(asset.id,symbol,provider);
  if(!rows)throw new ProviderError('No historical observations returned. Check exact asset coverage, provider access and free-tier limits; then retry.');
  const {getTechnicalsFromHistory}=await import('./assets');
  const technicals=await getTechnicalsFromHistory(symbol);
  let evaluation='insufficient_history';
  if(technicals.rsi!=null) {
    const {evaluateStoredAsset}=await import('./evaluateAsset');
    await evaluateStoredAsset(symbol,false);evaluation='updated';
  }
  return {symbol,asset_id:asset.id,provider,observations_processed:rows,daily_observations:technicals.sample_size,signal_ready:technicals.rsi!=null,evaluation,required_daily_closes:15};
 });
}
export async function assetHistoryStatus(symbol:string,taskId:string) {
 const asset=await findAssetIdentity(symbol);
 const log=await prisma.jobLog.findFirst({where:{jobName,taskId}});
 const summary=log?.resultSummary as {asset_id?:string;symbol?:string}|null;
 const matches=summary?.asset_id && asset ? summary.asset_id===asset.id
   : summary?.symbol===(asset?.symbol??symbol.trim()) || (!asset && summary?.symbol===symbol.trim().toUpperCase());
 if(!log || !matches)throw new NotFoundError('Price-history job not found');
 return {task_id:taskId,status:log.status,error:log.errorMessage,result:log.resultSummary};
}
