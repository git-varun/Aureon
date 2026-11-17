import {afterAll,beforeAll,describe,it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {prisma} from '../../prisma';
import {saveQuote,upsertQuote} from '../jobs/ingestionRepo';
import {cachePortfolioSnapshot,getCachedPortfolioSnapshot} from '../portfolioCache';
import {cacheQuote,getCachedQuote} from '../marketProviders/redisRateLimit';
import {resolvePositionPrice} from '../prices';
import {buildAssetEvidence} from '../ai/assetEvidence';
import {getAureonAsset} from './assets';
import {computeDayPct} from '../marketProviders/sectors';
import {generatePortfolioSnapshot} from '../snapshot';
const symbol='CONSISTENCY_TEST.NS',assetId=randomUUID(),portfolioId=randomUUID();
const now=new Date(), prior=new Date(now.getTime()-86400000);
describe('canonical quote and portfolio consistency',()=>{
 beforeAll(async()=>{
  await prisma.asset.create({data:{id:assetId,symbol,name:'Consistency fixture',assetClass:'equity',metadata:{currency:'INR'},createdAt:now,updatedAt:now}});
  await prisma.assetSnapshot.create({data:{assetId,createdAt:now,updatedAt:now}});
  await prisma.portfolio.create({data:{id:portfolioId,name:'Consistency fixture',createdAt:now,updatedAt:now}});
  await prisma.position.create({data:{id:randomUUID(),assetId,portfolioId,symbol,quantity:2,avgBuyPrice:90,wallet:'spot',createdAt:now,updatedAt:now}});
  await prisma.priceHistory.create({data:{id:randomUUID(),assetId,symbol,price:100,timestamp:prior}});
 });
 afterAll(async()=>{
  await prisma.portfolio.deleteMany({where:{id:portfolioId}});
  await prisma.latestQuote.deleteMany({where:{symbol}});
  await prisma.assetSnapshot.deleteMany({where:{assetId}});
  await prisma.asset.deleteMany({where:{id:assetId}});
 });
 it('rejects older observations and invalidates quote and portfolio caches after a newer price',async()=>{
  await saveQuote('fixture',{symbol,price:110,volume:50,currency:'INR',provider:'fixture',timestamp:new Date(now.getTime()-1000)});
  await cachePortfolioSnapshot(portfolioId,{market_value:220});
  await cacheQuote(symbol,{price:1});
  await saveQuote('fixture',{symbol,price:120,volume:60,currency:'INR',provider:'fixture',timestamp:now});
  expect(await getCachedPortfolioSnapshot(portfolioId)).toBeNull();
  expect(await getCachedQuote(symbol)).toBeNull();
  await saveQuote('fixture',{symbol,price:80,volume:40,currency:'INR',provider:'fixture',timestamp:prior});
  expect(Number((await prisma.latestQuote.findUniqueOrThrow({where:{symbol}})).price)).toBe(120);
  expect((await getAureonAsset(symbol,portfolioId)).currentPrice).toBe(120);
  expect((await buildAssetEvidence(symbol,portfolioId)).price.value).toBe(120);
  const position=await prisma.position.findFirstOrThrow({where:{portfolioId}});
  expect((await resolvePositionPrice(position)).price).toBe(120);
  const snapshot=await generatePortfolioSnapshot(portfolioId);
  expect(snapshot.market_value).toBe(240);
  expect(snapshot.total_return).toBe(60);
  expect(snapshot.daily_return).toBeNull();
  expect(await computeDayPct(assetId)).toBe(.2);
 });
 it('preserves UTC observations in a non-UTC database session',async()=>{
  const stamp=new Date(now.getTime()+1000);
  await prisma.$transaction(async tx=>{
   await tx.$executeRaw`SET LOCAL TIME ZONE 'Asia/Kolkata'`;
   await upsertQuote(tx,{symbol,price:120,volume:60,currency:'INR',provider:'fixture',timestamp:stamp},assetId);
  });
  const quote=await prisma.latestQuote.findUniqueOrThrow({where:{symbol}});
  expect(quote.updatedAt.toISOString()).toBe(stamp.toISOString());
  const position=await prisma.position.findFirstOrThrow({where:{portfolioId}});
  expect((await resolvePositionPrice(position)).quote_updated_at?.toISOString()).toBe(stamp.toISOString());
 });
 it('prefers a real dated observation over an undated imported value',async()=>{
  await prisma.latestQuote.update({where:{symbol},data:{provider:'groww_import',price:10,updatedAt:new Date(now.getTime()+10000)}});
  expect((await buildAssetEvidence(symbol)).price).toMatchObject({state:'unverified_import',as_of:null});
  await saveQuote('fixture',{symbol,price:120,volume:60,currency:'INR',provider:'fixture',timestamp:now});
  expect((await prisma.latestQuote.findUniqueOrThrow({where:{symbol}})).provider).toBe('fixture');
 });
 it('does not use the first-ever sample as a supposed previous close',async()=>{
  await prisma.priceHistory.updateMany({where:{assetId},data:{timestamp:new Date(now.getTime()-30*86400000)}});
  expect(await computeDayPct(assetId)).toBeNull();
 });
});
