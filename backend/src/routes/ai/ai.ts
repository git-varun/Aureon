import {logger} from "../../lib/logger";
import { prisma } from "../../prisma";
import { getDecisionMetrics } from "../../lib/ai/decisionMetrics";
import { Router } from "express";
import { getCurrentUser } from "../../lib/users";
import { integerQuery, requireUuidParam } from "../../lib/validation";
import { RequestValidationError } from "../../lib/errors";
import {
  generateBriefing,
  askAureon,
  explainRecommendation,
  submitFeedback,
  getBriefingHistory,
  getUsageSummary,
} from "../../lib/ai/aiService";
import { aiProviderStatus } from "../../lib/ai/providers/claudeQueue";
import { analysisRequestSchema } from "../../lib/ai/analysisContract";
import { startAssetAnalysis, getAssetAnalysisState, getAnalysisJob } from "../../lib/ai/analysisJobs";
import { dispatchJob } from "../../lib/settings/jobDispatch";

// Port of app/modules/ai/api/ai.py — the briefing/Q&A/feedback/explain
// surface, briefing-history/single-asset-take/usage-summary analytics
// endpoints, and news-batch dispatch.
export const aiRouter = Router();

function parseOptionalDateQuery(value: unknown, paramName: string): Date | null {
  if (value === undefined) return null;
  const d = new Date(String(value));
  if (Number.isNaN(d.getTime())) {
    throw new RequestValidationError(`${paramName} must be a valid ISO 8601 datetime`);
  }
  return d;
}

aiRouter.post("/ai/global", async (req, res, next) => {
  try {
    const user = await getCurrentUser();
    res.json(await generateBriefing("global", user.id));
  } catch (e) {
    next(e);
  }
});

aiRouter.post("/ai/weekly", async (req, res, next) => {
  try {
    const user = await getCurrentUser();
    res.json(await generateBriefing("weekly", user.id));
  } catch (e) {
    next(e);
  }
});

aiRouter.post("/ai/monthly", async (req, res, next) => {
  try {
    const user = await getCurrentUser();
    res.json(await generateBriefing("monthly", user.id));
  } catch (e) {
    next(e);
  }
});

aiRouter.post("/ai/qa", async (req, res, next) => {
  try {
    logger.info({event:"chat.received"},"Chat request received");
    const { context_type: contextType, context_id: contextId, question, history = [] } = req.body ?? {};
    if (typeof contextType !== "string" || typeof contextId !== "string" || typeof question !== "string") {
      throw new RequestValidationError("context_type, context_id, and question are required");
    }
    if (!['global', 'signal', 'recommendation', 'portfolio', 'theme', 'sector'].includes(contextType) || !question.trim() || question.length > 4000 || contextId.length > 200) throw new RequestValidationError("Invalid question context or question length");
    if (['portfolio', 'recommendation'].includes(contextType)) requireUuidParam(contextId, "context_id");
    if (!Array.isArray(history) || history.length > 12 || history.some(t => !t || !['user', 'assistant'].includes(t.role) || typeof t.content !== 'string' || t.content.length > 8000)) throw new RequestValidationError("Invalid conversation history");
    const user = await getCurrentUser();
    const { response, generationId } = await askAureon(contextType, contextId, question, user.id, history);
    res.json({ response, generation_id: generationId });
  } catch (e) {
    next(e);
  }
});

aiRouter.post("/ai/feedback", async (req, res, next) => {
  try {
    const { generation_id: generationId, rating, comment } = req.body ?? {};
    requireUuidParam(generationId, "generation_id");
    if(typeof comment !== "undefined" && comment !== null && (typeof comment !== "string" || comment.length>4000)) throw new RequestValidationError("comment must be text up to 4000 characters");
    const user = await getCurrentUser();
    const feedback = await submitFeedback(generationId, Number(rating), comment ?? null, user.id);
    res.json(feedback);
  } catch (e) {
    next(e);
  }
});

aiRouter.post("/ai/recommendations/:id/explain", async (req, res, next) => {
  try {
    requireUuidParam(req.params.id, "recommendation_id");
    const user = await getCurrentUser();
    res.json(await explainRecommendation(req.params.id, user.id));
  } catch (e) {
    next(e);
  }
});

aiRouter.get("/analytics/ai/briefings", async (req, res, next) => {
  try {
    const limit = integerQuery(req.query.limit,"limit",30,1,100);
    const briefingType = typeof req.query.type === "string" ? req.query.type : "global";
    res.json(await getBriefingHistory(limit, briefingType));
  } catch (e) {
    next(e);
  }
});

function analysisPortfolio(value: unknown): string | null {
  if (value == null || value === "") return null;
  if (typeof value !== "string") throw new RequestValidationError("portfolio_id must be a UUID");
  requireUuidParam(value, "portfolio_id");
  return String(value);
}

aiRouter.get("/analytics/ai/provider", async (_req, res) => { res.json(await aiProviderStatus()); });

aiRouter.get("/analytics/ai/jobs/:id", async (req, res) => {
  res.json(await getAnalysisJob(String(req.params.id)));
});

// GET is read-only: revisiting an asset or polling never generates a response.
aiRouter.get("/analytics/ai/single/:symbol", async (req, res) => {
  res.json(await getAssetAnalysisState(String(req.params.symbol), analysisPortfolio(req.query.portfolio_id)));
});
aiRouter.post("/analytics/ai/single/:symbol", async (req, res) => {
  const parsed = analysisRequestSchema.safeParse(req.body ?? {});
  if (!parsed.success) throw new RequestValidationError("Invalid analysis request: portfolio_id must be a UUID");
  const user = await getCurrentUser();
  const result = await startAssetAnalysis(String(req.params.symbol), parsed.data.portfolio_id ?? null, user.id);
  res.status(result.status === "completed" ? 200 : 202).json(result);
});

aiRouter.get("/analytics/ai/usage", async (req, res, next) => {
  try {
    await getCurrentUser();
    const since = parseOptionalDateQuery(req.query.since, "since");
    const until = parseOptionalDateQuery(req.query.until, "until");
    res.json(await getUsageSummary(since, until));
  } catch (e) {
    next(e);
  }
});

// Port of analyze_news_batch — pure job dispatch, no AI logic of its own.
aiRouter.post("/analytics/ai/news/batch", async (req, res, next) => {
  try {
    const taskId = await dispatchJob("fetch_news");
    res.json({ status: "queued", message: "News batch queued", task_id: taskId });
  } catch (e) {
    next(e);
  }
});

aiRouter.get('/analytics/decisions/metrics', async (_req, res) => res.json(await getDecisionMetrics()));
aiRouter.get('/analytics/decisions/history', async (_req, res) => {
 const [generations,recs] = await Promise.all([
  prisma.ai_generations.findMany({orderBy:{created_at:'desc'},take:100}),
  prisma.recommendations.findMany({orderBy:{updated_at:'desc'},take:100}),
 ]);
 const assets = await prisma.asset.findMany({where:{id:{in:[...new Set(recs.map(r=>r.asset_id))]}},select:{id:true,symbol:true}});
 const symbols = new Map(assets.map(asset=>[asset.id,asset.symbol]));
 res.json([...generations.map(g=>({id:g.id,kind:'ai',label:`AI ${g.feature_name} · ${g.model}`,status:g.error_message?'failed':'recorded',created_at:g.created_at,summary:g.error_message})),...recs.map(r=>({id:r.id,kind:'recommendation',label:`Recommendation ${r.recommendation_state}${symbols.has(r.asset_id)?` · ${symbols.get(r.asset_id)}`:''}`,status:r.status,created_at:r.updated_at,summary:r.version}))].sort((a,b)=>Number(b.created_at)-Number(a.created_at)));
});
