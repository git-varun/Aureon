import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import express from 'express';
import type {Server} from 'node:http';
import {randomUUID} from 'node:crypto';
import {prisma} from '../../prisma';
import {errorHandler} from '../../lib/errorHandler';
import {recommendationRouter} from './recommendations';
import {portfoliosRouter} from '../portfolio/portfolios';
vi.mock('../../lib/ai/intelligence',async importOriginal=>({...await importOriginal<typeof import('../../lib/ai/intelligence')>(),updateFinancialIntelligencePipeline:vi.fn()}));
const assetId=randomUUID(),recId=randomUUID(),portfolioId=randomUUID(),metadataId=randomUUID();
let server:Server,base:string;
beforeAll(async()=>{
 const now=new Date();
 await prisma.asset.create({data:{id:assetId,symbol:'LINEAGE-'+assetId,name:'Lineage test',assetClass:'equity',createdAt:now,updatedAt:now}});
 await prisma.assetSnapshot.create({data:{assetId,createdAt:now,updatedAt:now}});
 await prisma.portfolio.create({data:{id:portfolioId,name:'Decision test',createdAt:now,updatedAt:now}});
 await prisma.recommendations.create({data:{id:recId,asset_id:assetId,recommendation_state:'BUY',confidence_score:.8,status:'active',version:'v2.2.0',created_at:now,updated_at:now,recommendation_explanations:{create:{rules_matched:{evidence:{momentum:.8}},reasoning:'Saved dated evidence',confidence_factors:{}}}}});
 const app=express();app.use(express.json());app.use(recommendationRouter);app.use('/portfolios',portfoliosRouter);app.use(errorHandler);
 server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));base=`http://127.0.0.1:${(server.address() as {port:number}).port}`;
});
afterAll(async()=>{await new Promise<void>(resolve=>server.close(()=>resolve()));await prisma.recommendations.deleteMany({where:{id:recId}});await prisma.assetSnapshot.deleteMany({where:{assetId}});await prisma.asset.deleteMany({where:{id:assetId}});await prisma.portfolio.deleteMany({where:{id:{in:[portfolioId,metadataId]}}});await prisma.auditLog.deleteMany({where:{entityId:recId}});});
describe('recorded research lineage',()=>{
 it('records a decision without inventing a unit trade or fixed return',async()=>{
  const before=await prisma.transaction.count({where:{portfolioId}});
  const response=await fetch(`${base}/recommendations/${recId}/apply?portfolio_id=${portfolioId}`,{method:'POST'});
  expect(response.status).toBe(200);
  expect(await prisma.transaction.count({where:{portfolioId}})).toBe(before);
  const outcome=await prisma.recommendation_outcomes.findUniqueOrThrow({where:{recommendation_id:recId}});
  expect(outcome.ledger_transaction_id).toBeNull();expect(outcome.predicted_impact).toBeNull();
 });
 it('returns saved evidence without fabricating historical signals or execution',async()=>{
  const response=await fetch(`${base}/recommendations/${recId}/lineage`);expect(response.status).toBe(200);
  const body=await response.json() as {saved_evidence:{reasoning:string};signals:unknown[];transaction:unknown;calibration:unknown;recommendation:{scope_ref:string}};expect(body.saved_evidence.reasoning).toBe('Saved dated evidence');expect(body.signals).toEqual([]);expect(body.transaction).toBeNull();expect(body.calibration).toBeNull();expect(body.recommendation.scope_ref).toBe('LINEAGE-'+assetId);
 });
 it('rejects invalid IDs and reports missing valid IDs',async()=>{
  expect((await fetch(`${base}/recommendations/not-a-uuid/lineage`)).status).toBe(422);
  expect((await fetch(`${base}/recommendations/${randomUUID()}/lineage`)).status).toBe(404);
 });
});


describe('portfolio setup metadata contract',()=>{
 it('persists setup fields, retains them on rename, and leaves existing unknown values null',async()=>{
  const prior=await (await fetch(`${base}/portfolios/${portfolioId}`)).json() as {base_currency:string|null;portfolio_type:string|null};expect(prior.base_currency).toBeNull();expect(prior.portfolio_type).toBeNull();
  const headers={'Content-Type':'application/json'};
  const createdResponse=await fetch(`${base}/portfolios`,{method:'POST',headers,body:JSON.stringify({name:'Metadata test',base_currency:'USD',portfolio_type:'retirement'})});
  const created=await createdResponse.json() as {id:string; base_currency:string;portfolio_type:string};expect(createdResponse.status).toBe(201);expect(created.base_currency).toBe('USD');expect(created.portfolio_type).toBe('retirement');
  try {
   const updated=await (await fetch(`${base}/portfolios/${created.id}`,{method:'PUT',headers,body:JSON.stringify({name:'Renamed metadata test'})})).json() as {base_currency:string;portfolio_type:string};expect(updated.base_currency).toBe('USD');expect(updated.portfolio_type).toBe('retirement');
   expect((await fetch(`${base}/portfolios/${created.id}`,{method:'PUT',headers,body:JSON.stringify({name:'Invalid',base_currency:'FAKE'})})).status).toBe(422);
  } finally {await prisma.portfolio.delete({where:{id:created.id}});await prisma.auditLog.deleteMany({where:{entityId:created.id}});}
 });
});
