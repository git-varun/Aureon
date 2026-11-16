import * as z from 'zod';
import { v4 as uuid } from 'uuid';
import { prisma } from '../../prisma';
import { executeCompletionJson } from '../ai/aiService';
import { ValidationError, ConflictError } from '../errors';
import { quotesQueue } from '../jobs/queues';
import { resolveQuoteProvider } from '../marketProviders/routing';
export const basketSchema = z.object({baskets: z.array(z.object({
  name: z.string().min(3).max(80), description: z.string().min(10).max(350),
  thesis: z.string().min(10).max(350), risk: z.string().min(10).max(250),
  constituents: z.array(z.object({symbol: z.string().max(40), weight: z.number().positive().max(1), reason: z.string().min(3).max(180)})).min(3).max(8),
})).min(3).max(5)});
export function validateBaskets(raw: unknown, allowed: Set<string>) {
  const output = basketSchema.parse(raw);
  const names = new Set<string>();
  for (const basket of output.baskets) {
    const name = basket.name.trim().toLowerCase();
    if (names.has(name)) throw new ValidationError('AI returned duplicate basket names');
    names.add(name);
    const symbols = new Set<string>();
    for (const c of basket.constituents) {
      if (!allowed.has(c.symbol) || symbols.has(c.symbol)) throw new ValidationError('AI returned an unknown or repeated asset');
      symbols.add(c.symbol);
    }
    const total = basket.constituents.reduce((sum, c) => sum + c.weight, 0);
    if (Math.abs(total - 1) > 0.01) throw new ValidationError('AI basket weights must sum to 100%');
    basket.constituents.forEach(c => { c.weight /= total; });
  }
  return output;
}
let generating = false;
export async function generateThematicBaskets(userId: string) {
  if (generating) throw new ConflictError('Basket generation is already running');
  generating = true;
  let logId: number | null = null;
  const started = Date.now();
  try {
    logId = (await prisma.jobLog.create({data: {jobName: 'generate_thematic_baskets', status: 'RUNNING'}})).id;
    // Public identities only: no holdings, quantities or cost basis.
    const groups = await Promise.all(['equity', 'etf', 'crypto'].map(assetClass => prisma.asset.findMany({where: {assetClass}, orderBy: [{isTracked: 'desc'}, {symbol: 'asc'}], take: 180, select: {symbol: true, name: true, metadata: true}})));
    const assets = groups.flat().filter(a => a.symbol.length <= 40);
    if (assets.length < 3) throw new ValidationError('Discover the asset catalog in Settings → Jobs before generating baskets');
    const context = {assets: assets.map(a => ({symbol: a.symbol, name: a.name, metadata: Object.fromEntries(Object.entries(a.metadata && typeof a.metadata === "object" && !Array.isArray(a.metadata) ? a.metadata : {}).filter(([key]) => ["sector", "industry", "exchange", "region", "catalog_source"].includes(key)))})), disclosure: 'Catalog identities only; no current prices, valuation or performance supplied. Research baskets, not trade instructions.'};
    const {parsed, generationId} = await executeCompletionJson(`Create 3 to 5 distinct thematic research baskets from this public asset catalog. Invent concise descriptive basket names and write description, thesis, principal risk, and 3 to 8 constituents with short reasons. Use ONLY supplied symbols. Positive fractional weights must sum to 1 per basket. Never invent current prices, returns, financial ratios or market facts. State uncertainty. Return JSON matching the supplied schema.\n${JSON.stringify(context)}`, 'thematic_baskets', userId, context, {asset_count: assets.length}, z.toJSONSchema(basketSchema, {target: 'draft-7'}));
    const {baskets} = validateBaskets(parsed, new Set(assets.map(a => a.symbol)));
    const generation = await prisma.ai_generations.findUnique({where: {id: generationId}});
    const now = new Date(), date = now.toISOString().slice(0, 10);
    const ids = await prisma.$transaction(async tx => {
      const ids: string[] = [];
      for (const basket of baskets) {
        const id = `ai-${uuid().slice(0, 32)}`;
        ids.push(id);
        await tx.market_themes.create({data: {id: uuid(), theme_id: id, name: basket.name, desc: basket.description, symbols: basket.constituents.map(c => c.symbol), ret1m: 0, owner_id: userId, forked_from: 'ai-generated', inception_date: date, is_public: false, created_at: now, updated_at: now}});
        await tx.theme_weights.createMany({data: basket.constituents.map(c => ({id: uuid(), theme_id: id, symbol: c.symbol, weight: c.weight, effective_date: date, created_at: now}))});
        await tx.ai_briefings.create({data: {id: uuid(), briefing_type: 'thematic_basket', symbol: null, model_used: generation?.model || 'unknown', content: {...basket, theme_id: id, generation_id: generationId, disclosure: context.disclosure}, created_at: now, updated_at: now}});
      }
      await tx.asset.updateMany({where: {symbol: {in: [...new Set(baskets.flatMap(b => b.constituents.map(c => c.symbol)))]}}, data: {isTracked: true}});
      return ids;
    });
    const selected = [...new Set(baskets.flatMap(b => b.constituents.map(c => c.symbol)))];
    let warning: string | null = null;
    try {
      await quotesQueue.addBulk(selected.map(symbol => ({name: 'ingestQuote', data: {symbol, providerName: resolveQuoteProvider(symbol, symbol.endsWith('-USD') ? 'crypto' : 'equity')}})));
    } catch { warning = 'Baskets saved, but price refresh could not be queued. Use Refresh market data after the worker connection is restored.'; }
    await prisma.jobLog.update({where: {id: logId}, data: {status: 'SUCCESS', endedAt: new Date(), durationMs: Date.now() - started, resultSummary: {theme_ids: ids, generation_id: generationId, tracked_assets: selected.length, warning}}});
    return {theme_ids: ids, generation_id: generationId, tracked_assets: selected.length, warning};
  } catch (e) {
    if (logId) await prisma.jobLog.update({where: {id: logId}, data: {status: 'FAILED', endedAt: new Date(), errorMessage: e instanceof Error ? e.message : String(e)}});
    throw e;
  } finally { generating = false; }
}
