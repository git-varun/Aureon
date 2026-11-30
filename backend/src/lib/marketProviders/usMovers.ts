import { marketFetch } from "./providerHttp";
import type {MoverOut} from '../market/market';
type Snapshot={rows:MoverOut[];as_of:string|null;warning:string|null};
let cache:{expires:number;data:Snapshot}|null=null;
let pending:Promise<Snapshot>|null=null;
export function parseUSMovers(raw:unknown,direction:'day_gainers'|'day_losers'):MoverOut[]{
 const body=raw as {finance?:{result?:Array<{quotes?:Array<Record<string,unknown>>}>}};
 const quotes=body?.finance?.result?.[0]?.quotes;
 if(!Array.isArray(quotes))return [];
 return quotes.flatMap(q=>{
  if(!q||typeof q!=="object")return [];
  const symbol=q.symbol,price=q.regularMarketPrice,change=q.regularMarketChangePercent,time=q.regularMarketTime;
  if(typeof symbol!=='string'||!symbol||typeof price!=='number'||!Number.isFinite(price)||price<=0||typeof change!=='number'||!Number.isFinite(change)||typeof time!=='number'||!Number.isFinite(time)||Date.now()-time*1000>7*86400000||time*1000>Date.now())return [];
  if((direction==='day_gainers'&&change<=0)||(direction==='day_losers'&&change>=0))return [];
  return [{sym:symbol,name:String(q.longName||q.shortName||symbol),price,dayPct:change/100,ex:String(q.fullExchangeName||q.exchange||'US'),region:'US',class:'stocks',sector:'Unclassified',as_of:new Date(time*1000).toISOString(),source:'yahoo-predefined-screener',day_change_basis:{interval:'provider_reported',quote_as_of:new Date(time*1000).toISOString(),quote_source:'yahoo-predefined-screener',prior_price:null,prior_as_of:null,prior_source:null,unavailable_reason:null}}];
 });
}
/** Provider-defined US screening cohort, not an exchange-wide real-time feed. */
export async function getUSMovers():Promise<Snapshot>{
 if(cache&&cache.expires>Date.now())return cache.data;
 if(pending)return pending;
 pending=(async()=>{
  const ids=['day_gainers','day_losers'] as const;
  const responses=await Promise.allSettled(ids.map(async id=>{const r=await marketFetch("yahoo", `https://query1.finance.yahoo.com/v1/finance/screener/predefined/saved?scrIds=${id}&count=5&region=US&lang=en-US`,{headers:{'user-agent':'Mozilla/5.0'},signal:AbortSignal.timeout(2500)});if(!r.ok)throw new Error(`HTTP ${r.status}`);return parseUSMovers(await r.json(),id);}));
  const rows=responses.flatMap(r=>r.status==='fulfilled'?r.value:[]);
  const data={rows,as_of:rows.map(r=>r.as_of!).sort().at(-1)||null,warning:responses.some(r=>r.status==='rejected')?'US provider snapshot incomplete; available stored observations are also shown':null};
  cache={expires:Date.now()+60000,data};return data;
 })();
 try{return await pending;}finally{pending=null;}
}
