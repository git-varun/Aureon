import {describe,it,expect} from 'vitest';
import {recordApiRequest,getApiActivity} from './apiActivity';
describe('process-local HTTP activity',()=>{
 it('bounds retained metadata, orders newest first and counts only the retained sample',()=>{
  for(let n=0;n<205;n++)recordApiRequest({request_id:String(n),timestamp:new Date().toISOString(),route:'/fixture/:id',method:'GET',status:n===204?null:n===203?500:200,duration_ms:1,aborted:n===204});
  const result=getApiActivity();expect(result.retained).toBe(200);expect(result.events[0].request_id).toBe('204');expect(result.events.at(-1)?.request_id).toBe('5');expect(result.summary).toEqual({completed:199,failed:1,rejected:0,aborted:1});
  result.events.pop();expect(getApiActivity().retained).toBe(200);
 });
});
