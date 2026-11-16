import {afterAll, describe, expect, it, vi} from "vitest";
const {invoke} = vi.hoisted(() => ({invoke: vi.fn()}));
vi.mock("./claudeCli", () => ({claudeCliFetch: invoke}));
import {queuedClaudeCompletion, startClaudeCompletionWorker, closeClaudeCompletionQueue, claudeCompletionQueue} from "./claudeQueue";

describe("host Claude completion routing", () => {
  afterAll(async () => { await closeClaudeCompletionQueue(); });
  it("sends non-asset requests to the same host completion worker", async () => {
    invoke.mockResolvedValue(["Host response", {prompt_tokens: 1, completion_tokens: 2, total_tokens: 3}]);
    const worker = startClaudeCompletionWorker();
    await worker.waitUntilReady();
    const result = await queuedClaudeCompletion("Global briefing fixture", false);
    expect(result[0]).toBe("Host response");
    expect(invoke).toHaveBeenCalledWith("Global briefing fixture", false, undefined);
    await worker.close();
    await claudeCompletionQueue.obliterate({force: true});
  });
});
