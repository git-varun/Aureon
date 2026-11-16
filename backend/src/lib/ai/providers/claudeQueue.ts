import { randomUUID } from "node:crypto";
import { Queue, QueueEvents, Worker } from "bullmq";
import { bullmqConnection } from "../../jobs/queues";
import { ProviderError, RateLimitError, ConfigurationError } from "../../errors";
import { claudeCliFetch } from "./claudeCli";
import type { FetchUsage } from "./gemini";

interface Completion { prompt: string; jsonMode: boolean; schema?: Record<string, unknown> }
const name = "q_claude_completion";
export const claudeCompletionQueue = new Queue<Completion>(name, { connection: bullmqConnection });
let events: QueueEvents | undefined;

/** All Claude requests execute on the authenticated host, including briefings,
 * Q&A and explanations requested from a Docker API or scheduled worker. */
export async function queuedClaudeCompletion(prompt: string, jsonMode: boolean, schema?: Record<string, unknown>): Promise<[string, FetchUsage]> {
  if (!events) {
    events = new QueueEvents(name, { connection: bullmqConnection });
    events.on("error", () => { /* The awaited job reports connection failure. */ });
  }
  await events.waitUntilReady();
  if (!(await claudeCompletionQueue.getWorkers()).length) {
    throw new ProviderError("Claude AI worker is offline. Run bun run worker:ai on the Mac where Claude is logged in.");
  }
  const job = await claudeCompletionQueue.add("completion", { prompt, jsonMode, schema }, { jobId: randomUUID(), attempts: 1, removeOnComplete: { age: 3600, count: 100 }, removeOnFail: { age: 3600, count: 100 } });
  try {
    // Queue waiting is separate from the subprocess execution deadline. A
    // serial worker may legitimately have earlier requests ahead of this one.
    // claudeCliFetch enforces CLAUDE_TIMEOUT_MS once execution actually starts.
    return await job.waitUntilFinished(events);
  } catch (error) {
    const message = error instanceof Error && error.message.startsWith("Claude ") ? error.message : "Claude analysis failed. Check the AI worker, Claude login, and usage limits.";
    if (message.startsWith("Claude usage limit")) throw new RateLimitError(message);
    if (message.startsWith("Claude login") || message.startsWith("Claude CLI could not start")) throw new ConfigurationError(message);
    throw new ProviderError(message);
  }
}
export function startClaudeCompletionWorker() {
  return new Worker<Completion>(name, job => claudeCliFetch(job.data.prompt, job.data.jsonMode, job.data.schema), { connection: bullmqConnection, concurrency: 1 });
}
export async function aiProviderStatus() {
  const provider = process.env.AI_PROVIDER ?? "claude_cli";
  return { provider, model: provider === "claude_cli" ? process.env.CLAUDE_MODEL || "CLI default" : "Configured Gemini/Groq chain", worker_connected: provider === "claude_cli" ? (await claudeCompletionQueue.getWorkers()).length > 0 : null };
}
export async function closeClaudeCompletionQueue() {
  await events?.close();
  await claudeCompletionQueue.close();
}
