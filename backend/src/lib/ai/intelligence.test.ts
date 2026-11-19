import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { getRecommendationScorecard, getConfidenceCalibration, getGoalProgressMetrics } from "./intelligence";
import { prisma } from "../../prisma";

// Regression coverage: recommendations.status only ever persists
// "active"/"applied"/"dismissed" — "expired" is never written, only computed
// transiently elsewhere (getRecommendationQualityMetrics). The scorecard's
// old `r.status === "expired"` branch was dead code that silently excluded
// stale never-acted-on recommendations from the "ignored" count.
describe("getRecommendationScorecard ignored counting", () => {
  const recIds = ["33333333-3333-3333-3333-333333333331", "33333333-3333-3333-3333-333333333332"];
  let assetId: string;

  beforeAll(async () => {
    assetId = "a5700000-0000-4000-8000-000000000001";
    const now = new Date();
    await prisma.assetSnapshot.create({data: {assetId, createdAt: now, updatedAt: now}});
  });

  afterAll(async () => { await prisma.assetSnapshot.deleteMany({where: {assetId}}); });

  afterEach(async () => {
    await prisma.recommendations.deleteMany({ where: { id: { in: recIds } } });
  });

  it("counts a stale active BUY recommendation as ignored", async () => {
    const fortyDaysAgo = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000);
    await prisma.recommendations.create({
      data: {
        id: recIds[0],
        asset_id: assetId,
        recommendation_state: "BUY",
        confidence_score: 0.5,
        status: "active",
        version: "v1",
        created_at: fortyDaysAgo,
        updated_at: fortyDaysAgo,
      },
    });

    const card = await getRecommendationScorecard();
    expect(card.BUY.generated).toBeGreaterThanOrEqual(1);
    expect(card.BUY.ignored).toBeGreaterThanOrEqual(1);
  });

  it("does not count a fresh active BUY recommendation as ignored", async () => {
    const baseline = await getRecommendationScorecard();

    const now = new Date();
    await prisma.recommendations.create({
      data: {
        id: recIds[1],
        asset_id: assetId,
        recommendation_state: "BUY",
        confidence_score: 0.5,
        status: "active",
        version: "v1",
        created_at: now,
        updated_at: now,
      },
    });

    const after = await getRecommendationScorecard();
    expect(after.BUY.generated).toBe(baseline.BUY.generated + 1);
    expect(after.BUY.ignored).toBe(baseline.BUY.ignored);
  });
});


describe("confidence calibration observed outcomes", () => {
  const assetId = "a5700000-0000-4000-8000-000000000002";
  const ids = ["33333333-3333-3333-3333-333333333341", "33333333-3333-3333-3333-333333333342"];
  beforeAll(async () => {
    const now = new Date();
    await prisma.assetSnapshot.create({data: {assetId, createdAt: now, updatedAt: now}});
  });
  afterEach(async () => {await prisma.recommendations.deleteMany({where: {id: {in: ids}}});});
  afterAll(async () => {await prisma.assetSnapshot.deleteMany({where: {assetId}});});
  const record = (id: string, realized: number | null) => {
    const now = new Date();
    return prisma.recommendations.create({data: {id, asset_id: assetId, recommendation_state: "BUY", confidence_score: .9, status: "applied", version: "v2.2.0", created_at: now, updated_at: now,
      recommendation_outcomes: {create: {status: "applied", action_taken_at: now, realized_impact: realized}}}});
  };
  it("does not turn missing outcomes into zero-return observations", async () => {
    const before = (await getConfidenceCalibration()).high;
    await record(ids[0], null);
    const after = (await getConfidenceCalibration()).high;
    expect(after.total_recommendations).toBe(before.total_recommendations + 1);
    expect(after.evaluated_outcomes).toBe(before.evaluated_outcomes);
    expect(after.win_rate).toBe(before.win_rate);
    expect(after.average_return).toBe(before.average_return);
    if (!after.evaluated_outcomes) {expect(after.win_rate).toBeNull(); expect(after.average_return).toBeNull();}
  });
  it("counts a reported zero and a positive outcome, excluding missing values", async () => {
    const before = (await getConfidenceCalibration()).high;
    await record(ids[0], 0);
    await record(ids[1], .1);
    const after = (await getConfidenceCalibration()).high;
    expect(after.evaluated_outcomes).toBe(before.evaluated_outcomes + 2);
    expect(after.win_rate).toBeCloseTo(((before.win_rate ?? 0) * before.evaluated_outcomes + 1) / after.evaluated_outcomes, 3);
    expect(after.average_return).toBeCloseTo(((before.average_return ?? 0) * before.evaluated_outcomes + .1) / after.evaluated_outcomes, 3);
  });
});


describe("goal source availability", () => {
  const id="a5700000-0000-4000-8000-000000000003";
  beforeAll(async()=>{const now=new Date();await prisma.portfolio.create({data:{id,name:"Goal availability test",createdAt:now,updatedAt:now}});});
  afterAll(async()=>{await prisma.portfolio.deleteMany({where:{id}});});
  it("does not invent a balance, savings target or measured return without records",async()=>{
    const result=await getGoalProgressMetrics(id,"a5700000-0000-4000-8000-000000000004");
    expect(result.wealth_goals.current_net_worth).toBeNull();
    expect(result.savings_goals.monthly_saving_target).toBeNull();
    expect(result.ytd_return_pct).toBeNull();expect(result.monthly_saving_actual).toBeNull();
    expect(result.unavailable_reason).toContain("not measured results");
  });
});
