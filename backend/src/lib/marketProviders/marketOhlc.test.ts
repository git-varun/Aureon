import {describe,it,expect} from 'vitest';
import {parseMarketChart} from './yahoo';
import {parseNavAllRecords} from './amfi';
describe('market chart source contracts',()=>{
 it('retains real OHLC and normalizes pence for every price field',()=>{const r=parseMarketChart({timestamp:[2,1],meta:{currency:'GBp',regularMarketPrice:1200,regularMarketDayHigh:1300,regularMarketDayLow:1000},indicators:{quote:[{open:[1100,1000],high:[1300,1200],low:[1000,900],close:[1200,1100]}]}});expect(r.bars[0]).toMatchObject({time:1,open:10,close:11,high:12,low:9});expect(r.quote.price).toBe(12);expect(r.quote.high).toBe(13);});
 it('never fabricates candles for invalid or absent source wicks',()=>{const r=parseMarketChart({timestamp:[1],meta:{},indicators:{quote:[{open:[120],close:[130],high:[125],low:[100]}]}});expect(r.bars[0]).toMatchObject({close:130,open:null,high:null,low:null});});
 it('preserves the actual published mutual fund NAV date',()=>{const r=parseNavAllRecords('100027;INF001A01001;-;Example Direct Growth;Direct;Growth;42.5;05-Sep-2026');expect(r.get('INF001A01001')?.date.toISOString()).toBe('2026-09-05T00:00:00.000Z');});
});
