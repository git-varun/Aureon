import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import * as credentials from "../settings/providers";
import * as budget from "./redisRateLimit";
import * as twelve from "./twelvedata";
import * as finn from "./finnhub";
import * as alpha from "./alphavantage";
import * as binance from "./binancePrice";
import {getQuote as cryptoQuote, getFundamentals as cryptoFundamentals, getPriceHistory as cryptoHistory} from "./coingecko";
import {getQuote as nseQuote} from "./nseDirect";
import {dailyBar} from "./history";
import {observationTime} from "./normalization";

const stamp=1700000000;
const json=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json"}});
beforeEach(()=>{
 vi.spyOn(credentials,"getDecryptedKey").mockResolvedValue("fixture-key");
 vi.spyOn(budget,"tryConsumeProviderBudget").mockResolvedValue(true);
 vi.spyOn(budget,"isProviderCoolingDown").mockResolvedValue(false);
 vi.spyOn(budget,"tryConsumeMonthlyBudget").mockResolvedValue(true);
 vi.spyOn(budget,"setProviderCooldown").mockResolvedValue();
});
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();vi.unstubAllEnvs();});

describe("provider normalization contracts",()=>{
 it("parses Twelve numeric strings and retains the source observation",async()=>{
  vi.stubGlobal("fetch",vi.fn().mockResolvedValue(json({close:"351.91000",volume:"12500",timestamp:stamp,currency:"USD"})));
  expect(await twelve.getQuote("AAPL")).toMatchObject({price:351.91,volume:12500,currency:"USD",timestamp:new Date(stamp*1000),retrievedAt:expect.any(Date)});
 });
 it.each(["NaN","Infinity","",null,-1])("rejects invalid Twelve close %s",async close=>{
  vi.stubGlobal("fetch",vi.fn().mockResolvedValue(json({close,timestamp:stamp})));
  await expect(twelve.getQuote("AAPL")).rejects.toThrow("price");
 });
 it("does not call an HTTP-200 Twelve error payload healthy",async()=>{
  vi.stubGlobal("fetch",vi.fn().mockResolvedValue(json({status:"error",code:429,message:"limit"})));
  expect(await twelve.healthCheck()).toBe(false);
 });
 it("prefers the last-minute observation over the daily opening time",async()=>{
  vi.stubGlobal("fetch",vi.fn().mockResolvedValue(json({close:"351.91",timestamp:stamp-3600,last_quote_at:stamp,currency:"USD"})));
  expect(await twelve.getQuote("AAPL")).toMatchObject({timestamp:new Date(stamp*1000),timestampBasis:"provider_observation"});
 });
 it("does not spend free-plan calls on a 50-credit statistics endpoint",async()=>{
  const fetcher=vi.fn();vi.stubGlobal("fetch",fetcher);
  await expect(twelve.getFundamentals("CREDIT_TEST")).rejects.toThrow("plan credit allowance");
  expect(fetcher).not.toHaveBeenCalled();
 });
 it("checks Twelve's daily as well as minute budget",async()=>{
  vi.mocked(budget.tryConsumeProviderBudget).mockResolvedValue(false);
  const fetcher=vi.fn();vi.stubGlobal("fetch",fetcher);
  await expect(twelve.getQuote("AAPL")).rejects.toThrow("daily");
  expect(fetcher).not.toHaveBeenCalled();
 });
 it("normalizes Finnhub millions and percentage fields without conflating them",async()=>{
  vi.stubGlobal("fetch",vi.fn().mockResolvedValueOnce(json({marketCapitalization:5114020,finnhubIndustry:"Technology"})).mockResolvedValueOnce(json({metric:{roeTTM:25,dividendYieldIndicatedAnnual:0.5}})));
  expect(await finn.getFundamentals("AAPL")).toMatchObject({market_cap:5114020000000,roe:0.25,dividend_yield:0.5});
 });
 it("uses Finnhub's last market time and rejects undated quotes",async()=>{
  vi.stubGlobal("fetch",vi.fn().mockResolvedValueOnce(json({c:351.91,t:stamp})).mockResolvedValueOnce(json({c:351.91})));
  expect(await finn.getQuote("AAPL")).toMatchObject({timestamp:new Date(stamp*1000),currency:"USD"});
  expect(await finn.healthCheck()).toBe(false);
 });
 it("preserves Alpha's trading date and counts health checks against its daily budget",async()=>{
  vi.stubGlobal("fetch",vi.fn().mockResolvedValueOnce(json({"Global Quote":{"05. price":"123.5","06. volume":"400","07. latest trading day":"2023-11-14"}})).mockResolvedValueOnce(json({Information:"daily limit"})));
  expect(await alpha.getQuote("AAPL")).toMatchObject({price:123.5,priceKind:"previous_close",timestamp:new Date("2023-11-14T00:00:00Z")});
  expect(await alpha.healthCheck()).toBe(false);
  expect(budget.tryConsumeProviderBudget).toHaveBeenCalledTimes(2);
 });
 it("uses Binance's server trade time",async()=>{
  vi.stubGlobal("fetch",vi.fn().mockResolvedValue(json({price:"65000",time:stamp*1000})));
  expect(await binance.getQuote("BTCUSDT-USDM")).toMatchObject({price:65000,timestamp:new Date(stamp*1000)});
 });
 it("reuses a CoinGecko market observation between a quote and fundamentals",async()=>{
  const fetcher=vi.fn().mockResolvedValue(json([{id:"contract-coin",current_price:3,market_cap:300,last_updated:"2023-11-14T22:13:20Z"}]));vi.stubGlobal("fetch",fetcher);
  expect(await cryptoQuote("contract-coin-USD")).toMatchObject({price:3,currency:"USD",timestamp:new Date(stamp*1000)});
  expect(await cryptoFundamentals("contract-coin-USD")).toMatchObject({market_cap:300});
  expect(fetcher).toHaveBeenCalledTimes(1);
 });
 it("supports explicitly configured CoinGecko Demo credentials with separate minute and month budgets",async()=>{
  vi.stubEnv("COINGECKO_DEMO_API_KEY","demo-fixture-key");
  const fetcher=vi.fn().mockResolvedValue(json([{id:"demo-contract-coin",current_price:3,last_updated:"2023-11-14T22:13:20Z"}]));vi.stubGlobal("fetch",fetcher);
  await cryptoQuote("demo-contract-coin-USD");
  expect(fetcher.mock.calls[0][1].headers).toEqual({"x-cg-demo-api-key":"demo-fixture-key"});
  expect(budget.tryConsumeProviderBudget).toHaveBeenCalledWith("coingecko_demo",100,60);
  expect(budget.tryConsumeMonthlyBudget).toHaveBeenCalledWith("coingecko_demo",10000);
 });
 it("does not fabricate missing observation time",()=>{
  expect(()=>observationTime(undefined,"seconds")).toThrow("timestamp");
  expect(()=>observationTime(Date.now()+600000,"milliseconds")).toThrow("timestamp");
 });
});

describe("history and availability contracts",()=>{
 it("preserves real futures OHLC and skips the unfinished candle",async()=>{
  const fetcher=vi.fn().mockResolvedValue(json([[stamp*1000,"100","110","90","105","20",stamp*1000+86400000],[Date.now(),"100","110","90","105","20",Date.now()+86400000]]));vi.stubGlobal("fetch",fetcher);
  const rows=await binance.getPriceHistory("BTCUSDT-USDM","1mo");
  expect(rows).toEqual([{timestamp:new Date(stamp*1000),open:100,high:110,low:90,close:105,volume:20}]);
  expect(String(fetcher.mock.calls[0][0])).toContain("/fapi/v1/klines");
 });
 it("supports raw CoinGecko IDs and keeps genuinely missing volume null",async()=>{
  vi.stubGlobal("fetch",vi.fn().mockResolvedValue(json({prices:[[stamp*1000,12],[Date.now(),13]],total_volumes:[]})));
  expect(await cryptoHistory("history-coin-USD","1y")).toEqual([{timestamp:new Date(stamp*1000),close:12,volume:null}]);
 });
 it("does not synthesize OHLC when the supplied high is below close",()=>{
  expect(dailyBar(stamp*1000,105,0,100,101,90)).toEqual({timestamp:new Date(stamp*1000),close:105,volume:0});
 });
 it("gives NSE warmup and quote one shared 3-second deadline",async()=>{
  const fetcher=vi.fn().mockResolvedValueOnce(json({})).mockResolvedValueOnce(json({equityResponse:[{metaData:{lastPrice:100,lastUpdateTime:"14-Nov-2023 15:30:00"}}]}));vi.stubGlobal("fetch",fetcher);
  const timeout=vi.spyOn(AbortSignal,"timeout");
  await nseQuote("RELIANCE.NS");
  expect(timeout).toHaveBeenCalledWith(3000);
  expect(fetcher.mock.calls[0][1].signal).toBe(fetcher.mock.calls[1][1].signal);
 });
 it("cooldowns NSE transport failures so the next call can immediately fall back",async()=>{
  const fetcher=vi.fn().mockRejectedValue(new DOMException("timeout","TimeoutError"));vi.stubGlobal("fetch",fetcher);
  await expect(nseQuote("RELIANCE.NS")).rejects.toThrow("timed out");
  expect(budget.setProviderCooldown).toHaveBeenCalledWith("nse_direct",300);
  vi.mocked(budget.isProviderCoolingDown).mockResolvedValue(true);
  await expect(nseQuote("RELIANCE.NS")).rejects.toThrow("cooling down");
  expect(fetcher).toHaveBeenCalledTimes(1);
 });
});
