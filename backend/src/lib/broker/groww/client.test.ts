import {afterEach,describe,expect,it,vi} from 'vitest';
import {GrowwClient,parseGrowwHoldings} from './client';
afterEach(()=>vi.unstubAllGlobals());
const holding={trading_symbol:'TATAGOLD',isin:'INF277KA1976',quantity:3985,average_price:14};
describe('Groww snapshot validation',()=>{
 it('accepts confirmed empty and valid snapshots while retaining source fields',()=>{
  expect(parseGrowwHoldings({status:'SUCCESS',payload:{holdings:[]}})).toEqual([]);
  expect(parseGrowwHoldings({status:'SUCCESS',payload:{holdings:[holding]}})).toEqual([holding]);
 });
 it.each([null,{}, {status:'FAILURE',payload:{holdings:[]}}, {status:'SUCCESS'}, {status:'SUCCESS',payload:{holdings:{}}}])('rejects unavailable or malformed snapshots: %j',body=>{
  expect(()=>parseGrowwHoldings(body)).toThrow('existing holdings were preserved');
 });
 it.each([{...holding,quantity:NaN},{...holding,quantity:Infinity},{...holding,quantity:-1},{...holding,quantity:'3'}, {...holding,average_price:null},{...holding,average_price:-1},{...holding,trading_symbol:' '},null])('rejects invalid holding rows: %j',row=>{
  expect(()=>parseGrowwHoldings({status:'SUCCESS',payload:{holdings:[row]}})).toThrow('invalid holding');
 });
 it('rejects an HTTP-200 business failure at the actual client boundary',async()=>{
  vi.stubGlobal('fetch',vi.fn(async(url:string)=>Response.json(url.endsWith('/token/api/access')?{token:'fixture'}:{status:'FAILURE',error:{errorMessage:'unavailable'}})));
  await expect(new GrowwClient('fixture','fixture').getHoldings()).rejects.toThrow('confirmed holdings snapshot');
 });
});
