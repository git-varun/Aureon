import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import express from 'express';
import type {Server} from 'node:http';
import {syncRouter} from './sync';
import {errorHandler} from '../../lib/errorHandler';
const mocks=vi.hoisted(()=>({providers:vi.fn(),dispatch:vi.fn()}));
vi.mock('../../lib/settings/providers',async importOriginal=>({...await importOriginal<typeof import('../../lib/settings/providers')>(),getAllProviders:mocks.providers}));
vi.mock('../../lib/settings/jobDispatch',()=>({dispatchJob:mocks.dispatch,dispatchPortfolioJob:vi.fn()}));
let server:Server,base:string;
beforeAll(async()=>{const app=express();app.use(express.json());app.use(syncRouter);app.use(errorHandler);server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));base=`http://127.0.0.1:${(server.address() as {port:number}).port}`;});
afterAll(async()=>{await new Promise<void>(resolve=>server.close(()=>resolve()));});
describe('configured broker sync dispatch',()=>{
 it('queues credentialed enabled adapters and reports unavailable adapters without exposing keys',async()=>{
  mocks.dispatch.mockReset().mockResolvedValue('task-id');
  mocks.providers.mockResolvedValue([{provider_name:'binance',provider_type:'broker',enabled:true,keys_status:{api_key:true,api_secret:true}},{provider_name:'groww',provider_type:'broker',enabled:false,keys_status:{api_key:true,api_secret:true}},{provider_name:'zerodha',provider_type:'broker',enabled:true,keys_status:{access_token:true}}]);
  const response=await fetch(base+'/sync/configured',{method:'POST'});const result=await response.json() as {status:string;queued:Array<{provider:string;task_id:string}>;skipped:Array<{provider:string}>};expect(response.status).toBe(202);expect(mocks.dispatch).toHaveBeenCalledExactlyOnceWith('sync_binance');expect(result.queued).toEqual([{provider:'binance',task_id:'task-id'}]);expect(result.skipped[0].provider).toBe('zerodha');expect(JSON.stringify(result)).not.toContain('keys_status');
 });
 it('does not report success when nothing can be queued',async()=>{
  mocks.dispatch.mockReset();mocks.providers.mockResolvedValue([{provider_name:'groww',provider_type:'broker',enabled:true,keys_status:{}}]);
  const response=await fetch(base+'/sync/configured',{method:'POST'});expect((await response.json() as {status:string;queued:Array<{provider:string;task_id:string}>;skipped:Array<{provider:string}>}).status).toBe('not_queued');expect(mocks.dispatch).not.toHaveBeenCalled();
 });
});
