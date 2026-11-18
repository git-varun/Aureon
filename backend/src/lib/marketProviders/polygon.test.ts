import * as budgets from "./redisRateLimit";
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {prisma} from '../../prisma';
import {setProviderKey,providerToDict} from '../settings/providers';
import {getQuote,healthCheck} from './polygon';
let originalKeys:string;
beforeEach(async()=>{
 vi.spyOn(budgets,"isProviderCoolingDown").mockResolvedValue(false);
 vi.spyOn(budgets,"setProviderCooldown").mockResolvedValue();
 const config=await prisma.providerConfig.findUniqueOrThrow({where:{providerName:'polygon'}});
 originalKeys=config.encryptedKeys;
 await prisma.providerConfig.update({where:{providerName:'polygon'},data:{encryptedKeys:'{}'}});
 vi.stubEnv('MASSIVE_API_KEY','fixture-massive-key');vi.stubEnv('POLYGON_API_KEY','fixture-legacy-key');
});
afterEach(async()=>{
 await prisma.providerConfig.update({where:{providerName:'polygon'},data:{encryptedKeys:originalKeys}});
 vi.restoreAllMocks();vi.unstubAllGlobals();vi.unstubAllEnvs();
});
const response=(body:unknown,status=200)=>({ok:status===200,status,json:async()=>body});
describe('Massive connector with legacy credential compatibility',()=>{
 it('uses Massive, bearer authentication and the actual nanosecond trade time',async()=>{
  const mock=vi.fn().mockResolvedValue(response({results:{p:123.45,s:10,t:1700000000000000000}}));vi.stubGlobal('fetch',mock);
  const q=await getQuote('AAPL');
  expect(mock.mock.calls[0][0]).toBe('https://api.massive.com/v2/last/trade/AAPL');
  expect(mock.mock.calls[0][1].headers.Authorization).toBe('Bearer fixture-massive-key');
  expect(q).toMatchObject({symbol:'AAPL',price:123.45,currency:'USD',provider:'polygon'});
  expect(q.timestamp.toISOString()).toBe('2023-11-14T22:13:20.000Z');
 });
 it('preserves DB credential precedence and legacy environment keys',async()=>{
  const mock=vi.fn().mockResolvedValue(response({status:'OK',results:{ticker:'AAPL'}}));vi.stubGlobal('fetch',mock);
  await setProviderKey('polygon','api_key','fixture-stored-key',null);
  expect(await healthCheck()).toBe(true);
  expect(mock.mock.calls[0][1].headers.Authorization).toBe('Bearer fixture-stored-key');
  await prisma.providerConfig.update({where:{providerName:'polygon'},data:{encryptedKeys:'{}'}});
  vi.stubEnv('MASSIVE_API_KEY','');
  // An empty new variable must not hide a valid legacy value.
  expect(await healthCheck()).toBe(true);
  expect(mock.mock.calls[1][1].headers.Authorization).toBe('Bearer fixture-legacy-key');
 });
 it('checks Basic-compatible reference access rather than paid last-trade access',async()=>{
  const mock=vi.fn().mockResolvedValue(response({status:'OK',results:{ticker:'AAPL'}}));vi.stubGlobal('fetch',mock);
  expect(await healthCheck()).toBe(true);
  expect(mock.mock.calls[0][0]).toBe('https://api.massive.com/v3/reference/tickers/AAPL');
 });
 it('uses an actual prior-session bar when a valid key lacks last-trade entitlement',async()=>{
  const mock=vi.fn().mockResolvedValueOnce(response({},403)).mockResolvedValueOnce(response({results:[{c:120,v:2000,t:1700000000000}]}));vi.stubGlobal('fetch',mock);
  const q=await getQuote('BRK-B');
  expect(mock.mock.calls[1][0]).toBe('https://api.massive.com/v2/aggs/ticker/BRK.B/prev?adjusted=false');
  expect(q).toMatchObject({symbol:'BRK-B',price:120,volume:2000});
  expect(q.timestamp.toISOString()).toBe('2023-11-14T22:13:20.000Z');
 });
 it('skips known-unentitled last-trade calls while preserving previous-close provenance',async()=>{
  vi.mocked(budgets.isProviderCoolingDown).mockResolvedValue(true);
  const mock=vi.fn().mockResolvedValue(response({results:[{c:120,v:2000,t:1700000000000}]}));vi.stubGlobal('fetch',mock);
  expect(await getQuote('AAPL')).toMatchObject({price:120,priceKind:'previous_close'});
  expect(mock).toHaveBeenCalledTimes(1);
  expect(mock.mock.calls[0][0]).toContain('/prev?');
 });
 it('does not call denied credentials healthy or expose the key in a failure',async()=>{
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue(response({},401)));
  expect(await healthCheck()).toBe(false);
  await expect(getQuote('AAPL')).rejects.toThrow('HTTP 401');
 });
 it('rejects malformed observations and displays the Massive brand without moving credentials',async()=>{
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue(response({results:{p:123}})));
  await expect(getQuote('AAPL')).rejects.toThrow('timestamp');
  const row=await prisma.providerConfig.findUniqueOrThrow({where:{providerName:'polygon'}});
  expect(providerToDict(row)).toMatchObject({provider_name:'polygon',display_name:'Massive'});
 });
});
