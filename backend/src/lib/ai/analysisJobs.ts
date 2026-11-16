import { resolveAssetIdentity } from "../market/assetIdentity";
import { createHash } from "node:crypto";
import { Queue, Worker, type Job } from "bullmq";
import { prisma } from "../../prisma";
import { bullmqConnection } from "../jobs/queues";
import { NotFoundError } from "../errors";
import { buildAssetEvidence, type AssetEvidence } from "./assetEvidence";
import { ANALYSIS_VERSION, savedAnalysisSchema } from "./analysisContract";
import { generateAssetAnalysis } from "./aiService";

const QUEUE_NAME = "q_ai_analysis";
interface AnalysisJob { evidence: AssetEvidence; userId: string | null; fingerprint: string }
export const analysisQueue = new Queue<AnalysisJob>(QUEUE_NAME, { connection: bullmqConnection });

function scopeWhere(symbol: string, portfolioId: string | null) {
  return { briefing_type: "single", symbol, content: { path: ["scope"], equals: portfolioId ?? "all" } };
}
export async function getSavedAssetAnalysis(symbol: string, portfolioId: string | null) {
  const rows = await prisma.ai_briefings.findMany({ where: scopeWhere(symbol.trim(), portfolioId), orderBy: { created_at: "desc" }, take: 10 });
  const history = rows.map(row => {
    const content = row.content as { result: unknown; fingerprint: string };
    return { ...savedAnalysisSchema.parse(content.result), generated_at: row.created_at.toISOString(), model: row.model_used, fingerprint: content.fingerprint };
  });
  return { status: history.length ? "completed" : "empty", data: history[0] ?? null, history, job_id: null, error: null };
}

function activeKey(symbol: string, portfolioId: string | null) { return `ai:active:${portfolioId ?? "all"}:${symbol.toUpperCase().trim()}`; }
export async function getAssetAnalysisState(symbol: string, portfolioId: string | null) {
  symbol = (await resolveAssetIdentity(symbol)).symbol;
  const saved = await getSavedAssetAnalysis(symbol, portfolioId);
  const id = await bullmqConnection.get(activeKey(symbol, portfolioId));
  if (!id) return saved;
  const job = await analysisQueue.getJob(id);
  if (!job) return saved;
  const current = await getAnalysisJob(id);
  return current.status === "completed" ? await getSavedAssetAnalysis(symbol, portfolioId) : { ...saved, status: current.status, job_id: id, error: current.error };
}

export async function startAssetAnalysis(symbol: string, portfolioId: string | null, userId: string | null) {
  const evidence = await buildAssetEvidence(symbol, portfolioId);
  const fingerprint = createHash("sha256").update(JSON.stringify({ version: ANALYSIS_VERSION, provider: process.env.AI_PROVIDER ?? "claude_cli", model: process.env.CLAUDE_MODEL ?? "default", evidence })).digest("hex");
  const saved = await getSavedAssetAnalysis(evidence.asset.symbol, portfolioId);
  if (saved.data?.fingerprint === fingerprint) return saved;
  const existing = await analysisQueue.getJob(fingerprint);
  if (existing && ["failed", "completed"].includes(await existing.getState())) await existing.remove();
  const job = await analysisQueue.add("assetAnalysis", { evidence, userId, fingerprint }, { jobId: fingerprint, attempts: 1, removeOnComplete: { age: 604800, count: 1000 }, removeOnFail: { age: 604800, count: 1000 } });
  if (!await prisma.jobLog.findFirst({where: {taskId: job.id!, status:{in:["PENDING","RUNNING"]}}})) await prisma.jobLog.create({data: {jobName: "asset_ai_analysis", taskId: job.id!, status: "PENDING", resultSummary: {symbol: evidence.asset.symbol, portfolio_id: portfolioId}}});
  await bullmqConnection.set(activeKey(evidence.asset.symbol, portfolioId), job.id!, "EX", 604800);
  return getAnalysisJob(job.id!);
}

export async function getAnalysisJob(id: string) {
  const job = await analysisQueue.getJob(id);
  if (!job) throw new NotFoundError("AI analysis job not found");
  const state = await job.getState();
  const status = state === "completed" ? "completed" : state === "failed" ? "failed" : state === "active" ? "running" : "queued";
  return { status, job_id: job.id, data: state === "completed" ? job.returnvalue : null, error: state === "failed" ? job.failedReason || "AI analysis failed" : null };
}

export function startAnalysisWorker() {
  return new Worker<AnalysisJob>(QUEUE_NAME, async (job: Job<AnalysisJob>) => {
    const { evidence, userId, fingerprint } = job.data;
    // A completed database write survives a worker crash before BullMQ's ACK.
    const prior = await prisma.ai_briefings.findFirst({ where: { briefing_type: "single", symbol: evidence.asset.symbol, content: { path: ["fingerprint"], equals: fingerprint } } });
    if (prior) return (prior.content as { result: unknown }).result;
    await prisma.jobLog.updateMany({where: {taskId: job.id!,status:"PENDING"}, data: {status: "RUNNING"}});
    let result;
    try { result = await generateAssetAnalysis(evidence, userId); }
    catch(error) {
      await prisma.jobLog.updateMany({where:{taskId:job.id!,status:"RUNNING"},data:{status:"FAILED",endedAt:new Date(),errorMessage:error instanceof Error?error.message:"AI failed"}});
      throw error;
    }
    const generation = await prisma.ai_generations.findUniqueOrThrow({ where: { id: String(result.generation_id) } });
    const now = new Date();
    const data = { ...result, generated_at: now.toISOString(), model: generation.model };
    await prisma.ai_briefings.create({ data: { id: generation.id, symbol: evidence.asset.symbol, briefing_type: "single", content: JSON.parse(JSON.stringify({ scope: evidence.portfolio_id ?? "all", fingerprint, result: data })), model_used: generation.model, created_at: now, updated_at: now } });
    await prisma.jobLog.updateMany({where:{taskId:job.id!,status:"RUNNING"},data:{status:"SUCCESS",endedAt:new Date(),resultSummary:{symbol:evidence.asset.symbol,generation_id:String(result.generation_id),model:generation.model}}});
    return data;
  }, { connection: bullmqConnection, concurrency: 1 });
}
