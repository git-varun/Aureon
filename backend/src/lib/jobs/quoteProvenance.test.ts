import {afterEach,beforeEach,describe,expect,it} from "vitest";
import {randomUUID} from "node:crypto";
import {prisma} from "../../prisma";
import {saveQuote} from "./ingestionRepo";
let id:string,symbol:string;
beforeEach(async()=>{
 id=randomUUID();symbol=`PROVENANCE_${id.slice(0,8)}`;
 await prisma.asset.create({data:{id,symbol,name:symbol,assetClass:"equity",createdAt:new Date(),updatedAt:new Date()}});
 await prisma.latestQuote.create({data:{symbol,assetId:id,price:999,provider:"finnhub",updatedAt:new Date(),createdAt:new Date()}});
});
afterEach(async()=>{
 await prisma.latestQuote.deleteMany({where:{symbol}});
 await prisma.asset.delete({where:{id}});
});
describe("quote provenance migration and monotonic writes",()=>{
 it("repairs legacy retrieval timestamps once, then rejects older observations",async()=>{
  const time=new Date("2023-11-14T22:13:20Z");
  await saveQuote("finnhub",{symbol,provider:"finnhub",price:123,timestamp:time,volume:10,currency:"USD",priceKind:"quote"});
  expect(await prisma.latestQuote.findUnique({where:{symbol}})).toMatchObject({updatedAt:time});
  await saveQuote("finnhub",{symbol,provider:"finnhub",price:1,timestamp:new Date("2022-01-01"),volume:10,currency:"USD"});
  const canonical=await prisma.latestQuote.findUniqueOrThrow({where:{symbol}});
  expect(Number(canonical.price)).toBe(123);expect(canonical.updatedAt).toEqual(time);
  const asset=await prisma.asset.findUniqueOrThrow({where:{id}});
  expect(asset.metadata).toMatchObject({currency:"USD",market_observation:{observed_at:time.toISOString(),retrieved_at:expect.any(String),price_kind:"quote"}});
 });
 it("does not downgrade a different provider's newer quote during legacy correction",async()=>{
  const time=new Date();
  await prisma.latestQuote.update({where:{symbol},data:{provider:"yahoo",updatedAt:time}});
  await saveQuote("finnhub",{symbol,provider:"finnhub",price:123,timestamp:new Date("2023-11-14"),volume:10,currency:"USD"});
  expect(await prisma.latestQuote.findUnique({where:{symbol}})).toMatchObject({provider:"yahoo",updatedAt:time});
 });
});
