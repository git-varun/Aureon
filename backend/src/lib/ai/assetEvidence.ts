import { resolveAssetIdentity } from "../market/assetIdentity";
import { prisma } from "../../prisma";
import { NotFoundError } from "../errors";
import { inferCurrency } from "../currency";
import { resolvePositionPrice } from "../prices";
import { getTechnicalsFromHistory } from "../market/assets";
import { getFundamentals } from "../marketProviders/fundamentals";

export async function buildAssetEvidence(symbolRaw: string, portfolioId: string | null = null) {
  const asset = await resolveAssetIdentity(symbolRaw);
  const symbol = asset.symbol;
  if (portfolioId && !await prisma.portfolio.findFirst({ where: { id: portfolioId, isArchived: false } })) {
    throw new NotFoundError("Active portfolio not found");
  }
  const [quote, fundamentals, history, positions, links, preferences] = await Promise.all([
    prisma.latestQuote.findUnique({ where: { symbol } }),
    getFundamentals(symbol),
    prisma.priceHistory.findMany({ where: { assetId: asset.id,timestamp:{lte:new Date()} }, orderBy: { timestamp: "desc" }, take: 900 }),
    prisma.position.findMany({ where: { assetId: asset.id, portfolio: { isArchived: false }, ...(portfolioId ? { portfolioId } : {}) }, include: { portfolio: true } }),
    prisma.news_assets.findMany({ where: { asset_id: asset.id }, include: { news: true }, orderBy: { news: { published_at: "desc" } }, take: 10 }),
    prisma.user_preferences.findFirst(),
  ]);
  let technicals: Awaited<ReturnType<typeof getTechnicalsFromHistory>> | null = null;
  try { technicals = await getTechnicalsFromHistory(symbol); } catch { /* Missing history is explicit below. */ }
  const currency = inferCurrency(asset.assetClass, symbol, asset.metadata);
  const quoteAge = quote ? Date.now() - quote.updatedAt.getTime() : Infinity;
  const imported = quote?.provider?.endsWith('_import') ?? false;
  const quoteState = imported ? 'unverified_import' : !quote || Number(quote.price) <= 0 ? "missing" : quoteAge > (asset.assetClass === "crypto" ? 3600000 : 4 * 86400000) ? "stale" : "available";
  const missing: string[] = [];
  if (quoteState !== "available") missing.push(`price:${quoteState}`);
  if (technicals?.rsi == null) missing.push("technical_indicators:insufficient_history");
  if (links.length === 0) missing.push("news:missing");
  const coverage = fundamentals.coverage as Record<string, { state: string }>;
  for (const [field, info] of Object.entries(coverage)) {
    if (info.state !== "available" && info.state !== "not_applicable") missing.push(`fundamentals.${field}:${info.state}`);
  }
  const dailyHistory = [...new Map([...history].reverse().filter(p=>Number.isFinite(Number(p.price)) && Number(p.price)>0).map(p => [p.timestamp.toISOString().slice(0, 10), p])).values()].slice(-90);
  return {
    schema_version: "asset-evidence-v1",
    asset: { id: asset.id, symbol, name: asset.name, asset_class: asset.assetClass, currency, metadata: asset.metadata },
    portfolio_id: portfolioId,
    price: { id: "price", value: quote ? Number(quote.price) : null, volume: quote?.volume == null ? null : Number(quote.volume), currency, source: quote?.provider ?? null, as_of: imported ? null : quote?.updatedAt.toISOString() ?? null, state: quoteState },
    fundamentals,
    technicals,
    history: dailyHistory.map(p => ({ date: p.timestamp.toISOString(), price: Number(p.price), volume: p.volume == null ? null : Number(p.volume), currency })),
    history_scope: { cadence: 'Latest stored observation per UTC calendar day; at most 90 days from the latest 900 stored rows', calendar_validation: 'Not exchange-calendar validated. Missing dates, weekend dates or equal prices alone do not establish corruption or a refresh bug.' },
    holdings: await Promise.all(positions.map(async pos => {
      const valuation = await resolvePositionPrice(pos);
      return { portfolio_id: pos.portfolioId, portfolio_name: pos.portfolio.name, wallet: pos.wallet, quantity: Number(pos.quantity), average_cost: pos.avgBuyPrice == null ? null : Number(pos.avgBuyPrice), currency: valuation.currency, price: valuation.price, price_source: valuation.price_source, price_as_of: valuation.quote_updated_at, leverage: pos.leverage == null ? null : Number(pos.leverage), margin_usd: pos.marginUsd == null ? null : Number(pos.marginUsd), unrealized_pnl: pos.unrealizedPnl == null ? null : Number(pos.unrealizedPnl) };
    })),
    news: links.map(({ news: n }) => ({ id: n.id, title: n.title, published_at: n.published_at?.toISOString() ?? null, source: n.source, url: n.url, sentiment: n.sentiment_score == null ? null : Number(n.sentiment_score) })),
    objectives: preferences ? { monthly_saving: preferences.monthly_saving == null ? null : Number(preferences.monthly_saving), target_profit_pct: preferences.target_profit_pct == null ? null : Number(preferences.target_profit_pct) } : null,
    missing_data: missing,
    evidence_refs: ["price", "fundamentals", "technicals", "history", "holdings", ...links.map(l => `news:${l.news.id}`)],
  };
}
export type AssetEvidence = Awaited<ReturnType<typeof buildAssetEvidence>>;

export async function buildPortfolioEvidence(portfolioId: string | null = null) {
  const portfolios = await prisma.portfolio.findMany({ where: { isArchived: false, ...(portfolioId ? { id: portfolioId } : {}) }, include: { positions: true } });
  if (portfolioId && portfolios.length === 0) throw new NotFoundError("Active portfolio not found");
  const symbols = [...new Set(portfolios.flatMap(p => p.positions.map(pos => pos.symbol)))];
  const collected = await Promise.all(symbols.map(async symbol => {
    try { return { evidence: await buildAssetEvidence(symbol, portfolioId), unavailable: null }; }
    catch (error) {
      if (!(error instanceof NotFoundError)) throw error;
      return { evidence: null, unavailable: { symbol, reason: error.message } };
    }
  }));
  return { schema_version: "portfolio-evidence-v1", unavailable_assets: collected.flatMap(item => item.unavailable ? [item.unavailable] : []), portfolios: portfolios.map(p => ({ id: p.id, name: p.name })), assets: collected.flatMap(item => item.evidence ? [item.evidence] : []) };
}
