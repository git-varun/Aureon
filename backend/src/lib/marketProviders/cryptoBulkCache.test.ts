import {describe,it,expect,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {cacheCoinGeckoMarkets} from './redisRateLimit';
import {getQuote} from './coingecko';
describe('shared bulk crypto observations',()=>{
 it('lets queued workers reuse a dated bulk observation without another provider call',async()=>{
  const id='fixture-'+randomUUID(),timestamp=new Date().toISOString();
  await cacheCoinGeckoMarkets([{id,current_price:12.5,total_volume:100,last_updated:timestamp}]);
  const request=vi.spyOn(globalThis,'fetch').mockRejectedValue(new Error('No extra HTTP calls allowed'));
  try {
   const quote=await getQuote(id+'-USD');
   expect(quote).toMatchObject({price:12.5,currency:'USD',provider:'coingecko'});expect(quote.timestamp.toISOString()).toBe(timestamp);
   expect(request).not.toHaveBeenCalled();
  }finally{request.mockRestore();}
 });
});
