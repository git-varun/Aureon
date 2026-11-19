import {afterAll,afterEach,beforeAll,describe,expect,it,vi} from 'vitest';
import express from 'express';
import type {Server} from 'node:http';
import type {AddressInfo} from 'node:net';
import {randomUUID} from 'node:crypto';
import {ensureAssetExists} from '../lib/assets';
import {prisma} from '../prisma';
import {Prisma} from '../generated/prisma';
import {requestLogging} from '../lib/httpMiddleware';
import {errorHandler,apiNotFound} from '../lib/errorHandler';
import {RequestValidationError,ProviderError} from '../lib/errors';
import {transactionsRouter} from './portfolio/transactions';
import {intelligenceRouter} from './ai/intelligence';
import {getObservability} from '../lib/monitoring/monitoring';
import {parseApiDate} from '../lib/validation';
import {wrapJobExecution} from '../lib/jobs/wrapJobExecution';
import {requestContext} from '../lib/requestContext';
import {getCashDeploymentOpportunities,getInvestorHealthScore} from '../lib/ai/intelligence';

const assetId=randomUUID(),recIds=[randomUUID(),randomUUID()];
const portfolio=randomUUID(),task='review-'+randomUUID().slice(0,8),action=task+'-action';let server:Server,base:string;
beforeAll(async()=>{
 const now=new Date();await prisma.portfolio.create({data:{id:portfolio,name:'Reliability fixture',createdAt:now,updatedAt:now}});
 const app=express();app.use(requestLogging,express.json({limit:'1kb'}));
 app.get('/fixture/:kind',req=>{
  if(req.params.kind==='validation')throw new RequestValidationError('Check the supplied field');
  if(req.params.kind==='provider')throw new ProviderError('Provider unavailable');
  if(req.params.kind==='duplicate')throw new Prisma.PrismaClientKnownRequestError('private database details',{code:'P2002',clientVersion:'test'});
  throw new Error('PRIVATE_ERROR_CONTENT');
 });
 app.use('/transactions',transactionsRouter);app.use('/intelligence',intelligenceRouter);app.use(apiNotFound,errorHandler);
 server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));base=`http://127.0.0.1:${(server.address() as AddressInfo).port}`;
 for(let n=1;n<=6;n++){
  const when=new Date(`2001-01-01T00:00:0${n}Z`);
  if(n%3===1)await prisma.task_runs.create({data:{id:randomUUID(),task_name:task,task_id:randomUUID(),status:n===4?'FAILED':'SUCCESS',started_at:when}});
  else if(n%3===2)await prisma.jobLog.create({data:{jobName:task,status:n===5?'FAILED':'SUCCESS',startedAt:when}});
  else await prisma.auditLog.create({data:{id:randomUUID(),action,entityType:'fixture',createdAt:when}});
 }
});
afterEach(()=>vi.restoreAllMocks());
afterAll(async()=>{
 if(server)await new Promise<void>(r=>server.close(()=>r()));
 await prisma.task_runs.deleteMany({where:{task_name:task}});await prisma.jobLog.deleteMany({where:{jobName:task}});await prisma.auditLog.deleteMany({where:{action}});await prisma.portfolio.deleteMany({where:{id:portfolio}});await prisma.assetSnapshot.deleteMany({where:{assetId}});await prisma.asset.deleteMany({where:{id:assetId}});
});
describe('API reliability and observability review',()=>{
 it('returns one correlated error contract, including duplicate-write and unknown errors',async()=>{
  for(const [kind,status,code] of [['validation',422,'INVALID_REQUEST'],['provider',502,'PROVIDER_UNAVAILABLE'],['duplicate',409,'CONFLICT'],['unknown',500,'INTERNAL_ERROR']] as const){
   const response=await fetch(base+'/fixture/'+kind);expect(response.status).toBe(status);const body=await response.json();expect(body).toMatchObject({code,request_id:response.headers.get('x-request-id')});expect(JSON.stringify(body)).not.toContain('PRIVATE_ERROR_CONTENT');expect(JSON.stringify(body)).not.toContain('private database details');
  }
 });
 it('returns JSON for unknown routes and correlated malformed/oversized request errors',async()=>{
  const absent=await fetch(base+'/missing');expect(absent.status).toBe(404);expect(await absent.json()).toMatchObject({code:'NOT_FOUND',request_id:absent.headers.get('x-request-id')});
  for(const [body,status,code] of [['{broken',400,'MALFORMED_JSON'],[JSON.stringify({data:'x'.repeat(2000)}),413,'BODY_TOO_LARGE']] as const){const response=await fetch(base+'/missing',{method:'POST',headers:{'Content-Type':'application/json'},body});expect(response.status).toBe(status);expect(await response.json()).toMatchObject({code,request_id:response.headers.get('x-request-id')});}
 });
 it('rejects invalid calendar dates and malformed optional transaction fields before a write',async()=>{
  const body={symbol:'REVIEW.NS',transaction_type:'BUY',quantity:1,price:10,transaction_date:'2026-02-30'};
  for(const value of [body,{...body,transaction_date:'2026-01-01',notes:{}},{...body,transaction_date:'2026-01-01',broker:123}]){
   expect((await fetch(`${base}/transactions/${portfolio}/transactions`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(value)})).status).toBe(422);
  }
  expect(await prisma.transaction.count({where:{portfolioId:portfolio}})).toBe(0);
  expect(parseApiDate('2024-02-29','date').toISOString()).toBe('2024-02-29T00:00:00.000Z');
  expect(parseApiDate('2026-01-01T06:30:00+05:30','date').toISOString()).toBe('2026-01-01T01:00:00.000Z');
  expect(parseApiDate('2026-01-01T06:30:00','date').toISOString()).toBe('2026-01-01T06:30:00.000Z');
 });
 it('does not report financial health or cash deployment from absent data',async()=>{
  expect(await getCashDeploymentOpportunities(portfolio)).toMatchObject({cash_balance:null,cash_ratio:null,suggestions:[]});
  expect(await getInvestorHealthScore(portfolio)).toMatchObject({investor_health_score:null,recommendation_outcomes_score:null,position_count:0});
  const response=await fetch(base+'/intelligence/portfolio-health?portfolio_id='+randomUUID());expect(response.status).toBe(404);
 });
 it('paginates all three observation sources globally, without duplicates or skipped events',async()=>{
  const filters={since:new Date('2001-01-01'),until:new Date('2001-01-02'),limit:2};
  const pages=await Promise.all([0,2,4].map(offset=>getObservability({...filters,offset})));
  const events=pages.flatMap(p=>p.events);expect(events.map(e=>e.source)).toEqual(['audit_log','job_log','task_run','audit_log','job_log','task_run']);expect(new Set(events.map(e=>e.source+e.event_id)).size).toBe(6);
  const failed=await getObservability({...filters,limit:10,taskName:task,status:'FAILED'});expect(failed.events.map(e=>e.source)).toEqual(['job_log','task_run']);
  expect((await getObservability({...filters,limit:10,action})).events.every(e=>e.source==='audit_log')).toBe(true);
 });
 it('retains the request context inside a job and marks setup failures as failed',async()=>{
  const fn=vi.fn();vi.spyOn(prisma.jobConfig,'updateMany').mockRejectedValueOnce(new Error('Setup failed'));
  await expect(requestContext.run({requestId:'trace-fixture'},()=>wrapJobExecution(task,null,fn))).rejects.toThrow('Setup failed');expect(fn).not.toHaveBeenCalled();
  const row=await prisma.jobLog.findFirstOrThrow({where:{jobName:task},orderBy:{id:'desc'}});expect(row.status).toBe('FAILED');
  vi.restoreAllMocks();let context:unknown;await requestContext.run({requestId:'trace-fixture'},()=>wrapJobExecution(task,null,async()=>{context=requestContext.getStore();}));expect(context).toMatchObject({requestId:'trace-fixture',jobId:expect.any(String)});
 });
 it('scores observed outcomes rather than acceptance and excludes balance snapshots from activity',async()=>{
  const now=new Date(),symbol='REVIEW-'+assetId.slice(0,8).toUpperCase();
  await prisma.asset.create({data:{id:assetId,symbol,name:'Review fixture',assetClass:'equity',metadata:{currency:'INR'},createdAt:now,updatedAt:now}});
  await prisma.$transaction(tx=>ensureAssetExists(tx,symbol));
  await prisma.position.create({data:{id:randomUUID(),portfolioId:portfolio,assetId,symbol,quantity:1,avgBuyPrice:100,wallet:'spot',createdAt:now,updatedAt:now}});
  await prisma.latestQuote.create({data:{assetId,symbol,price:100,createdAt:now,updatedAt:now}});
  for(const id of recIds)await prisma.recommendations.create({data:{id,asset_id:assetId,recommendation_state:'BUY',confidence_score:.7,status:'applied',version:'v2.2.0',created_at:now,updated_at:now}});
  await prisma.recommendation_outcomes.create({data:{recommendation_id:recIds[0],status:'applied',action_taken_at:now,realized_impact:.1}});
  for(let n=0;n<3;n++)await prisma.transaction.create({data:{id:randomUUID(),portfolioId:portfolio,assetId,symbol,quantity:1,price:100,wallet:'spot',transactionType:'BUY',kind:'broker_snapshot',broker:'fixture',fees:0,taxes:0,transactionDate:now,createdAt:now,updatedAt:now}});
  expect(await getInvestorHealthScore(portfolio)).toMatchObject({recommendation_outcomes_score:100,activity_consistency_score:0,position_count:1});
 });

});
