import {afterEach, describe, expect, it, vi} from "vitest";
import {randomUUID} from "node:crypto";
import {prisma} from "../prisma";
import * as client from "../lib/broker/binance/client";
import * as brokerSync from "../lib/broker/brokerSync";
import * as runtime from "../lib/broker/runBrokerSync";
import * as cache from "../lib/portfolioCache";

const {execution} = vi.hoisted(() => ({execution:{result:null as unknown}}));
vi.mock("../lib/jobs/wrapJobExecution", () => ({
  wrapJobExecution: async (_name:string, _id:number, fn:()=>Promise<unknown>) => { execution.result = await fn(); },
}));
import {syncBinanceTask} from "./syncBinance";

const id = randomUUID();
afterEach(async () => {
  vi.restoreAllMocks();
  await prisma.portfolio.deleteMany({where:{id}});
});

describe("Binance ledger persistence", () => {
  it("commits a ledger write longer than Prisma's five-second default and returns counts", async () => {
    const now = new Date();
    await prisma.portfolio.create({data:{id,name:"Binance timeout regression",createdAt:now,updatedAt:now}});
    vi.spyOn(prisma.portfolio,"findMany").mockResolvedValue([{id}] as Awaited<ReturnType<typeof prisma.portfolio.findMany>>);
    vi.spyOn(runtime,"resolveProviderCredentials").mockResolvedValue({api_key:"fixture",api_secret:"fixture"});
    vi.spyOn(runtime,"lastBrokerTradeAt").mockResolvedValue(null);
    vi.spyOn(runtime,"lastTransactionAt").mockResolvedValue(null);
    vi.spyOn(runtime,"refreshQuotesAndSnapshots").mockResolvedValue();
    vi.spyOn(cache,"invalidatePortfolioCaches").mockResolvedValue();
    vi.spyOn(client,"fetchBinanceSyncData").mockResolvedValue({spot:[{asset:"BTC",free:"1",locked:"0"}],earn:[],futures_usdm:[],futures_coinm:[],trades:{spot:[],futures_usdm:[],futures_coinm:[]},income:{futures_usdm:[],futures_coinm:[]},deposits:[],withdrawals:[],dust:[],dividends:[],wallet_balances:{futures_usdm:[],futures_coinm:[]}});
    vi.spyOn(brokerSync,"syncBinanceHoldings").mockImplementation(async tx => {
      await tx.$queryRaw`SELECT pg_sleep(5.2)::text`;
      await tx.portfolio.update({where:{id},data:{name:"Ledger committed"}});
      return {status:"success",synced_holdings:1,removed:0,imported_trades:2};
    });
    await syncBinanceTask(123);
    expect((await prisma.portfolio.findUnique({where:{id}}))?.name).toBe("Ledger committed");
    expect(execution.result).toMatchObject({portfolios_synced:1,synced_holdings:1,imported_trades:2,fetched:{spot_balances:1}});
  }, 20000);
});
