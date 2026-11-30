import express from 'express';
import {randomUUID} from 'node:crypto';
import type {Server} from 'node:http';
import type {AddressInfo} from 'node:net';
import {afterAll,beforeAll,expect,it,vi} from 'vitest';
import {prisma} from '../../prisma';
import {assetsRouter} from '../../routes/market/assets';
import {errorHandler} from '../errorHandler';
import {getAureonAsset,getBatch} from './assets';
import {getCatalogPage} from './catalog';
import {getMovers} from './market';
import {getMarketCoverage} from './marketStatus';
import {getSectorDetail,getSectors} from '../marketProviders/sectors';
import {fetchAssetInfo} from '../watchlist/assetInfo';
import {comparisonBasis,readDayChanges} from './dayChange';

vi.mock('../marketProviders/yahoo',async importOriginal=>({...await importOriginal<typeof import('../marketProviders/yahoo')>(), getMarketChart:vi.fn(async()=>({bars:[],quote:null}))}));
const run=randomUUID().slice(0,8),sector='Day comparison '+run;
const classes=['equity','crypto','stablecoin','crypto_futures'],symbols=['EQ'+run+'.NS','raw-'+run,'STB'+run,'FUT'+run],ids=symbols.map(()=>randomUUID());
const hour=3600000,now=new Date(Date.now()-60000),target=new Date(now.getTime()-24*hour);
const previousDayEnd=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate())-1);
let server:Server,base:string;
beforeAll(async()=>{
 await prisma.asset.createMany({data:symbols.map((symbol,i)=>({id:ids[i],symbol,name:symbol,assetClass:classes[i],metadata:{sector},createdAt:now,updatedAt:now}))});
 await prisma.latestQuote.createMany({data:symbols.map((symbol,i)=>({assetId:ids[i],symbol,price:125,provider:'fixture',createdAt:now,updatedAt:now}))});
 await prisma.priceHistory.createMany({data:symbols.flatMap((symbol,i)=>[
   {price:100,timestamp:target},{price:80,timestamp:new Date(target.getTime()-hour)},{price:50,timestamp:previousDayEnd},
   {price:124,timestamp:new Date(now.getTime()-1000)},
 ].map(row=>({id:randomUUID(),assetId:ids[i],symbol,...row})))});
 const app=express();app.use(assetsRouter,errorHandler);server=app.listen(0,'127.0.0.1');
 await new Promise<void>(resolve=>server.once('listening',resolve));base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
});
afterAll(async()=>{
 if(server)await new Promise<void>(resolve=>server.close(()=>resolve()));
 await prisma.latestQuote.deleteMany({where:{symbol:{in:symbols}}});
 await prisma.asset.deleteMany({where:{id:{in:ids}}});
});
it('returns the same quote, interval, prior date and fractional change across market and watchlist reads',async()=>{
 const batch=await getBatch(symbols),watchlist=await fetchAssetInfo(symbols),constituents=(await getSectorDetail(sector)).constituents;
 for(const [i,symbol] of symbols.entries()) {
  const expected=i===0?1.5:.25, prior=i===0?previousDayEnd:target;
  const basis={interval:i===0?'prior_utc_day':'rolling_24h',quote_as_of:now.toISOString(),quote_source:'fixture',prior_as_of:prior.toISOString(),prior_source:null};
  const catalog=(await getCatalogPage({search:symbol})).items.find(r=>r.sym===symbol);
  const asset=await getAureonAsset(symbol,null);
  for(const row of [batch[symbol].asset,watchlist.get(symbol),constituents.find(r=>r.symbol===symbol),catalog,asset]) expect(row).toMatchObject({dayPct:expected,day_change_basis:basis});
  const response=await fetch(base+'/assets/'+symbol+'/quote'); expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({price:125,day_change_pct:expected,day_change_basis:basis,previous_close:i===0?50:100});
  expect(watchlist.get(symbol)?.previousClose).toBe(i===0?50:100);
  expect((await getMovers(i===0?'IN':'GLOBAL')).gainers.find(r=>r.sym===symbol)).toMatchObject({dayPct:expected,day_change_basis:basis});
 }
 expect((await getSectors()).find(s=>s.name===sector)?.dayPct).toBe(.5625);
});
it('excludes stale, future, undated import and nonfinite comparisons and reports coverage honestly',async()=>{
 const baseline=await getMarketCoverage('IN');
 const symbol=symbols[0];
 for(const data of [
  {updatedAt:new Date(Date.now()-8*24*hour),price:125,provider:'fixture',reason:'stale_quote'},
  {updatedAt:new Date(Date.now()+hour),price:125,provider:'fixture',reason:'future_quote'},
  {updatedAt:now,price:125,provider:'groww_import',reason:'undated_import'},
  {updatedAt:now,price:'NaN',provider:'fixture',reason:'invalid_quote_price'},
  {updatedAt:now,price:'Infinity',provider:'fixture',reason:'invalid_quote_price'},
 ]) {
  await prisma.$executeRaw`UPDATE market.latest_quotes SET updated_at=(${data.updatedAt}::timestamptz AT TIME ZONE 'UTC'),price=${String(data.price)}::numeric,provider=${data.provider} WHERE symbol=${symbol}`;
  const row=(await readDayChanges([symbol])).get(symbol)!;
  expect(row.change_fraction).toBeNull();expect(row.prior_as_of).toBeNull();expect(row.unavailable_reason).toBe(data.reason);
  if(data.provider==='groww_import')expect(comparisonBasis(row).quote_as_of).toBeNull();
  expect((await getMarketCoverage('IN')).recent_quotes).toBe(baseline.recent_quotes-1);
 }
 await prisma.latestQuote.update({where:{symbol},data:{updatedAt:now,price:125,provider:'fixture'}});
 await prisma.priceHistory.deleteMany({where:{assetId:{in:ids}}});
 await prisma.priceHistory.createMany({data:symbols.flatMap((symbol,i)=>[
  {price:100,timestamp:new Date(now.getTime()-(i===0?7*24:30)*hour-1)},
  {price:99,timestamp:new Date(now.getTime()-1000)},
 ].map(row=>({id:randomUUID(),assetId:ids[i],symbol,...row})))});
 await prisma.$executeRaw`INSERT INTO market.price_history(id,asset_id,symbol,price,timestamp) VALUES (${randomUUID()}::uuid,${ids[0]}::uuid,${symbol},'Infinity'::numeric,${target})`;
 for(const row of (await readDayChanges(symbols)).values())expect(row.change_fraction).toBeNull();
 expect((await fetchAssetInfo(symbols)).get(symbol)?.previousClose).toBeNull();
});
