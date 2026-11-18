import {logger} from "../../logger";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { ConfigurationError, ProviderError, RateLimitError } from "../../errors";
import type { FetchUsage } from "./gemini";

export interface ClaudeImage {data:string; media_type:"image/png"|"image/jpeg"}

/** Invokes the supported Claude Code interface with the user's normal login.
 * Data goes over stdin, never through a shell or command-line interpolation. */
export function claudeCliFetch(prompt: string, jsonMode: boolean, schema?: Record<string, unknown>, images?: ClaudeImage[]): Promise<[string, FetchUsage]> {
  return new Promise((resolve, reject) => {
    const args = ["-p", "--safe-mode", "--tools", "", "--disallowedTools", "mcp__*", "--strict-mcp-config", "--no-session-persistence", "--output-format", "json"];
    if (images?.length) { args.splice(args.length-1,1,"stream-json");args.push("--input-format","stream-json","--verbose"); }
    if (process.env.CLAUDE_MODEL) args.push("--model", process.env.CLAUDE_MODEL);
    if (jsonMode && schema) args.push("--json-schema", JSON.stringify(schema));
    const started=Date.now();
    const allowedEnv=['HOME','PATH','USER','LOGNAME','TMPDIR','TMP','TEMP','LANG','LC_ALL','LC_CTYPE','SHELL','TERM','XDG_CONFIG_HOME','XDG_CACHE_HOME','CLAUDE_CONFIG_DIR','CLAUDE_CODE_OAUTH_TOKEN','ANTHROPIC_API_KEY','ANTHROPIC_BASE_URL','NODE_EXTRA_CA_CERTS','SSL_CERT_FILE','HTTPS_PROXY','HTTP_PROXY','ALL_PROXY','NO_PROXY','https_proxy','http_proxy','all_proxy','no_proxy'];
    const env=Object.fromEntries(allowedEnv.filter(key=>process.env[key]!==undefined).map(key=>[key,process.env[key]]));
    logger.info({event:'ai.cli_started',provider:'claude_cli',json_mode:jsonMode},'Claude CLI started');
    const child = spawn(process.env.CLAUDE_CLI_PATH || "claude", args, { cwd: tmpdir(), stdio: ["pipe", "pipe", "pipe"], env });
    let output = "";
    let diagnostic = "";
    let settled = false;
    let inputClosed = false;
    const timeout = Number(images?.length ? process.env.CLAUDE_DOCUMENT_TIMEOUT_MS || 240000 : process.env.CLAUDE_TIMEOUT_MS || 120000);
    const finish = (err?: Error, result?: [string, FetchUsage]) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      logger[err?'warn':'info']({event:err?'ai.cli_failed':'ai.cli_completed',duration_ms:Date.now()-started,error_type:err?.name},err?'Claude CLI failed':'Claude CLI completed');
      if (err) { child.kill("SIGKILL"); reject(err); }
      else resolve(result!);
    };
    const timer = setTimeout(() => finish(new ProviderError("Claude analysis timed out. Retry the analysis.")), Number.isFinite(timeout) && timeout > 0 ? timeout : 120000);
    child.on("error", () => finish(new ConfigurationError("Claude CLI could not start. Set CLAUDE_CLI_PATH and run claude auth login on the AI worker host.")));
    child.stdout.on("data", (chunk: Buffer) => {
      output += chunk.toString();
      if (Buffer.byteLength(output) > 2 * 1024 * 1024) finish(new ProviderError("Claude response exceeded the output limit"));
    });
    // Keep a bounded diagnostic only for classification; never return raw
    // stderr or authentication material to the API or logs.
    child.stderr.on("data", (chunk: Buffer) => { diagnostic = (diagnostic + chunk.toString()).slice(-4096); });
    child.stdin.on("error", () => { inputClosed=true; });
    child.on("close", (code) => {
      if (settled) return;
      try {
        const response = images?.length ? output.trim().split("\n").map(line=>JSON.parse(line)).find(event=>event.type==="result") : JSON.parse(output);
        if(!response)throw new Error();
        if (code !== 0 || response.is_error) {
          const message = String(response.result ?? "");
          if (/rate.?limit|usage.?limit|hit your limit/i.test(message)) { finish(new RateLimitError("Claude usage limit reached. Retry when your allowance is available.")); return; }
          if (/not logged|authentication|login|unauthorized/i.test(message)) { finish(new ConfigurationError("Claude login is unavailable. Run claude auth login on the AI worker host.")); return; }
          throw new Error();
        }
        const text = jsonMode && schema ? JSON.stringify(response.structured_output) : response.result;
        if (typeof text !== "string" || !text.trim()) throw new Error();
        finish(undefined, [text, { ...(Object.keys(response.modelUsage ?? {}).length ? {model: Object.keys(response.modelUsage).join(", ")} : {}), prompt_tokens: response.usage?.input_tokens ?? null, completion_tokens: response.usage?.output_tokens ?? null, total_tokens: response.usage ? (response.usage.input_tokens ?? 0) + (response.usage.output_tokens ?? 0) : null }]);
      } catch {
        finish(new ProviderError(diagnostic.includes("--json-schema is not a valid JSON Schema")
          ? "Claude CLI rejected the analysis schema. Check the CLI version and supported JSON Schema draft."
          : inputClosed ? "Claude rejected its input. Check the document schema, Claude login and CLI version." : "Claude analysis failed or returned invalid output. Check the worker's Claude login, usage limits, and selected model."));
      }
    });
    child.stdin.end(images?.length ? JSON.stringify({type:"user",message:{role:"user",content:[{type:"text",text:prompt},...images.map(({data,media_type})=>({type:"image",source:{type:"base64",data,media_type}}))]},parent_tool_use_id:null})+"\n" : prompt);
  });
}
