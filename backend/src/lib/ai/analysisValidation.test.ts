import { describe, expect, it, vi } from "vitest";
const { complete } = vi.hoisted(() => ({ complete: vi.fn() }));
vi.mock("./providers/claudeQueue", () => ({ queuedClaudeCompletion: complete }));
import {analysisJsonSchema} from "./analysisContract";
import { generateAssetAnalysis } from "./aiService";
import type { AssetEvidence } from "./assetEvidence";
import { prisma } from "../../prisma";
import { randomUUID } from "node:crypto";

const base = { asset: {symbol: "FIXTURE"}, price: {state: "missing"}, evidence_refs: ["price", "holdings"], missing_data: ["price:missing"] } as AssetEvidence;
async function generate(value: unknown, evidence = base) {
  complete.mockResolvedValue([JSON.stringify(value), {prompt_tokens: 1, completion_tokens: 1, total_tokens: 2}]);
  const prior = process.env.AI_PROVIDER;
  process.env.AI_PROVIDER = "claude_cli";
  try { return await generateAssetAnalysis(evidence, null); }
  finally { process.env.AI_PROVIDER = prior; await prisma.ai_generations.deleteMany({where: {feature_name: "single", prompt_text: {contains: '"FIXTURE"'}}}); }
}
describe("analysis output guarantees", () => {
  it("exports the JSON Schema draft accepted by Claude CLI", () => {
    expect(analysisJsonSchema.$schema).toBe("http://json-schema.org/draft-07/schema#");
  });
  it("rejects invalid shapes instead of persisting a fake successful result", async () => {
    await expect(generate({take: ""})).rejects.toThrow("invalid asset analysis");
  });
  it("rejects a trade direction with missing price", async () => {
    await expect(generate({take: "Buy", recommended_action: "BUY", evidence_refs: ["price"]})).rejects.toThrow("unsupported recommendation");
  });
  it("rejects an invented evidence reference", async () => {
    await expect(generate({take: "Text", evidence_refs: [randomUUID()]})).rejects.toThrow("evidence that was not supplied");
  });
  it("requires the current price reference for a directional recommendation", async () => {
    await expect(generate({take: "Buy", recommended_action: "BUY", evidence_refs: ["holdings"]}, {...base, price: {...base.price, state: "available"}})).rejects.toThrow("unsupported recommendation");
  });
  it("keeps valid output readable after augmenting model-reported data gaps", async () => {
    const result = await generate({take: "Need more data", missing_data: Array.from({length: 50}, (_, i) => `gap${i}`)});
    expect(result.missing_data).toHaveLength(51);
  });
});
