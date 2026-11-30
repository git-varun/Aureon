import {lstatSync,readdirSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';

export const LOG_FILE_MB=10, LOG_ROTATED_FILES=4;
const MAX_AGE_MS=14*86400000,MAX_CLOSED_BYTES=200*1024*1024;
function active(pid:number){try{process.kill(pid,0);return true;}catch(error){return (error as NodeJS.ErrnoException).code!=='ESRCH';}}
/** Only inactive Aureon JSONL logs in the configured directory are eligible.
 * Active processes, symlinks, console logs and unrelated files are untouched. */
export function pruneClosedLogs(directory:string,now=Date.now(),isActive=active){
 const files=readdirSync(directory).flatMap(name=>{
  const match=/^aureon-(\d+)(?:\.\d{4}-\d{2}-\d{2})?(?:\.\d+)?\.jsonl$/.exec(name);
  if(!match || isActive(Number(match[1])))return [];
  try{const stat=lstatSync(join(directory,name));return stat.isFile()?[{name,size:stat.size,modified:stat.mtimeMs}]:[];}catch{return [];}
 }).sort((a,b)=>b.modified-a.modified);
 let retained=0,removed=0;
 for(const file of files){
  if(now-file.modified>MAX_AGE_MS || retained+file.size>MAX_CLOSED_BYTES){try{unlinkSync(join(directory,file.name));removed++;}catch{/* Another process may have pruned it. */}}
  else retained+=file.size;
 }
 return {removed,retained_bytes:retained};
}
