import {afterEach, describe, expect, it, vi} from "vitest";
import {randomUUID} from "node:crypto";
import {wrapJobExecution} from "../jobs/wrapJobExecution";
import {logJobStart} from "../jobs/config";
import {prisma,withOperationEpoch} from "../../prisma";
import {applyHoldingsToAllPortfolios} from "./runBrokerSync";

afterEach(() => vi.restoreAllMocks());
const portfolios = (...ids: string[]) => vi.spyOn(prisma.portfolio, "findMany").mockResolvedValue(ids.map(id => ({id})) as Awaited<ReturnType<typeof prisma.portfolio.findMany>>);

describe("broker persistence reporting", () => {
  it("does not report success when every portfolio write times out", async () => {
    portfolios("first", "second");
    const apply = vi.fn().mockRejectedValue(Object.assign(new Error("transaction expired"), {code:"P2028"}));
    await expect(applyHoldingsToAllPortfolios("sync_binance", apply)).rejects.toThrow("failed to save 2 of 2 portfolios (P2028); 0 saved");
    expect(apply.mock.calls.map(call=>call[0])).toEqual(["first", "second"]);
  });
  it("tries remaining portfolios but reports partial persistence as a failure", async () => {
    portfolios("first", "second");
    const apply = vi.fn().mockRejectedValueOnce(new Error("write failed")).mockResolvedValueOnce({status:"success",synced_holdings:3,removed:0});
    await expect(applyHoldingsToAllPortfolios("sync_binance", apply)).rejects.toThrow("1 of 2 portfolios (write_error); 1 saved");
    expect(apply).toHaveBeenCalledTimes(2);
  });
  it("returns saved holdings and ledger counts for the job result", async () => {
    portfolios("first", "second");
    const apply = vi.fn().mockResolvedValue({status:"success",synced_holdings:3,removed:1,imported_trades:7});
    await expect(applyHoldingsToAllPortfolios("sync_binance", apply)).resolves.toEqual({portfolios_synced:2,synced_holdings:6,removed:2,imported_trades:14});
  });
  it("does not silently succeed without a destination portfolio", async () => {
    portfolios();
    const apply = vi.fn();
    await expect(applyHoldingsToAllPortfolios("sync_binance", apply)).rejects.toThrow("No portfolios available");
    expect(apply).not.toHaveBeenCalled();
  });
  it("records failed persistence as FAILED in Run History", async () => withOperationEpoch(async () => {
    portfolios("first");
    const log = await logJobStart("sync_binance", randomUUID());
    try {
      const apply = vi.fn().mockRejectedValue(Object.assign(new Error("expired"), {code:"P2028"}));
      await expect(wrapJobExecution("sync_binance", log.id, () => applyHoldingsToAllPortfolios("sync_binance", apply))).rejects.toThrow("failed to save");
      const saved = await prisma.jobLog.findUniqueOrThrow({where:{id:log.id}});
      expect(saved.status).toBe("FAILED");
      expect(saved.errorMessage).toContain("P2028");
    } finally { await prisma.jobLog.delete({where:{id:log.id}}); }
  }));
  it("persists actual save counts in a successful Run History result", async () => withOperationEpoch(async () => {
    portfolios("first");
    const log = await logJobStart("sync_binance", randomUUID());
    try {
      await wrapJobExecution("sync_binance", log.id, () => applyHoldingsToAllPortfolios("sync_binance", async () => ({status:"success",synced_holdings:2,removed:0,imported_trades:5})));
      const saved = await prisma.jobLog.findUniqueOrThrow({where:{id:log.id}});
      expect(saved.status).toBe("SUCCESS");
      expect(saved.resultSummary).toMatchObject({portfolios_synced:1,synced_holdings:2,imported_trades:5});
    } finally { await prisma.jobLog.delete({where:{id:log.id}}); }
  }));
});
