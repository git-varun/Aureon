/** Applicability is separate from data coverage: a missing stock factor is
 * not a missing requirement for a fund, derivative or retirement account. */
export function recommendationPolicy(assetClass:string,symbol='') {
 if(['nps','epf','insurance','real_estate','bond'].includes(assetClass)||/^(NPS-|EPF-|MANUAL-)/.test(symbol))return {signals:false,recommendations:false,fundamentals:false,reason:'Statement-valued holding; use portfolio analysis and contribution history.'};
 if(assetClass==='stablecoin')return {signals:false,recommendations:false,fundamentals:false,reason:'Stablecoin; monitor peg and exposure rather than equity trading rules.'};
 if(assetClass==='crypto_futures'||/-(USDM|COINM)$/.test(symbol))return {signals:true,recommendations:false,fundamentals:false,reason:'Technical signals available; leveraged-position decisions require margin and side-aware analysis.'};
 const supported=['equity','crypto','mutual_fund','etf','index'].includes(assetClass);
 return {signals:supported,recommendations:supported,fundamentals:assetClass==='equity',reason:supported?'':'Asset class has no supported trading assessment.'};
}
export function missingRecommendationInputs(assetClass:string,features:{momentum_score:unknown;volatility_score:unknown;sentiment_score:unknown},scores:{quality_score:unknown;valuation_score:unknown}) {
 const factors:Record<string,unknown>={momentum:features.momentum_score,volatility:features.volatility_score,news_sentiment:features.sentiment_score};
 if(recommendationPolicy(assetClass).fundamentals)Object.assign(factors,{quality:scores.quality_score,valuation:scores.valuation_score});
 return Object.entries(factors).filter(([,v])=>v==null||!Number.isFinite(Number(v))).map(([name])=>name);
}
