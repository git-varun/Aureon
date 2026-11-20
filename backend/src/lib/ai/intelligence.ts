import {logger} from "../logger";
import {evaluateWindow,isImmutableRecommendationVersion} from "./decisionMetrics";
import { prisma } from "../../prisma";
import { hasValuationInput, resolvePositionsPriceMap, positionMarketValueNative } from "../prices";
import { getFxRatesWithSource, getHistoricalFxToInr } from "../fx";
import { inferCurrency } from "../currency";
import type { Position, Transaction, Asset, recommendation_outcomes } from "../../generated/prisma";
import {
  cacheIntelligencePortfolio,
  cacheIntelligenceHealth,
  cacheIntelligenceRecommendations,
  cacheIntelligenceOutcomes,
  cacheIntelligenceDashboard,
} from "../evaluation/cache";
import { serializeRecommendation, heldAssetIds } from "./recommendation";

// Port of app/modules/ai/services/intelligence.py's FinancialIntelligenceService.
// Only the methods reachable from build_intelligence_context are ported here
// (see the Phase 8 handoff) — get_recommendation_explainability_v2 remains
// out of scope. Task 8 (migration plan) added: the trend endpoints
// (get_portfolio_health_trend/get_diversification_trend + their shared
// _clamp_trend_dates/_index_price_history_by_asset/_get_portfolio_state_at_date
// helpers), get_dashboard_aggregation, and update_financial_intelligence_pipeline.

interface IntelConfig {
  expected_return_default: number;
  expected_return_high_risk: number;
  expected_return_low_risk: number;
  benchmark_annual_return: number;
  single_stock_concentration_threshold: number;
  sector_concentration_threshold: number;
  theme_concentration_threshold: number;
  diversification_asset_count_threshold: number;
  diversification_sector_count_threshold: number;
  diversification_target_score: number;
  risk_high_crypto_threshold: number;
  risk_high_equity_threshold: number;
  risk_low_crypto_threshold: number;
  risk_low_equity_threshold: number;
}

const DEFAULT_CONFIG: IntelConfig = {
  expected_return_default: 0.11,
  expected_return_high_risk: 0.14,
  expected_return_low_risk: 0.07,
  benchmark_annual_return: 0.1,
  single_stock_concentration_threshold: 15.0,
  sector_concentration_threshold: 30.0,
  theme_concentration_threshold: 25.0,
  diversification_asset_count_threshold: 10.0,
  diversification_sector_count_threshold: 5.0,
  diversification_target_score: 80.0,
  risk_high_crypto_threshold: 20.0,
  risk_high_equity_threshold: 75.0,
  risk_low_crypto_threshold: 5.0,
  risk_low_equity_threshold: 35.0,
};

/** Port of _get_config: loads ProviderConfig("financial_intelligence"), falling
 * back to defaults for any missing/unparseable key. */
export async function getIntelConfig(): Promise<IntelConfig> {
  const config={...DEFAULT_CONFIG};
  const provider=await prisma.providerConfig.findUnique({where:{providerName:"financial_intelligence"}});
  if(provider?.config){
    try{
      const parsed=JSON.parse(provider.config);
      if(!parsed || typeof parsed!=='object' || Array.isArray(parsed))throw new Error('Invalid configuration');
      for(const key of Object.keys(DEFAULT_CONFIG) as Array<keyof IntelConfig>){
        if(parsed[key]===undefined)continue;
        if(typeof parsed[key]==='number' && Number.isFinite(parsed[key]) && parsed[key]>=0)config[key]=parsed[key];
        else logger.warn({event:'intelligence.config_invalid',field:key},'Invalid reference configuration value ignored');
      }
    }catch{logger.warn({event:'intelligence.config_invalid'},'Malformed intelligence configuration; documented reference defaults used');}
  }
  return config;
}

const DEFAULT_ALLOCATION_TARGETS: Record<string, number> = {
  stocks: 0.45,
  funds: 0.25,
  crypto: 0.1,
  bonds: 0.1,
  retirement: 0.05,
  insurance: 0.05,
};

/** Port of _get_allocation_targets. */
export async function getAllocationTargets(): Promise<Record<string, number>> {
  const targets=await prisma.allocation_targets.findMany();
  if(targets.length)return Object.fromEntries(targets.map(t=>[t.asset_class,t.target_pct/10000]));
  return {...DEFAULT_ALLOCATION_TARGETS};
}

function sectorOf(metadata: unknown): string {
  if (metadata && typeof metadata === "object" && !Array.isArray(metadata)) {
    const sector = (metadata as Record<string, unknown>).sector;
    if (typeof sector === "string" && sector.trim() && !["Manual","Unknown","General"].includes(sector.trim())) return sector.trim();
  }
  return "Unclassified";
}

function classKey(assetClass: string): string {
  const cls = assetClass.toLowerCase();
  if (cls === "stocks" || cls === "equity") return "stocks";
  if (cls === "bonds" || cls === "debt") return "bonds";
  if (cls === "funds" || cls === "mutual_funds" || cls === "mutual_fund") return "funds";
  if (cls === "nps" || cls === "epf") return "retirement";
  return cls;
}

/** Port of _get_asset_price_at_time. Returns null if no real price data
 * exists from any source — callers must handle absence explicitly rather
 * than assume a number is always returned. */
export async function getAssetPriceAtTime(assetId: string, dt: Date): Promise<number | null> {
  const row=await prisma.priceHistory.findFirst({where:{assetId,timestamp:{lte:dt,gte:new Date(dt.getTime()-7*86400000)},price:{gt:0}},orderBy:{timestamp:"desc"}});
  return row && Number.isFinite(Number(row.price))?Number(row.price):null;
}

// ── Recommendation Quality / Performance ────────────────────────────────────

export interface RecommendationQualityMetrics {
  total_recommendations: number;
  accepted_count: number;
  dismissed_count: number;
  expired_count: number;
  acceptance_rate: number;
  dismissal_rate: number;
  expired_rate: number;
  execution_rate: number;
}

/** Port of get_recommendation_quality_metrics. */
export async function getRecommendationQualityMetrics(): Promise<RecommendationQualityMetrics> {
  const recs = await prisma.recommendations.findMany();
  const total = recs.length;

  let applied = 0;
  let dismissed = 0;
  let expired = 0;
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

  for (const r of recs) {
    if (r.status === "applied") applied++;
    else if (r.status === "dismissed") dismissed++;
    else if (r.status === "active") {
      if (r.created_at < thirtyDaysAgo) expired++;
    }
  }

  const acceptanceRate = total > 0 ? applied / total : 0.0;
  const dismissalRate = total > 0 ? dismissed / total : 0.0;
  const expiredRate = total > 0 ? expired / total : 0.0;

  const decided = applied + dismissed + expired;
  const executionRate = decided > 0 ? applied / decided : 0.0;

  return {
    total_recommendations: total,
    accepted_count: applied,
    dismissed_count: dismissed,
    expired_count: expired,
    acceptance_rate: round4(acceptanceRate),
    dismissal_rate: round4(dismissalRate),
    expired_rate: round4(expiredRate),
    execution_rate: round4(executionRate),
  };
}

export interface RecommendationPerformanceEntry {
  recommendation_id: string;
  symbol: string;
  state: string;
  performance_available: boolean;
  unavailable_reason?: string;
  [key: string]: unknown;
}

/** Port of get_recommendation_performance. */
export async function getRecommendationPerformance(): Promise<RecommendationPerformanceEntry[]> {
  const recs=await prisma.recommendations.findMany();
  const ids=[...new Set(recs.map(r=>r.asset_id))];
  const [assets,prices,config]=await Promise.all([prisma.asset.findMany({where:{id:{in:ids}},select:{id:true,symbol:true}}),prisma.priceHistory.findMany({where:{assetId:{in:ids}},orderBy:{timestamp:"asc"}}),getIntelConfig()]);
  const symbols=new Map(assets.map(a=>[a.id,a.symbol]));
  const series=new Map<string,typeof prices>();for(const row of prices){const rows=series.get(row.assetId)||[];rows.push(row);series.set(row.assetId,rows);}
  return recs.map(r=>{
    const perf:RecommendationPerformanceEntry={recommendation_id:r.id,symbol:symbols.get(r.asset_id)||"",state:r.recommendation_state,performance_available:false,methodology:"Hypothetical directional price return, not executed P&L. Only elapsed immutable windows and dated prices on/before cutoffs (maximum age 7 days). Benchmark is a configured assumption."};
    for(const days of [30,90,180]){
      const window=isImmutableRecommendationVersion(r.version)?evaluateWindow(series.get(r.asset_id)||[],r.created_at,days,r.recommendation_state,new Date()):{status:"legacy_record",directional_return:null};
      const value=window.directional_return;
      const benchmark=value==null?null:Math.pow(1+config.benchmark_annual_return,days/365)-1;
      perf[`realized_return_${days}d`]=value==null?null:round4(value);
      perf[`benchmark_return_${days}d`]=benchmark==null?null:round4(benchmark);
      perf[`excess_return_${days}d`]=value==null||benchmark==null?null:round4(value-benchmark);
      perf[`elapsed_${days}d`]=r.created_at.getTime()+days*86400000<=Date.now();
      perf[`status_${days}d`]=window.status;
      if(value!=null)perf.performance_available=true;
    }
    if(!perf.performance_available)perf.unavailable_reason="No mature, immutable directional window with sufficient dated history";
    return perf;
  });
}

// ── Portfolio Concentration / Diversification / Risk / Cash ────────────────

interface ValuationCoverage {
  position_count: number;
  valued_positions: number;
  missing_symbols: string[];
  known_value_inr: number;
  fx: {source: string; observed_at: string | null};
  sources: Array<{symbol: string; wallet: string; source: string; as_of: string | null; age_status: string | null}>;
}

export async function allocationBasis(portfolioId: string) {
  const positions = await prisma.position.findMany({where: {portfolioId}});
  const [prices, assets] = await Promise.all([
    resolvePositionsPriceMap(positions),
    prisma.asset.findMany({where: {symbol: {in: positions.map(p => p.symbol)}}, select: {symbol: true, assetClass: true, metadata: true}}),
  ]);
  const assetsBySymbol = new Map(assets.map(a => [a.symbol, a]));
  const needsFx = positions.some(p => {
    const price = prices.get(p.id)!;
    return price.currency !== "INR" && hasValuationInput(p, price) && positionMarketValueNative(p, price) !== 0;
  });
  const fx = needsFx ? await getFxRatesWithSource() : {rates: {INR: 1} as Record<string,number>, source: "not_required", observed_at: null};
  const stocks: Record<string, number> = {}, classes: Record<string, number> = {}, sectors: Record<string, number> = {};
  const missing = new Set<string>();
  const coverage: ValuationCoverage = {position_count: positions.length, valued_positions: 0, missing_symbols: [], known_value_inr: 0, fx: {source:fx.source,observed_at:fx.observed_at || null}, sources: []};
  let negative = false;
  for (const position of positions) {
    const price = prices.get(position.id)!;
    const derivative = position.wallet === "futures_usdm" || position.wallet === "futures_coinm";
    coverage.sources.push({symbol: position.symbol, wallet: position.wallet, source: derivative ? "derivative_equity" : price.price_source,
      as_of: (derivative ? position.updatedAt : price.quote_updated_at)?.toISOString() ?? null, age_status: derivative ? null : price.quote_age_status});
    const native = hasValuationInput(position, price) ? positionMarketValueNative(position, price) : null;
    const rate = price.currency === "INR" ? 1 : fx.rates[price.currency];
    const value = native === 0 ? 0 : native !== null && rate > 0 ? native * rate : null;
    if (value === null || !Number.isFinite(value)) { missing.add(position.symbol); continue; }
    negative ||= value < 0;
    coverage.known_value_inr += value;
    coverage.valued_positions++;
    if (value === 0) continue;
    stocks[position.symbol] = (stocks[position.symbol] ?? 0) + value;
    const asset = assetsBySymbol.get(position.symbol);
    const sector = sectorOf(asset?.metadata), cls = asset?.assetClass || "unknown";
    sectors[sector] = (sectors[sector] ?? 0) + value;
    classes[cls] = (classes[cls] ?? 0) + value;
  }
  coverage.missing_symbols = [...missing];
  let reason: string | null = null;
  if (!positions.length) reason = "Import holdings before calculating portfolio metrics.";
  else if (missing.size) reason = `Valuation inputs or INR conversion are missing for ${[...missing].join(", ")}.`;
  else if (negative || coverage.known_value_inr <= 0) reason = "Allocation weights require nonnegative holding values and a positive invested total.";
  return {positions, stocks, classes, sectors, total: coverage.known_value_inr, coverage, reason};
}

const allocationMethod = "Weights use invested holding values in INR, including reported or estimated valuations at their recorded basis. Cash outside holdings is excluded.";
type Basis = Awaited<ReturnType<typeof allocationBasis>>;

export async function getPortfolioConcentrationAnalysis(portfolioId: string, sharedBasis?: Basis) {
  const {stocks, sectors, total, coverage, reason} = sharedBasis ?? await allocationBasis(portfolioId);
  const base = {coverage, unavailable_reason: reason, methodology: allocationMethod};
  const ratios = (values: Record<string, number>) => Object.fromEntries(Object.entries(values).map(([k, v]) => [k, round4(v / total)]));
  const warnings: string[] = [];
  if (reason) return {...base, total_value: null, stock_allocations: {}, sector_allocations: {}, theme_allocations: {}, warnings};
  const weights = await prisma.theme_weights.findMany({where: {symbol: {in: Object.keys(stocks)}}});
  const themes = await prisma.market_themes.findMany({where: {theme_id: {in: [...new Set(weights.map(w => w.theme_id))]}}, select: {theme_id: true, name: true}});
  const names = new Map(themes.map(t => [t.theme_id, t.name]));
  const themeValues: Record<string, number> = {};
  for (const weight of weights) {
    const name = names.get(weight.theme_id);
    if (name) themeValues[name] = (themeValues[name] ?? 0) + stocks[weight.symbol] * Number(weight.weight);
  }
  const config = await getIntelConfig();
  for (const [label, values, threshold] of [
    ["Holding", stocks, config.single_stock_concentration_threshold], ["Sector", sectors, config.sector_concentration_threshold],
    ["Theme", themeValues, config.theme_concentration_threshold],
  ] as const) {
    for (const [name, value] of Object.entries(values)) {
      const pct = value * 100 / total;
      if (name !== "Unclassified" && pct > threshold) warnings.push(`${label} concentration in ${name}: ${pct.toFixed(1)}% exceeds ${threshold}% threshold.`);
    }
  }
  return {...base, total_value: round2(total), stock_allocations: ratios(stocks), sector_allocations: ratios(sectors), theme_allocations: ratios(themeValues), warnings};
}

function diversificationComponents(weights: number[], sectorCount: number, total: number, config: IntelConfig) {
  const assetCountScore = Math.min(100, weights.length * 100 / config.diversification_asset_count_threshold);
  const sectorSpread = Math.min(100, sectorCount * 100 / config.diversification_sector_count_threshold);
  const hhi = weights.reduce((sum, v) => sum + (v / total) ** 2, 0);
  const balance = (1 - hhi) * 100;
  return {diversification_score: round1(.3 * assetCountScore + .3 * sectorSpread + .4 * balance),
    asset_count_score: round1(assetCountScore), sector_spread_score: round1(sectorSpread), allocation_balance_score: round1(balance), hhi: round4(hhi)};
}
const diversityMethod = "Heuristic score: 30% instrument count, 30% identified sector count and 40% allocation balance (1 minus HHI).";

async function scoreDiversification(basis: Basis) {
  const {stocks, classes, sectors, total, coverage} = basis;
  const sectorCount = Object.keys(sectors).filter(s => s !== "Unclassified").length;
  const config = await getIntelConfig();
  const reason = basis.reason ?? (config.diversification_asset_count_threshold <= 0 || config.diversification_sector_count_threshold <= 0 ? "Positive diversification targets are required." : null);
  const top = Object.entries(classes).sort((a, b) => b[1] - a[1])[0];
  return {coverage, methodology: diversityMethod, unavailable_reason: reason,
    position_count: new Set(basis.positions.map(p => p.symbol)).size, sector_count: sectorCount, asset_class_count: Object.keys(classes).filter(c => c !== "unknown").length,
    top_asset_class: !reason && top ? top[0] : null, top_asset_class_weight: !reason && top ? round4(top[1] / total) : null,
    ...(reason ? {diversification_score: null, asset_count_score: null, sector_spread_score: null, allocation_balance_score: null, hhi: null}
      : diversificationComponents(Object.values(stocks), sectorCount, total, config))};
}

export async function getPortfolioDiversificationScore(portfolioId: string, sharedBasis?: Basis) {
  return scoreDiversification(sharedBasis ?? await allocationBasis(portfolioId));
}

export async function getPortfolioRiskSummary(portfolioId: string, sharedBasis?: Basis) {
  const basis = sharedBasis ?? await allocationBasis(portfolioId);
  const {classes, total, coverage} = basis;
  const supported = new Set(["crypto", "stablecoin", "equity", "stocks", "debt", "bonds"]);
  const unsupported = Object.keys(classes).filter(c => !supported.has(c));
  const reason = basis.reason ?? (unsupported.length ? `The allocation risk rule does not classify ${unsupported.join(", ")} holdings.` : null);
  const methodology = "Heuristic risk band based on configured crypto and equity allocation thresholds. It does not estimate volatility or drawdown.";
  const cryptoPct = (classes.crypto ?? 0) / total * 100, equityPct = ((classes.equity ?? 0) + (classes.stocks ?? 0)) / total * 100;
  const config = await getIntelConfig();
  const riskClass = cryptoPct > config.risk_high_crypto_threshold || equityPct > config.risk_high_equity_threshold ? "HIGH RISK"
    : cryptoPct < config.risk_low_crypto_threshold && equityPct < config.risk_low_equity_threshold ? "LOW RISK" : "MEDIUM RISK";
  const factors: string[] = [];
  if (!reason) factors.push(`Crypto represents ${cryptoPct.toFixed(1)}% and equity ${equityPct.toFixed(1)}% of invested value.`);
  return {risk_class: reason ? null : riskClass, unavailable_reason: reason, coverage, methodology, contributing_factors: factors,
    crypto_percentage: basis.reason ? null : round1(cryptoPct), equity_percentage: basis.reason ? null : round1(equityPct),
    stablecoin_percentage: basis.reason ? null : round1((classes.stablecoin ?? 0) / total * 100)};
}

export type DiversificationScore = Awaited<ReturnType<typeof getPortfolioDiversificationScore>>;
export type ConcentrationAnalysis = Awaited<ReturnType<typeof getPortfolioConcentrationAnalysis>>;
export type RiskSummary = Awaited<ReturnType<typeof getPortfolioRiskSummary>>;

export interface CashDeploymentOpportunities {
  cash_balance: number | null;
  cash_ratio: number | null;
  unavailable_reason?:string;
  suggestions: string[];
}

/** Port of get_cash_deployment_opportunities. */
export async function getCashDeploymentOpportunities(portfolioId: string, sharedBasis?: Basis): Promise<CashDeploymentOpportunities> {
  const snapshot = await prisma.snapshots.findUnique({ where: { portfolio_id: portfolioId } });
  if(snapshot?.cash_balance==null || snapshot?.market_value==null)return {cash_balance:null,cash_ratio:null,suggestions:[],unavailable_reason:'Verified uninvested cash and a complete portfolio valuation are required. No cash deployment recommendation was generated.'};
  const basis = sharedBasis ?? await allocationBasis(portfolioId);
  if (basis.reason && basis.positions.length) return {cash_balance: Number(snapshot.cash_balance), cash_ratio: null, suggestions: [], unavailable_reason: basis.reason};
  const cash = snapshot?.cash_balance !== null && snapshot?.cash_balance !== undefined ? Number(snapshot.cash_balance) : 0.0;
  const mktVal = snapshot?.market_value !== null && snapshot?.market_value !== undefined ? Number(snapshot.market_value) : 0.0;
  const netWorth = cash + mktVal;

  const cashRatio = netWorth > 0 ? cash / netWorth : 0.0;

  const suggestions: string[] = [];
  if (cashRatio > 0.1) {
    suggestions.push(`Large cash balance detected (${(cashRatio * 100).toFixed(1)}% of net worth). Consider investing.`);
  }

  const classTarget = await getAllocationTargets();

  const alloc: Record<string, number> = {};
  for (const [assetClass, value] of Object.entries(basis.classes)) {
    const cls = classKey(assetClass);
    alloc[cls] = (alloc[cls] ?? 0) + value;
  }

  for (const [cls, target] of Object.entries(classTarget)) {
    const currentVal = alloc[cls] ?? 0.0;
    const currentPct = netWorth > 0 ? currentVal / netWorth : 0.0;

    if (currentPct === 0.0) {
      suggestions.push(`Missing allocation: You have no holdings in the ${cls.toUpperCase()} asset class (Target: ${(target * 100).toFixed(0)}%).`);
    } else if (currentPct < target - 0.05) {
      suggestions.push(`Underweight asset class: ${cls.toUpperCase()} is currently ${(currentPct * 100).toFixed(1)}% (Target: ${(target * 100).toFixed(0)}%).`);
    }
  }

  return {
    cash_balance: round2(cash),
    cash_ratio: round4(cashRatio),
    suggestions,
  };
}

// ── Recommendation Scorecard / Rule Performance / Calibration ──────────────

const REC_STATES = ["BUY", "HOLD", "REDUCE", "AVOID"];

export interface ScorecardEntry {
  generated: number;
  accepted: number;
  ignored: number;
  win_rate: number;
}

/** Port of get_recommendation_scorecard. */
export async function getRecommendationScorecard(): Promise<Record<string, ScorecardEntry>> {
  const recs = await prisma.recommendations.findMany();
  const card: Record<string, ScorecardEntry> = {};
  // recommendations.status never persists "expired" — recs age out
  // transiently (active + older than 30 days), the same computation
  // getRecommendationQualityMetrics uses, so "ignored" is counted the same
  // way here instead of matching a status value that never occurs.
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

  for (const state of REC_STATES) {
    const stateRecs = recs.filter((r) => r.recommendation_state === state);
    const gen = stateRecs.length;
    const acc = stateRecs.filter((r) => r.status === "applied").length;
    const ign = stateRecs.filter(
      (r) => r.status === "dismissed" || (r.status === "active" && r.created_at < thirtyDaysAgo),
    ).length;

    const appliedRecs = stateRecs.filter((r) => r.status === "applied");
    let wins = 0;
    for (const r of appliedRecs) {
      const outcome = await prisma.recommendation_outcomes.findUnique({ where: { recommendation_id: r.id } });
      if (outcome && outcome.realized_impact !== null && Number(outcome.realized_impact) > 0.0) wins++;
    }
    const winRate = appliedRecs.length > 0 ? wins / appliedRecs.length : 0.0;

    card[state] = { generated: gen, accepted: acc, ignored: ign, win_rate: round4(winRate) };
  }

  return card;
}

export interface RulePerformanceEntry {
  win_rate: number;
  average_return: number;
  false_positives: number;
}

/** Port of get_rule_performance. */
export async function getRulePerformance(): Promise<Record<string, RulePerformanceEntry>> {
  const recs = await prisma.recommendations.findMany();
  const perf: Record<string, RulePerformanceEntry> = {};

  for (const state of REC_STATES) {
    const appliedRecs = recs.filter((r) => r.recommendation_state === state && r.status === "applied");

    let wins = 0;
    let totRet = 0.0;
    let falsePos = 0;

    for (const r of appliedRecs) {
      const outcome = await prisma.recommendation_outcomes.findUnique({ where: { recommendation_id: r.id } });
      const val = outcome && outcome.realized_impact !== null ? Number(outcome.realized_impact) : 0.0;
      totRet += val;
      if (val > 0.0) wins++;
      else falsePos++;
    }

    const winRate = appliedRecs.length > 0 ? wins / appliedRecs.length : 0.0;
    const avgRet = appliedRecs.length > 0 ? totRet / appliedRecs.length : 0.0;

    perf[state] = { win_rate: round4(winRate), average_return: round4(avgRet), false_positives: falsePos };
  }

  return perf;
}

export interface CalibrationEntry {
  total_recommendations: number;
  evaluated_outcomes: number;
  win_rate: number | null;
  average_return: number | null;
}

/** Missing realized outcomes are unknown, not zero-return observations. */
export async function getConfidenceCalibration(): Promise<Record<string, CalibrationEntry>> {
  const recs = await prisma.recommendations.findMany({include: {recommendation_outcomes: true}});
  const bands: Record<string, typeof recs> = {
    high: recs.filter(r => Number(r.confidence_score) >= 0.8),
    medium: recs.filter(r => Number(r.confidence_score) >= 0.5 && Number(r.confidence_score) < 0.8),
    low: recs.filter(r => Number(r.confidence_score) < 0.5),
  };
  return Object.fromEntries(Object.entries(bands).map(([name, rows]) => {
    const returns = rows.filter(r => r.status === "applied" && r.recommendation_outcomes?.realized_impact != null)
      .map(r => Number(r.recommendation_outcomes!.realized_impact)).filter(Number.isFinite);
    return [name, {
      total_recommendations: rows.length,
      evaluated_outcomes: returns.length,
      win_rate: returns.length ? round4(returns.filter(value => value > 0).length / returns.length) : null,
      average_return: returns.length ? round4(returns.reduce((sum, value) => sum + value, 0) / returns.length) : null,
    }];
  }));
}

// ── Investor Health Score / Goal Progress ───────────────────────────────────

export interface InvestorHealthScore {
  unavailable_reason?:string;
  investor_health_score: number | null;
  diversification_score: number | null;
  allocation_discipline_score: number | null;
  recommendation_outcomes_score: number | null;
  activity_consistency_score: number | null;
  coverage: ValuationCoverage;
  position_count: number;
}

/** Port of get_investor_health_score. */
export async function getInvestorHealthScore(portfolioId: string, sharedBasis?: Basis): Promise<InvestorHealthScore> {
  const basis = sharedBasis ?? await allocationBasis(portfolioId);
  const {positions, total: investedValue} = basis;
  const div = await scoreDiversification(basis);
  const sDiv = div.diversification_score;
  const missingClass = Object.hasOwn(basis.classes, "unknown");
  if (sDiv === null || missingClass) return {investor_health_score:null, diversification_score:null, allocation_discipline_score:null,
    recommendation_outcomes_score:null, activity_consistency_score:null, position_count:positions.length, unavailable_reason:div.unavailable_reason ?? "Allocation discipline requires an asset class for every valued holding.", coverage:basis.coverage};
  const alloc: Record<string,number> = {};
  for (const [assetClass, value] of Object.entries(basis.classes)) {
    const key = classKey(assetClass);
    alloc[key] = (alloc[key] ?? 0) + value;
  }
  const targets=await getAllocationTargets();
  const drift=Object.entries(targets).reduce((sum,[cls,target])=>sum+Math.abs((investedValue>0?(alloc[cls]??0)/investedValue:0)-target),0);
  const sDiscipline=Math.max(0,100-drift*50);
  const outcomes=await prisma.recommendation_outcomes.findMany({where:{status:'applied',realized_impact:{not:null},recommendations:{asset_id:{in:positions.flatMap(p=>p.assetId?[p.assetId]:[])}}},select:{realized_impact:true}});
  const observed=outcomes.map(o=>Number(o.realized_impact)).filter(Number.isFinite);
  const sOutcomes=observed.length?100*observed.filter(v=>v>0).length/observed.length:null;
  const now=new Date(),since=new Date(now.getTime()-90*86400000);
  const activity=await prisma.transaction.findMany({where:{portfolioId,kind:'trade',OR:[{broker:null},{broker:{notIn:['nps','epf']}}],transactionType:{in:['BUY','SELL']},transactionDate:{gte:since,lte:now}},select:{transactionDate:true}});
  const sConsistency=Math.min(100,new Set(activity.map(t=>t.transactionDate.toISOString().slice(0,10))).size*33.3);
  const terms:Array<[number,number]>=[[.3,sDiv],[.3,sDiscipline],[.2,sConsistency]];if(sOutcomes!=null)terms.push([.2,sOutcomes]);
  return {investor_health_score:round1(terms.reduce((n,[w,v])=>n+w*v,0)/terms.reduce((n,[w])=>n+w,0)),diversification_score:round1(sDiv),allocation_discipline_score:round1(sDiscipline),recommendation_outcomes_score:sOutcomes==null?null:round1(sOutcomes),activity_consistency_score:round1(sConsistency),coverage:basis.coverage,position_count:positions.length};
}

export interface GoalProgressMetrics {
  wealth_goals: {
    current_net_worth: number | null;
    target_corpus: number | null;
    target_corpus_available: boolean;
    monthly_saving: number | null;
    projected_months_to_target: number | null;
    projected_years_to_target: number | null;
    expected_annual_return: number | null;
  };
  allocation_goals: {
    current_diversification_score: number | null;
    target_diversification_score: number;
    status: string;
  };
  ytd_return_pct: null;
  monthly_saving_actual: null;
  unavailable_reason: string;
  savings_goals: {
    monthly_saving_target: number | null;
    status: string;
  };
}

/** Port of get_goal_progress_metrics. */
export async function getGoalProgressMetrics(portfolioId: string, userId: string, sharedBasis?: Basis): Promise<GoalProgressMetrics> {
  const snapshot = await prisma.snapshots.findUnique({ where: { portfolio_id: portfolioId } });
  const currentNetWorth = snapshot?.market_value != null && snapshot.cash_balance != null ? Number(snapshot.market_value) + Number(snapshot.cash_balance) : null;

  // Saved preferences only; no invented balance or saving amount.
  const pref = await prisma.user_preferences.findUnique({ where: { user_id: userId } });
  const monthlySaving = pref?.monthly_saving !== null && pref?.monthly_saving !== undefined ? Number(pref.monthly_saving) : null;

  // No schema field backs a user-set target corpus — surface it as
  // unavailable rather than invent a number, and skip any projection that
  // depends on it.
  const targetCorpus: number | null = null;

  const config = await getIntelConfig();
  let expectedAnnualReturn = config.expected_return_default;

  const basis = sharedBasis ?? await allocationBasis(portfolioId);
  const riskSummary = await getPortfolioRiskSummary(portfolioId, basis);
  if (riskSummary.risk_class === "HIGH RISK") expectedAnnualReturn = config.expected_return_high_risk;
  else if (riskSummary.risk_class === "LOW RISK") expectedAnnualReturn = config.expected_return_low_risk;

  const divScore = (await getPortfolioDiversificationScore(portfolioId, basis)).diversification_score;
  const targetDiv = config.diversification_target_score;

  return {
    wealth_goals: {
      current_net_worth: currentNetWorth == null ? null : round2(currentNetWorth),
      target_corpus: targetCorpus,
      target_corpus_available: false,
      monthly_saving: monthlySaving,
      projected_months_to_target: null,
      projected_years_to_target: null,
      expected_annual_return: riskSummary.risk_class === null ? null : round1(expectedAnnualReturn * 100),
    },
    allocation_goals: {
      current_diversification_score: divScore,
      target_diversification_score: targetDiv,
      status: divScore === null ? "Unavailable" : divScore >= targetDiv ? "Achieved" : "In Progress",
    },
    ytd_return_pct: null,
    monthly_saving_actual: null,
    unavailable_reason: "Cash-flow-aware YTD returns and verified net savings are not available from the recorded ledger. Targets and expected returns are assumptions, not measured results.",
    savings_goals: {
      monthly_saving_target: monthlySaving,
      status: monthlySaving == null ? "Not configured" : monthlySaving > 0 ? "Active" : "Inactive",
    },
  };
}

// ── Trend endpoints (Task 8) ────────────────────────────────────────────────

interface PortfolioState {
  total_value: number;
  missing_prices: string[];
  positions: Record<string, { quantity: number; total_cost: number; asset_id: string | null }>;
  stock_values: Record<string, number>;
  sector_values: Record<string, number>;
  sectors: Set<string>;
  weights: number[];
}

function formatDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Port of _index_price_history_by_asset: groups PriceHistory rows by
 * asset_id and sorts each group ascending by timestamp so closestPriorPrice can
 * binary-search instead of linearly scanning every point on every trend day. */
export function indexPriceHistoryByAsset(priceHistory: Array<{ assetId: string; timestamp: Date; price: unknown }>): Map<string, Array<[Date, number]>> {
  const byAsset = new Map<string, Array<[Date, number]>>();
  for (const p of priceHistory) {
    if (p.price == null || !Number.isFinite(Number(p.price)) || Number(p.price) <= 0) continue;
    const arr = byAsset.get(p.assetId) ?? [];
    arr.push([p.timestamp, Number(p.price)]);
    byAsset.set(p.assetId, arr);
  }
  for (const arr of byAsset.values()) arr.sort((a, b) => a[0].getTime() - b[0].getTime());
  return byAsset;
}

/** Reconstruct invested values from the recorded ledger at or before the cutoff. */
export async function getPortfolioStateAtDate(
  dt: Date,
  transactions: Transaction[],
  priceHistoryByAsset: Map<string, Array<[Date, number]>>,
  assetsBySymbol: Map<string, Asset>,
  strictHistory = true,
): Promise<PortfolioState> {
  const latestSnapshot = new Map<string, Transaction>(), manual = new Map<string, number>();
  const holdings = new Map<string, {symbol: string; assetId: string | null}>();
  const valuations = new Map<string, number>(), missing = new Set<string>();
  const snapshotOnly = new Set<string>();
  for (const t of transactions) {
    const key = JSON.stringify([t.symbol, t.wallet ?? "spot"]);
    if (t.kind === "broker_snapshot" || t.kind === "broker_trade" || ["epf", "nps"].includes(t.broker ?? "")) snapshotOnly.add(key);
    holdings.set(key, {symbol: t.symbol, assetId: t.assetId});
    if (t.transactionDate > dt) continue;
    if (t.kind === "broker_snapshot") {
      const previous = latestSnapshot.get(key);
      if (!previous || previous.transactionDate <= t.transactionDate) latestSnapshot.set(key, t);
      continue;
    }
    if (t.kind !== "trade" || ["epf","nps"].includes(t.broker ?? "")) continue;
    const quantity = manual.get(key) ?? 0;
    if (["BUY","BONUS"].includes(t.transactionType)) manual.set(key, quantity + Number(t.quantity));
    else if (t.transactionType === "SELL") {
      if (quantity < Number(t.quantity)) missing.add(`${t.symbol} (opening quantity unknown)`);
      manual.set(key, Math.max(0, quantity - Number(t.quantity)));
    } else if (t.transactionType === "SPLIT") manual.set(key, quantity * Number(t.price));
    if (t.broker === "manual" && t.transactionType === "VALUATION" && formatDate(t.transactionDate) === formatDate(dt)) {
      valuations.set(key, Number(t.price));
    }
  }

  const positions: PortfolioState["positions"] = {}, stockValues: Record<string,number> = {}, sectorValues: Record<string,number> = {};
  const sectors = new Set<string>(), fx = new Map<string,number|null>();
  for (const [key, identity] of holdings) {
    const {symbol} = identity, snap = latestSnapshot.get(key);
    let quantity = manual.get(key);
    let observedPrice = valuations.get(key);
    if (quantity === undefined && snapshotOnly.has(key)) {
      if (!snap || formatDate(snap.transactionDate) !== formatDate(dt)) {
        missing.add(`${symbol} (dated balance unavailable)`);
        continue;
      }
      quantity = Number(snap.quantity);
      if (snap.broker === "epf" || snap.broker === "nps") observedPrice = Number(snap.price);
    }
    if (!quantity) continue;
    if (quantity < 0) {missing.add(`${identity.symbol} (negative holding quantity)`); continue;}
    const asset = assetsBySymbol.get(symbol), assetId = asset?.id ?? identity.assetId;
    const previous = positions[symbol]?.quantity ?? 0;
    positions[symbol] = {quantity: previous + quantity, asset_id: assetId, total_cost: 0};
    if (asset?.assetClass === "crypto_futures" || snap?.wallet.startsWith("futures_")) {
      missing.add(`${symbol} (historical derivative equity unavailable)`); continue;
    }
    const series = (assetId && priceHistoryByAsset.get(assetId)) || [];
    const price = observedPrice ?? closestPriorPrice(series, dt, strictHistory ? 7 * 86400000 : Infinity);
    if (price == null || !Number.isFinite(price) || price <= 0) { missing.add(symbol); continue; }
    const currency = inferCurrency(asset?.assetClass ?? null, symbol, asset?.metadata ?? null);
    if (!fx.has(currency)) fx.set(currency, currency === "INR" ? 1 : await getHistoricalFxToInr(currency, dt));
    const rate = fx.get(currency);
    if (!rate || !Number.isFinite(rate) || rate <= 0) {missing.add(`${symbol} (historical ${currency}/INR unavailable)`); continue;}
    const value = quantity * price * rate, sector = sectorOf(asset?.metadata);
    stockValues[symbol] = (stockValues[symbol] ?? 0) + value;
    sectorValues[sector] = (sectorValues[sector] ?? 0) + value;
    if (sector !== "Unclassified") sectors.add(sector);
  }
  const weights = Object.values(stockValues);
  return {total_value: weights.reduce((sum,v) => sum + v,0), missing_prices:[...missing], positions, stock_values:stockValues, sector_values:sectorValues, sectors, weights};
}

function closestPriorPrice(series: Array<[Date, number]>, cutoff: Date, maxAge: number) {
  let lo = 0, hi = series.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (series[mid][0] <= cutoff) lo = mid + 1; else hi = mid;
  }
  const prior = series[lo - 1];
  return prior && cutoff.getTime() - prior[0].getTime() <= maxAge ? prior[1] : null;
}

/** Port of _clamp_trend_dates: builds the day-by-day date list for a trend
 * series, clamped to the portfolio's actual start so no point predates its
 * first real transaction. Returns [] when there are no transactions at all. */
export function clampTrendDates(days: number, transactions: Transaction[]): Date[] {
  if (!transactions.length) return [];
  const now = Date.now();
  const first = transactions.reduce((min,t) => Math.min(min,t.transactionDate.getTime()),Infinity);
  if (first > now) return [];
  const start = new Date(Math.max(first, now - (days - 1) * 86400000));
  start.setUTCHours(0,0,0,0);
  const dates: Date[] = [];
  for (let time = start.getTime(); time <= now; time += 86400000) dates.push(new Date(Math.min(time + 86400000 - 1, now)));
  return dates;
}

const trendMethod = "Reconstructed from dated holdings, prior prices (up to seven days old) and historical INR rates available for each date (a prior business-day fixing may apply). Scores use current reference thresholds; historical health excludes undated recommendation outcomes.";

async function portfolioTrend(portfolioId: string, days: number) {
  const [txns, current] = await Promise.all([
    prisma.transaction.findMany({where:{portfolioId}, orderBy:[{transactionDate:"asc"},{id:"asc"}]}),
    prisma.position.findMany({where:{portfolioId},select:{symbol:true,wallet:true}}),
  ]);
  const dates = clampTrendDates(days, txns);
  if (!dates.length) return [];
  const assets = await prisma.asset.findMany({where:{symbol:{in:[...new Set(txns.map(t=>t.symbol))]}}});
  const assetsBySymbol = new Map(assets.map(a=>[a.symbol,a]));
  const cutoff = new Date(dates[0]); cutoff.setUTCHours(0,0,0,0); cutoff.setUTCDate(cutoff.getUTCDate()-7);
  const history = await prisma.priceHistory.findMany({where:{assetId:{in:assets.map(a=>a.id)}, timestamp:{gte:cutoff,lte:new Date()},price:{gt:0}},
    select:{assetId:true,timestamp:true,price:true}});
  const series = indexPriceHistoryByAsset(history);
  const [targets, config] = await Promise.all([getAllocationTargets(), getIntelConfig()]);
  const sources = new Set(txns.filter(t=>["trade","broker_snapshot"].includes(t.kind)).map(t=>JSON.stringify([t.symbol,t.wallet])));
  const unsupported = current.filter(p=>p.wallet.startsWith("futures_") || !sources.has(JSON.stringify([p.symbol,p.wallet]))).map(p=>p.symbol);
  const points = [];
  const now = Date.now();
  for (const d of dates) {
    const end = new Date(d); end.setUTCHours(23,59,59,999);
    const asOf = new Date(Math.min(end.getTime(),now));
    const state = await getPortfolioStateAtDate(asOf,txns,series,assetsBySymbol,true);
    const missing = [...new Set([...unsupported,...state.missing_prices])];
    const reason = missing.length ? `Historical holdings, prices or FX are incomplete for ${missing.join(", ")}.`
      : state.total_value <= 0 ? "No positive invested valuation can be reconstructed for this date."
      : config.diversification_asset_count_threshold <= 0 || config.diversification_sector_count_threshold <= 0 ? "Positive diversification targets are required." : null;
    const recentDays = new Set(txns.filter(t=>t.kind==="trade" && !["nps","epf"].includes(t.broker ?? "") && ["BUY","SELL"].includes(t.transactionType)
      && t.transactionDate <= asOf && asOf.getTime()-t.transactionDate.getTime() <= 90*86400000).map(t=>formatDate(t.transactionDate)));
    const consistency = round1(Math.min(100,recentDays.size*33.3));
    const base = {date:formatDate(d), unavailable_reason:reason, methodology:trendMethod, activity_consistency_score:consistency,
      asset_count:Object.keys(state.positions).length, sector_count:state.sectors.size};
    if (reason) {
      points.push({...base,investor_health_score:null,diversification_score:null,allocation_discipline_score:null,hhi:null});
      continue;
    }
    const div = diversificationComponents(state.weights,state.sectors.size,state.total_value,config);
    const alloc: Record<string,number> = {};
    for (const [symbol,value] of Object.entries(state.stock_values)) {
      const key = classKey(assetsBySymbol.get(symbol)?.assetClass ?? "unknown");
      alloc[key] = (alloc[key] ?? 0) + value;
    }
    const drift = Object.entries(targets).reduce((sum,[cls,target])=>sum+Math.abs((alloc[cls]??0)/state.total_value-target),0);
    const discipline = Math.max(0,100-drift*50);
    points.push({...base,hhi:div.hhi,diversification_score:div.diversification_score,allocation_discipline_score:round1(discipline),
      investor_health_score:round1((.3*div.diversification_score+.3*discipline+.2*consistency)/.8)});
  }
  return points;
}

export async function getPortfolioHealthTrend(portfolioId: string, days: number) {
  return (await portfolioTrend(portfolioId,days)).map(({date,investor_health_score,diversification_score,allocation_discipline_score,activity_consistency_score,unavailable_reason,methodology})=>
    ({date,investor_health_score,diversification_score,allocation_discipline_score,activity_consistency_score,unavailable_reason,methodology}));
}

export async function getDiversificationTrend(portfolioId: string, days: number) {
  return (await portfolioTrend(portfolioId,days)).map(({date,diversification_score,asset_count,sector_count,hhi,unavailable_reason,methodology})=>
    ({date,diversification_score,asset_count,sector_count,hhi,unavailable_reason,methodology}));
}

// ── Dashboard aggregation / financial-intelligence pipeline (Task 8) ───────

/** Port of IntelligenceRepository.get_recent_applied_outcomes. */
export async function getRecentAppliedOutcomes(limit: number): Promise<recommendation_outcomes[]> {
  return prisma.recommendation_outcomes.findMany({
    where: { status: "applied" },
    orderBy: { action_taken_at: "desc" },
    take: limit,
  });
}

/** Port of IntelligenceRepository.get_latest_briefing. */
export async function getLatestBriefing() {
  return prisma.ai_briefings.findFirst({ orderBy: { created_at: "desc" } });
}

export interface RecentOutcomeEntry {
  recommendation_id: string;
  symbol: string;
  action_taken_at: string | null;
  predicted_impact: number | null;
  realized_impact: number | null;
}

export interface LatestBriefingSummary {
  briefing_id: string;
  briefing_type: string;
  created_at: string | null;
  market_vibe: unknown;
  vibe: unknown;
}

export interface DashboardAggregation {
  investor_health: InvestorHealthScore;
  diversification: DiversificationScore;
  concentration: ConcentrationAnalysis;
  cash_opportunities: CashDeploymentOpportunities;
  recommendation_summary: RecommendationQualityMetrics;
  recommendation_performance: RecommendationPerformanceEntry[];
  recent_outcomes: RecentOutcomeEntry[];
  goal_progress: GoalProgressMetrics;
  latest_briefing: LatestBriefingSummary | null;
}

/** Port of FinancialIntelligenceService.get_dashboard_aggregation (Initiative 6). */
export async function getDashboardAggregation(portfolioId: string, userId: string): Promise<DashboardAggregation> {
  const basis = await allocationBasis(portfolioId);
  const health = await getInvestorHealthScore(portfolioId, basis);
  const div = await getPortfolioDiversificationScore(portfolioId, basis);
  const conc = await getPortfolioConcentrationAnalysis(portfolioId, basis);
  const cash = await getCashDeploymentOpportunities(portfolioId, basis);
  const quality = await getRecommendationQualityMetrics();
  const perf = await getRecommendationPerformance();

  const recentOutcomes = await getRecentAppliedOutcomes(5);
  const serializedOutcomes: RecentOutcomeEntry[] = [];
  for (const o of recentOutcomes) {
    const rec = await prisma.recommendations.findUnique({ where: { id: o.recommendation_id } });
    const quote = rec ? await prisma.latestQuote.findFirst({ where: { assetId: rec.asset_id } }) : null;
    serializedOutcomes.push({
      recommendation_id: o.recommendation_id,
      symbol: quote?.symbol ?? "Unknown",
      action_taken_at: o.action_taken_at?.toISOString() ?? null,
      predicted_impact: o.predicted_impact !== null ? Number(o.predicted_impact) : null,
      realized_impact: o.realized_impact !== null ? Number(o.realized_impact) : null,
    });
  }

  const goals = await getGoalProgressMetrics(portfolioId, userId, basis);

  const briefing = await getLatestBriefing();
  let briefingSummary: LatestBriefingSummary | null = null;
  if (briefing && briefing.content) {
    const content = briefing.content;
    const isObj = content !== null && typeof content === "object" && !Array.isArray(content);
    briefingSummary = {
      briefing_id: briefing.id,
      briefing_type: briefing.briefing_type,
      created_at: briefing.created_at?.toISOString() ?? null,
      market_vibe: isObj ? (content as Record<string, unknown>).market_vibe ?? null : null,
      vibe: isObj ? (content as Record<string, unknown>).vibe ?? null : null,
    };
  }

  return {
    investor_health: health,
    diversification: div,
    concentration: conc,
    cash_opportunities: cash,
    recommendation_summary: quality,
    recommendation_performance: perf,
    recent_outcomes: serializedOutcomes,
    goal_progress: goals,
    latest_briefing: briefingSummary,
  };
}

// Zero UUID Python's update_financial_intelligence_pipeline hardcodes as the
// user_id passed to get_dashboard_aggregation in its all-portfolios loop
// (recommendation.py:661) — not the real current user, ported as-is.
const PIPELINE_DASHBOARD_USER_ID = "00000000-0000-0000-0000-000000000000";

/** Port of RecommendationService.update_financial_intelligence_pipeline.
 * Two phases: (1) recomputes RecommendationOutcome.realized_impact for every
 * APPLIED outcome across the whole DB (unbounded, not just recent ones,
 * matching Python); (2) loops every portfolio and writes the 5
 * intelligence:* Redis cache keys (portfolio, health, recommendations,
 * outcomes, dashboard) via lib/evaluation/cache.ts's writers.
 *
 * Callers must wrap this in try/catch — a pipeline failure must never block
 * the primary action (apply/dismiss/undo/materialize), matching Python's
 * try/except-wrap-and-continue at all 4 call sites. */
export async function updateFinancialIntelligencePipeline(): Promise<void> {
  // 1. Outcome updates
  const appliedOutcomes = await prisma.recommendation_outcomes.findMany({ where: { status: "applied" } });
  for (const o of appliedOutcomes) {
    const rec = await prisma.recommendations.findUnique({ where: { id: o.recommendation_id } });
    if (!rec) continue;

    let p0: number | null = null;
    if (o.ledger_transaction_id) {
      const txn = await prisma.transaction.findUnique({ where: { id: o.ledger_transaction_id } });
      if (txn) p0 = Number(txn.price);
    }
    if (p0 === null) {
      p0 = await getAssetPriceAtTime(rec.asset_id, rec.created_at);
    }
    if (p0 === null) {
      // No real price data at all — skip updating this outcome's
      // realized_impact rather than fabricate a return.
      continue;
    }

    const quote = await prisma.latestQuote.findFirst({ where: { assetId: rec.asset_id } });
    const pCurrent = quote && quote.price !== null ? Number(quote.price) : p0;

    const rawReturn = p0 > 0 ? (pCurrent - p0) / p0 : 0.0;
    const realizedImpact = ["REDUCE", "AVOID"].includes(rec.recommendation_state) ? -rawReturn : rawReturn;

    await prisma.recommendation_outcomes.update({
      where: { recommendation_id: o.recommendation_id },
      data: { realized_impact: realizedImpact },
    });
  }

  // 2. Portfolio intelligence, financial health, and dashboard cache
  const portfolios = await prisma.portfolio.findMany();
  for (const portfolio of portfolios) {
    const pid = portfolio.id;

    const div = await getPortfolioDiversificationScore(pid);
    const conc = await getPortfolioConcentrationAnalysis(pid);
    const cash = await getCashDeploymentOpportunities(pid);
    await cacheIntelligencePortfolio(pid, { diversification: div, concentration: conc, cash_opportunities: cash });

    const health = await getInvestorHealthScore(pid);
    await cacheIntelligenceHealth(pid, health);

    // Port of RecommendationRepository.get_all(): filtered to held-asset
    // recommendations only, not every Recommendation row — matches Python's
    // recommendation.py:647 exactly (this cache key is also read by
    // Python's still-live GET /recommendations, so an unfiltered list here
    // would leak a superset of what Python itself would ever compute).
    const heldIds = await heldAssetIds();
    const recs = await prisma.recommendations.findMany({ where: { asset_id: { in: heldIds } } });
    const serializedRecs = await Promise.all(recs.map((r) => serializeRecommendation(r)));
    await cacheIntelligenceRecommendations(pid, serializedRecs);

    const qualityMetrics = await getRecommendationQualityMetrics();
    const performance = await getRecommendationPerformance();
    await cacheIntelligenceOutcomes(pid, { quality_metrics: qualityMetrics, performance });

    const dashboard = await getDashboardAggregation(pid, PIPELINE_DASHBOARD_USER_ID);
    await cacheIntelligenceDashboard(pid, dashboard);
  }
}

// ── Rounding helpers (match Python's round(x, n)) ───────────────────────────

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}
function round2(v: number): number {
  return Math.round(v * 100) / 100;
}
function round4(v: number): number {
  return Math.round(v * 10000) / 10000;
}

// Re-export for callers that need the raw Position type.
export type { Position };
