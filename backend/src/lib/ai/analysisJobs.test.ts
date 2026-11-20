import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "../../prisma";
import { bullmqConnection } from "../jobs/queues";
const { generate } = vi.hoisted(() => ({ generate: vi.fn() }));
vi.mock("./aiService", () => ({ generateAssetAnalysis: generate }));
import { analysisQueue, getAssetAnalysisState, getAnalysisJob, startAssetAnalysis, startAnalysisWorker } from "./analysisJobs";

describe("durable analysis lifecycle", () => {
  const symbol = "AI_TEST.NS";
  let assetId: string;
  const worker = startAnalysisWorker();
  beforeEach(async () => {
    generate.mockReset();
    assetId = randomUUID();
    const now = new Date();
    await prisma.asset.create({ data: { id: assetId, symbol, name: "AI fixture", assetClass: "equity", createdAt: now, updatedAt: now } });
    await prisma.latestQuote.create({ data: { symbol, assetId, price: 100, createdAt: now, updatedAt: now, provider: "test" } });
    generate.mockImplementation(async () => {
      const id = randomUUID();
      await prisma.ai_generations.create({ data: { id, feature_name: "single", provider: "test", model: "test", prompt_text: "fixture", response_text: '{"take":"Fixture analysis"}', generation_parameters: {}, payload_retention_state: "full", created_at: now, updated_at: now } });
      return { take: "Fixture analysis", recommended_action: "HOLD", confidence: 0.5, evidence_refs: ["price"], missing_data: [], generation_id: id };
    });
  });
  afterEach(async () => {
    await analysisQueue.obliterate({ force: true });
    await bullmqConnection.del(`ai:active:all:${symbol}`);
    await prisma.ai_briefings.deleteMany({ where: { symbol } });
    await prisma.ai_generations.deleteMany({ where: { provider: "test", feature_name: "single" } });
    await prisma.latestQuote.deleteMany({ where: { symbol } });
    await prisma.asset.deleteMany({ where: { id: assetId } });
  });
  afterAll(async () => { await worker.close(); await analysisQueue.close(); });

  it("GET is read-only and an empty asset never triggers generation", async () => {
    expect((await getAssetAnalysisState(symbol, null)).status).toBe("empty");
    expect(generate).not.toHaveBeenCalled();
  });
  it("deduplicates a double click, persists the answer, and reuses unchanged evidence", async () => {
    const [first, duplicate] = await Promise.all([startAssetAnalysis(symbol, null, null), startAssetAnalysis(symbol, null, null)]);
    expect(first.job_id).toBe(duplicate.job_id);
    await vi.waitFor(async () => expect((await getAnalysisJob(first.job_id!)).status).toBe("completed"));
    expect(generate).toHaveBeenCalledTimes(1);
    const logs=await prisma.jobLog.findMany({where:{taskId:first.job_id!}});
    expect(logs.length).toBeGreaterThan(0);
    expect(logs.every(l=>l.status==="SUCCESS")).toBe(true);
    const saved = await getAssetAnalysisState(symbol, null);
    expect(saved.data?.take).toBe("Fixture analysis");
    expect(saved.data?.price_snapshot).toMatchObject({value:100,source:"test"});
    // Simulate a stale initial read just before the completed job is observed.
    const staleRead = vi.spyOn(prisma.ai_briefings, "findMany").mockResolvedValueOnce([]);
    expect((await getAssetAnalysisState(symbol, null)).data?.take).toBe("Fixture analysis");
    staleRead.mockRestore();
    await startAssetAnalysis(symbol, null, null);
    await getAssetAnalysisState(symbol, null);
    expect(generate).toHaveBeenCalledTimes(1);
  });
  it("reports failures and permits an explicit retry", async () => {
    generate.mockRejectedValueOnce(new Error("Provider unavailable"));
    const first = await startAssetAnalysis(symbol, null, null);
    await vi.waitFor(async () => expect((await getAnalysisJob(first.job_id!)).status).toBe("failed"));
    expect(await getAssetAnalysisState(symbol, null)).toMatchObject({ status: "failed", error: "Provider unavailable" });
    const retry = await startAssetAnalysis(symbol, null, null);
    await vi.waitFor(async () => expect((await getAnalysisJob(retry.job_id!)).status).toBe("completed"));
    expect(generate).toHaveBeenCalledTimes(2);
  });
  it("retains malformed history without hiding the valid saved answer",async()=>{
    const now=new Date(),validId=randomUUID(),invalidId=randomUUID();
    await prisma.ai_briefings.create({data:{id:validId,briefing_type:'single',symbol,model_used:'test',content:{scope:'all',fingerprint:'fixture',result:{take:'Valid saved answer',generation_id:randomUUID(),generated_at:now.toISOString(),model:'test'}},created_at:now,updated_at:now}});
    await prisma.ai_briefings.create({data:{id:invalidId,briefing_type:'single',symbol,model_used:'test',content:{scope:'all',result:{invalid:true}},created_at:new Date(now.getTime()+1000),updated_at:now}});
    const result=await getAssetAnalysisState(symbol,null);expect(result.data?.take).toBe('Valid saved answer');expect(result.warnings).toContainEqual({record_id:invalidId,code:'SAVED_ANALYSIS_SCHEMA_MISMATCH'});expect(await prisma.ai_briefings.count({where:{symbol}})).toBe(2);expect(generate).not.toHaveBeenCalled();
  });

  it('stores an explicit format version and retries unsupported matching-fingerprint history',async()=>{
    const first=await startAssetAnalysis(symbol,null,null);
    await vi.waitFor(async()=>expect((await getAnalysisJob(first.job_id!)).status).toBe('completed'));
    const row=await prisma.ai_briefings.findFirstOrThrow({where:{symbol}});
    const content=row.content as Record<string,unknown>;
    expect(content.version).toBe('asset-analysis-v2-concise');
    await prisma.ai_briefings.update({where:{id:row.id},data:{content:{...content,version:'unknown-future-format'}}});
    const saved=await getAssetAnalysisState(symbol,null);expect(saved.warnings).toContainEqual({record_id:row.id,code:'SAVED_ANALYSIS_VERSION_UNSUPPORTED'});
    const retry=await startAssetAnalysis(symbol,null,null);
    await vi.waitFor(async()=>expect((await getAnalysisJob(retry.job_id!)).status).toBe('completed'));
    expect(generate).toHaveBeenCalledTimes(2);expect(await prisma.ai_briefings.count({where:{symbol}})).toBe(2);
    expect((await getAssetAnalysisState(symbol,null)).data?.take).toBe('Fixture analysis');
  });

});
