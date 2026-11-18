import {afterEach,beforeEach,describe,it,expect,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
const api=vi.hoisted(()=>({list:vi.fn(),history:vi.fn(),nav:vi.fn()}));
vi.mock('../marketProviders/amfi',()=>({getAllNavRecords:api.nav}));
vi.mock('../marketProviders/mfapi',()=>({getSchemeList:api.list,getSchemeHistory:api.history}));
import {prisma} from '../../prisma';
import {backfillHistory} from './backfillHistory';
let id:string,symbol:string,enabled:boolean;
beforeEach(async()=>{id=randomUUID();symbol='INF'+id.replaceAll('-','').slice(0,9).toUpperCase()+'_MF';enabled=(await prisma.providerConfig.findUniqueOrThrow({where:{providerName:'mfapi'}})).enabled;await prisma.providerConfig.update({where:{providerName:'mfapi'},data:{enabled:true}});await prisma.asset.create({data:{id,symbol,name:'Exact source scheme fixture',assetClass:'mutual_fund',createdAt:new Date(),updatedAt:new Date()}});api.nav.mockResolvedValue(new Map());api.list.mockResolvedValue([{schemeCode:123,isinGrowth:symbol.slice(0,-3),isinDivReinvestment:null,schemeName:'Exact source scheme fixture'}]);api.history.mockResolvedValue([{date:new Date('2026-01-01'),nav:12},{date:new Date('2026-01-02'),nav:13}]);});
afterEach(async()=>{vi.clearAllMocks();await prisma.latestQuote.deleteMany({where:{symbol}});await prisma.asset.delete({where:{id}});await prisma.providerConfig.update({where:{providerName:'mfapi'},data:{enabled}});});
describe('exact-ISIN fund history repair',()=>{
 it('stores NAV history and a dated latest NAV without an equity provider',async()=>{
  expect(await backfillHistory(id,symbol,'mfapi')).toBe(2);expect(api.history).toHaveBeenCalledWith(123);
  expect(await prisma.priceHistory.count({where:{assetId:id}})).toBeGreaterThanOrEqual(2);
  expect(Number((await prisma.latestQuote.findUniqueOrThrow({where:{symbol}})).price)).toBe(13);
  expect((await prisma.asset.findUniqueOrThrow({where:{id}})).metadata).toMatchObject({amfiSchemeCode:123,currency:'INR'});
 });
 it('uses one exact AMFI mapping instead of downloading the full scheme catalog',async()=>{api.nav.mockResolvedValue(new Map([[symbol.slice(0,-3),{schemeCode:123}]]));expect(await backfillHistory(id,symbol,'mfapi')).toBe(2);expect(api.list).not.toHaveBeenCalled();});
 it('does not substitute a similarly named scheme when ISIN does not match',async()=>{
  api.list.mockResolvedValue([{schemeCode:999,isinGrowth:'INFUNRELATED',schemeName:'Exact source scheme fixture'}]);
  expect(await backfillHistory(id,symbol,'mfapi')).toBe(0);expect(api.history).not.toHaveBeenCalled();
 });
 it('honors a disabled fund provider',async()=>{
  await prisma.providerConfig.update({where:{providerName:'mfapi'},data:{enabled:false}});
  expect(await backfillHistory(id,symbol,'mfapi')).toBe(0);expect(api.list).not.toHaveBeenCalled();
 });
});
