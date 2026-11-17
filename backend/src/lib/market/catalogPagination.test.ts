import {describe,it,expect,beforeAll,afterAll} from 'vitest';
import {v4 as uuid} from 'uuid';
import {testPrisma} from '../../testUtils/testPrisma';
import {getCatalogPage} from './catalog';
const prefix=`PAGE${uuid().slice(0,6)}`;
const ids=Array.from({length:13},()=>uuid());
beforeAll(async()=>{const now=new Date();await testPrisma.asset.createMany({data:ids.map((id,i)=>({id,symbol:`${prefix}${String(i).padStart(2,'0')}${i<3?'.NS':''}`,name:`${prefix} company ${i}`,assetClass:i%2?'etf':'equity',metadata:{exchange:i<3?'NSE':'NYSE'},createdAt:now,updatedAt:now}))});});
afterAll(async()=>{await testPrisma.asset.deleteMany({where:{id:{in:ids}}});});
describe('catalog pagination and filters',()=>{
 it('returns ten results and a stable nonoverlapping second page',async()=>{const a=await getCatalogPage({search:prefix}),b=await getCatalogPage({search:prefix,page:2});expect(a.total).toBe(13);expect(a.items).toHaveLength(10);expect(b.items).toHaveLength(3);expect(a.total_pages).toBe(2);expect(a.items.some(r=>b.items.some(s=>s.sym===r.sym))).toBe(false);});
 it('filters country, market and ETF category before counting and limiting',async()=>{const r=await getCatalogPage({search:prefix,region:'IN',exchange:'NSE',category:'etf'});expect(r.total).toBe(1);expect(r.items[0].sym).toBe(`${prefix}01.NS`);});
 it('ranks exact symbols ahead of partial matches',async()=>{const r=await getCatalogPage({search:`${prefix}12`});expect(r.items[0].sym).toBe(`${prefix}12`);});
 it('treats SQL wildcard characters as literal search text',async()=>{expect((await getCatalogPage({search:`${prefix}%`})).total).toBe(0);});
});
