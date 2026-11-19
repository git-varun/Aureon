import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "../../prisma";
import { getSingleAssetTake, executeCompletion } from "./aiService";
import { ProviderError } from "../errors";
import { setProviderKey } from "../settings/providers";

// Regression coverage for the malformed-JSON-from-Gemini incident: a real
// generate_briefing call (2026-09-11) failed with "JSON Parse error:
// Property name must be a string literal" because gemini-3.5-flash-lite
// dropped the opening quote on a key despite responseMimeType:
// "application/json" being set. executeCompletionJson retries once before
// giving up.
function geminiResponse(text: string) {
  return {
    status: 200,
    ok: true,
    text: async () => "",
    json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }),
  };
}

describe("executeCompletionJson retry (via getSingleAssetTake)", () => {
  beforeEach(async () => {
    const now = new Date();
    await prisma.asset.create({ data: { id: "caad0000-0000-4000-8000-000000000001", symbol: "NOPE", name: "Test asset", assetClass: "equity", createdAt: now, updatedAt: now } });
    await setProviderKey("gemini", "api_key", "test-key", null);
    await prisma.providerConfig.update({where: {providerName: "gemini"}, data: {enabled: true, status: "ACTIVE"}});
  });

  afterEach(async () => {
    await prisma.ai_generations.deleteMany({where:{feature_name:"review_failure"}});
    await prisma.asset.deleteMany({where: {symbol: "NOPE"}});
    await setProviderKey("gemini", "api_key", "", null);
    await prisma.providerConfig.update({where: {providerName: "gemini"}, data: {enabled: false}});
    vi.unstubAllGlobals();
  });

  it("recovers when the first response is malformed JSON but the retry is valid", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(geminiResponse('{ "take": "first attempt", unquoted_key": "boom" }'))
      .mockResolvedValueOnce(geminiResponse('{ "take": "second attempt is clean" }'));
    vi.stubGlobal("fetch", fetchMock);

    const result = await getSingleAssetTake("NOPE", null);

    expect(result.take).toBe("second attempt is clean");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("throws ProviderError when both attempts return malformed JSON", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(geminiResponse('{ "take": unquoted_key": "boom" }'))
      .mockResolvedValueOnce(geminiResponse('{ "take": unquoted_key": "boom again" }'));
    vi.stubGlobal("fetch", fetchMock);

    await expect(getSingleAssetTake("NOPE", null)).rejects.toBeInstanceOf(ProviderError);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it("records failed provider attempts as metadata without persisting private prompt content",async()=>{
    vi.stubGlobal('fetch',vi.fn().mockRejectedValue(new Error('PRIVATE_PROVIDER_BODY')));
    await expect(executeCompletion('PRIVATE_PROMPT','review_failure',null,{private:'PRIVATE_CONTEXT'},null,false)).rejects.toBeInstanceOf(ProviderError);
    const row=await prisma.ai_generations.findFirstOrThrow({where:{feature_name:'review_failure'},orderBy:{created_at:'desc'}});
    expect(row).toMatchObject({error_message:'PROVIDER_FAILED',payload_retention_state:'metadata_only',prompt_text:'',response_text:''});expect(row.prompt_sha256).toHaveLength(64);expect(JSON.stringify(row)).not.toContain('PRIVATE_');
  });

});


describe("mock research isolation", () => {
  it("rejects example AI responses outside the test environment", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("AUREON_TEST_MOCK_AI", "true");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    try {
      await expect(executeCompletion("Research", "global", null, null, null, true)).rejects.toThrow("Mock AI is only available in tests");
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {vi.unstubAllEnvs(); vi.unstubAllGlobals();}
  });
});
