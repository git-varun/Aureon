import { prisma } from "../../prisma";
import { Prisma, type AssetFundamentals } from "../../generated/prisma";
import { buildPortfolioEvidence, buildAssetEvidence } from "./assetEvidence";
import {
  allocationBasis,
  getInvestorHealthScore,
  getPortfolioDiversificationScore,
  getPortfolioConcentrationAnalysis,
  getCashDeploymentOpportunities,
  getPortfolioRiskSummary,
  getRecommendationQualityMetrics,
  getRecommendationPerformance,
  getRecommendationScorecard,
  getConfidenceCalibration,
  getRulePerformance,
  getGoalProgressMetrics,
} from "./intelligence";
import { DEFAULT_USER_ID } from "../users";
import { getCustomThemesForUser, getThemeDetail, getThemeSignals } from "../market/themes";
import { getSectorDetail } from "../marketProviders/sectors";
import { NotFoundError, ValidationError } from "../errors";

// Port of app/modules/ai/services/ai.py's PortfolioContextBuilder.

/** Compact one-line fundamentals summary for AI prompts. Mirrors the
 * per-field arithmetic in lib/marketProviders/fundamentals.ts::getFundamentals
 * (debt/equity and dividend yield are stored scaled *100 and divided back
 * here; every other field is the raw column value). Returns "" when the row
 * is absent or every emitted field is null, so non-equity symbols (no
 * asset_fundamentals row, or a crypto row with the equity columns null)
 * contribute no fundamentals text and the model is never handed a wall of
 * N/A to hallucinate against. contextBuilder never read this table before —
 * PE/PB/ROE/margins/EPS/beta/52w were populated and omitted from every
 * prompt (BUG-K). */
export function formatFundamentalsLine(f: AssetFundamentals | null): string {
  if (!f) return "";
  const parts: string[] = [];
  const emit = (v: Prisma.Decimal | null, label: string, fn: (n: number) => string): void => {
    if (v !== null && v !== undefined) parts.push(`${label}: ${fn(Number(v))}`);
  };
  // Units are made explicit in the string (ratio vs %) so the model never
  // has to guess whether a bare 1.49 is a fraction, a percent or a multiple —
  // roe/margins/revenue-growth are stored as fractions, dividend_yield as a
  // percent, debt/equity scaled *100 (see fundamentals.ts::getFundamentals).
  const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
  emit(f.trailingPe, "PE", (n) => n.toFixed(2));
  emit(f.priceToBook, "P/B", (n) => n.toFixed(2));
  emit(f.roe, "ROE", pct);
  emit(f.debtToEquity, "D/E", (n) => (n / 100).toFixed(2));
  emit(f.profitMargin, "Profit Margin", pct);
  emit(f.revenueGrowth, "Rev Growth", pct);
  emit(f.dividendYield, "Div Yield", (n) => `${n.toFixed(2)}%`);
  emit(f.grossMargin, "Gross Margin", pct);
  emit(f.operatingMargin, "Op Margin", pct);
  emit(f.eps, "EPS", (n) => n.toFixed(2));
  emit(f.beta, "Beta", (n) => n.toFixed(2));
  if (f.high52w !== null && f.low52w !== null) {
    parts.push(`52w Range: ${Number(f.low52w).toFixed(2)}-${Number(f.high52w).toFixed(2)}`);
  }
  return parts.join(" | ");
}

/** Port of build_intelligence_context. */
export async function buildIntelligenceContext(portfolioIdArg?: string | null, userIdArg?: string | null): Promise<string> {
  let portfolioId = portfolioIdArg;
  if (!portfolioId) {
    const portfolio = await prisma.portfolio.findFirst();
    portfolioId = portfolio?.id ?? null;
  }
  if (!portfolioId) return "";

  const userId = userIdArg ?? DEFAULT_USER_ID;

  const basis = await allocationBasis(portfolioId);
  const health = await getInvestorHealthScore(portfolioId, basis);
  const div = await getPortfolioDiversificationScore(portfolioId, basis);
  const conc = await getPortfolioConcentrationAnalysis(portfolioId, basis);
  const cash = await getCashDeploymentOpportunities(portfolioId, basis);
  const risk = await getPortfolioRiskSummary(portfolioId, basis);
  const quality = await getRecommendationQualityMetrics();
  const performance = await getRecommendationPerformance();
  const scorecard = await getRecommendationScorecard();
  const calibration = await getConfidenceCalibration();
  const rulePerf = await getRulePerformance();
  const goals = await getGoalProgressMetrics(portfolioId, userId, basis);

  const briefings = await prisma.ai_briefings.findMany({ orderBy: { created_at: "desc" }, take: 3 });

  const outcomesStr = health.recommendation_outcomes_score !== null ? `${health.recommendation_outcomes_score}` : "N/A";

  const lines: string[] = [
    "=== PORTFOLIO INTELLIGENCE & ANALYTICS CONTEXT ===",
    health.unavailable_reason || `Investor Health Score: ${health.investor_health_score} (Diversification: ${health.diversification_score}, Discipline: ${health.allocation_discipline_score}, Outcomes: ${outcomesStr}, Consistency: ${health.activity_consistency_score})`,
    div.unavailable_reason || `Portfolio Diversification Score: ${div.diversification_score} (HHI: ${div.hhi})`,
    risk.unavailable_reason || `Heuristic risk class: ${risk.risk_class} (Crypto %: ${risk.crypto_percentage}%, Equity %: ${risk.equity_percentage}%)`,
    div.methodology,
    conc.methodology,
    `Valuation sources: ${JSON.stringify(conc.coverage.sources)}`,
    "Concentration Warnings:",
  ];
  for (const w of conc.warnings) lines.push(`  - ${w}`);
  if (conc.warnings.length === 0) lines.push(conc.unavailable_reason || "  - No configured concentration threshold exceeded.");

  lines.push("Cash Deployment Suggestions:");
  for (const s of cash.suggestions) lines.push(`  - ${s}`);
  if (cash.suggestions.length === 0) lines.push(cash.unavailable_reason || "  - No cash suggestions from configured rules.");

  lines.push("Goal Progress:");
  const wealthGoals = goals.wealth_goals;
  if (wealthGoals.target_corpus !== null) {
    lines.push(
      `  - Wealth Goal: Current Net Worth ${wealthGoals.current_net_worth}, Target ${wealthGoals.target_corpus}. Projected Years to Target: ${wealthGoals.projected_years_to_target} years.`,
    );
  }
  lines.push(`  - Allocation Goal: Status ${goals.allocation_goals.status}`);

  lines.push("Recommendation Analytics & Outcomes:");
  lines.push(
    `  - Quality Metrics: Total Recommendations ${quality.total_recommendations}, Acceptance Rate ${(quality.acceptance_rate * 100).toFixed(1)}%, Execution Rate ${(quality.execution_rate * 100).toFixed(1)}%`,
  );
  lines.push("  - Scorecard (Win Rates):");
  for (const [state, details] of Object.entries(scorecard)) {
    lines.push(`    * ${state}: Win Rate ${(details.win_rate * 100).toFixed(1)}% (Generated: ${details.generated}, Accepted: ${details.accepted})`);
  }
  lines.push("  - Confidence Calibration:");
  for (const [band, details] of Object.entries(calibration)) {
    lines.push(`    * ${band.toUpperCase()} Confidence: Win Rate ${details.win_rate == null ? "unavailable" : `${(details.win_rate * 100).toFixed(1)}%`} (Avg Return: ${details.average_return == null ? "unavailable" : `${(details.average_return * 100).toFixed(1)}%`}; evaluated outcomes: ${details.evaluated_outcomes})`);
  }
  lines.push("  - Rule Performance (Avg Returns):");
  for (const [state, details] of Object.entries(rulePerf)) {
    lines.push(`    * ${state} Rule: Avg Return ${(details.average_return * 100).toFixed(1)}% (Win Rate: ${(details.win_rate * 100).toFixed(1)}%)`);
  }

  lines.push("Recent Recommendation Performance:");
  for (const p of performance.slice(0, 5)) {
    const excess30d = p.excess_return_30d as number | null | undefined;
    const excess90d = p.excess_return_90d as number | null | undefined;
    const excess30dStr = excess30d !== null && excess30d !== undefined ? `${(excess30d * 100).toFixed(1)}%` : "N/A";
    const excess90dStr = excess90d !== null && excess90d !== undefined ? `${(excess90d * 100).toFixed(1)}%` : "N/A";
    lines.push(`  - Rec ${p.recommendation_id} (${p.symbol}): 30d Excess Return ${excess30dStr}, 90d ${excess90dStr}`);
  }

  lines.push("Recent AI Briefing Vibes:");
  for (const b of briefings) {
    const content = b.content as Record<string, unknown> | null;
    const vibe = content && typeof content === "object" ? (content.vibe ?? content.market_vibe ?? "") : "";
    lines.push(`  - ${b.created_at.toISOString().slice(0, 10)} (${b.briefing_type}): ${vibe}`);
  }

  return lines.join("\n");
}

/** Port of build_global_context. */
export async function buildGlobalContext(): Promise<string> {
  return JSON.stringify(await buildPortfolioEvidence());
}

/** Port of build_qa_context. */
export async function buildQaContext(contextType: string, contextId: string): Promise<string> {
  const lines: string[] = [];
  let includeIntelContext = false;
  let portfolioId: string | null = null;

  if (contextType === 'global') {
    return JSON.stringify(await buildPortfolioEvidence());
  } else if (contextType === 'theme') {
    const customThemes = await getCustomThemesForUser(DEFAULT_USER_ID);
    const [detail, signals] = await Promise.all([getThemeDetail(contextId, customThemes), getThemeSignals(contextId, customThemes)]);
    return JSON.stringify({theme: detail, technicals: signals});
  } else if (contextType === 'sector') {
    return JSON.stringify(await getSectorDetail(contextId));
  } else if (contextType === "signal") {
    let quote = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(contextId) ? await prisma.latestQuote.findFirst({ where: { assetId: contextId } }) : null;
    if (!quote) {
      quote = await prisma.latestQuote.findUnique({ where: { symbol: contextId } });
    }
    lines.push("=== ASSET EVIDENCE ===");
    const evidence = await buildAssetEvidence(quote?.symbol ?? contextId);
    lines.push(JSON.stringify(evidence));
    lines.push("=== PAGE CAPABILITIES (implementation description, not a live DOM inspection) ===");
    lines.push(JSON.stringify({
      scope: 'Asset detail or Terminal; do not claim to have inspected the rendered page or tested a button.',
      asset_detail_sections: ['quote including volume when available', '52-week low/high and range indicator', 'fundamentals with per-field availability and retrieval dates', 'technical analysis with RSI-based signal and MACD/signal', 'saved AI analysis and history', 'news', 'related themes'],
      actions: ['refresh market data', 'historical backfill', 'generate signal', 'run AI analysis', 'add to watchlist', 'record a holding'],
      unheld_asset: evidence.holdings.length === 0 ? 'No active holding found. Missing position/cost/P&L is expected for an unheld asset, not a broken feature.' : 'Active holdings supplied in evidence.',
      portfolio_scope: 'portfolio_id null means no single-portfolio filter; holdings are queried across active portfolios.',
      objectives_scope: 'Savings and profit targets are portfolio preferences, not promises of per-asset SIP allocation or target tracking.',
      limitations: ['Missing evidence is not proof of missing UI or broken functionality.', 'A null reporting date is unknown, not the retrieval date.', 'A bounded technical sample is a calculation window, not proof that history is incomplete.', 'No exchange holiday calendar is supplied; do not label weekend or absent dates as erroneous.'],
    }));
  } else if (contextType === "recommendation") {
    const rec = await prisma.recommendations.findUnique({ where: { id: contextId } });
    if (!rec) throw new NotFoundError("Recommendation not found");

    const quote = await prisma.latestQuote.findFirst({ where: { assetId: rec.asset_id } });
    const expl = await prisma.recommendation_explanations.findUnique({ where: { recommendation_id: rec.id } });

    lines.push("=== RECOMMENDATION CONTEXT ===");
    lines.push(`Symbol: ${quote?.symbol ?? "Unknown"}`);
    lines.push(`State: ${rec.recommendation_state}`);
    lines.push(`Confidence: ${Number(rec.confidence_score).toFixed(2)}`);
    if (quote) lines.push(JSON.stringify(await buildAssetEvidence(quote.symbol)));
    if (expl) {
      lines.push(`Reasoning: ${expl.reasoning}`);
      lines.push(`Matched Rules: ${JSON.stringify(expl.rules_matched)}`);
    }
  } else if (contextType === "portfolio") {
    const portfolio = await prisma.portfolio.findUnique({ where: { id: contextId } });
    if (!portfolio) throw new NotFoundError("Portfolio not found");

    lines.push("=== PORTFOLIO CONTEXT ===");
    lines.push(JSON.stringify(await buildPortfolioEvidence(contextId)));
    portfolioId = portfolio.id;
    includeIntelContext = true;
  } else {
    throw new ValidationError("Unsupported question context");
  }

  let qaContextStr = lines.join("\n");
  if (includeIntelContext) {
    const intelContext = await buildIntelligenceContext(portfolioId);
    if (intelContext) qaContextStr += "\n\n" + intelContext;
  }
  return qaContextStr;
}
