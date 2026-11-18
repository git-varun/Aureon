import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
const cache=vi.hoisted(()=>new Map<string,string>());
vi.mock("ioredis",()=>({default:class {on(){} async get(key:string){return cache.get(key) ?? null;} async setex(key:string,_ttl:number,value:string){cache.set(key,value);}}}));
import {convertWithFx,getFxRatesForClient,toInr} from "./fx";
const now=Math.floor(Date.now()/1000);
beforeEach(()=>{cache.clear();});
afterEach(()=>{vi.unstubAllGlobals();});
describe("observed FX, never fixed or parity fallbacks",()=>{
 it("shares a live request and exposes the source date with consistent reciprocal client rates",async()=>{
  const fetcher=vi.fn().mockResolvedValue(new Response(JSON.stringify({result:"success",rates:{INR:1,USD:0.01,EUR:0.008},time_last_update_unix:now})));vi.stubGlobal("fetch",fetcher);
  const [client,value]=await Promise.all([getFxRatesForClient(),toInr(2,"USD")]);
  expect(value).toBe(200);expect(client).toMatchObject({source:"live",observed_at:new Date(now*1000).toISOString(),rates:{USD:0.01,EUR:0.008}});
  expect(fetcher).toHaveBeenCalledTimes(1);
 });
 it("uses dated last-known rates with an explicit stale state after failure",async()=>{
  cache.set("fx:observed_rates:v2:last",JSON.stringify({rates:{INR:1,USD:100},observed_at:new Date((now-3600)*1000).toISOString()}));
  vi.stubGlobal("fetch",vi.fn().mockRejectedValue(new Error("offline")));
  expect(await getFxRatesForClient()).toMatchObject({source:"stale",rates:{USD:0.01}});
  expect(await toInr(2,"USD")).toBe(200);
 });
 it("rejects missing rates and does not use the legacy static cache",async()=>{
  cache.set("fx:rates",JSON.stringify({USD:83.2,INR:1}));
  vi.stubGlobal("fetch",vi.fn().mockRejectedValue(new Error("offline")));
  expect(await getFxRatesForClient()).toMatchObject({source:"unavailable",rates:{INR:1},observed_at:null});
  await expect(toInr(1,"USD")).rejects.toThrow("No observed FX rate");
  expect(convertWithFx(5,"INR",{})).toBe(5);
  expect(()=>convertWithFx(1,"UNKNOWN",{USD:100})).toThrow("No observed FX rate");
 });
 it("does not use last-known rates beyond the bounded stale window",async()=>{
  cache.set("fx:observed_rates:v2:last",JSON.stringify({rates:{INR:1,USD:100},observed_at:new Date((now-8*86400)*1000).toISOString()}));
  vi.stubGlobal("fetch",vi.fn().mockRejectedValue(new Error("offline")));
  expect(await getFxRatesForClient()).toMatchObject({source:"unavailable"});
 });
});
