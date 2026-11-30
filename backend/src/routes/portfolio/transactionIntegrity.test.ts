import {lockLedgerImport} from "../../lib/importers/ledgerImportLock";
import {ensureAssetExists} from "../../lib/assets";
import {recalculatePosition} from "../../lib/positions";
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import express from 'express';
import type {Server} from 'node:http';
import type {AddressInfo} from 'node:net';
import {randomUUID} from 'node:crypto';
import {prisma} from '../../prisma';
import {transactionsRouter} from './transactions';
import {errorHandler} from '../../lib/errorHandler';
import {syncGrowwHoldings} from '../../lib/broker/brokerSync';
let server:Server,base:string;
const portfolioId=randomUUID(),symbol=`GUARD${randomUUID().slice(0,8).toUpperCase()}.NS`;
const kinds=['broker_income','broker_dividend','broker_dust','broker_transfer','broker_snapshot','broker_trade','statement_trade','epf_transfer','trade'];
const ids=kinds.map(()=>randomUUID());
beforeAll(async()=>{
 const now=new Date();
 await prisma.portfolio.create({data:{id:portfolioId,name:'Integrity fixture',createdAt:now,updatedAt:now}});
 for(let i=0;i<kinds.length;i++)await prisma.transaction.create({data:{id:ids[i],portfolioId,symbol:'BTC-USD',kind:kinds[i],broker:kinds[i]==='trade'?'nps':'binance',transactionType:'BUY',quantity:2,price:1,fees:0,taxes:0,transactionDate:now,createdAt:now,updatedAt:now}});
 const app=express();app.use(express.json(),transactionsRouter,errorHandler);
 server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));base=`http://127.0.0.1:${(server.address() as AddressInfo).port}/${portfolioId}/transactions`;
});
afterAll(async()=>{
 if(server)await new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()));
 await prisma.transaction.deleteMany({where:{portfolioId}});await prisma.position.deleteMany({where:{portfolioId}});
 await prisma.asset.deleteMany({where:{symbol}});await prisma.portfolio.delete({where:{id:portfolioId}});
});
describe('financial source integrity',()=>{
 it('rejects API edits and deletes of every authoritative event kind, preserving source values',async()=>{
  for(const id of ids){
   expect((await fetch(`${base}/${id}`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({quantity:99})})).status).toBe(409);
   expect((await fetch(`${base}/${id}`,{method:'DELETE'})).status).toBe(409);
   expect(Number((await prisma.transaction.findUniqueOrThrow({where:{id}})).quantity)).toBe(2);
  }
 });
 it('returns unvalued settlement units without rewriting the stored source marker',async()=>{
  const rows=await (await fetch(base)).json() as Array<{id:string;kind:string}>;const row=rows.find((r:{kind:string})=>r.kind==='broker_income');
  expect(row).toMatchObject({price:null,quantity:2,read_only:true,valuation_status:'unavailable',settlement_asset:'BTC'});
  expect(Number((await prisma.transaction.findUniqueOrThrow({where:{id:row!.id}})).price)).toBe(1);
 });
 it('keeps stablecoin settlement records distinct from missing coin conversions',async()=>{
  const now=new Date(),id=randomUUID();await prisma.transaction.create({data:{id,portfolioId,symbol:'USDT-USD',kind:'broker_income',broker:'binance',transactionType:'FUNDING_FEE',quantity:-2,price:1,fees:0,taxes:0,transactionDate:now,createdAt:now,updatedAt:now}});
  const rows=await (await fetch(base)).json() as Array<{id:string}>;
  expect(rows.find(r=>r.id===id)).toMatchObject({price:1,quantity:-2,settlement_asset:'USDT',read_only:true,valuation_status:'recorded'});
 });
 it('rejects unsupported manual actions and numeric overflow',async()=>{
  const valid={symbol,transaction_type:'BUY',quantity:1,price:10,transaction_date:'2026-01-01'};
  for(const body of [JSON.stringify({...valid,transaction_type:'NOT_A_TRADE'}),JSON.stringify(valid).replace('"price":10','"price":1e309')]){
   expect((await fetch(base,{method:'POST',headers:{'Content-Type':'application/json'},body})).status).toBe(422);
  }
 });
 it('excludes balance snapshots before applying the recent-activity limit',async()=>{
  await prisma.transaction.update({where:{id:ids[4]},data:{transactionDate:new Date(Date.now()+10000)}});
  const rows=await (await fetch(base+'?limit=1&exclude_snapshots=true')).json() as Array<{kind:string}>;
  expect(rows).toHaveLength(1);expect(rows[0].kind).not.toBe('broker_snapshot');
  const all=await (await fetch(base)).json() as Array<{kind:string}>;
  expect(all.some(r=>r.kind==='broker_snapshot')).toBe(true);
 });
 it('keeps manual transaction correction available',async()=>{
  const created=await fetch(base,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({symbol,transaction_type:'BUY',quantity:1,price:10,transaction_date:'2026-01-01'})});
  expect(created.status).toBe(201);const row=await created.json() as {id:string;read_only:boolean};expect(row.read_only).toBe(false);
  expect((await fetch(`${base}/${row.id}`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({price:11})})).status).toBe(200);
  expect((await fetch(`${base}/${row.id}`,{method:'DELETE'})).status).toBe(200);
 });
 it('preserves the Groww ISIN with existing metadata for later custody reconciliation',async()=>{
  const now=new Date();await prisma.asset.upsert({where:{symbol},create:{id:randomUUID(),symbol,name:'Fixture ETF',assetClass:'equity',metadata:{currency:'INR',fixture:true},createdAt:now,updatedAt:now},update:{metadata:{currency:'INR',fixture:true}}});
  await prisma.$transaction(tx=>syncGrowwHoldings(tx,portfolioId,[{trading_symbol:symbol,isin:'INF277KA1976',quantity:3,average_price:10}]));
  expect((await prisma.asset.findUniqueOrThrow({where:{symbol}})).metadata).toMatchObject({isin:'INF277KA1976',currency:'INR',fixture:true});
 });
});

it('records case-sensitive catalog identities and recalculates each exact ledger on edits',async()=>{
 const now=new Date(),raw='coin-'+randomUUID().slice(0,8),upper=raw.toUpperCase(),india='IN'+randomUUID().slice(0,6).toUpperCase();
 const symbols=[raw,upper,india+'.NS',india+'.BO'],assets=symbols.map(()=>randomUUID());
 const post=(symbol:string)=>fetch(base,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({symbol,transaction_type:'BUY',quantity:2,price:10,transaction_date:'2026-11-19'})});
 try {
  await prisma.asset.createMany({data:symbols.slice(0,3).map((symbol,i)=>({id:assets[i],symbol,name:symbol,assetClass:i===0?'crypto':'equity',createdAt:now,updatedAt:now}))});
  const first=await post(raw);expect(first.status).toBe(201);
  const row=await first.json() as {id:string;symbol:string};expect(row.symbol).toBe(raw);
  expect(await prisma.position.findFirstOrThrow({where:{portfolioId,symbol:raw}})).toMatchObject({assetId:assets[0]});
  const edit=await fetch(base+'/'+row.id,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({symbol:upper})});
  expect(edit.status).toBe(200);
  expect(await prisma.transaction.findUniqueOrThrow({where:{id:row.id}})).toMatchObject({assetId:assets[1],symbol:upper});
  expect(await prisma.position.count({where:{portfolioId,symbol:raw}})).toBe(0);
  expect(await prisma.position.findFirstOrThrow({where:{portfolioId,symbol:upper}})).toMatchObject({assetId:assets[1]});
  expect((await (await post(india)).json() as {symbol:string}).symbol).toBe(symbols[2]);
  await prisma.asset.create({data:{id:assets[3],symbol:symbols[3],name:'Other exchange',assetClass:'equity',createdAt:now,updatedAt:now}});
  expect((await post(india)).status).toBe(400);
 } finally {
  await prisma.transaction.deleteMany({where:{portfolioId,symbol:{in:symbols}}});
  await prisma.position.deleteMany({where:{portfolioId,symbol:{in:symbols}}});
  await prisma.assetSnapshot.deleteMany({where:{assetId:{in:assets}}});
  await prisma.asset.deleteMany({where:{id:{in:assets}}});
 }
});


it('rechecks a manual transaction after a concurrent ledger rebuild before deleting its new symbol',async()=>{
 const symbols=['LOCKA','LOCKB'].map(p=>p+randomUUID().slice(0,8).toUpperCase()+'.NS');
 let release!:()=>void,entered!:()=>void;
 const blocked=new Promise<void>(r=>{release=r;}),ready=new Promise<void>(r=>{entered=r;});
 const row=await (await fetch(base,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({symbol:symbols[0],transaction_type:'BUY',quantity:1,price:10,transaction_date:'2026-01-01'})})).json() as {id:string};
 const writer=prisma.$transaction(async tx=>{
  await lockLedgerImport(tx,portfolioId);
  const assetId=await ensureAssetExists(tx,symbols[1]);
  await tx.transaction.update({where:{id:row.id},data:{symbol:symbols[1],assetId}});
  for(const sym of symbols)await recalculatePosition(tx,portfolioId,sym);
  entered();await blocked;
 },{timeout:10000});
 try{
  await ready;
  let finished=false;const deletion=fetch(`${base}/${row.id}`,{method:'DELETE'}).then(response=>{finished=true;return response;});
  await new Promise(r=>setTimeout(r,50));expect(finished).toBe(false);
  release();await writer;expect((await deletion).status).toBe(200);
  expect(await prisma.position.count({where:{portfolioId,symbol:{in:symbols}}})).toBe(0);
 }finally{
  release();await writer;
  await prisma.transaction.deleteMany({where:{portfolioId,symbol:{in:symbols}}});await prisma.position.deleteMany({where:{portfolioId,symbol:{in:symbols}}});
  const assets=await prisma.asset.findMany({where:{symbol:{in:symbols}},select:{id:true}});await prisma.assetSnapshot.deleteMany({where:{assetId:{in:assets.map(a=>a.id)}}});await prisma.asset.deleteMany({where:{symbol:{in:symbols}}});
 }
});
