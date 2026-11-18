import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
const adapters=vi.hoisted(()=>({yahoo:vi.fn(),nse:vi.fn(),crypto:vi.fn(),binance:vi.fn(),twelve:vi.fn(),massive:vi.fn()}));
vi.mock("../marketProviders/yahoo",()=>({getPriceHistory:adapters.yahoo}));
vi.mock("../marketProviders/nseDirect",()=>({getPriceHistory:adapters.nse}));
vi.mock("../marketProviders/coingecko",()=>({getPriceHistory:adapters.crypto,SYMBOL_TO_COINGECKO_ID:{BTC:"bitcoin"}}));
vi.mock("../marketProviders/binancePrice",()=>({getPriceHistory:adapters.binance}));
vi.mock("../marketProviders/twelvedata",()=>({getPriceHistory:adapters.twelve}));
vi.mock("../marketProviders/polygon",()=>({getPriceHistory:adapters.massive}));
import {fetchDailyHistory,backfillHistory} from "./backfillHistory";
import {prisma} from "../../prisma";
import {randomUUID} from "node:crypto";
const row={timestamp:new Date("2023-11-14T14:30:00Z"),close:100,volume:10};
let states:Array<{providerName:string;enabled:boolean}>;
beforeEach(async()=>{
 vi.resetAllMocks();for(const adapter of Object.values(adapters))adapter.mockResolvedValue([]);
 states=await prisma.providerConfig.findMany({where:{providerName:{in:["yahoo","nse_direct","coingecko","binance_price","twelvedata","polygon"]}},select:{providerName:true,enabled:true}});
 await prisma.providerConfig.updateMany({where:{providerName:{in:states.map(p=>p.providerName)}},data:{enabled:true}});
});
afterEach(async()=>{for(const state of states)await prisma.providerConfig.update({where:{providerName:state.providerName},data:{enabled:state.enabled}});});
describe("shared history repair",()=>{
 it("prefers Yahoo for Indian history and requests a full year",async()=>{
  adapters.yahoo.mockResolvedValue([row]);
  expect(await fetchDailyHistory("RELIANCE.NS","nse_direct")).toEqual([row]);
  expect(adapters.yahoo).toHaveBeenCalledWith("RELIANCE.NS","1y","1d");expect(adapters.nse).not.toHaveBeenCalled();
 });
 it("routes raw coin IDs to their actual history adapter",async()=>{
  adapters.crypto.mockResolvedValue([row]);
  expect(await fetchDailyHistory("history-coin-USD","coingecko")).toEqual([row]);expect(adapters.yahoo).not.toHaveBeenCalled();
 });
 it("skips disabled providers and invalid or duplicate daily observations",async()=>{
  await prisma.providerConfig.update({where:{providerName:"yahoo"},data:{enabled:false}});
  adapters.twelve.mockResolvedValue([row,{...row,close:101,timestamp:new Date("2023-11-14T15:30:00Z")},{...row,close:NaN}]);
  expect(await fetchDailyHistory("AAPL","finnhub")).toEqual([{...row,close:101,timestamp:new Date("2023-11-14T15:30:00Z")}]);expect(adapters.yahoo).not.toHaveBeenCalled();
 });
 it("persists daily rows idempotently on repeated backfills",async()=>{
  const id=randomUUID(),symbol=`HISTORY_${id.slice(0,8)}`;
  await prisma.asset.create({data:{id,symbol,name:symbol,assetClass:"equity",createdAt:new Date(),updatedAt:new Date()}});
  try{
   adapters.yahoo.mockResolvedValue([row]);
   await backfillHistory(id,symbol,"yahoo");await backfillHistory(id,symbol,"yahoo");
   expect(await prisma.priceHistory.count({where:{assetId:id}})).toBe(1);
  }finally{await prisma.asset.delete({where:{id}});}
 });
});
