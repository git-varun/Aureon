import {clearSchemeListCache} from "../lib/marketProviders/mfapi";
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from "vitest";
import { v4 as uuidv4 } from "uuid";
import { testPrisma } from "../testUtils/testPrisma";
import { backfillMutualFundNavHistoryTask } from "./backfillMutualFundNavHistory";

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as Response;
}

describe("backfillMutualFundNavHistoryTask", () => {
  let portfolioId: string;
  let isinAssetId: string;
  let slugAssetId: string;
  let matchedSlugAssetId: string;
  const isinSymbol = "INF001A01001_MF";
  const slugSymbol = "SOME_UNRESOLVED_FUND_MF";
  const matchedSlugSymbol = "SOME_MATCHED_FUND_MF";
  const matchedSlugName = "Quant Small Cap Fund - Direct - Growth";

  beforeEach(async () => {
    clearSchemeListCache();
    portfolioId = uuidv4();
    await testPrisma.portfolio.create({
      data: { id: portfolioId, name: "test-portfolio", createdAt: new Date(), updatedAt: new Date() },
    });

    isinAssetId = uuidv4();
    await testPrisma.asset.create({
      data: {
        id: isinAssetId,
        symbol: isinSymbol,
        name: "Fund A - Growth",
        assetClass: "mutual_fund",
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });

    slugAssetId = uuidv4();
    await testPrisma.asset.create({
      data: {
        id: slugAssetId,
        symbol: slugSymbol,
        name: "Parag Parikh Flexi Cap Fund - Direct - Growth",
        assetClass: "mutual_fund",
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });

    matchedSlugAssetId = uuidv4();
    await testPrisma.asset.create({
      data: {
        id: matchedSlugAssetId,
        symbol: matchedSlugSymbol,
        name: matchedSlugName,
        assetClass: "mutual_fund",
        metadata: { currency: "INR" },
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });

    // Position.assetId's FK ("fk_positions_asset_id") targets
    // AssetSnapshot.assetId, not Asset.id directly (see prisma/schema.prisma) —
    // an AssetSnapshot row per asset is required for the position insert
    // below to satisfy the constraint.
    await testPrisma.assetSnapshot.createMany({
      data: [
        { assetId: isinAssetId, createdAt: new Date(), updatedAt: new Date() },
        { assetId: slugAssetId, createdAt: new Date(), updatedAt: new Date() },
        { assetId: matchedSlugAssetId, createdAt: new Date(), updatedAt: new Date() },
      ],
    });

    await testPrisma.position.createMany({
      data: [
        {
          id: uuidv4(),
          portfolioId,
          symbol: isinSymbol,
          assetId: isinAssetId,
          quantity: 10,
          avgBuyPrice: 100,
          wallet: "default",
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        {
          id: uuidv4(),
          portfolioId,
          symbol: slugSymbol,
          assetId: slugAssetId,
          quantity: 5,
          avgBuyPrice: 50,
          wallet: "default",
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        {
          id: uuidv4(),
          portfolioId,
          symbol: matchedSlugSymbol,
          assetId: matchedSlugAssetId,
          quantity: 3,
          avgBuyPrice: 20,
          wallet: "default",
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ],
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.startsWith("https://api.mfapi.in/mf?")) {
          return jsonResponse([
            { schemeCode: 100027, schemeName: "Fund A - Growth", isinGrowth: "INF001A01001", isinDivReinvestment: null },
          ]);
        }
        if (url === "https://api.mfapi.in/mf/100027") {
          return jsonResponse({
            meta: { scheme_code: 100027 },
            data: [
              { date: "20-08-2026", nav: "10.5000" },
              { date: "21-08-2026", nav: "10.6000" },
            ],
          });
        }
        if (url.startsWith("https://api.mfapi.in/mf/search")) {
          const query = decodeURIComponent(url.split("q=")[1] ?? "");
          if (query === matchedSlugName) {
            return jsonResponse([{ schemeCode: 555444, schemeName: matchedSlugName }]);
          }
          return jsonResponse([{ schemeCode: 108273, schemeName: "Parag Parikh Flexi Cap Fund - Regular - Growth" }]);
        }
        if (url === "https://api.mfapi.in/mf/555444") {
          return jsonResponse({
            meta: { scheme_code: 555444 },
            data: [{ date: "21-08-2026", nav: "50.0000" }],
          });
        }
        throw new Error(`unexpected fetch: ${url}`);
      }),
    );

    // Enable the job for this test — it's disabled by default (registered as
    // a rare/manual operation in DEFAULT_JOBS) so the skipIfDisabled check
    // would short-circuit the actual backfill logic if we didn't enable it first.
    await testPrisma.jobConfig.updateMany({
      where: { jobName: "backfill_mutual_fund_nav_history" },
      data: { enabled: true },
    });
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await testPrisma.jobConfig.updateMany({
      where: { jobName: "backfill_mutual_fund_nav_history" },
      data: { enabled: false },
    });
    await testPrisma.priceHistory.deleteMany({ where: { assetId: { in: [isinAssetId, slugAssetId, matchedSlugAssetId] } } });
    await testPrisma.position.deleteMany({ where: { portfolioId } });
    await testPrisma.assetSnapshot.deleteMany({ where: { assetId: { in: [isinAssetId, slugAssetId, matchedSlugAssetId] } } });
    await testPrisma.asset.deleteMany({ where: { id: { in: [isinAssetId, slugAssetId, matchedSlugAssetId] } } });
    await testPrisma.portfolio.delete({ where: { id: portfolioId } });
  });

  afterAll(async () => {
    await testPrisma.$disconnect();
  });

  it("backfills history for the ISIN-matched fund and leaves the unresolvable slug fund untouched", async () => {
    await backfillMutualFundNavHistoryTask();

    const isinHistory = await testPrisma.priceHistory.findMany({ where: { assetId: isinAssetId }, orderBy: { timestamp: "asc" } });
    expect(isinHistory).toHaveLength(2);
    expect(Number(isinHistory[0].price)).toBe(10.5);
    expect(Number(isinHistory[1].price)).toBe(10.6);

    const slugHistory = await testPrisma.priceHistory.findMany({ where: { assetId: slugAssetId } });
    expect(slugHistory).toHaveLength(0);

    // The slug asset's name ("Parag Parikh Flexi Cap Fund - Direct - Growth")
    // does NOT exactly match the mocked search result's name ("... Regular -
    // Growth"), so matchNameToSchemeCode() returns null and no metadata
    // write happens for this asset.
    const slugAsset = await testPrisma.asset.findUniqueOrThrow({ where: { id: slugAssetId } });
    expect(slugAsset.metadata).toBeNull();
  });

  it("merges resolved scheme identity into Asset.metadata without clobbering pre-existing keys", async () => {
    await backfillMutualFundNavHistoryTask();

    const matchedAsset = await testPrisma.asset.findUniqueOrThrow({ where: { id: matchedSlugAssetId } });
    const metadata = matchedAsset.metadata as Record<string, unknown>;
    expect(metadata.amfiSchemeCode).toBe(555444);
    expect(metadata.currency).toBe("INR");

    const matchedHistory = await testPrisma.priceHistory.findMany({ where: { assetId: matchedSlugAssetId } });
    expect(matchedHistory).toHaveLength(1);
    expect(Number(matchedHistory[0].price)).toBe(50);
  });
});

// BUG-F: held MF assets carry AMFI scheme-code-slug symbols with truncated
// names, so neither ISIN nor exact-name resolution can land — a structural
// coverage gap. 0 resolved must be a SUCCESS with a warning in
// result_summary, not a thrown ProviderError / red FAILED row.
describe("backfillMutualFundNavHistoryTask — zero-resolve coverage gap (BUG-F)", () => {
  let portfolioId: string;
  let assetId: string;
  const slugSymbol = "89452_MF";

  beforeEach(async () => {
    clearSchemeListCache();
    portfolioId = uuidv4();
    await testPrisma.portfolio.create({
      data: { id: portfolioId, name: "test-portfolio-bugf", createdAt: new Date(), updatedAt: new Date() },
    });
    assetId = uuidv4();
    await testPrisma.asset.create({
      data: { id: assetId, symbol: slugSymbol, name: "Some Fund -", assetClass: "mutual_fund", createdAt: new Date(), updatedAt: new Date() },
    });
    await testPrisma.assetSnapshot.create({ data: { assetId, createdAt: new Date(), updatedAt: new Date() } });
    await testPrisma.position.create({
      data: {
        id: uuidv4(), portfolioId, symbol: slugSymbol, assetId, quantity: 1, avgBuyPrice: 10,
        wallet: "default", createdAt: new Date(), updatedAt: new Date(),
      },
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.startsWith("https://api.mfapi.in/mf?")) {
          return jsonResponse([{ schemeCode: 100027, schemeName: "Fund A - Growth", isinGrowth: "INF001A01001", isinDivReinvestment: null }]);
        }
        if (url.startsWith("https://api.mfapi.in/mf/search")) {
          return jsonResponse([]);
        }
        throw new Error(`unexpected fetch: ${url}`);
      }),
    );

    await testPrisma.jobConfig.updateMany({
      where: { jobName: "backfill_mutual_fund_nav_history" },
      data: { enabled: true },
    });
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await testPrisma.jobConfig.updateMany({
      where: { jobName: "backfill_mutual_fund_nav_history" },
      data: { enabled: false },
    });
    await testPrisma.position.deleteMany({ where: { portfolioId } });
    await testPrisma.assetSnapshot.deleteMany({ where: { assetId } });
    await testPrisma.asset.deleteMany({ where: { id: assetId } });
    await testPrisma.portfolio.delete({ where: { id: portfolioId } });
  });

  afterAll(async () => {
    await testPrisma.$disconnect();
  });

  it("succeeds with a 0-of-N warning instead of throwing when nothing resolves", async () => {
    await expect(backfillMutualFundNavHistoryTask()).resolves.toBeUndefined();

    const history = await testPrisma.priceHistory.findMany({ where: { assetId } });
    expect(history).toHaveLength(0);

    const log = await testPrisma.jobLog.findFirst({
      where: { jobName: "backfill_mutual_fund_nav_history" },
      orderBy: { id: "desc" },
    });
    expect(log?.status).toBe("SUCCESS");
    expect(log?.errorMessage).toBeNull();
    const summary = log?.resultSummary as { resolved: number; warning: string };
    expect(summary.resolved).toBe(0);
    expect(summary.warning).toContain("0 of 1");
  });
});
