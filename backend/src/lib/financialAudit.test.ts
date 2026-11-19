import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {prisma} from '../prisma';
import {ensureAssetExists} from './assets';
import {recalculatePosition,applyTradeCostBasis} from './positions';
import {updateManualValuation,createManualAsset} from './importers/manualAsset';
import {generatePortfolioSnapshot} from './snapshot';
import {getAureonAsset,getBatch} from "./market/assets";
import {getAssetPriceAtTime,getRecommendationPerformance} from './ai/intelligence';
import {createResearchBasket} from './market/createBasket';
import {updateTheme,deleteTheme} from './market/themes';
import {getCurrentUser} from './users';
const recId=randomUUID();
const portfolio=randomUUID(),assetId=randomUUID(),symbol='AUDIT-'+randomUUID().slice(0,8).toUpperCase();let themeId:string;
beforeAll(async()=>{const now=new Date();await prisma.portfolio.create({data:{id:portfolio,name:'Financial audit',createdAt:now,updatedAt:now}});await prisma.asset.create({data:{id:assetId,symbol,name:'Existing identity',assetClass:'equity',metadata:{currency:'INR'},createdAt:now,updatedAt:now}});});
afterAll(async()=>{await prisma.recommendations.deleteMany({where:{id:recId}});if(themeId)await deleteTheme(themeId,(await getCurrentUser()).id);await prisma.portfolio.deleteMany({where:{id:portfolio}});await prisma.priceHistory.deleteMany({where:{assetId}});await prisma.assetSnapshot.deleteMany({where:{assetId}});await prisma.asset.deleteMany({where:{id:assetId}});});
describe('financial API service and schema audit',()=>{
 it('uses the actual stored identity when an asset already has a non-derived UUID',async()=>{
  expect(await prisma.$transaction(tx=>ensureAssetExists(tx,symbol))).toBe(assetId);
  expect(await prisma.assetSnapshot.findUnique({where:{assetId}})).not.toBeNull();
 });
 it('keeps position replay and cost basis inside their wallet',async()=>{
  const now=new Date();
  for(const [wallet,quantity,price,kind] of [['spot',2,10,'trade'],['earn_flexible',10,100,'trade'],['spot',2,20,'broker_trade'],['earn_flexible',10,200,'broker_trade']] as const)await prisma.transaction.create({data:{id:randomUUID(),portfolioId:portfolio,symbol,assetId,wallet,quantity,price,kind,transactionType:'BUY',fees:0,taxes:0,transactionDate:now,createdAt:now,updatedAt:now}});
  await prisma.$transaction(async tx=>{await recalculatePosition(tx,portfolio,symbol);await recalculatePosition(tx,portfolio,symbol,'earn_flexible');await applyTradeCostBasis(tx,portfolio,symbol);});
  const positions=await prisma.position.findMany({where:{portfolioId:portfolio}});expect(Number(positions.find(p=>p.wallet==='spot')!.quantity)).toBe(2);expect(Number(positions.find(p=>p.wallet==='spot')!.avgBuyPrice)).toBe(20);expect(Number(positions.find(p=>p.wallet==='earn_flexible')!.avgBuyPrice)).toBe(100);
 });
 it('cannot use manual valuation to overwrite a market observation or inject negative values',async()=>{
  await expect(prisma.$transaction(tx=>updateManualValuation(tx,portfolio,symbol,999))).rejects.toThrow('Only a manual asset');
  await expect(prisma.$transaction(tx=>createManualAsset(tx,portfolio,{name:'Invalid',assetClass:'other',currentValue:-1}))).rejects.toThrow();
  expect(await prisma.latestQuote.findUnique({where:{symbol}})).toBeNull();
 });
 it('keeps unknown market valuation and returns null instead of treating cost basis as a quote',async()=>{
  const snapshot=await generatePortfolioSnapshot(portfolio);expect(snapshot.market_value).toBeNull();expect(snapshot.total_return).toBeNull();expect(snapshot.coverage?.unpriced_symbols).toEqual([symbol]);
 });
 it('never substitutes a future history sample or current snapshot for an old price',async()=>{
  const cutoff=new Date('2026-01-01T00:00:00Z');await prisma.priceHistory.create({data:{id:randomUUID(),assetId,symbol,price:999,timestamp:new Date('2026-01-02')}});
  expect(await getAssetPriceAtTime(assetId,cutoff)).toBeNull();
  await prisma.priceHistory.create({data:{id:randomUUID(),assetId,symbol,price:10,timestamp:new Date('2025-12-31')}});expect(await getAssetPriceAtTime(assetId,cutoff)).toBe(10);
 });
 it('rejects an invalid basket edit before changing its identity or deleting weights',async()=>{
  const user=(await getCurrentUser()).id;themeId=(await createResearchBasket({name:'Audit basket',weights:{[symbol]:1}},user)).id;
  await expect(updateTheme(themeId,'Changed',{[symbol]:-1},user)).rejects.toThrow();
  expect((await prisma.market_themes.findUniqueOrThrow({where:{theme_id:themeId}})).name).toBe('Audit basket');expect(await prisma.theme_weights.count({where:{theme_id:themeId}})).toBe(1);
  await updateTheme(themeId,'Renamed',{[symbol.toLowerCase()]:1},user);expect((await prisma.theme_weights.findFirstOrThrow({where:{theme_id:themeId}})).symbol).toBe(symbol);
 });
 it('returns known asset identity and holdings even when a quote is missing',async()=>{
  const detail=await getAureonAsset(symbol,portfolio);expect(detail).toMatchObject({ticker:symbol,name:'Existing identity',currentPrice:null,qty:12});
  const raw=symbol.toLowerCase();expect((await getBatch([raw]))[raw].asset?.sym).toBe(symbol);
 });
 it('does not publish a 30/90/180-day realized return for a five-day-old recommendation',async()=>{
  const start=new Date(Date.now()-5*86400000);await prisma.recommendations.create({data:{id:recId,asset_id:assetId,recommendation_state:'BUY',confidence_score:.7,status:'active',version:'v2.2.0',created_at:start,updated_at:start}});
  await prisma.priceHistory.create({data:{id:randomUUID(),assetId,symbol,price:10,timestamp:new Date(start.getTime()-86400000)}});
  const result=(await getRecommendationPerformance()).find(r=>r.recommendation_id===recId);expect(result).toMatchObject({performance_available:false,realized_return_30d:null,realized_return_90d:null,realized_return_180d:null,status_30d:'pending'});
 });

});
