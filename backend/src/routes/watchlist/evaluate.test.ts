import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import express from 'express';
import type {Server} from 'node:http';
import {randomUUID} from 'node:crypto';
import {prisma} from '../../prisma';
import {getCurrentUser} from '../../lib/users';
import {evaluateWatchlistAlerts} from '../../jobs/evaluateWatchlistAlerts';
import {watchlistRouter} from './watchlist';
import {errorHandler} from '../../lib/errorHandler';
const id=randomUUID(),symbol=('ALERT-'+randomUUID()).toUpperCase(),missing='MISSING-'+randomUUID();
let server:Server,base:string;
beforeAll(async()=>{
 const user=await getCurrentUser(),now=new Date();
 await prisma.watchlists.create({data:{id,user_id:user.id,name:'Alert evaluation '+id,created_at:now,updated_at:now,watchlistSymbols:{create:[{id:randomUUID(),symbol,alertPrice:100,alertDirection:'gte',createdAt:now},{id:randomUUID(),symbol:missing,alertPrice:100,alertDirection:'gte',createdAt:now}]}}});
 await prisma.latestQuote.create({data:{symbol,price:110,createdAt:now,updatedAt:now}});
 const app=express();app.use(express.json());app.use(watchlistRouter);app.use(errorHandler);server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));base=`http://127.0.0.1:${(server.address() as {port:number}).port}`;
});
afterAll(async()=>{await new Promise<void>(resolve=>server.close(()=>resolve()));await prisma.watchlists.deleteMany({where:{id}});await prisma.latestQuote.deleteMany({where:{symbol}});await prisma.web_notifications.deleteMany({where:{title:`${symbol} alert triggered`}});});
describe('explicit watchlist evaluation',()=>{
 it('uses recorded quotes, reports missing prices and marks the threshold crossing',async()=>{
  const response=await fetch(base+'/evaluate',{method:'POST'});expect(response.status).toBe(200);const result=await response.json() as {results:Array<{symbol:string;alerts_fired:number;status:string;price:number|null}>};
  expect(result.results).toContainEqual({symbol,status:'evaluated',alerts_fired:1,price:110});
  expect(result.results).toContainEqual({symbol:missing,status:'missing_price',alerts_fired:0,price:null});
  expect((await prisma.watchlistSymbol.findFirstOrThrow({where:{watchlistId:id,symbol}})).alertTriggered).toBe(true);
 });
 it('does not send duplicate alerts while the price remains above the threshold',async()=>{
  const result=await (await fetch(base+'/evaluate',{method:'POST'})).json() as {results:Array<{symbol:string;alerts_fired:number;status:string;price:number|null}>};expect(result.results.find((row:{symbol:string})=>row.symbol===symbol)!.alerts_fired).toBe(0);
 });
 it('persists explicit alert direction rather than inferring it from a changing quote',async()=>{
  const response=await fetch(`${base}/${id}/symbols/${symbol}/alert`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({price:120,direction:'lte'})});
  expect(response.status).toBe(200);
  const saved=await prisma.watchlistSymbol.findFirstOrThrow({where:{watchlistId:id,symbol}});expect(saved.alertDirection).toBe('lte');
  const body=await response.json() as {symbols:Array<{symbol:string;alertDirection:string}>};expect(body.symbols.find(row=>row.symbol===symbol)?.alertDirection).toBe('lte');
  expect((await fetch(`${base}/${id}/symbols/${symbol}/alert`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({price:-1,direction:'lte'})})).status).toBe(422);
 });

 it('serializes concurrent evaluations and creates exactly one crossing notification',async()=>{
  await prisma.web_notifications.deleteMany({where:{title:`${symbol} alert triggered`}});
  await prisma.watchlistSymbol.updateMany({where:{watchlistId:id,symbol},data:{alertPrice:100,alertDirection:'gte',alertTriggered:false}});
  const results=await Promise.all([evaluateWatchlistAlerts(symbol),evaluateWatchlistAlerts(symbol)]);
  expect(results.reduce((n,r)=>n+r.fired.length,0)).toBe(1);expect(await prisma.web_notifications.count({where:{title:`${symbol} alert triggered`}})).toBe(1);
 });

});

it('adds and removes a provider ID independently of an uppercase catalog ticker',async()=>{
 const raw='coin-'+randomUUID().slice(0,8),tick=raw.toUpperCase(),now=new Date();
 await prisma.asset.createMany({data:[raw,tick].map((symbol,i)=>({id:randomUUID(),symbol,name:symbol,assetClass:i?'equity':'crypto',createdAt:now,updatedAt:now}))});
 try {
  for(const symbol of [raw,tick])expect((await fetch(base+'/'+id+'/symbols',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({symbol})})).status).toBe(200);
  expect((await fetch(base+'/'+id+'/symbols/'+raw+'/alert',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({price:12})})).status).toBe(200);
  expect(await prisma.watchlistSymbol.findFirstOrThrow({where:{watchlistId:id,symbol:tick}})).toMatchObject({alertPrice:null});
  expect((await fetch(base+'/'+id+'/symbols/'+raw,{method:'DELETE'})).status).toBe(200);
  expect(await prisma.watchlistSymbol.count({where:{watchlistId:id,symbol:tick}})).toBe(1);
 } finally {
  await prisma.watchlistSymbol.deleteMany({where:{watchlistId:id,symbol:{in:[raw,tick]}}});
  await prisma.asset.deleteMany({where:{symbol:{in:[raw,tick]}}});
 }
});
