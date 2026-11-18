import {recommendationPolicy,missingRecommendationInputs} from "./recommendationPolicy";
import { v4 as uuidv4 } from "uuid";
import { prisma } from "../../prisma";
import type { Prisma, recommendations as Recommendation } from "../../generated/prisma";
import { NotFoundError, ValidationError } from "../errors";
import { logAuditAction } from "../audit";
import { invalidateOrgRecommendations } from "../portfolioCache";
import { updateFinancialIntelligencePipeline } from "./intelligence";
import { logger } from "../logger";

// Port of the parts of app/modules/ai/services/recommendation.py needed so
// far: the deterministic rule engine (_score_and_materialize), the
// manual-batch trigger (generate_recommendations), and apply/dismiss/undo.
// apply/dismiss/undo below call update_financial_intelligence_pipeline
// (Task 8, migration plan — see lib/ai/intelligence.ts) wrapped in
// try/catch, exactly matching Python's try/except-wrap-and-continue so a
// pipeline failure never blocks the primary action.

/** Logs and swallows a pipeline failure, matching Python's
 * `except Exception as e: logger.warning(...)` at all 4 call sites. */
async function refreshIntelligencePipeline(operation: string, recommendationId: string, extra?: Record<string, string>): Promise<void> {
  try {
    await updateFinancialIntelligencePipeline();
  } catch (e) {
    logger.warn({ operation, recommendationId, ...extra, err: e }, "intelligence_pipeline_refresh_failed");
  }
}

// Matches Python's RECOMMENDATIONS_CACHE_KEY = "global" — recommendations
// are global, not portfolio-scoped.
const RECOMMENDATIONS_CACHE_KEY = "global";

export interface SerializedRecommendation {
  id: string;
  asset_id: string;
  symbol: string | null;
  recommendation_state: string;
  confidence_score: number;
  status: string;
  version: string;
  created_at: string | null;
  updated_at: string | null;
  explanation: {
    rules_matched: unknown;
    reasoning: string;
    confidence_factors: unknown;
  } | null;
  outcome: {
    status: string;
    action_taken_at: string | null;
    dismiss_reason: string | null;
    ledger_transaction_id: string | null;
    predicted_impact: number | null;
    realized_impact: number | null;
  } | null;
}

/** Port of serialize_recommendation. */
export async function serializeRecommendation(rec: Recommendation): Promise<SerializedRecommendation> {
  const expl = await prisma.recommendation_explanations.findUnique({ where: { recommendation_id: rec.id } });
  const out = await prisma.recommendation_outcomes.findUnique({ where: { recommendation_id: rec.id } });
  const quote = await prisma.latestQuote.findFirst({ where: { assetId: rec.asset_id } });

  return {
    id: rec.id,
    asset_id: rec.asset_id,
    symbol: quote?.symbol ?? null,
    recommendation_state: rec.recommendation_state,
    confidence_score: Number(rec.confidence_score),
    status: rec.status,
    version: rec.version,
    created_at: rec.created_at?.toISOString() ?? null,
    updated_at: rec.updated_at?.toISOString() ?? null,
    explanation: expl
      ? { rules_matched: expl.rules_matched, reasoning: expl.reasoning, confidence_factors: expl.confidence_factors }
      : null,
    outcome: out
      ? {
          status: out.status,
          action_taken_at: out.action_taken_at?.toISOString() ?? null,
          dismiss_reason: out.dismiss_reason,
          ledger_transaction_id: out.ledger_transaction_id,
          predicted_impact: out.predicted_impact !== null ? Number(out.predicted_impact) : null,
          realized_impact: out.realized_impact !== null ? Number(out.realized_impact) : null,
        }
      : null,
  };
}

interface Features {
  momentum_score: unknown;
  volatility_score: unknown;
  sentiment_score: unknown;
}
interface Scores {
  quality_score: unknown;
  valuation_score: unknown;
}

/** Materialize only supported rules from real factors. Missing optional
 * context is disclosed and reduces the default HOLD evidence weight;
 * null sentiment/valuation is never turned into a neutral numeric input. */
export async function scoreAndMaterialize(assetId: string, features: Features, scores: Scores): Promise<Recommendation | null> {
  const asset = await prisma.asset.findUnique({ where: { id: assetId } });
  if(!asset || !recommendationPolicy(asset.assetClass,asset.symbol).recommendations)return null;
  const isCrypto = !recommendationPolicy(asset.assetClass,asset.symbol).fundamentals;
  const missing=missingRecommendationInputs(asset.assetClass,features,scores);
  // Price-derived factors are the minimum. Optional context remains null;
  // individual rules below only run when their own inputs are present.
  if(missing.includes("momentum")||missing.includes("volatility"))return null;
  const momentum=Number(features.momentum_score),volatility=Number(features.volatility_score);
  const sentiment=missing.includes("news_sentiment")?null:Number(features.sentiment_score);

  let recState = "HOLD";
  let reasoning = "Asset parameters remain within stable bounds. Recommending holding current position.";
  let rulesMatched: Prisma.InputJsonValue = {};
  let confidenceFactors: Prisma.InputJsonValue = {};
  let confidenceScore = 0.5;

  if (isCrypto) {
    if (sentiment !== null && momentum >= 0.5 && sentiment >= 0.5) {
      recState = "BUY";
      reasoning = "Asset displays positive momentum combined with constructive market sentiment (price-based assessment; company valuation is not applicable).";
      rulesMatched = { momentum_and_sentiment: true };
      confidenceFactors = { momentum: 0.5, sentiment: 0.5 };
      confidenceScore = 0.5 * momentum + 0.5 * sentiment;
    } else if (sentiment !== null && sentiment < 0.3 && momentum < 0.4) {
      recState = "AVOID";
      reasoning = "Asset displays weak market sentiment and negative momentum, prompting caution.";
      rulesMatched = { weak_sentiment_and_momentum: true };
      confidenceFactors = { sentiment: 0.5, momentum: 0.5 };
      confidenceScore = 0.5 * (1.0 - sentiment) + 0.5 * (1.0 - momentum);
    } else if (volatility >= 0.6 && momentum < 0.4) {
      recState = "REDUCE";
      reasoning = "Asset displays weakening momentum with elevated volatility, recommending reducing exposure (price-based assessment; company valuation is not applicable).";
      rulesMatched = { weakening_momentum_and_volatility: true };
      confidenceFactors = { volatility: 0.5, momentum: 0.5 };
      confidenceScore = 0.5 * volatility + 0.5 * (1.0 - momentum);
    } else {
      recState = "HOLD";
      reasoning = "Asset parameters remain within stable bounds. Recommending holding current position.";
      rulesMatched = { stable_parameters: true };
      confidenceFactors = sentiment===null?{volatility:0.5}:{sentiment:0.5,volatility:0.5};
      confidenceScore = (sentiment===null?0:0.5*sentiment)+0.5*(1.0-volatility);
    }
  } else {
    const quality = missing.includes("quality")?null:Number(scores.quality_score);
    const valuation = missing.includes("valuation")?null:Number(scores.valuation_score);

    if (valuation !== null && sentiment !== null && valuation >= 0.7 && momentum >= 0.5 && sentiment >= 0.5) {
      recState = "BUY";
      reasoning = "Asset displays strong underpricing combined with positive momentum and constructive market sentiment.";
      rulesMatched = { underpricing_and_momentum: true };
      confidenceFactors = { valuation: 0.4, momentum: 0.3, sentiment: 0.3 };
      confidenceScore = 0.4 * valuation + 0.3 * momentum + 0.3 * sentiment;
    } else if (sentiment !== null && sentiment < 0.3 && momentum < 0.4) {
      recState = "AVOID";
      reasoning = "Asset displays weak market sentiment and negative momentum, prompting caution.";
      rulesMatched = { weak_sentiment_and_momentum: true };
      confidenceFactors = { sentiment: 0.5, momentum: 0.5 };
      confidenceScore = 0.5 * (1.0 - sentiment) + 0.5 * (1.0 - momentum);
    } else if (valuation !== null && valuation < 0.4 && volatility >= 0.6) {
      recState = "REDUCE";
      reasoning = "Asset is potentially overvalued with elevated volatility, recommending reducing exposure.";
      rulesMatched = { overvaluation_and_volatility: true };
      confidenceFactors = { valuation: 0.5, volatility: 0.5 };
      confidenceScore = 0.5 * (1.0 - valuation) + 0.5 * volatility;
    } else {
      recState = "HOLD";
      reasoning = "Asset parameters remain within stable bounds. Recommending holding current position.";
      rulesMatched = { stable_parameters: true };
      confidenceFactors = quality===null?{volatility:0.5}:{quality:0.5,volatility:0.5};
      confidenceScore = (quality===null?0:0.5*quality)+0.5*(1.0-volatility);
    }
  }

  if(missing.length) {
    const missingLabels=missing.map(name=>name.replaceAll("_"," ")).join(", ");
    reasoning=recState==="HOLD"?`Provisional HOLD: available indicators do not confirm a new trade. Missing context: ${missingLabels}.`:reasoning+` Limited evidence: ${missingLabels} unavailable.`;
    rulesMatched={...(rulesMatched as Prisma.InputJsonObject),limited_evidence:true};
  }
  const coverage=(isCrypto?3:5)-missing.length;
  confidenceScore=Math.max(0,Math.min(1,confidenceScore))*(coverage/(isCrypto?3:5));
  const evidence={momentum,volatility,sentiment,quality:isCrypto||missing.includes("quality")?null:Number(scores.quality_score),valuation:isCrypto||missing.includes("valuation")?null:Number(scores.valuation_score)};
  rulesMatched={...(rulesMatched as Prisma.InputJsonObject),missing_inputs:missing,evidence};
  const existingRec = await prisma.recommendations.findFirst({ where: {asset_id: assetId, version: "v2.2.0", status: "active"}, orderBy: {created_at: "desc"} });
  if(existingRec?.recommendation_state===recState) {
    const prior=await prisma.recommendation_explanations.findUnique({where:{recommendation_id:existingRec.id}});
    const previous=(prior?.rules_matched as {evidence?:Record<string,unknown>})?.evidence;
    if(previous && Object.entries(evidence).every(([key,value])=>previous[key]===value))return existingRec;
  }
  await prisma.recommendations.updateMany({where: {asset_id: assetId, status: "active"}, data: {status: "expired", updated_at: new Date()}});
  const recId = uuidv4();
  const now = new Date();

  const rec = await prisma.recommendations.upsert({
    where: { id: recId },
    create: {
      id: recId,
      asset_id: assetId,
      recommendation_state: recState,
      confidence_score: confidenceScore,
      status: "active",
      version: "v2.2.0",
      created_at: now,
      updated_at: now,
    },
    update: {
      recommendation_state: recState,
      confidence_score: confidenceScore,
      updated_at: now,
    },
  });

  await prisma.recommendation_explanations.upsert({
    where: { recommendation_id: recId },
    create: {
      recommendation_id: recId,
      rules_matched: rulesMatched,
      reasoning,
      confidence_factors: confidenceFactors,
    },
    update: {
      rules_matched: rulesMatched,
      reasoning,
      confidence_factors: confidenceFactors,
    },
  });

  const existingOutcome = await prisma.recommendation_outcomes.findUnique({ where: { recommendation_id: recId } });
  if (!existingOutcome) {
    await prisma.recommendation_outcomes.create({
      data: { recommendation_id: recId, status: "active", action_taken_at: now },
    });
  }

  return rec;
}

/** Port of RecommendationRepository._held_asset_ids: distinct non-null
 * asset_ids held across every portfolio (this app is single-user/no-
 * multi-tenancy, so Recommendation stays asset-scoped rather than gaining a
 * portfolio_id column). Exported so other callers of Python's
 * RecommendationRepository.get_all() (which filters to held assets, not
 * every Recommendation row) can apply the same filter — see
 * lib/ai/intelligence.ts's updateFinancialIntelligencePipeline and
 * routes/ai/recommendations.ts's GET /recommendations list. */
export async function heldAssetIds(): Promise<string[]> {
  const rows = await prisma.position.findMany({
    where: { assetId: { not: null } },
    select: { assetId: true },
    distinct: ["assetId"],
  });
  return rows.map((r) => r.assetId!).filter((id): id is string => id !== null);
}

/** Port of generate_recommendations — the manual batch trigger. Iterates
 * AssetSnapshot rows for assets actually held in a portfolio position,
 * skipping any without both AssetFeatures and an AssetScore row yet. */
export async function generateRecommendations(evaluatedAssetIds?:string[]): Promise<SerializedRecommendation[]> {
  const heldIds = await heldAssetIds();
  const assetIds = evaluatedAssetIds ? heldIds.filter(id=>evaluatedAssetIds.includes(id)) : heldIds;
  const snapshots = assetIds.length > 0 ? await prisma.assetSnapshot.findMany({ where: { assetId: { in: assetIds } } }) : [];
  const recsCreated: Recommendation[] = [];

  for (const snap of snapshots) {
    const assetId = snap.assetId;
    const features = await prisma.asset_features.findUnique({ where: { asset_id: assetId } });
    const scores = await prisma.assetScore.findFirst({
      where: { assetId },
      orderBy: { generatedAt: "desc" },
    });

    if (!features || !scores) continue;

    const rec = await scoreAndMaterialize(assetId, features, {
      quality_score: scores.qualityScore,
      valuation_score: scores.valuationScore,
    });
    if (rec !== null) recsCreated.push(rec);
  }

  return Promise.all(recsCreated.map((r) => serializeRecommendation(r)));
}

/** Port of apply_recommendation. Creates a real Transaction against the
 * target portfolio (or the first portfolio found, if none specified),
 * marks the recommendation "applied", and records a predicted_impact
 * (+/-0.05, or 0.0 for HOLD — a fixed heuristic, not a model output; see
 * Python's identical hardcoded values). */
export async function applyRecommendation(
  recommendationId: string,
  portfolioId: string | null,
  actorId: string | null,
): Promise<SerializedRecommendation> {
  let resolvedPortfolioId = "";
  const updatedRec = await prisma.$transaction(async (tx) => {
    const rec = await tx.recommendations.findUnique({ where: { id: recommendationId } });
    if (!rec) throw new NotFoundError("Recommendation not found");
    if (rec.status !== "active") throw new ValidationError(`Recommendation is already ${rec.status}`);

    let targetPortfolioId = portfolioId;
    if (!targetPortfolioId) {
      const portfolio = await tx.portfolio.findFirst();
      if (!portfolio) throw new ValidationError("No portfolios found to apply recommendation");
      targetPortfolioId = portfolio.id;
    } else {
      const portfolio = await tx.portfolio.findUnique({ where: { id: targetPortfolioId } });
      if (!portfolio) throw new ValidationError("Invalid portfolio");
    }

    const quote = await tx.latestQuote.findFirst({ where: { assetId: rec.asset_id } });
    const symbol = quote?.symbol ?? "UNKNOWN";
    const price = quote ? Number(quote.price) : 0.0;

    const isReduceOrAvoid = rec.recommendation_state === "REDUCE" || rec.recommendation_state === "AVOID";
    const transactionType = rec.recommendation_state === "BUY" ? "BUY" : isReduceOrAvoid ? "SELL" : "HOLD";
    const quantity = rec.recommendation_state === "BUY" || isReduceOrAvoid ? 1.0 : 0.0;
    const now = new Date();
    const txnId = uuidv4();

    await tx.transaction.create({
      data: {
        id: txnId,
        portfolioId: targetPortfolioId,
        symbol,
        assetId: rec.asset_id,
        transactionType,
        quantity,
        price,
        transactionDate: now,
        fees: 0.0,
        taxes: 0.0,
        notes: `Applied recommendation ${rec.id} (${rec.recommendation_state})`,
        broker: "aureon",
        kind: "trade",
        recommendationId: rec.id,
        createdAt: now,
        updatedAt: now,
      },
    });

    const updated = await tx.recommendations.update({
      where: { id: recommendationId },
      data: { status: "applied", updated_at: now },
    });

    const predictedImpact = rec.recommendation_state === "BUY" ? 0.05 : isReduceOrAvoid ? -0.05 : 0.0;

    await tx.recommendation_outcomes.upsert({
      where: { recommendation_id: recommendationId },
      create: {
        recommendation_id: recommendationId,
        status: "applied",
        action_taken_at: now,
        ledger_transaction_id: txnId,
        predicted_impact: predictedImpact,
      },
      update: {
        status: "applied",
        action_taken_at: now,
        ledger_transaction_id: txnId,
        predicted_impact: predictedImpact,
      },
    });

    await logAuditAction(tx, "recommendation_apply", "recommendation", actorId, recommendationId, {
      recommendation_state: rec.recommendation_state,
      portfolio_id: targetPortfolioId,
    });

    resolvedPortfolioId = targetPortfolioId;
    return updated;
  });

  await invalidateOrgRecommendations(RECOMMENDATIONS_CACHE_KEY);
  await refreshIntelligencePipeline("apply_recommendation", recommendationId, { portfolio_id: resolvedPortfolioId });
  return serializeRecommendation(updatedRec);
}

/** Port of dismiss_recommendation. */
export async function dismissRecommendation(
  recommendationId: string,
  reason: string | null,
  actorId: string | null,
): Promise<SerializedRecommendation> {
  const updatedRec = await prisma.$transaction(async (tx) => {
    const rec = await tx.recommendations.findUnique({ where: { id: recommendationId } });
    if (!rec) throw new NotFoundError("Recommendation not found");
    if (rec.status !== "active") throw new ValidationError(`Recommendation is already ${rec.status}`);

    const now = new Date();
    const updated = await tx.recommendations.update({
      where: { id: recommendationId },
      data: { status: "dismissed", updated_at: now },
    });

    await tx.recommendation_outcomes.upsert({
      where: { recommendation_id: recommendationId },
      create: {
        recommendation_id: recommendationId,
        status: "dismissed",
        action_taken_at: now,
        dismiss_reason: reason,
      },
      update: {
        status: "dismissed",
        action_taken_at: now,
        dismiss_reason: reason,
      },
    });

    await logAuditAction(tx, "recommendation_dismiss", "recommendation", actorId, recommendationId, { reason });

    return updated;
  });

  await invalidateOrgRecommendations(RECOMMENDATIONS_CACHE_KEY);
  await refreshIntelligencePipeline("dismiss_recommendation", recommendationId);
  return serializeRecommendation(updatedRec);
}

/** Port of undo_recommendation. Nulls the outcome's ledger_transaction_id
 * before deleting the Transaction row (order matters: recommendation_outcomes
 * has a real FK to transactions, so the reference must be cleared first —
 * Python's SQLAlchemy unit-of-work reorders these automatically within one
 * session.commit(), Prisma does not). */
export async function undoRecommendation(recommendationId: string, actorId: string | null): Promise<SerializedRecommendation> {
  const updatedRec = await prisma.$transaction(async (tx) => {
    const rec = await tx.recommendations.findUnique({ where: { id: recommendationId } });
    if (!rec) throw new NotFoundError("Recommendation not found");
    if (rec.status === "active") throw new ValidationError("Recommendation is already active");

    const out = await tx.recommendation_outcomes.findUnique({ where: { recommendation_id: recommendationId } });
    const ledgerTransactionId = out?.ledger_transaction_id ?? null;
    const now = new Date();

    const updated = await tx.recommendations.update({
      where: { id: recommendationId },
      data: { status: "active", updated_at: now },
    });

    if (out) {
      await tx.recommendation_outcomes.update({
        where: { recommendation_id: recommendationId },
        data: { status: "active", action_taken_at: now, ledger_transaction_id: null, dismiss_reason: null },
      });
    }

    if (ledgerTransactionId) {
      const txn = await tx.transaction.findUnique({ where: { id: ledgerTransactionId } });
      if (txn) await tx.transaction.delete({ where: { id: txn.id } });
    }

    // Matches Python exactly: rec.status is read here *after* being mutated
    // to "active" above (recommendation.py's undo_recommendation logs
    // rec.status post-mutation too), so this always logs "active" rather
    // than the actual prior status — a pre-existing quirk in the Python
    // source, ported as-is rather than silently fixed.
    await logAuditAction(tx, "recommendation_undo", "recommendation", actorId, recommendationId, {
      previous_status: updated.status,
    });

    return updated;
  });

  await invalidateOrgRecommendations(RECOMMENDATIONS_CACHE_KEY);
  await refreshIntelligencePipeline("undo_recommendation", recommendationId);
  return serializeRecommendation(updatedRec);
}
