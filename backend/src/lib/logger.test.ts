import {describe,it,expect} from 'vitest';
import pino from 'pino';
import {Writable} from 'node:stream';
import {logOptions} from './logger';
import {requestContext} from './requestContext';
describe('structured operational logs',()=>{
 it('redacts credentials, request contents and raw exception messages',()=>{
  let output='';const stream=new Writable({write(chunk,_encoding,done){output+=chunk.toString();done();}});
  const log=pino({...logOptions,base:null,timestamp:false},stream);
  log.info({api_key:'fixture-secret',body:{question:'private question'},headers:{authorization:'private credential'},context:{prompt:'private prompt'},nested:{deeper:{api_key:'fixture-secret'}},data:{result:'private payload'}},'Safe event');
  log.error({err:new Error('private exception\n    at private multiline payload')},'Failure');
  expect(output).not.toContain('fixture-secret');expect(output).not.toContain('private');expect(output).toContain('[REDACTED]');expect(output).toContain('logger.test.ts');
 });
 it('keeps concurrent request context isolated',async()=>{
  let output='';const stream=new Writable({write(chunk,_encoding,done){output+=chunk.toString();done();}});
  const log=pino({...logOptions,base:null,timestamp:false},stream);
  await Promise.all(['one','two'].map(requestId=>requestContext.run({requestId},async()=>{await Promise.resolve();log.info({event:requestId},'Scoped event');})));
  const rows=output.trim().split('\n').map(s=>JSON.parse(s));expect(rows.every(r=>r.event===r.request_id)).toBe(true);
 });
});
