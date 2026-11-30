import {operationEpoch,withQueuedEpoch} from "../../../prisma";
import {logger} from "../../logger";
import {requestContext} from "../../requestContext";
import { randomUUID } from "node:crypto";
import { Queue, QueueEvents, Worker } from "bullmq";
import { bullmqConnection } from "../../jobs/queues";
import { ProviderError, RateLimitError, ConfigurationError } from "../../errors";
import { claudeCliFetch, type ClaudeImage } from "./claudeCli";
import type { FetchUsage } from "./gemini";

interface Completion { epoch?: number; requestId?:string; prompt: string; jsonMode: boolean; schema?: Record<string, unknown>; images?:ClaudeImage[] }
const name = "q_claude_completion";
export const claudeCompletionQueue = new Queue<Completion>(name, { connection: bullmqConnection });
let events: QueueEvents | undefined;

/** All Claude requests execute on the authenticated host, including briefings,
 * Q&A and explanations requested from a Docker API or scheduled worker. */
export async function queuedClaudeCompletion(prompt: string, jsonMode: boolean, schema?: Record<string, unknown>, images?:ClaudeImage[]): Promise<[string, FetchUsage]> {
  if (!events) {
    events = new QueueEvents(name, { connection: bullmqConnection });
    events.on("error", () => { /* The awaited job reports connection failure. */ });
  }
  await events.waitUntilReady();
  if (!(await claudeCompletionQueue.getWorkers()).length) {
    throw new ProviderError("Claude AI worker is offline. Run bun run worker:ai on the Mac where Claude is logged in.");
  }
  const job = await claudeCompletionQueue.add("completion", { epoch: await operationEpoch(), prompt, jsonMode, schema, images,requestId:requestContext.getStore()?.requestId }, { jobId: randomUUID(), attempts: 1, removeOnComplete: images?.length ? true : { age: 3600, count: 100 }, removeOnFail: images?.length ? true : { age: 3600, count: 100 } });
  logger.info({event:"ai.provider_queued",job_id:job.id,provider:"claude_cli"},"Claude request queued");
  try {
    // Bound queue/event waiting as well as the CLI subprocess. A lost
    // completion event must never leave an analysis active indefinitely.
    const configured=Number(process.env.CLAUDE_QUEUE_TIMEOUT_MS || 600000);
    const timeout=Number.isFinite(configured)&&configured>0?Math.min(configured,3600000):600000;
    const result=await job.waitUntilFinished(events,timeout);
    logger.info({event:"ai.provider_completed",job_id:job.id,provider:"claude_cli"},"Claude reply received");
    return result;
  } catch (error) {
    logger.warn({event:"ai.provider_failed",job_id:job.id,provider:"claude_cli",err:error},"Claude request failed");
    if(error instanceof Error && /timed out/i.test(error.message)){
      const state=await job.getState();
      if(state==='waiting'||state==='delayed')await job.remove();
      throw new ProviderError('Claude queue timed out. Check the AI worker and retry.');
    }
    const message = error instanceof Error && error.message.startsWith("Claude ") ? error.message : "Claude analysis failed. Check the AI worker, Claude login, and usage limits.";
    if (message.startsWith("Claude usage limit")) throw new RateLimitError(message);
    if (message.startsWith("Claude login") || message.startsWith("Claude CLI could not start")) throw new ConfigurationError(message);
    throw new ProviderError(message);
  }
}
export function startClaudeCompletionWorker() {
  return new Worker<Completion>(name, job => withQueuedEpoch(job.data.epoch, () => requestContext.run({requestId:job.data.requestId,jobId:job.id},()=>job.data.images?.length ? claudeCliFetch(job.data.prompt, job.data.jsonMode, job.data.schema, job.data.images) : claudeCliFetch(job.data.prompt, job.data.jsonMode, job.data.schema))), { connection: bullmqConnection, concurrency: 1 });
}
export async function aiProviderStatus() {
  const provider = process.env.AI_PROVIDER ?? "claude_cli";
  return { provider, model: provider === "claude_cli" ? process.env.CLAUDE_MODEL || "CLI default" : "Configured Gemini/Groq chain", worker_connected: provider === "claude_cli" ? (await claudeCompletionQueue.getWorkers()).length > 0 : null };
}
export async function closeClaudeCompletionQueue() {
  await events?.close();
  await claudeCompletionQueue.close();
}
