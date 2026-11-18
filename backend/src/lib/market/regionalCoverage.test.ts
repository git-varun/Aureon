import {describe,it,expect} from 'vitest';
import {regionalCatalog} from './regionalCatalog';
import {datedReturnCorrelation} from './correlation';
import {getThemesForSymbol} from './themes';
describe('regional coverage and theme relationships',()=>{
 it('provides distinct European and Asian curated listings without fabricated quotes',()=>{
  const rows=regionalCatalog();
  expect(rows.some(a=>a.symbol==='ASML.AS'&&a.metadata.region==='EU')).toBe(true);
  expect(rows.some(a=>a.symbol==='7203.T'&&a.metadata.region==='AS')).toBe(true);
  expect(rows.some(a=>a.symbol==='0700.HK'&&a.metadata.region==='AS')).toBe(true);
  expect(new Set(rows.map(a=>a.symbol)).size).toBe(rows.length);
  expect(rows.every(a=>!('price' in a))).toBe(true);
 });
 it('calculates correlation from matched returns and refuses short or constant histories',()=>{
  const dates=Array.from({length:25},(_,i)=>new Date(Date.UTC(2026,0,i+1)).toISOString().slice(0,10));
  const values=Object.fromEntries(dates.map((d,i)=>[d,100+i*i]));
  expect(datedReturnCorrelation(values,values).correlation).toBeCloseTo(1);
  expect(datedReturnCorrelation({},values).correlation).toBeNull();
  expect(datedReturnCorrelation(Object.fromEntries(dates.map(d=>[d,100])),values).correlation).toBeNull();
 });
 it('returns named navigable memberships with real weights, without inventing correlation',async()=>{
  const rows=await getThemesForSymbol('LT.NS',{});
  expect(rows).toEqual(expect.arrayContaining([expect.objectContaining({id:'capex',name:expect.any(String),relationship:'constituent',weight:expect.any(Number)})]));
 });
});
