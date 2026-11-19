import {withDeadline} from "../asyncDeadline";
import {logger} from "../logger";
import {analysisQueue} from "../ai/analysisJobs";
import {claudeCompletionQueue} from "../ai/providers/claudeQueue";
import {prisma} from '../../prisma';
import {quotesQueue,scheduledJobsQueue} from '../jobs/queues';
import {inferExchangeRegion} from '../currency';
export async function getMarketCoverage(region='ALL') {
  const quotes=await prisma.latestQuote.findMany({select:{symbol:true,updatedAt:true,provider:true}});
  const scoped=quotes.filter(q=>region==='ALL'||inferExchangeRegion(q.symbol).region===region);
  const fresh=scoped.filter(q=>Date.now()-q.updatedAt.getTime()<3*86400000);
  const assets=await prisma.asset.groupBy({by:['assetClass'],_count:true});
  return {region,quoted_assets:scoped.length,recent_quotes:fresh.length,stale_quotes:scoped.length-fresh.length,
    last_observation:scoped.reduce((a:string|null,q)=>!a||q.updatedAt.toISOString()>a?q.updatedAt.toISOString():a,null),
    sources:[...new Set(scoped.map(q=>q.provider).filter(Boolean))],catalog_categories:assets.map(a=>({category:a.assetClass,count:a._count})),
    disclosure:'Coverage describes stored observations, not an exchange-wide live feed. Gainers/losers require a prior trading-day close; stale or missing comparisons are omitted.'};
}
export async function getMarketServiceStatus(){
 const queues=await Promise.all([quotesQueue,scheduledJobsQueue,claudeCompletionQueue,analysisQueue].map(async q=>{
   try{const [workers,counts]=await withDeadline(Promise.all([q.getWorkers(),q.getJobCounts('waiting','active','failed')]));return {name:q.name,workers:workers.length,...counts,status:'available'};}
   catch(err){logger.warn({event:'monitoring.queue_unavailable',queue:q.name,err},'Queue diagnostics unavailable');return {name:q.name,workers:null,waiting:null,active:null,failed:null,status:'unavailable'};}
 }));
 let jobs:Array<{jobName:string;status:string;startedAt:Date;resultSummary:unknown}>=[],jobsStatus='available';
 try{jobs=await withDeadline(prisma.jobLog.findMany({where:{status:{in:['RUNNING','PENDING']}},select:{jobName:true,status:true,startedAt:true,resultSummary:true},take:20,orderBy:{startedAt:'desc'}}));}
 catch(err){jobsStatus='unavailable';logger.warn({event:'monitoring.jobs_unavailable',err},'Active job diagnostics unavailable');}
 return {queues,jobs:jobs.map(j=>({...j,age_seconds:Math.round((Date.now()-j.startedAt.getTime())/1000)})),jobs_status:jobsStatus,status:queues.some(q=>q.status==='unavailable')||jobsStatus==='unavailable'?'partial':'available',checked_at:new Date().toISOString()};
}
