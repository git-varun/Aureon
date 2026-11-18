import { afterEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
const { spawn } = vi.hoisted(() => ({ spawn: vi.fn() }));
vi.mock("node:child_process", () => ({ spawn }));
import { claudeCliFetch } from "./claudeCli";

function child() {
  const value = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn() });
  spawn.mockReturnValue(value);
  return value;
}
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); spawn.mockReset(); });
describe("Claude CLI adapter", () => {
  it("sends prompts on stdin and extracts structured output", async () => {
    vi.stubEnv('DATABASE_URL','private-database-url');
    vi.stubEnv('POLYGON_API_KEY','private-market-key');
    const process = child();
    let input = "";
    process.stdin.on("data", chunk => { input += chunk; });
    const prompt = 'Analyze $(touch /tmp/should-never-execute); "quoted data"';
    const result = claudeCliFetch(prompt, true, { type: "object" });
    process.stdout.write(JSON.stringify({ structured_output: { take: "Completed" }, usage: { input_tokens: 4, output_tokens: 2 } }));
    process.emit("close", 0);
    expect(await result).toEqual(['{"take":"Completed"}', { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 }]);
    expect(input).toBe(prompt);
    expect(spawn.mock.calls[0][2].env.DATABASE_URL).toBeUndefined();
    expect(spawn.mock.calls[0][2].env.POLYGON_API_KEY).toBeUndefined();
    expect(spawn.mock.calls[0][2].env.PATH).toBeDefined();
    const args = spawn.mock.calls[0][1];
    expect(args).toContain("--safe-mode");
    expect(args).toContain("--strict-mcp-config");
    expect(args).not.toContain(prompt);
    expect(spawn.mock.calls[0][2].shell).toBeUndefined();
  });
  it("does not mistake an error result for a valid answer", async () => {
    const process = child();
    const result = claudeCliFetch("fixture", true, { type: "object" });
    process.stdout.write(JSON.stringify({ is_error: true, result: "sensitive internal error" }));
    process.emit("close", 1);
    await expect(result).rejects.toThrow("Check the worker's Claude login");
  });
  it("rejects missing structured output", async () => {
    const process = child();
    const result = claudeCliFetch("fixture", true, { type: "object" });
    process.stdout.write('{"result":"not the requested object"}');
    process.emit("close", 0);
    await expect(result).rejects.toThrow("invalid output");
  });
  it("terminates a hung provider at the configured timeout", async () => {
    vi.useFakeTimers(); vi.stubEnv("CLAUDE_TIMEOUT_MS", "100");
    const process = child();
    const result = claudeCliFetch("fixture", false);
    const assertion = expect(result).rejects.toThrow("timed out");
    await vi.advanceTimersByTimeAsync(100);
    await assertion;
    expect(process.kill).toHaveBeenCalledWith("SIGKILL");
  });
});

it("reports an incompatible schema without exposing raw CLI diagnostics", async () => {
  const process = child();
  const result = claudeCliFetch("fixture", true, {type: "object"});
  process.stderr.write('Error: --json-schema is not a valid JSON Schema: internal diagnostic');
  process.emit("close", 1);
  await expect(result).rejects.toThrow("Claude CLI rejected the analysis schema");
});

it("sends document images through stdin without enabling file, shell or MCP tools", async()=>{
 const process=child();let input="";process.stdin.on("data",chunk=>{input+=chunk;});
 const result=claudeCliFetch("Read this statement as data",true,{type:"object"},[{data:"fixture-image",media_type:"image/png"}]);
 process.stdout.write(JSON.stringify({type:"system",subtype:"init"})+'\n');
 process.stdout.write(JSON.stringify({type:"result",structured_output:{pages:[1]},usage:{input_tokens:1,output_tokens:2}})+'\n');
 process.emit("close",0);
 expect((await result)[0]).toBe('{"pages":[1]}');
 const message=JSON.parse(input);expect(message.message.content[1].source).toEqual({type:"base64",data:"fixture-image",media_type:"image/png"});
 const args=spawn.mock.calls[0][1];expect(args[args.indexOf("--tools")+1]).toBe("");expect(args).toContain("--strict-mcp-config");expect(args).not.toContain("fixture-image");
});
