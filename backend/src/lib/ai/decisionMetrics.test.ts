import {describe,it,expect} from 'vitest';
import {priceAsOf,evaluateWindow,isImmutableRecommendationVersion} from './decisionMetrics';
const d=(s:string)=>new Date(s+'T12:00:00Z');
const prices=[{timestamp:d('2026-01-01'),price:100},{timestamp:d('2026-01-31'),price:110}];
describe('dated decision evaluation',()=>{
 it('evaluates both immutable engine versions and excludes unknown or mutable records',()=>{
   expect(isImmutableRecommendationVersion('v2.1.0')).toBe(true);
   expect(isImmutableRecommendationVersion('v2.2.0')).toBe(true);
   expect(isImmutableRecommendationVersion('v2.0.0')).toBe(false);
   expect(isImmutableRecommendationVersion(null)).toBe(false);
   expect(isImmutableRecommendationVersion('unknown')).toBe(false);
 });
 it('uses only on-or-before observations',()=>expect(priceAsOf(prices,d('2025-12-31'))).toBeNull());
 it('does not fill missing historical targets with current quotes',()=>expect(evaluateWindow(prices,d('2026-01-01'),90,'BUY',d('2026-06-01')).status).toBe('missing_prices'));
 it('keeps immature windows pending',()=>expect(evaluateWindow(prices,d('2026-01-01'),30,'BUY',d('2026-01-15'))).toMatchObject({status:'pending',directional_return:null}));
 it('scores mature BUY and REDUCE in opposite directions',()=>{expect(evaluateWindow(prices,d('2026-01-01'),30,'BUY',d('2026-06-01')).directional_return).toBeCloseTo(.1);expect(evaluateWindow(prices,d('2026-01-01'),30,'REDUCE',d('2026-06-01')).directional_return).toBeCloseTo(-.1);});
 it('does not count HOLD as a directional prediction',()=>expect(evaluateWindow(prices,d('2026-01-01'),30,'HOLD',d('2026-06-01')).directional_return).toBeNull());
 it('rejects zero, NaN and stale baseline observations',()=>{expect(priceAsOf([{timestamp:d('2026-01-01'),price:0},{timestamp:d('2026-01-02'),price:NaN}],d('2026-01-02'))).toBeNull();expect(priceAsOf(prices,d('2026-02-09'))).toBeNull();});
});
