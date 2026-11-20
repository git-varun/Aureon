/** Allowlisted recent HTTP metadata, scoped to this API process. Not durable history. */
export interface ApiRequestEvent {request_id:string;timestamp:string;method:string;route:string;status:number|null;duration_ms:number;aborted:boolean}
const capacity=200;
const captureStartedAt=new Date().toISOString();
const events:ApiRequestEvent[]=[];
export function recordApiRequest(event:ApiRequestEvent):void {
  events.push(event);
  if(events.length>capacity)events.splice(0,events.length-capacity);
}
export function getApiActivity(){
  const sample=events.slice().reverse();
  const completed=sample.filter(e=>!e.aborted && e.status!==null);
  return {scope:'current_api_process',capture_started_at:captureStartedAt,capacity,retained:sample.length,
    summary:{completed:completed.length,failed:completed.filter(e=>e.status!>=500).length,rejected:completed.filter(e=>e.status!>=400&&e.status!<500).length,aborted:sample.filter(e=>e.aborted).length},events:sample};
}
