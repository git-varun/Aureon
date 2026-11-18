import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {randomUUID} from "node:crypto";
import {prisma} from "../../prisma";
import {getTechnicalsFromHistory,getSignal,getBatch} from "./assets";
import {getTechnicalIndicators} from "../marketProviders/yahoo";
import {saveQuote} from "../jobs/ingestionRepo";
import {buildAssetSnapshot} from "../evaluation/snapshot";
let id:string,symbol:string;
beforeEach(async()=>{
 id=randomUUID();symbol=`TECH_${id.slice(0,8)}-USDM`.toUpperCase();
 await prisma.asset.create({data:{id,symbol,name:symbol,assetClass:"crypto_futures",createdAt:new Date(),updatedAt:new Date()}});
 await prisma.priceHistory.createMany({data:Array.from({length:60},(_,i)=>({id:randomUUID(),assetId:id,symbol,price:100+i+Math.sin(i),timestamp:new Date(Date.UTC(2023,0,i+1))}))});
 await saveQuote("binance_price",{symbol,provider:"binance_price",price:160,volume:null,currency:null,timestamp:new Date(Date.UTC(2023,2,2))});
});
afterEach(async()=>{vi.unstubAllGlobals();await prisma.latestQuote.deleteMany({where:{symbol}});await prisma.asset.delete({where:{id}});});
describe("one technical calculation source",()=>{
 it("makes scheduled technicals equal the UI's stored-history values without network calls",async()=>{
  const fetcher=vi.fn().mockRejectedValue(new Error("Network must not be used"));vi.stubGlobal("fetch",fetcher);
  const direct=await getTechnicalsFromHistory(symbol),scheduled=await getTechnicalIndicators(symbol);
  expect(scheduled).toMatchObject({rsi:direct.rsi,macd:direct.macd,macd_signal:direct.macd_signal,volatility:direct.volatility,source:"stored_history"});
  expect(fetcher).not.toHaveBeenCalled();
 });
 it("keeps stablecoins informational in both direct and batched signals",async()=>{
  await prisma.asset.update({where:{id},data:{assetClass:"stablecoin"}});
  await buildAssetSnapshot(id,{rsi:80});
  expect((await getSignal(symbol)).signal_type).toBeNull();
  const batch=(await getBatch([symbol]))[symbol];expect(batch.asset).not.toBeNull();expect(batch.signal).toBeNull();
 });
 it("does not append evaluation-time ticks when a snapshot is recomputed",async()=>{
  const before=await prisma.priceHistory.count({where:{assetId:id}});
  await buildAssetSnapshot(id,{});await buildAssetSnapshot(id,{});
  expect(await prisma.priceHistory.count({where:{assetId:id}})).toBe(before);
 });
 it("allows futures signals derived from sufficient real stored history",async()=>{
  const direct=await getTechnicalsFromHistory(symbol);
  expect(await getSignal(symbol)).toMatchObject({rsi_14:direct.rsi,signal_type:"SELL"});
 });
});
