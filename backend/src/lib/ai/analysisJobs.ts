import {logger} from "../logger";
import {requestContext} from "../requestContext";
import { resolveAssetIdentity } from "../market/assetIdentity";
import { createHash } from "node:crypto";
import { Queue, Worker, type Job } from "bullmq";
import { prisma, operationEpoch, withQueuedEpoch } from "../../prisma";
import { bullmqConnection } from "../jobs/queues";
import { NotFoundError } from "../errors";
import { buildAssetEvidence, type AssetEvidence } from "./assetEvidence";
import { ANALYSIS_VERSION, savedAnalysisSchema } from "./analysisContract";
import { generateAssetAnalysis } from "./aiService";

const QUEUE_NAME = "q_ai_analysis";
interface AnalysisJob { epoch?: number; requestId?:string; evidence: AssetEvidence; userId: string | null; fingerprint: string }
export const analysisQueue = new Queue<AnalysisJob>(QUEUE_NAME, { connection: bullmqConnection });

function scopeWhere(symbol: string, portfolioId: string | null) {
  return { briefing_type: "single", symbol, content: { path: ["scope"], equals: portfolioId ?? "all" } };
}
// Unversioned compatible records remain readable. An explicit unknown version is never reused.
export function readSavedAnalysis(content:unknown){
 const envelope=content && typeof content==='object'&&!Array.isArray(content)?content as {version?:unknown;result?:unknown;fingerprint?:unknown}:null;
 if(envelope?.version!==undefined && envelope.version!==ANALYSIS_VERSION)return {data:null,code:'SAVED_ANALYSIS_VERSION_UNSUPPORTED'};
 const checked=savedAnalysisSchema.safeParse(envelope?.result);
 return checked.success?{data:checked.data,code:null}:{data:null,code:'SAVED_ANALYSIS_SCHEMA_MISMATCH'};
}
export async function getSavedAssetAnalysis(symbol: string, portfolioId: string | null) {
  const rows = await prisma.ai_briefings.findMany({ where: scopeWhere(symbol.trim(), portfolioId), orderBy: { created_at: "desc" }, take: 10 });
  const warnings:Array<{record_id:string;code:string}>=[];
  const history=rows.flatMap(row=>{
    const content=row.content && typeof row.content==='object' && !Array.isArray(row.content)?row.content as {result?:unknown;fingerprint?:unknown}:null;
    const checked=readSavedAnalysis(content);
    if(!checked.data){warnings.push({record_id:row.id,code:checked.code!});logger.warn({event:'ai.saved_analysis_invalid',record_id:row.id,symbol},'Saved analysis retained but cannot be displayed with the current schema');return [];}
    return [{...checked.data,generated_at:row.created_at.toISOString(),model:row.model_used,fingerprint:typeof content?.fingerprint==='string'?content.fingerprint:null}];
  });
  return {status:history.length?'completed':rows.length?'unavailable':'empty',data:history[0]??null,history,job_id:null,error:null,warnings};
}

function activeKey(epoch: number, symbol: string, portfolioId: string | null) { return `epoch:${epoch}:ai:active:${portfolioId ?? "all"}:${symbol.trim()}`; }
export async function getAssetAnalysisState(symbol: string, portfolioId: string | null) {
  symbol = (await resolveAssetIdentity(symbol)).symbol;
  const saved = await getSavedAssetAnalysis(symbol, portfolioId);
  const id = await bullmqConnection.get(activeKey(await operationEpoch(), symbol, portfolioId));
  if (!id) return saved;
  const job = await analysisQueue.getJob(id);
  if (!job) return saved;
  const current = await getAnalysisJob(id);
  return current.status === "completed" ? await getSavedAssetAnalysis(symbol, portfolioId) : { ...saved, status: current.status, job_id: id, error: current.error };
}

export async function startAssetAnalysis(symbol: string, portfolioId: string | null, userId: string | null) {
  const epoch = await operationEpoch();
  const evidence = await buildAssetEvidence(symbol, portfolioId);
  const fingerprint = createHash("sha256").update(JSON.stringify({ epoch, version: ANALYSIS_VERSION, provider: process.env.AI_PROVIDER ?? "claude_cli", model: process.env.CLAUDE_MODEL ?? "default", evidence })).digest("hex");
  const saved = await getSavedAssetAnalysis(evidence.asset.symbol, portfolioId);
  if (saved.data?.fingerprint === fingerprint) return saved;
  const existing = await analysisQueue.getJob(fingerprint);
  if(existing){const state=await existing.getState();if(["failed","completed"].includes(state))await existing.remove();else return getAnalysisJob(existing.id!);}
  // The log must exist before a fast worker can consume the job.
  const log=await prisma.jobLog.create({data:{jobName:"asset_ai_analysis",taskId:fingerprint,status:"PENDING",resultSummary:{symbol:evidence.asset.symbol,portfolio_id:portfolioId}}});
  let job;
  try {job=await analysisQueue.add("assetAnalysis",{epoch,evidence,userId,fingerprint,requestId:requestContext.getStore()?.requestId},{jobId:fingerprint,attempts:1,removeOnComplete:{age:604800,count:1000},removeOnFail:{age:604800,count:1000}});}
  catch(e){await prisma.jobLog.update({where:{id:log.id},data:{status:"FAILED",endedAt:new Date(),errorMessage:String(e)}});throw e;}
  logger.info({event:"ai.analysis_queued",job_id:job.id},"Asset analysis queued");
  await bullmqConnection.set(activeKey(epoch, evidence.asset.symbol, portfolioId), job.id!, "EX", 604800);
  return getAnalysisJob(job.id!);
}

export async function getAnalysisJob(id: string) {
  const job = await analysisQueue.getJob(id);
  if (!job || (job.data.epoch ?? 0) !== await operationEpoch()) throw new NotFoundError("AI analysis job not found");
  const state = await job.getState();
  if(state === "completed" || state === "failed")await prisma.jobLog.updateMany({where:{taskId:id,status:{in:["PENDING","RUNNING"]}},data:{status:state === "completed"?"SUCCESS":"FAILED",endedAt:new Date(),errorMessage:state === "failed"?job.failedReason || "AI failed":null}});
  const status = state === "completed" ? "completed" : state === "failed" ? "failed" : state === "active" ? "running" : "queued";
  return { status, job_id: job.id, data: state === "completed" ? job.returnvalue : null, error: state === "failed" ? job.failedReason || "AI analysis failed" : null };
}

export function startAnalysisWorker() {
 return new Worker<AnalysisJob>(QUEUE_NAME,async(job:Job<AnalysisJob>)=>requestContext.run({requestId:job.data.requestId,jobId:job.id},async()=>{
  logger.info({event:"ai.analysis_started"},"Asset analysis started");
  const {evidence,userId,fingerprint}=job.data;
  await prisma.jobLog.updateMany({where:{taskId:job.id!,status:"PENDING"},data:{status:"RUNNING"}});
  try {
   return await withQueuedEpoch(job.data.epoch,async()=>{
   const prior=await prisma.ai_briefings.findFirst({where:{briefing_type:"single",symbol:evidence.asset.symbol,content:{path:["fingerprint"],equals:fingerprint}}});
   if(prior && readSavedAnalysis(prior.content).data){await prisma.jobLog.updateMany({where:{taskId:job.id!,status:{in:["PENDING","RUNNING"]}},data:{status:"SUCCESS",endedAt:new Date()}});return(prior.content as {result:unknown}).result;}
   const result=await generateAssetAnalysis(evidence,userId);
   const generation=await prisma.ai_generations.findUniqueOrThrow({where:{id:String(result.generation_id)}});
   const now=new Date();const data={...result,generated_at:now.toISOString(),model:generation.model,price_snapshot:{value:evidence.price.value,currency:evidence.price.currency,as_of:evidence.price.as_of,source:evidence.price.source}};
   await prisma.ai_briefings.create({data:{id:generation.id,symbol:evidence.asset.symbol,briefing_type:"single",content:JSON.parse(JSON.stringify({version:ANALYSIS_VERSION,scope:evidence.portfolio_id ?? "all",fingerprint,result:data})),model_used:generation.model,created_at:now,updated_at:now}});
   await prisma.jobLog.updateMany({where:{taskId:job.id!,status:{in:["PENDING","RUNNING"]}},data:{status:"SUCCESS",endedAt:now,resultSummary:{symbol:evidence.asset.symbol,generation_id:String(result.generation_id),model:generation.model}}});
   logger.info({event:"ai.analysis_completed",generation_id:String(result.generation_id)},"Asset analysis saved");
   return data;
   });
  }catch(e){logger.warn({event:"ai.analysis_failed",err:e},"Asset analysis failed");await prisma.jobLog.updateMany({where:{taskId:job.id!,status:{in:["PENDING","RUNNING"]}},data:{status:"FAILED",endedAt:new Date(),errorMessage:e instanceof Error?e.message:"AI failed"}});throw e;}
 }),{connection:bullmqConnection,concurrency:1});
}
