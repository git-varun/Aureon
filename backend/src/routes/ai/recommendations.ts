import {NotFoundError} from "../../lib/errors";
import {updateFinancialIntelligencePipeline} from "../../lib/ai/intelligence";
import {logger} from "../../lib/logger";
import {recommendationPolicy} from "../../lib/ai/recommendationPolicy";
import { evaluateStoredAsset } from "../../lib/market/evaluateAsset";
import { Router } from "express";
import { prisma } from "../../prisma";
import { requireUuidParam } from "../../lib/validation";
import { getCurrentUser } from "../../lib/users";
import {
  generateRecommendations,
  serializeRecommendation,
  applyRecommendation,
  dismissRecommendation,
  undoRecommendation,
  heldAssetIds,
} from "../../lib/ai/recommendation";

// Port of app/modules/ai/api/recommendation.py — generate, list, and
// apply/dismiss/undo. NotFoundError/ValidationError thrown by the apply/
// dismiss/undo lib functions are handled by the central errorHandler
// (404/400), matching Python's per-route try/except HTTPException mapping.
export const recommendationRouter = Router();

recommendationRouter.post("/recommendations/generate", async (req, res, next) => {
  try {
    const started=Date.now();
    const assets = await prisma.asset.findMany({where: {id: {in: await heldAssetIds()}}});
    const skipped:Array<{symbol:string;name:string;reason:string;code:string}>=[];
    const tracked:Array<{symbol:string;name:string;reason:string}>=[];
    const technicalOnly:Array<{symbol:string;name:string;reason:string}>=[];
    const evaluated:string[]=[];
    let signalsCount=0;
    for(const asset of assets) {
      const policy=recommendationPolicy(asset.assetClass,asset.symbol);
      if(!policy.signals){tracked.push({symbol:asset.symbol,name:asset.name,reason:policy.reason});continue;}
      try {
        await evaluateStoredAsset(asset.symbol,false);signalsCount++;
        if(policy.recommendations)evaluated.push(asset.id);
        else technicalOnly.push({symbol:asset.symbol,name:asset.name,reason:policy.reason});
      }catch(error){skipped.push({symbol:asset.symbol,name:asset.name,code:error instanceof Error&&/daily|RSI|history/i.test(error.message)?"history_missing":"evaluation_failed",reason:error instanceof Error?error.message:"Evaluation failed"});}
    }
    const items=await generateRecommendations(evaluated);
    for(const asset of assets.filter(a=>evaluated.includes(a.id)))if(!items.some(r=>r.asset_id===asset.id))skipped.push({symbol:asset.symbol,name:asset.name,code:"factors_missing",reason:"Valid momentum/volatility factors are unavailable; open asset analysis for coverage."});
    // Rebuild portfolio-wide analytics once, after the asset batch.
    try {await updateFinancialIntelligencePipeline();}catch(error){logger.warn({event:"recommendations.analytics_failed",err:error},"Recommendation records saved; portfolio analytics refresh failed");}
    const limited=items.filter(r=>(r.explanation?.rules_matched as {limited_evidence?:boolean})?.limited_evidence).length;
    logger.info({event:"recommendations.completed",recommendations:items.length,signals:signalsCount,limited,skipped:skipped.length,tracked:tracked.length,duration_ms:Date.now()-started},"Held-asset assessments completed");
    res.status(201).json({items,count:items.length,signals_count:signalsCount,limited_count:limited,skipped,tracked,technical_only:technicalOnly,message:assets.length?"Assessed applicable holdings using available evidence. Limited-evidence decisions are marked provisional; AI analysis remains available.":"No held assets. Import holdings or record your positions first."});
  } catch (e) {
    next(e);
  }
});

// Port of the bare (non-/recommendation-prefixed) seed_recommendations route
// — same generate_recommendations() call, wrapped in a different response
// envelope with an ext_id alias on each item. Mounted separately at bare
// /api/v1, matching Python's bare_router.
export const recommendationSeedRouter = Router();

recommendationSeedRouter.post("/aureon/recommendations/seed", async (req, res, next) => {
  try {
    const recs = await generateRecommendations();
    const items = recs.map((r) => ({ ...r, ext_id: r.id }));
    res.json({ status: "success", count: items.length, items });
  } catch (e) {
    next(e);
  }
});

recommendationRouter.get("/recommendations", async (req, res, next) => {
  try {
    const status = typeof req.query.status === "string" ? req.query.status : undefined;
    // Port of RecommendationRepository.get_all(): held-asset-filtered, not
    // every Recommendation row (recommendation.py:34/647).
    const assetIds = await heldAssetIds();
    const recs = await prisma.recommendations.findMany({
      where: status ? { asset_id: { in: assetIds }, status } : { asset_id: { in: assetIds } },
    });
    res.json(await Promise.all(recs.map((r) => serializeRecommendation(r))));
  } catch (e) {
    next(e);
  }
});

recommendationRouter.get("/recommendations/:id/lineage", async (req, res) => {
  requireUuidParam(req.params.id, "recommendation_id");
  const rec=await prisma.recommendations.findUnique({where:{id:req.params.id}});
  if(!rec)throw new NotFoundError("Recommendation not found");
  const saved=await serializeRecommendation(rec);
  const asset=await prisma.asset.findUnique({where:{id:rec.asset_id}});
  const outcome=saved.outcome;
  const transaction=outcome?.ledger_transaction_id?await prisma.transaction.findUnique({where:{id:outcome.ledger_transaction_id}}):null;
  const symbol=asset?.symbol??saved.symbol??null;
  res.json({
    recommendation:{id:rec.id,title:symbol?`${rec.recommendation_state} ${symbol}`:rec.recommendation_state,action:rec.recommendation_state,status:rec.status,scope_kind:"asset",scope_ref:symbol,confidence:Number(rec.confidence_score)*100,created_at:rec.created_at,predicted_impact:outcome?.predicted_impact??null,dismiss_reason:outcome?.dismiss_reason??null,dismissed_at:rec.status==="dismissed"?outcome?.action_taken_at:null},
    signals:[],saved_evidence:saved.explanation,
    transaction:transaction?{id:transaction.id,transaction_type:transaction.transactionType,kind:transaction.kind,transaction_date:transaction.transactionDate}:null,
    outcome:outcome?{predicted_impact:outcome.predicted_impact,realized_impact:outcome.realized_impact,is_success:outcome.realized_impact==null?null:outcome.realized_impact>0,settlement_status:rec.status==="dismissed"?"dismissed":outcome.realized_impact==null?"recorded_no_outcome":"observed"}:null,
    calibration:null,
    disclosure:"Saved assessment evidence only. No current signal is substituted for historical evidence; a recorded decision does not prove trade execution.",
  });
});

recommendationRouter.get("/recommendations/:id", async (req, res, next) => {
  try {
    requireUuidParam(req.params.id, "recommendation_id");
    const rec = await prisma.recommendations.findUnique({ where: { id: req.params.id } });
    if (!rec) {
      throw new NotFoundError('Recommendation not found');
    }
    res.json(await serializeRecommendation(rec));
  } catch (e) {
    next(e);
  }
});

recommendationRouter.post("/recommendations/:id/apply", async (req, res, next) => {
  try {
    requireUuidParam(req.params.id, "recommendation_id");
    const portfolioIdRaw = req.query.portfolio_id;
    let portfolioId: string | null = null;
    if (typeof portfolioIdRaw === "string") {
      requireUuidParam(portfolioIdRaw, "portfolio_id");
      portfolioId = portfolioIdRaw;
    }
    const user = await getCurrentUser();
    res.json(await applyRecommendation(req.params.id, portfolioId, user.id));
  } catch (e) {
    next(e);
  }
});

recommendationRouter.post("/recommendations/:id/dismiss", async (req, res, next) => {
  try {
    requireUuidParam(req.params.id, "recommendation_id");
    const reason = typeof req.query.reason === "string" ? req.query.reason : null;
    const user = await getCurrentUser();
    res.json(await dismissRecommendation(req.params.id, reason, user.id));
  } catch (e) {
    next(e);
  }
});

recommendationRouter.post("/recommendations/:id/undo", async (req, res, next) => {
  try {
    requireUuidParam(req.params.id, "recommendation_id");
    const user = await getCurrentUser();
    res.json(await undoRecommendation(req.params.id, user.id));
  } catch (e) {
    next(e);
  }
});
