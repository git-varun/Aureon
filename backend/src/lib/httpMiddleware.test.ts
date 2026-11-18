import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import express from 'express';
import {request,type Server} from 'node:http';
import type {AddressInfo} from 'node:net';
import {requestLogging,localApiSecurity} from './httpMiddleware';
import {errorHandler} from './errorHandler';
let server:Server,base:string;
beforeAll(async()=>{
 const app=express();app.disable('x-powered-by');app.use(requestLogging,localApiSecurity,express.json({limit:'1mb'}));
 app.post('/fixture',(_req,res)=>res.json({ok:true}));
 app.get('/api/v1/config/providers/zerodha/oauth/callback',(_req,res)=>res.json({callback:true}));
 app.use(errorHandler);
 server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));base=`http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(()=>new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve())));
describe('local API boundary',()=>{
 it('accepts local browser and CLI requests with security headers and a trace ID',async()=>{
  for(const headers of [{Origin:'http://127.0.0.1:3000'},{}]){
   const r=await fetch(base+'/fixture',{method:'POST',headers});expect(r.status).toBe(200);
   expect(r.headers.get('x-request-id')).toMatch(/^[a-f0-9-]{36}$/);
   expect(r.headers.get('x-content-type-options')).toBe('nosniff');expect(r.headers.get('x-powered-by')).toBeNull();
  }
 });
 it('blocks foreign browser origins and DNS-rebinding hostnames',async()=>{
  expect((await fetch(base+'/fixture',{method:'POST',headers:{Origin:'https://untrusted.example'}})).status).toBe(403);
  const hostStatus=await new Promise<number>((resolve,reject)=>{const req=request(base+'/fixture',{method:'POST',headers:{Host:'untrusted.example'}},res=>{res.resume();resolve(res.statusCode!);});req.on('error',reject);req.end();});
  expect(hostStatus).toBe(403);
  expect((await fetch(base+'/fixture',{method:'POST',headers:{'sec-fetch-site':'cross-site'}})).status).toBe(403);
 });
 it('keeps the broker redirect callback reachable without opening writes',async()=>{
  expect((await fetch(base+'/api/v1/config/providers/zerodha/oauth/callback',{headers:{'sec-fetch-site':'cross-site'}})).status).toBe(200);
 });
 it('rejects malformed and oversized JSON with useful client status codes',async()=>{
  const headers={'content-type':'application/json'};
  expect((await fetch(base+'/fixture',{method:'POST',headers,body:'{broken'})).status).toBe(400);
  expect((await fetch(base+'/fixture',{method:'POST',headers,body:JSON.stringify({data:'x'.repeat(1024*1024)})})).status).toBe(413);
 });
});
