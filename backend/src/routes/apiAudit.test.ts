import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import express from 'express';
import type {Server} from 'node:http';
import type {AddressInfo} from 'node:net';
import {randomUUID} from 'node:crypto';
import {prisma} from '../prisma';
import {errorHandler} from '../lib/errorHandler';
import {jobsRouter} from './settings/jobs';
import {notificationsRouter} from './notifications/notifications';
import {transactionsRouter} from './portfolio/transactions';
import {syncRouter} from './portfolio/sync';
import {importsRouter} from './portfolio/imports';
import {monitoringRouter} from './monitoring/monitoring';
import {aiRouter} from './ai/ai';
import {usersRouter} from './users/users';
import {getCurrentUser} from '../lib/users';

const portfolio=randomUUID(),notification=randomUUID(),missing=randomUUID();let server:Server,base:string;
beforeAll(async()=>{
 const now=new Date(),user=await getCurrentUser();
 await prisma.portfolio.create({data:{id:portfolio,name:'API audit fixture',createdAt:now,updatedAt:now}});
 await prisma.web_notifications.create({data:{id:notification,user_id:user.id,title:'Fixture',message:'Read count',type:'info',read:false,created_at:now,updated_at:now}});
 const app=express();app.use(express.json());app.use('/jobs',jobsRouter);app.use('/notifications',notificationsRouter);app.use('/transactions',transactionsRouter);app.use('/sync',syncRouter);app.use('/imports',importsRouter);app.use('/monitoring',monitoringRouter);app.use('/ai',aiRouter);app.use('/users',usersRouter);app.use(errorHandler);
 server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));base=`http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async()=>{if(server)await new Promise<void>(r=>server.close(()=>r()));await prisma.web_notifications.deleteMany({where:{id:notification}});await prisma.portfolio.deleteMany({where:{id:portfolio}});});
const request=(path:string,method='GET',body?:unknown)=>fetch(base+path,{method,...(body!==undefined?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
describe('API audit request-to-database contracts',()=>{
 it('rejects invalid pagination and enum filters before Prisma',async()=>{
  for(const path of ['/jobs/jobs/logs?limit=nan','/jobs/jobs/logs?offset=-1','/jobs/jobs/logs?status=unknown','/jobs/jobs/refresh_prices/logs?limit=1.5',`/transactions/${portfolio}/transactions?limit=-2`,'/monitoring/failed-ingestions?offset=bad','/monitoring/observability?since=invalid','/ai/analytics/ai/briefings?limit=1.2'])expect((await request(path)).status,path).toBe(422);
 });
 it('rejects non-boolean job updates and malformed broker portfolio IDs',async()=>{
  expect((await request('/jobs/jobs/refresh_prices','PUT',{enabled:'false'})).status).toBe(422);
  expect((await request('/sync/portfolios/not-a-uuid/sync/binance/backfill/status')).status).toBe(422);
 });
 it('rejects missing bodies, blank symbols and malformed notification input',async()=>{
  expect((await request(`/transactions/${portfolio}/transactions`,'POST')).status).toBe(422);
  expect((await request(`/transactions/${portfolio}/transactions`,'POST',{symbol:' ',transaction_type:'BUY',quantity:1,price:10,transaction_date:'2026-01-01'})).status).toBe(422);
  expect((await request('/notifications','POST')).status).toBe(422);
  expect((await request('/notifications','POST',{title:' ',message:'x'})).status).toBe(422);
  expect((await request('/notifications/not-uuid/read','PUT')).status).toBe(422);
 });
 it('counts only actual unread notification updates, not duplicates or missing IDs',async()=>{
  const response=await request('/notifications/mark-all-read','PUT',[notification,notification,missing]);expect(response.status).toBe(200);expect(await response.json()).toMatchObject({updated:1});
  expect(await (await request('/notifications/mark-all-read','PUT',[notification])).json()).toMatchObject({updated:0});
  expect((await request('/notifications/mark-all-read','PUT',[1])).status).toBe(422);
 });
 it('rejects negative profile objectives',async()=>{
  expect((await request('/users/me','PUT',{monthly_saving:-1})).status).toBe(422);
 });
});
