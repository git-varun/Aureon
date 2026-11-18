import { prisma } from '../../prisma';

const DAY = 86400000;
export function isImmutableRecommendationVersion(version: string | null): boolean {
  return version === 'v2.1.0' || version === 'v2.2.0';
}
export interface DatedPrice { timestamp: Date; price: unknown }
/** Historical evaluation never substitutes today's quote or a future observation. */
export function priceAsOf(rows: DatedPrice[], cutoff: Date): number | null {
  const row = rows.filter(p => p.timestamp <= cutoff && cutoff.getTime() - p.timestamp.getTime() <= 7 * DAY && Number.isFinite(Number(p.price)) && Number(p.price) > 0).at(-1);
  return row ? Number(row.price) : null;
}
export function evaluateWindow(rows: DatedPrice[], start: Date, days: number, action: string, now: Date) {
  if (start.getTime() + days * DAY > now.getTime()) return {status: 'pending', asset_return: null, directional_return: null};
  const base = priceAsOf(rows, start), end = priceAsOf(rows, new Date(start.getTime() + days * DAY));
  if (base == null || end == null) return {status: 'missing_prices', asset_return: null, directional_return: null};
  const change = end / base - 1;
  return {status: 'evaluated', asset_return: change, directional_return: action === 'BUY' ? change : ['REDUCE', 'AVOID'].includes(action) ? -change : null};
}
export async function getDecisionMetrics() {
  const recs = await prisma.recommendations.findMany({orderBy: {created_at: 'desc'}, take: 500});
  const ids = [...new Set(recs.map(r => r.asset_id))];
  const [assets, prices] = await Promise.all([
    prisma.asset.findMany({where: {id: {in: ids}}}),
    prisma.priceHistory.findMany({where: {assetId: {in: ids}}, orderBy: {timestamp: 'asc'}}),
  ]);
  const now = new Date();
  const rows = recs.map(r => {
    const series = prices.filter(p => p.assetId === r.asset_id);
    // v2.0 rows were mutable: their current action is not a trustworthy past prediction.
    const immutable = isImmutableRecommendationVersion(r.version);
    return {id: r.id, symbol: assets.find(a => a.id === r.asset_id)?.symbol ?? r.asset_id, action: r.recommendation_state, status: r.status, created_at: r.created_at?.toISOString(), eligible: immutable, windows: Object.fromEntries([30,90,180].map(d => [String(d), immutable && r.created_at ? evaluateWindow(series, r.created_at, d, r.recommendation_state, now) : {status: 'legacy_record', asset_return: null, directional_return: null}]))};
  });
  const accuracy = [30,90,180].map(days => {
    const evaluated = rows.map(r => r.windows[String(days)]).filter(w => w.directional_return != null);
    return {days, samples: evaluated.length, wins: evaluated.filter(w => w.directional_return! > 0).length, hit_rate: evaluated.length ? evaluated.filter(w => w.directional_return! > 0).length / evaluated.length : null, pending: rows.filter(r => r.windows[String(days)].status === 'pending').length, missing_prices: rows.filter(r => r.windows[String(days)].status === 'missing_prices').length};
  });
  return {scope: 'All portfolios · rule-engine recommendations', evaluated_at: now.toISOString(), methodology: 'Hypothetical directional price change after 30/90/180 calendar days, using positive stored prices on/before each cutoff (maximum age 7 days). BUY benefits from rises; REDUCE/AVOID from falls; HOLD excluded. Flat returns count as non-wins. Legacy mutable decisions excluded. Not executed P&L or AI accuracy.', legacy_excluded: rows.filter(r => !r.eligible).length, accuracy, rows};
}
