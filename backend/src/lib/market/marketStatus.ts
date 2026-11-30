import {withDeadline} from "../asyncDeadline";
import {logger} from "../logger";
import {analysisQueue} from "../ai/analysisJobs";
import {claudeCompletionQueue} from "../ai/providers/claudeQueue";
import {prisma} from '../../prisma';
import {quotesQueue,watchlistAlertsQueue,scheduledJobsQueue,bulkJobsQueue} from '../jobs/queues';
import {catalogRegionSql} from './catalog';
export async function getMarketCoverage(region='ALL') {
  const groups = await prisma.$queryRaw<Array<{category:string|null; count:number; quoted:number; recent:number; latest:Date|null; sources:string[]}>>`
    SELECT a.asset_class AS category, count(a.id)::int AS count, count(a.quote_symbol)::int AS quoted,
      count(*) FILTER (WHERE a.quoted_price>0 AND a.quoted_price<'Infinity'::numeric AND right(coalesce(a.provider,''),7)<>'_import' AND a.updated_at <= (now() AT TIME ZONE 'UTC') AND a.updated_at > (now() AT TIME ZONE 'UTC') - interval '3 days')::int AS recent,
      max(a.updated_at) FILTER (WHERE right(coalesce(a.provider,''),7)<>'_import' AND a.updated_at <= (now() AT TIME ZONE 'UTC') AND a.quoted_price>0 AND a.quoted_price<'Infinity'::numeric) AS latest, array_remove(array_agg(DISTINCT a.provider), NULL) AS sources
    FROM (SELECT asset.id,asset.asset_class,coalesce(asset.symbol,q.symbol) AS symbol,
      q.symbol AS quote_symbol,q.price AS quoted_price,q.updated_at,q.provider
      FROM market.assets asset FULL JOIN market.latest_quotes q ON q.symbol=asset.symbol) a
    WHERE ${region}='ALL' OR ${catalogRegionSql}=${region}
    GROUP BY a.asset_class ORDER BY a.asset_class`;
  const quoted = groups.reduce((sum,g)=>sum+g.quoted,0);
  const recent = groups.reduce((sum,g)=>sum+g.recent,0);
  return {region,quoted_assets:quoted,recent_quotes:recent,stale_quotes:quoted-recent,
    last_observation:groups.flatMap(g=>g.latest?[g.latest.toISOString()]:[]).sort().at(-1)??null,
    sources:[...new Set(groups.flatMap(g=>g.sources))].sort(),catalog_categories:groups.flatMap(g=>g.category==null?[]:[{category:g.category,count:g.count}]),
    disclosure:'Coverage describes stored observations, not an exchange-wide live feed. Recent quotes are valid dated observations from the past three days. Stored movers compare rolling 24-hour or prior UTC-date observations and omit unavailable changes.'};
}
export async function getMarketServiceStatus(){
 const queues=await Promise.all([quotesQueue,watchlistAlertsQueue,scheduledJobsQueue,bulkJobsQueue,claudeCompletionQueue,analysisQueue].map(async q=>{
   try{const [workers,counts]=await withDeadline(Promise.all([q.getWorkers(),q.getJobCounts('waiting','active','failed')]));return {name:q.name,workers:workers.length,...counts,status:'available'};}
   catch(err){logger.warn({event:'monitoring.queue_unavailable',queue:q.name,err},'Queue diagnostics unavailable');return {name:q.name,workers:null,waiting:null,active:null,failed:null,status:'unavailable'};}
 }));
 let jobs:Array<{jobName:string;status:string;startedAt:Date;resultSummary:unknown}>=[],jobsStatus='available';
 try{jobs=await withDeadline(prisma.jobLog.findMany({where:{status:{in:['RUNNING','PENDING']}},select:{jobName:true,status:true,startedAt:true,resultSummary:true},take:20,orderBy:{startedAt:'desc'}}));}
 catch(err){jobsStatus='unavailable';logger.warn({event:'monitoring.jobs_unavailable',err},'Active job diagnostics unavailable');}
 return {queues,jobs:jobs.map(j=>({...j,age_seconds:Math.round((Date.now()-j.startedAt.getTime())/1000)})),jobs_status:jobsStatus,status:queues.some(q=>q.status==='unavailable')||jobsStatus==='unavailable'?'partial':'available',checked_at:new Date().toISOString()};
}
