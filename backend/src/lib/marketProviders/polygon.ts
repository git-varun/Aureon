import { dailyBar, historyDays, type DailyHistoryRow } from "./history";
import { createHash } from "node:crypto";
import { isProviderCoolingDown, setProviderCooldown } from "./redisRateLimit";
import { marketFetch } from "./providerHttp";
import {ConfigurationError,ProviderError} from '../errors';
import {getDecryptedKey} from '../settings/providers';
import type {NormalizedQuote} from './types';

// Stable storage/routing ID preserves saved Polygon credentials and existing jobs.
const PROVIDER_NAME='polygon';
const BASE='https://api.massive.com';
async function resolvedKey():Promise<string|undefined> {
 return (await getDecryptedKey(PROVIDER_NAME,'api_key')) ?? (process.env.MASSIVE_API_KEY || process.env.POLYGON_API_KEY);
}
function validKey(key:string|undefined):key is string {
 return !!key && !['none','your_polygon_api_key','your_massive_api_key'].includes(key.toLowerCase());
}
async function request(path:string,key:string,timeout:number) {
 return marketFetch("polygon", `${BASE}${path}`,{headers:{Authorization:`Bearer ${key}`},signal:AbortSignal.timeout(timeout)});
}
function timestamp(value:unknown,divisor:number):Date {
 if(typeof value!=='number'||!Number.isFinite(value)||value<=0)throw new ProviderError('Massive returned no valid observation timestamp');
 const date=new Date(Math.floor(value/divisor));
 if(!Number.isFinite(date.getTime()))throw new ProviderError('Massive returned an invalid observation timestamp');
 return date;
}
function price(value:unknown):number {
 if(typeof value!=='number'||!Number.isFinite(value)||value<=0)throw new ProviderError('Massive returned no valid price');
 return value;
}
/** Last trade where entitled; otherwise genuine previous-session OHLC on Basic/Starter. */
export async function getQuote(symbol:string):Promise<NormalizedQuote> {
 const key=await resolvedKey();
 if(!validKey(key))throw new ConfigurationError('Massive API key is not configured');
 const ticker=encodeURIComponent(symbol.replace(/^([A-Z]{1,5})-([A-Z])$/,'$1.$2'));
 try {
  // Key-scoped state is shared by API and workers; a changed key retries immediately.
  const entitlement = `polygon:last_trade:${createHash("sha256").update(key).digest("hex").slice(0,24)}`;
  let res = await isProviderCoolingDown(entitlement) ? null : await request(`/v2/last/trade/${ticker}`,key,5000);
  if(res === null || res.status===403){
   if(res?.status === 403) await setProviderCooldown(entitlement,3600);
   // A valid key can lack live-trade entitlement. Preserve the published bar date.
   res=await request(`/v2/aggs/ticker/${ticker}/prev?adjusted=false`,key,10000);
   if(!res.ok)throw new ProviderError(`Massive previous-close request failed: HTTP ${res.status}`);
   const data=await res.json() as {results?:Array<{c?:number;v?:number;t?:number}>};
   const bar=data.results?.[0];
   if(!bar)throw new ProviderError(`No previous-session price returned from Massive for ${symbol}`);
   return {symbol,provider:PROVIDER_NAME,price:price(bar.c),volume:bar.v??null,timestamp:timestamp(bar.t,1),currency:'USD',retrievedAt:new Date(),priceKind:'previous_close'};
  }
  if(!res.ok)throw new ProviderError(`Massive last-trade request failed: HTTP ${res.status}`);
  const data=await res.json() as {results?:{p?:number;s?:number;t?:number}};
  const trade=data.results;
  return {symbol,provider:PROVIDER_NAME,price:price(trade?.p),volume:trade?.s??null,timestamp:timestamp(trade?.t,1000000),currency:'USD',retrievedAt:new Date(),priceKind:'trade'};
 }catch(e){
  if(e instanceof ProviderError)throw e;
  // Never include a URL, response body or credential in connector errors.
  throw new ProviderError(`Massive quote request failed for ${symbol}: ${e instanceof Error && e.name==='TimeoutError'?'request timed out':'provider unavailable'}`);
 }
}
/** Reference endpoint is included in Basic; connection is separate from quote entitlement. */
export async function healthCheck():Promise<boolean> {
 const key=await resolvedKey();
 if(!validKey(key))return false;
 try{
  const res=await request('/v3/reference/tickers/AAPL',key,5000);
  if(!res.ok)return false;
  const data=await res.json() as {status?:string;results?:{ticker?:string}};
  return data.status==='OK' && data.results?.ticker==='AAPL';
 }catch{return false;}
}

/** Daily US aggregates where the saved plan permits them. */
export async function getPriceHistory(symbol:string,period="1y",interval="1d"):Promise<DailyHistoryRow[]> {
 if(interval!=="1d")throw new ProviderError("Massive history supports daily bars only");
 const key=await resolvedKey();
 if(!validKey(key))throw new ConfigurationError("Massive API key is not configured");
 const end=new Date(),start=new Date(end.getTime()-historyDays(period)*86400_000);
 const ticker=encodeURIComponent(symbol.replace(/^([A-Z]{1,5})-([A-Z])$/,'$1.$2'));
 const res=await request(`/v2/aggs/ticker/${ticker}/range/1/day/${start.toISOString().slice(0,10)}/${end.toISOString().slice(0,10)}?adjusted=false&sort=asc&limit=50000`,key,5000);
 if(!res.ok)throw new ProviderError(`Massive history HTTP ${res.status}`);
 const data=await res.json() as {results?:Array<{t?:number;c?:number;v?:number;o?:number;h?:number;l?:number}>};
 if(!Array.isArray(data.results))throw new ProviderError("Massive returned no daily bars");
 return data.results.map(row=>dailyBar(row.t,row.c,row.v,row.o,row.h,row.l)).filter((row):row is DailyHistoryRow=>row!==null);
}
