import {describe,it,expect} from 'vitest';
import {calculateCloseIndicators,calculateAtr} from './technicalCalculations';
import {computeMacd,computeRsi} from '../marketProviders/yahoo';
describe('local daily technical calculations',()=>{
 it('reuses established RSI/MACD and computes known averages and bands',()=>{
  const closes=Array.from({length:250},(_,i)=>i+1),d=calculateCloseIndicators(closes);
  expect(d.rsi).toBe(computeRsi(closes));
  expect(d.macd).toBe(computeMacd(closes)![0]);
  expect(d.macd_histogram).toBeCloseTo(d.macd!-d.macd_signal!,12);
  expect(d.sma_20).toBe(240.5);expect(d.sma_50).toBe(225.5);expect(d.sma_200).toBe(150.5);
  expect(d.bollinger?.upper).toBeCloseTo(240.5+2*Math.sqrt(33.25),10);
  expect(d.bollinger?.lower).toBeCloseTo(240.5-2*Math.sqrt(33.25),10);
 });
 it('returns available short-history indicators without blocking everything on MACD',()=>{
  const d=calculateCloseIndicators(Array.from({length:20},(_,i)=>i+1));
  expect(d.rsi).toBe(100);expect(d.sma_20).toBe(10.5);
  expect(d.macd).toBeNull();expect(d.sma_50).toBeNull();expect(d.unavailable.macd).toContain('35');
 });
 it('does not serialize NaN RSI for constant prices',()=>{
  const d=calculateCloseIndicators(Array(40).fill(100));
  expect(d.rsi).toBeNull();expect(d.unavailable.rsi).toContain('flat');
  expect(d.volatility).toBe(0);expect(d.bollinger).toMatchObject({lower:100,upper:100});
 });
 it('computes Wilder ATR from true ranges, including overnight gaps',()=>{
  const bars=Array.from({length:15},(_,i)=>({time:i,close:100,high:102,low:98,volume:1}));
  expect(calculateAtr(bars)).toBe(4);
  bars.push({time:15,close:110,high:112,low:108,volume:1});
  expect(calculateAtr(bars)).toBeCloseTo((4*13+12)/14,12);
 });
 it('does not manufacture ATR from close-only or incomplete trailing bars',()=>{
  const bars=Array.from({length:20},(_,i)=>({time:i,close:100,volume:null}));
  expect(calculateAtr(bars)).toBeNull();
 });
});


import {afterAll,beforeAll} from 'vitest';
import {randomUUID} from 'node:crypto';
import {prisma} from '../../prisma';
import {getTechnicalsFromHistory} from './assets';
describe('daily indicator history selection',()=>{
 const assetId=randomUUID(),symbol='TECH_DAILY_TEST.NS';
 beforeAll(async()=>{
  const now=new Date();
  await prisma.asset.create({data:{id:assetId,symbol,name:'Daily calculation fixture',assetClass:'equity',createdAt:now,updatedAt:now}});
  const rows=Array.from({length:2000},(_,i)=>({id:randomUUID(),assetId,symbol,price:Math.floor(i/100)+1,timestamp:new Date(Date.UTC(2026,9,Math.floor(i/100)+1,0,i%100))}));
  await prisma.priceHistory.createMany({data:rows});
 });
 afterAll(async()=>{await prisma.asset.deleteMany({where:{id:assetId}});});
 it('finds daily closes beyond a dense intraday row window, without requiring a current quote',async()=>{
  const d=await getTechnicalsFromHistory(symbol);
  expect(d.sample_size).toBe(20);expect(d.sma_20).toBe(10.5);expect(d.rsi).toBe(100);expect(d.macd).toBeNull();
 });
});
