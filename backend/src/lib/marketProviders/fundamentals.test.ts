import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "../../prisma";
import { ProviderError } from "../errors";
const providers = vi.hoisted(() => ({ yahoo: vi.fn(), finnhub: vi.fn(), alpha: vi.fn(), twelve:vi.fn(), crypto: vi.fn() }));
vi.mock("./yahoo", () => ({ getFundamentals: providers.yahoo }));
vi.mock("./finnhub", () => ({ getFundamentals: providers.finnhub }));
vi.mock("./alphavantage", () => ({ getFundamentals: providers.alpha }));
vi.mock("./twelvedata", () => ({getFundamentals:providers.twelve}));
vi.mock("./coingecko", () => ({ getFundamentals: providers.crypto }));
import { refreshAssetFundamentals, getFundamentals } from "./fundamentals";

describe("shared fundamentals ingestion", () => {
  let id: string;
  const symbol = "DATA_TEST";
  beforeEach(async () => {
    vi.resetAllMocks();
    await prisma.providerConfig.updateMany({where:{providerName:{in:["finnhub","twelvedata","alphavantage"]}},data:{enabled:true}});
    id = randomUUID();
    const now = new Date();
    await prisma.asset.create({ data: { id, symbol, name: "Research asset", assetClass: "equity", createdAt: now, updatedAt: now } });
    providers.yahoo.mockResolvedValue({ trailing_pe: 12, eps: 8, high_52w: 120 });
    providers.finnhub.mockResolvedValue({ low_52w: 80, current_ratio: 1.5 });
    providers.twelve.mockResolvedValue({});
    providers.alpha.mockRejectedValue(new ProviderError("unavailable"));
  });
  afterEach(async () => { await prisma.asset.deleteMany({ where: { id } }); });

  it("persists a non-held research asset without any quote/evaluation snapshot", async () => {
    await refreshAssetFundamentals(symbol, id, "equity");
    const result = await getFundamentals(symbol);
    expect(result.eps).toBe(8);
    expect(result.low_52w).toBe(80);
    expect(await prisma.assetSnapshot.findUnique({ where: { assetId: id } })).toBeNull();
    expect(result.coverage).toMatchObject({ eps: { state: "available", source: "yahoo" }, low_52w: { source: "finnhub" }, total_supply: { state: "not_applicable" } });
  });

  it("does not erase missing fields or refresh their original provenance", async () => {
    await refreshAssetFundamentals(symbol, id, "equity");
    const before = await prisma.assetFundamentals.findUniqueOrThrow({ where: { assetId: id } });
    providers.yahoo.mockResolvedValue({ trailing_pe: 14, eps: null });
    providers.finnhub.mockResolvedValue({});
    await refreshAssetFundamentals(symbol, id, "equity");
    const after = await prisma.assetFundamentals.findUniqueOrThrow({ where: { assetId: id } });
    expect(Number(after.eps)).toBe(8);
    expect(Number(after.trailingPe)).toBe(14);
    expect((after.fieldMetadata as Record<string, unknown>).eps).toEqual((before.fieldMetadata as Record<string, unknown>).eps);
  });

  it("records provider failure while retaining previous numbers as stale", async () => {
    await refreshAssetFundamentals(symbol, id, "equity");
    providers.yahoo.mockRejectedValue(new ProviderError("offline"));
    providers.finnhub.mockRejectedValue(new ProviderError("offline"));
    await expect(refreshAssetFundamentals(symbol, id, "equity")).rejects.toBeInstanceOf(ProviderError);
    expect(await getFundamentals(symbol)).toMatchObject({ eps: 8, last_refresh_error: expect.any(String), coverage: { eps: { state: "stale" } } });
  });

  it("enriches partially populated fundamentals and keeps reporting dates",async()=>{
    providers.twelve.mockResolvedValue({price_to_book:3});
    providers.alpha.mockResolvedValue({roe:0.2,field_observed_at:{roe:"2026-09-30"}});
    await refreshAssetFundamentals(symbol,id,"equity");
    expect(await getFundamentals(symbol)).toMatchObject({coverage:{price_to_book:{source:"twelvedata"},roe:{source:"alphavantage",observed_at:"2026-09-30T00:00:00.000Z"}}});
  });

  it("does not spend US-only fallback calls on an Indian listing",async()=>{
    await refreshAssetFundamentals("RELIANCE.NS",id,"equity");
    expect(providers.finnhub).not.toHaveBeenCalled();
    expect(providers.twelve).not.toHaveBeenCalled();
    expect(providers.alpha).not.toHaveBeenCalled();
  });

  it("marks equity-only metrics as not applicable for crypto", async () => {
    await prisma.asset.update({ where: { id }, data: { assetClass: "crypto" } });
    providers.crypto.mockResolvedValue({ market_cap: 500, circulating_supply: 100 });
    await refreshAssetFundamentals(symbol, id, "crypto");
    expect(await getFundamentals(symbol)).toMatchObject({ circulating_supply: 100, coverage: { trailing_pe: { state: "not_applicable" } } });
    expect(providers.yahoo).not.toHaveBeenCalled();
  });
});
