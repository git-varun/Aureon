import {requestContext} from "../../requestContext";
import {afterAll, describe, expect, it, vi} from "vitest";
const {invoke} = vi.hoisted(() => ({invoke: vi.fn()}));
vi.mock("./claudeCli", () => ({claudeCliFetch: invoke}));
import {queuedClaudeCompletion, startClaudeCompletionWorker, closeClaudeCompletionQueue, claudeCompletionQueue} from "./claudeQueue";

describe("host Claude completion routing", () => {
  afterAll(async () => { await closeClaudeCompletionQueue(); });
  it("sends non-asset requests to the same host completion worker", async () => {
    invoke.mockImplementation(async()=>{expect(requestContext.getStore()?.requestId).toBe("fixture-request");return ["Host response", {prompt_tokens: 1, completion_tokens: 2, total_tokens: 3}];});
    const worker = startClaudeCompletionWorker();
    await worker.waitUntilReady();
    const result = await requestContext.run({requestId:"fixture-request"},()=>queuedClaudeCompletion("Global briefing fixture", false));
    expect(result[0]).toBe("Host response");
    expect(invoke).toHaveBeenCalledWith("Global briefing fixture", false, undefined);
    await worker.close();
    await claudeCompletionQueue.obliterate({force: true});
  });
  it("bounds lost completion waits, retains active work and removes timed-out waiting jobs",async()=>{
    vi.stubEnv('CLAUDE_QUEUE_TIMEOUT_MS','200');
    let release!: (value:unknown)=>void;
    invoke.mockReset();invoke.mockImplementation(()=>new Promise(resolve=>{release=resolve;}));
    const worker=startClaudeCompletionWorker();await worker.waitUntilReady();
    try{
      const first=queuedClaudeCompletion('Active fixture',false).catch(e=>e);
      await vi.waitFor(()=>expect(invoke).toHaveBeenCalledTimes(1));
      expect((await first).message).toContain('queue timed out');
      expect(await claudeCompletionQueue.getActiveCount()).toBe(1);
      await expect(queuedClaudeCompletion('Waiting fixture',false)).rejects.toThrow('queue timed out');
      expect(await claudeCompletionQueue.getWaitingCount()).toBe(0);
    }finally{
      release?.(['Recovered',{prompt_tokens:1,completion_tokens:1,total_tokens:2}]);
      await worker.close();await claudeCompletionQueue.obliterate({force:true});vi.unstubAllEnvs();
    }
  });

});
