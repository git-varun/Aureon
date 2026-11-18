import {beforeEach,describe,expect,it,vi} from 'vitest';
const mocks=vi.hoisted(()=>({cache:new Map<string,Record<string,unknown>>(),budget:vi.fn(),cooling:vi.fn(),cooldown:vi.fn()}));
vi.mock('./redisRateLimit',()=>({
 getCachedCryptoContext:vi.fn(async(part='all',last=false)=>mocks.cache.get(part+(last?':last':':fresh'))||null),
 cacheCryptoContext:vi.fn(async(data,part='all')=>{const value={...data,fetched_at:'2026-11-18T08:00:00Z'};mocks.cache.set(part+':fresh',value);mocks.cache.set(part+':last',value);}),
 tryConsumeProviderBudget:mocks.budget,isProviderCoolingDown:mocks.cooling,setProviderCooldown:mocks.cooldown,
}));
import {getCryptoContext} from './coingecko';
const globalData={data:{total_market_cap:{usd:1000},market_cap_percentage:{btc:60,eth:10},updated_at:1794988800}};
const trending={coins:[{item:{id:'bitcoin',symbol:'btc',name:'Bitcoin',data:{price:100,price_change_percentage_24h:{usd:1}}}}]};
const response=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json','Retry-After':'120'}});
beforeEach(()=>{vi.unstubAllGlobals();mocks.cache.clear();mocks.budget.mockReset().mockResolvedValue(true);mocks.cooling.mockReset().mockResolvedValue(false);mocks.cooldown.mockReset();});
describe('crypto market context availability',()=>{
 it('coalesces concurrent page loads and reads each section cache thereafter',async()=>{
  const fetch=vi.fn().mockResolvedValueOnce(response(globalData)).mockResolvedValueOnce(response(trending));vi.stubGlobal('fetch',fetch);
  const [a,b]=await Promise.all([getCryptoContext(),getCryptoContext()]);
  expect(a).toEqual(b);expect(a.global.total_market_cap_usd).toBe(1000);expect(a.trending[0].symbol).toBe('BTC');
  expect(fetch).toHaveBeenCalledTimes(2);await getCryptoContext();expect(fetch).toHaveBeenCalledTimes(2);
 });
 it('preserves global metrics when the second request exhausts the shared budget, then resumes trending',async()=>{
  mocks.budget.mockResolvedValueOnce(true).mockResolvedValueOnce(false).mockResolvedValue(true);
  const fetch=vi.fn().mockResolvedValueOnce(response(globalData)).mockResolvedValueOnce(response(trending));vi.stubGlobal('fetch',fetch);
  const partial=await getCryptoContext();expect(partial.global.btc_dominance_pct).toBe(60);expect(partial.trending).toEqual([]);expect(partial.warnings).toHaveLength(1);
  const full=await getCryptoContext();expect(full.trending[0].id).toBe('bitcoin');expect(fetch).toHaveBeenCalledTimes(2);expect(full.warnings).toEqual([]);
 });
 it('returns dated last-known data during cooldown and labels it stale',async()=>{
  mocks.cooling.mockResolvedValue(true);mocks.cache.set('global:last',{...globalData,fetched_at:'2026-11-17T08:00:00Z'});
  const fetch=vi.fn();vi.stubGlobal('fetch',fetch);const data=await getCryptoContext();
  expect(data.coverage?.global).toEqual({available:true,stale:true,fetched_at:'2026-11-17T08:00:00Z'});expect(data.global.total_market_cap_usd).toBe(1000);expect(fetch).not.toHaveBeenCalled();
 });
 it('does not manufacture a successful empty response when every section is unavailable',async()=>{
  mocks.cooling.mockResolvedValue(true);await expect(getCryptoContext()).rejects.toThrow('temporarily unavailable');
 });
 it('retains the successful section when the provider returns HTTP 429 for trending',async()=>{
  vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(response(globalData)).mockResolvedValueOnce(response({},429)));
  const data=await getCryptoContext();expect(data.global.total_market_cap_usd).toBe(1000);expect(data.coverage?.trending.available).toBe(false);expect(mocks.cooldown).toHaveBeenCalledWith('coingecko',120);
 });
});
