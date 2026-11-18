import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {randomUUID} from "node:crypto";
const readers=vi.hoisted(()=>({yahoo:vi.fn(),futures:vi.fn(),twelve:vi.fn(),massive:vi.fn()}));
vi.mock("./yahoo",()=>({getMarketChart:readers.yahoo}));
vi.mock("./binancePrice",()=>({getPriceHistory:readers.futures}));
vi.mock("./twelvedata",()=>({getPriceHistory:readers.twelve}));
vi.mock("./polygon",()=>({getPriceHistory:readers.massive}));
import {getChart} from "./chart";
import {prisma} from "../../prisma";
let id:string,symbol:string,states:Array<{providerName:string;enabled:boolean}>;
beforeEach(async()=>{
 vi.resetAllMocks();readers.yahoo.mockRejectedValue(new Error("unavailable"));
 readers.futures.mockResolvedValue([]);readers.twelve.mockResolvedValue([]);readers.massive.mockResolvedValue([]);
 id=randomUUID();symbol=`CHART_${id.slice(0,8)}`;
 await prisma.asset.create({data:{id,symbol,name:symbol,assetClass:"equity",createdAt:new Date(),updatedAt:new Date()}});
 states=await prisma.providerConfig.findMany({where:{providerName:{in:["yahoo","binance_price","twelvedata","polygon"]}},select:{providerName:true,enabled:true}});
 await prisma.providerConfig.updateMany({where:{providerName:{in:states.map(p=>p.providerName)}},data:{enabled:true}});
});
afterEach(async()=>{
 await prisma.asset.delete({where:{id}});
 for(const state of states)await prisma.providerConfig.update({where:{providerName:state.providerName},data:{enabled:state.enabled}});
});
const row=()=>({timestamp:new Date(Date.now()-2*86400_000),open:100,high:110,low:90,close:105,volume:20});
describe("real chart fallback sources",()=>{
 it("uses genuine futures klines for daily candles",async()=>{
  await prisma.asset.update({where:{id},data:{assetClass:"crypto_futures"}});
  const bar=row();readers.futures.mockResolvedValue([bar]);
  expect(await getChart(symbol,30)).toEqual([{time:Math.floor(bar.timestamp.getTime()/1000),open:100,high:110,low:90,close:105,volume:20}]);
  expect(readers.yahoo).not.toHaveBeenCalled();
  expect(await prisma.priceHistory.count({where:{assetId:id}})).toBe(1);
 });
 it("uses enabled US history fallbacks when Yahoo is unavailable",async()=>{
  readers.twelve.mockResolvedValue([row()]);
  expect((await getChart(symbol,30))[0]).toMatchObject({open:100,high:110,low:90,close:105});
  expect(readers.massive).not.toHaveBeenCalled();
 });
 it("does not call US-only fallbacks for an Indian listing",async()=>{
  symbol+= '.NS';await prisma.asset.update({where:{id},data:{symbol}});
  expect(await getChart(symbol,30)).toEqual([]);
  expect(readers.twelve).not.toHaveBeenCalled();expect(readers.massive).not.toHaveBeenCalled();
 });
});
