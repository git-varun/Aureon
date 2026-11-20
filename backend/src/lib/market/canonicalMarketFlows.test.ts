import {afterAll,beforeAll,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {prisma} from '../../prisma';
import {scheduledJobsQueue} from '../jobs/queues';
import {getRecentNews,linkNewsAssets} from '../news/news';
import {getBatch} from './assets';
import {validateResearchBasket} from './createBasket';
import {assetHistoryStatus,queueAssetHistory} from './historyJobs';
import {getThemesForSymbol,type CustomTheme} from './themes';

const token='raw-'+randomUUID().slice(0,8),ticker=token.toUpperCase(),india='IN'+randomUUID().slice(0,6).toUpperCase();
const names=[token,ticker,india+'.NS',india+'.BO'],ids=names.map(()=>randomUUID());
const newsIds:number[]=[],taskIds:string[]=[];
beforeAll(async()=>{
 const now=new Date();
 await prisma.asset.createMany({data:names.slice(0,3).map((symbol,i)=>({id:ids[i],symbol,name:symbol,assetClass:i===0?'crypto':'equity',createdAt:now,updatedAt:now}))});
 await prisma.latestQuote.createMany({data:names.slice(0,3).map((symbol,i)=>({symbol,assetId:ids[i],price:10+i,createdAt:now,updatedAt:now}))});
});
afterAll(async()=>{
 vi.restoreAllMocks();
 await prisma.jobLog.deleteMany({where:{taskId:{in:taskIds}}});
 await prisma.news.deleteMany({where:{id:{in:newsIds}}});
 await prisma.latestQuote.deleteMany({where:{symbol:{in:names}}});
 await prisma.asset.deleteMany({where:{id:{in:ids}}});
});
it('preserves two case-distinct catalog identities, maps aliases and detects duplicate weights',async()=>{
 const batch=await getBatch([token,ticker,india]);
 for(const [i,key] of [token,ticker,india].entries()) expect(batch[key].asset).toMatchObject({sym:names[i],price:10+i});
 const valid=await validateResearchBasket({name:'Case-sensitive',weights:{[token]:.4,[ticker]:.3,[india]:.3}});
 expect(valid.weights).toEqual({[token]:.4,[ticker]:.3,[names[2]]:.3});
 await expect(validateResearchBasket({name:'Duplicate',weights:{[india]:.4,[names[2]]:.6}})).rejects.toThrow('same catalog asset');
 const theme:CustomTheme={id:token,name:'Crypto',desc:'Test',symbols:[token],weights:{[token]:1},inception_date:null,ret1m:null,count:1,owner_id:'fixture',forked_from:null};
 expect(await getThemesForSymbol(token,{[token]:theme})).toMatchObject([{id:token,weight:1}]);
 expect(await getThemesForSymbol(ticker,{[token]:theme})).toEqual([]);
 expect((await getThemesForSymbol('sgov',{})).some(t=>t.id==='rate-cut')).toBe(true);
});
it('reads linked IDs and exact legacy news tokens without conflating case, substrings or missing catalog rows',async()=>{
 for(const symbol of [token,ticker,'X'+token,null,'OLD'+ticker]) {
  const row=await prisma.news.create({data:{title:'News identity',source:'fixture',symbols:symbol}});
  newsIds.push(row.id);
 }
 await prisma.news_assets.create({data:{news_id:newsIds[3],asset_id:ids[0]}});
 await linkNewsAssets(token);
 expect((await getRecentNews(token)).map(a=>a.id).sort()).toEqual([newsIds[0],newsIds[3]].sort());
 expect((await getRecentNews(ticker)).map(a=>a.id)).toEqual([newsIds[1]]);
 expect((await getRecentNews('old'+token)).map(a=>a.id)).toEqual([newsIds[4]]);
});
it('locates history receipts by stable ID and retains legacy symbol-only receipts',async()=>{
 vi.spyOn(scheduledJobsQueue,'getWorkers').mockResolvedValue([{}] as never);
 vi.spyOn(scheduledJobsQueue,'add').mockResolvedValue({} as never);
 const queued=await queueAssetHistory(token);
 taskIds.push(queued.task_id);
 expect(scheduledJobsQueue.add).toHaveBeenCalledWith('assetPriceHistory',expect.objectContaining({symbol:token,assetId:ids[0]}),expect.anything());
 expect((await assetHistoryStatus(token,queued.task_id)).status).toBe('PENDING');
 await expect(assetHistoryStatus(ticker,queued.task_id)).rejects.toThrow('not found');
 const legacy=randomUUID();taskIds.push(legacy);
 await prisma.jobLog.create({data:{jobName:'asset_price_history',taskId:legacy,status:'SUCCESS',resultSummary:{symbol:names[2]}}});
 expect((await assetHistoryStatus(india,legacy)).status).toBe('SUCCESS');
});
it('rejects ambiguous bare Indian tickers consistently',async()=>{
 const now=new Date();
 await prisma.asset.create({data:{id:ids[3],symbol:names[3],name:'BSE',assetClass:'equity',createdAt:now,updatedAt:now}});
 for(const work of [()=>getBatch([india]),()=>getRecentNews(india),()=>validateResearchBasket({name:'Ambiguous',weights:{[india]:1}}),()=>getThemesForSymbol(india,{}),()=>queueAssetHistory(india)]) await expect(work()).rejects.toThrow('Ambiguous');
});
