import {mkdtempSync,writeFileSync,utimesSync,symlinkSync,readdirSync,rmSync,statSync,openSync,closeSync,ftruncateSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {describe,it,expect} from 'vitest';
import {pruneClosedLogs} from './logRetention';
describe('local log retention',()=>{
 it('removes expired inactive logs while preserving active processes, unrelated files and symlinks',()=>{
  const dir=mkdtempSync(join(tmpdir(),'aureon-retention-')),now=Date.now(),old=new Date(now-15*86400000);
  try{
   for(const name of ['aureon-111.jsonl','aureon-222.2026-11-30.1.jsonl','unrelated.jsonl','api-console.log']){writeFileSync(join(dir,name),'fixture');utimesSync(join(dir,name),old,old);}
   writeFileSync(join(dir,'aureon-333.1.jsonl'),'recent');symlinkSync(join(dir,'unrelated.jsonl'),join(dir,'aureon-444.jsonl'));
   expect(pruneClosedLogs(dir,now,pid=>pid===222).removed).toBe(1);
   expect(readdirSync(dir).sort()).toEqual(['api-console.log','aureon-222.2026-11-30.1.jsonl','aureon-333.1.jsonl','aureon-444.jsonl','unrelated.jsonl']);
  }finally{rmSync(dir,{recursive:true,force:true});}
 });
 it('caps retained closed-file bytes while keeping the newest observations',()=>{
  const dir=mkdtempSync(join(tmpdir(),'aureon-log-budget-')),now=Date.now();
  try{
   for(const [index,name] of ['aureon-111.1.jsonl','aureon-111.2.jsonl'].entries()){
    const fd=openSync(join(dir,name),'w');ftruncateSync(fd,120*1024*1024);closeSync(fd);
    const date=new Date(now-index*1000);utimesSync(join(dir,name),date,date);
   }
   expect(pruneClosedLogs(dir,now,()=>false)).toEqual({removed:1,retained_bytes:120*1024*1024});
   expect(readdirSync(dir)).toEqual(['aureon-111.1.jsonl']);
  }finally{rmSync(dir,{recursive:true,force:true});}
 });
 it('uses the standard transport to rotate private JSONL files by size and bound archive count',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'aureon-rotation-'));
  try{
   const {default:roll}=await import('pino-roll');
   const stream=await roll({file:join(dir,'aureon-999.jsonl'),size:'1k',mode:0o600,limit:{count:2}});
   for(let n=0;n<10;n++){stream.write(JSON.stringify({event:'fixture',value:'x'.repeat(1200)})+'\n');await new Promise(r=>setTimeout(r,20));}
   await new Promise<void>(resolve=>{stream.end();stream.on('close',()=>resolve());});
   const names=readdirSync(dir);expect(names.length).toBeLessThanOrEqual(3);expect(names.length).toBeGreaterThan(1);
   expect(names.every(name=>(statSync(join(dir,name)).mode&0o777)===0o600)).toBe(true);
  }finally{rmSync(dir,{recursive:true,force:true});}
 });
});
