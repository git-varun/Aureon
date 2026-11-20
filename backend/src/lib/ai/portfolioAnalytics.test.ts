import {randomUUID} from "node:crypto";
import {afterEach, describe, expect, it, vi} from "vitest";
import {prisma} from "../../prisma";
import {ensureAssetExists} from "../assets";
import {getPortfolioConcentrationAnalysis, getPortfolioDiversificationScore, getPortfolioRiskSummary,
  getInvestorHealthScore, getPortfolioHealthTrend, getDiversificationTrend, getPortfolioStateAtDate} from "./intelligence";

vi.mock("../fx", async original => ({
  ...await original<typeof import("../fx")>(),
  getFxRatesWithSource: async () => ({rates:{INR:1, USD:80},source:"cached",observed_at:"2026-10-12T00:00:00Z"}),
  getHistoricalFxToInr: async (currency: string) => currency === "INR" ? 1 : null,
}));

const portfolios: string[] = [], assets: string[] = [];
const daysAgo = (n: number) => { const d = new Date(Date.now()-n*86400000); d.setUTCHours(0,0,0,0); return d; };
async function portfolio() {
  const id = randomUUID(), now = new Date(); portfolios.push(id);
  await prisma.portfolio.create({data:{id,name:"Analytics fixture",createdAt:now,updatedAt:now}});
  return id;
}
async function asset(type = "equity", currency = "INR") {
  const symbol = "COV" + randomUUID().slice(0,8).toUpperCase() + (currency === "INR" ? ".NS" : "");
  const id = await prisma.$transaction(tx => ensureAssetExists(tx,symbol,symbol,type));
  await prisma.asset.update({where:{id},data:{metadata:{sector:"Industrials",currency}}});
  assets.push(id);
  return {id,symbol};
}
type TestAsset = Awaited<ReturnType<typeof asset>>;
async function hold(pid: string, a: TestAsset, wallet = "spot") {
  const now = new Date();
  return prisma.position.create({data:{id:randomUUID(),portfolioId:pid,symbol:a.symbol,assetId:a.id,wallet,
    quantity:2,avgBuyPrice:80,createdAt:now,updatedAt:now}});
}
async function txn(pid: string, a: TestAsset, d: Date, opts = {kind:"trade",broker:"manual",qty:2,price:40,wallet:"spot"}) {
  return prisma.transaction.create({data:{id:randomUUID(),portfolioId:pid,symbol:a.symbol,assetId:a.id,wallet:opts.wallet,
    kind:opts.kind,broker:opts.broker,transactionType:"BUY",quantity:opts.qty,price:opts.price,fees:0,taxes:0,
    transactionDate:d,createdAt:d,updatedAt:d}});
}
async function quote(a:TestAsset, price: number, provider: string, asOf: Date) {
  return prisma.latestQuote.create({data:{symbol:a.symbol,assetId:a.id,price,provider,createdAt:asOf,updatedAt:asOf}});
}
async function price(a:TestAsset, timestamp:Date, value:number) {
  return prisma.priceHistory.create({data:{id:randomUUID(),assetId:a.id,price:value,timestamp,symbol:a.symbol}});
}
afterEach(async () => {
  await prisma.portfolio.deleteMany({where:{id:{in:portfolios.splice(0)}}});
  const ids = assets.splice(0);
  await prisma.latestQuote.deleteMany({where:{assetId:{in:ids}}});
  await prisma.priceHistory.deleteMany({where:{assetId:{in:ids}}});
  await prisma.assetSnapshot.deleteMany({where:{assetId:{in:ids}}});
  await prisma.asset.deleteMany({where:{id:{in:ids}}});
});

describe("portfolio valuation coverage", () => {
  it("leaves empty and partially priced portfolios unscored, preserving observed value and its source", async () => {
    const pid = await portfolio();
    expect(await getPortfolioRiskSummary(pid)).toMatchObject({risk_class:null,crypto_percentage:null});
    const valued = await asset("nps"), missing = await asset();
    await hold(pid,valued); await hold(pid,missing);
    await quote(valued,100,"nps_statement",daysAgo(1));
    const concentration = await getPortfolioConcentrationAnalysis(pid);
    expect(concentration).toMatchObject({total_value:null,stock_allocations:{},coverage:{valued_positions:1,
      known_value_inr:200,missing_symbols:[missing.symbol]}});
    expect(concentration.coverage.sources).toContainEqual(expect.objectContaining({source:"statement",as_of:daysAgo(1).toISOString()}));
    expect((await getPortfolioDiversificationScore(pid)).diversification_score).toBeNull();
    expect((await getInvestorHealthScore(pid)).investor_health_score).toBeNull();
    await quote(missing,50,"fixture",new Date());
    expect((await getPortfolioConcentrationAnalysis(pid)).total_value).toBe(300);
    expect((await getPortfolioDiversificationScore(pid)).hhi).toBeCloseTo(5/9,3);
    expect((await getPortfolioRiskSummary(pid)).risk_class).toBeNull(); // NPS look-through allocation is unknown.
  });

  it("requires derivative equity inputs and excludes negative equity from allocation weights", async () => {
    const pid = await portfolio(), derivative = await asset("crypto_futures","USD");
    const pos = await hold(pid,derivative,"futures_coinm");
    expect((await getPortfolioConcentrationAnalysis(pid)).total_value).toBeNull();
    await prisma.position.update({where:{id:pos.id},data:{marginUsd:10,unrealizedPnl:-2}});
    expect(await getPortfolioConcentrationAnalysis(pid)).toMatchObject({total_value:640,stock_allocations:{[derivative.symbol]:1}});
    await prisma.position.update({where:{id:pos.id},data:{unrealizedPnl:-10}});
    expect((await getPortfolioDiversificationScore(pid)).hhi).toBeNull();
    await prisma.position.update({where:{id:pos.id},data:{unrealizedPnl:-12}});
    expect((await getInvestorHealthScore(pid)).investor_health_score).toBeNull();
  });

  it("keeps future, stale and missing FX observations out of actual health and diversification trends", async () => {
    const pid = await portfolio(), a = await asset();
    await txn(pid,a,daysAgo(12)); await txn(pid,a,daysAgo(12));
    await price(a,daysAgo(11),100); await price(a,daysAgo(0),120);
    const health = await getPortfolioHealthTrend(pid,13), div = await getDiversificationTrend(pid,13);
    expect(health[0].investor_health_score).toBeNull();
    expect(div[0].hhi).toBeNull();
    expect(health[1].investor_health_score).toEqual(expect.any(Number));
    expect(health[1].activity_consistency_score).toBe(33.3);
    expect(div.at(-2)?.diversification_score).toBeNull();
    expect(div.at(-1)?.hhi).toBe(1);
    const usd = await asset("equity","USD"); await txn(pid,usd,daysAgo(0)); await price(usd,daysAgo(0),5);
    const last = (await getPortfolioHealthTrend(pid,1)).at(-1);
    expect(last?.investor_health_score).toBeNull();
    expect(last?.unavailable_reason).toContain("USD/INR");
  });

  it("uses the latest eligible balance per wallet and combines wallets only once per instrument", async () => {
    const pid=await portfolio(), nps=await asset("nps"), day=daysAgo(1);
    const at=(hours:number)=>new Date(day.getTime()+hours*3600000);
    for (const [hours,wallet,qty] of [[1,"spot",2],[2,"spot",4],[1,"earn",3]] as const) {
      await txn(pid,nps,at(hours),{kind:"broker_snapshot",broker:"nps",qty,price:100,wallet});
    }
    const ledger=await prisma.transaction.findMany({where:{portfolioId:pid},orderBy:{transactionDate:"asc"}});
    const info=await prisma.asset.findUniqueOrThrow({where:{id:nps.id}});
    const state=await getPortfolioStateAtDate(at(12),ledger,new Map(),new Map([[nps.symbol,info]]),true);
    expect(state.missing_prices).toEqual([]);
    expect(state.stock_values).toEqual({[nps.symbol]:700});
    expect((await getDiversificationTrend(pid,2))[0]).toMatchObject({hhi:1,asset_count:1});
  });

  it("uses dated statement balances only on observed days and flags derivative positions without a ledger", async () => {
    const pid=await portfolio(), nps=await asset("nps");
    for (const [days, qty] of [[4,2],[1,3]]) await txn(pid,nps,daysAgo(days),{kind:"broker_snapshot",broker:"nps",qty,price:100,wallet:"spot"});
    const points=await getPortfolioHealthTrend(pid,5);
    expect(points.map(p=>p.investor_health_score !== null)).toEqual([true,false,false,true,false]);
    expect(points[3].activity_consistency_score).toBe(0);
    const future=await asset("crypto_futures","USD");
    await hold(pid,future,"futures_coinm");
    expect((await getDiversificationTrend(pid,5)).every(p=>p.hhi===null && p.unavailable_reason?.includes(future.symbol))).toBe(true);
  });
});
