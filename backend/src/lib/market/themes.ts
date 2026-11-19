import {datedReturnCorrelation} from "./correlation";
import {inferExchangeRegion} from "../currency";
import { v4 as uuidv4 } from "uuid";
import { prisma } from "../../prisma";
import { getTechnicalsFromHistory } from "./assets";
import { getFundamentals } from "../marketProviders/fundamentals";
import { NotFoundError, ValidationError } from "../errors";
import { SYSTEM_THEMES, type SystemTheme } from "./constants";
import { pyRound } from "./round";
import { classify } from "./classify";

function basketRegion(symbols:string[]){const regions=[...new Set(symbols.map(s=>inferExchangeRegion(s).region))];return regions.length===1?regions[0]:"GLOBAL";}
export interface CustomTheme {
  id: string;
  name: string;
  desc: string;
  symbols: string[];
  weights: Record<string, number>;
  inception_date: string | null;
  ret1m: number | null;
  count: number;
  owner_id: string;
  forked_from: string | null;
}

/** Port of the custom-themes half of app/api/dependencies.py
 * serialize_user_profile — the user-preferences half isn't needed by any
 * market endpoint, so only this part is ported here. */
export async function getCustomThemesForUser(userId: string): Promise<Record<string, CustomTheme>> {
  const themes = await prisma.market_themes.findMany({ where: { owner_id: userId } });
  const result: Record<string, CustomTheme> = {};
  for (const t of themes) {
    const weightRows = await prisma.theme_weights.findMany({ where: { theme_id: t.theme_id } });
    const weights: Record<string, number> = {};
    for (const w of weightRows) weights[w.symbol] = Number(w.weight);

    const symbols = Array.isArray(t.symbols) ? (t.symbols as unknown[]).map(String) : [];
    result[t.theme_id] = {
      id: t.theme_id,
      name: t.name,
      desc: t.forked_from === "ai-generated" ? t.desc.split("\nThesis:")[0] : t.desc,
      symbols,
      weights,
      inception_date: t.inception_date,
      ret1m: null, // Historical returns are computed by the dated NAV endpoint.
      count: symbols.length,
      owner_id: userId,
      forked_from: t.forked_from,
    };
  }
  return result;
}

type ResolvedTheme = SystemTheme | CustomTheme;

function resolveTheme(themeId: string, customThemes: Record<string, CustomTheme>): ResolvedTheme | null {
  if (themeId in SYSTEM_THEMES) return SYSTEM_THEMES[themeId];
  return customThemes[themeId] ?? null;
}

async function getQuoteAndAsset(symbol: string) {
  const quote = await prisma.latestQuote.findUnique({ where: { symbol } });
  const asset = await prisma.asset.findUnique({ where: { symbol } });
  return { quote, asset };
}

export interface ThemeNavResult {
  theme_id: string;
  span_days: number;
  nav: number[];
  base: number;
  data_points: number;
  dates: string[];
  coverage_weight: number;
  methodology: string;
}

/** Port of MarketService.get_theme_nav. */
export async function getThemeNav(
  themeId: string,
  days: number,
  customThemes: Record<string, CustomTheme>,
): Promise<ThemeNavResult> {
  const theme = resolveTheme(themeId, customThemes);
  if (!theme) throw new NotFoundError("Theme not found");

  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const weights = theme.weights ?? {};
  const perSymbolSeries: Record<string, Record<string, number>> = {};

  for (const sym of theme.symbols) {
    const asset = await prisma.asset.findUnique({ where: { symbol: sym } });
    if (!asset) continue;
    const rows = await prisma.priceHistory.findMany({
      where: { assetId: asset.id, timestamp: { gte: cutoff } },
      orderBy: { timestamp: "asc" },
    });
    if (rows.length === 0) continue;
    const byDate: Record<string, number> = {};
    for (const r of rows) if (Number(r.price) > 0) byDate[r.timestamp.toISOString().slice(0, 10)] = Number(r.price);
    if (!Object.keys(byDate).length) continue;
    perSymbolSeries[sym] = byDate;
  }

  if (Object.keys(perSymbolSeries).length === 0) {
    throw new NotFoundError("No price history available for this theme's constituents yet");
  }

  const availableWeightTotal =
    Object.keys(perSymbolSeries).reduce((sum, sym) => sum + (weights[sym] ?? 0.0), 0) || 1.0;
  const normWeights: Record<string, number> = {};
  for (const sym of Object.keys(perSymbolSeries)) normWeights[sym] = (weights[sym] ?? 0.0) / availableWeightTotal;

  const dateAxisSet = new Set<string>();
  for (const series of Object.values(perSymbolSeries)) for (const d of Object.keys(series)) dateAxisSet.add(d);
  const firstCommonDate = Object.values(perSymbolSeries).map(series => Object.keys(series).sort()[0]).sort().at(-1)!;
  const dateAxis = [...dateAxisSet].filter(date => date >= firstCommonDate).sort();

  // Back-fill each symbol flat before its first real sample, forward-fill
  // gaps after — keeps every symbol's weight contributing across the whole
  // axis so a constituent that was only just seeded doesn't cause an
  // artificial jump when its weight silently switches from absent to
  // present partway through the series.
  const filledSeries: Record<string, Record<string, number>> = {};
  for (const [sym, series] of Object.entries(perSymbolSeries)) {
    const firstKey = Object.keys(series).sort()[0];
    let last = series[firstKey];
    const filled: Record<string, number> = {};
    for (const date of dateAxis) {
      if (date in series) last = series[date];
      filled[date] = last;
    }
    filledSeries[sym] = filled;
  }

  const basePrice: Record<string, number> = {};
  for (const [sym, series] of Object.entries(filledSeries)) basePrice[sym] = series[dateAxis[0]];

  const nav: number[] = [];
  for (const date of dateAxis) {
    let composite = 0;
    for (const sym of Object.keys(filledSeries)) {
      composite += normWeights[sym] * (filledSeries[sym][date] / basePrice[sym]);
    }
    nav.push(pyRound(composite * 100, 4));
  }

  const spanDays = Math.round(
    (Date.parse(dateAxis[dateAxis.length - 1]) - Date.parse(dateAxis[0])) / (24 * 60 * 60 * 1000),
  );

  return { theme_id: themeId, span_days: spanDays, nav, base: 100, data_points: nav.length, dates: dateAxis, coverage_weight: availableWeightTotal, methodology: "Buy-and-hold local-currency price returns; available constituents renormalized, common observation start, gaps carried forward. Excludes FX, dividends and fees." };
}

/** Port of MarketService._compute_ret1m. Real 1-month time-weighted return
 * from getThemeNav's price-history composite. None (not 0.0) when
 * constituents have no price history yet, or the series doesn't span most
 * of the 30-day window (24+ days). */
async function computeRet1m(themeId: string, customThemes: Record<string, CustomTheme>): Promise<number | null> {
  let navResult: ThemeNavResult;
  try {
    navResult = await getThemeNav(themeId, 30, customThemes);
  } catch (e) {
    if (e instanceof NotFoundError) return null;
    throw e;
  }
  const nav = navResult.nav ?? [];
  if (nav.length < 2 || (navResult.span_days ?? 0) < 24) return null;
  const base = navResult.base ?? 100;
  return pyRound(nav[nav.length - 1] / base - 1, 4);
}

export interface ThemeListEntry {
  id: string;
  name: string;
  desc: string;
  ret1m: number | null;
  count: number;
  inception_date: string | null;
  owner_id: string | null;
  forked_from?: string | null;
  region?: string;
}

/** Port of MarketService.list_themes. */
export async function listThemes(
  customThemes: Record<string, CustomTheme>,
  userId: string,
): Promise<{ system: ThemeListEntry[]; mine: ThemeListEntry[] }> {
  const mine: ThemeListEntry[] = [];
  for (const row of Object.values(customThemes)) {
    mine.push({
      id: row.id,
      name: row.name,
      desc: row.desc,
      ret1m: await computeRet1m(row.id, customThemes),
      count: row.symbols.length,
      inception_date: row.inception_date,
      owner_id: userId,
      forked_from: row.forked_from,
      region: basketRegion(row.symbols),
    });
  }

  const system: ThemeListEntry[] = [];
  for (const row of Object.values(SYSTEM_THEMES)) {
    system.push({
      id: row.id,
      name: row.name,
      desc: row.desc,
      ret1m: await computeRet1m(row.id, customThemes),
      count: row.count,
      inception_date: row.inception_date,
      owner_id: null,
      region: basketRegion(row.symbols),
    });
  }

  return { system, mine };
}

export interface ThemeConstituent {
  sym: string;
  name: string;
  price: number | null;
  rsi: number | null;
  sector: string | null;
  class: string;
  weight: number;
  ret1m: number | null;
  signal: string | null;
}

function isPlainObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Port of MarketService.get_theme_detail. Preserves Python's fabricated
 * fallback constants (price=100.0, rsi=50.0) verbatim when real data is
 * missing — an existing no-fake-data violation inherited from the Python
 * source, not introduced here; changing it would diverge from the live
 * Python response this port must match. */
export async function getThemeDetail(
  themeId: string,
  customThemes: Record<string, CustomTheme>,
): Promise<Record<string, unknown>> {
  const theme = resolveTheme(themeId, customThemes);
  if (!theme) throw new NotFoundError("Theme not found");

  const constituents: ThemeConstituent[] = [];
  for (const sym of theme.symbols) {
    const { quote, asset } = await getQuoteAndAsset(sym);
    const price = quote && quote.price !== null ? Number(quote.price) : null;
    const name = asset ? asset.name : sym;
    // Port of Python's `metadata.get("sector") if isinstance(metadata, dict)
    // else "General"` — deliberately NOT the same "General" default used by
    // search()/get_universe() below: here, a dict with no "sector" key
    // yields null, and "General" only applies when metadata itself isn't a
    // dict (asset.metadata_payload column is SQL NULL).
    const metadata: unknown = asset ? asset.metadata : {};
    const sector: string | null = isPlainObjectRecord(metadata)
      ? ((metadata.sector as string | undefined) ?? null)
      : "General";

    const snap = quote?.assetId ? await prisma.assetSnapshot.findUnique({ where: { assetId: quote.assetId } }) : null;
    const rsi = snap && snap.rsi !== null ? Number(snap.rsi) : null;

    const history = asset ? await prisma.priceHistory.findMany({where: {assetId: asset.id, timestamp: {gte: new Date(Date.now() - 30 * 86400000)}}, orderBy: {timestamp: "asc"}}) : [];
    const span = history.length > 1 ? (history.at(-1)!.timestamp.getTime() - history[0].timestamp.getTime()) / 86400000 : 0;
    constituents.push({
      sym,
      ret1m: span >= 24 && Number(history[0].price) > 0 ? Number(history.at(-1)!.price) / Number(history[0].price) - 1 : null,
      signal: rsi == null ? null : rsi >= 70 ? "Overbought" : rsi <= 30 ? "Oversold" : "Neutral",
      weight: theme.weights[sym] ?? 0,
      name,
      price,
      rsi,
      sector,
      class: classify(asset ? asset.assetClass : "equity", sym),
    });
  }

  const fundRows = await Promise.all(constituents.map(async c => {
    try { return {weight: c.weight, data: await getFundamentals(c.sym)}; }
    catch (e) { if (e instanceof NotFoundError) return {weight: c.weight, data: {} as Record<string, unknown>}; throw e; }
  }));
  const fundamentals: Record<string, unknown> = {};
  const coverage: Record<string, number> = {};
  for (const [key, source] of Object.entries({pe: 'pe_ratio', pb: 'pb_ratio', roe: 'roe', div_yield: 'dividend_yield', debt_equity: 'de_ratio', beta: 'beta'})) {
    const rows = fundRows.filter(r => typeof r.data[source] === 'number' && Number.isFinite(r.data[source]));
    const weight = rows.reduce((n, r) => n + r.weight, 0);
    coverage[key] = weight;
    fundamentals[key] = weight > 0 ? pyRound(rows.reduce((n, r) => n + Number(r.data[source]) * r.weight, 0) / weight, 4) : null;
  }
  fundamentals.coverage = coverage;
  fundamentals.methodology = 'Weighted arithmetic average of available constituent observations; missing constituents excluded and remaining weights renormalized. P/E is an average constituent multiple, not an aggregate earnings yield.';
  fundamentals.observations = fundRows.map((r, i) => ({symbol: constituents[i].sym, source: r.data.provider, as_of: r.data.updated_at, coverage: r.data.coverage}));
  const related = [...Object.values(SYSTEM_THEMES), ...Object.values(customThemes)].filter(t => t.id !== theme.id).map(t => ({id: t.id, name: t.name, shared_symbols: t.symbols.filter(sym => theme.symbols.includes(sym))})).filter(t => t.shared_symbols.length).sort((a,b) => b.shared_symbols.length - a.shared_symbols.length);
  return {
    fundamentals, related, editable: Object.prototype.hasOwnProperty.call(customThemes,themeId),
    refresh_task_id:(await prisma.jobLog.findFirst({where:{jobName:'refresh_theme_assets',status:{in:['PENDING','RUNNING']},resultSummary:{path:['theme_id'],equals:theme.id},startedAt:{gte:new Date(Date.now()-7200000)}},orderBy:{startedAt:'desc'}}))?.taskId ?? null,
    id: theme.id,
    name: theme.name,
    desc: theme.desc,
    symbols: theme.symbols,
    weights: theme.weights,
    inception_date: theme.inception_date,
    ret1m: await computeRet1m(themeId, customThemes),
    constituents,
    ai_details: await prisma.ai_briefings.findFirst({where: {briefing_type: "thematic_basket", content: {path: ["theme_id"], equals: themeId}}, orderBy: {created_at: "desc"}}),
  };
}

export async function getThemeSignals(themeId: string, customThemes: Record<string, CustomTheme>) {
  const theme = resolveTheme(themeId, customThemes);
  if (!theme) throw new NotFoundError("Theme not found");
  const observations = await Promise.all(theme.symbols.map(async symbol => {
    try { return {...await getTechnicalsFromHistory(symbol), symbol, weight: theme.weights[symbol] ?? 0, error: null}; }
    catch (e) {
      if (!(e instanceof NotFoundError) && !(e instanceof ValidationError)) throw e;
      return {symbol, weight: theme.weights[symbol] ?? 0, rsi: null, macd: null, macd_signal: null, volatility: null, as_of: null, sample_size: 0, error: e.message};
    }
  }));
  const available = observations.filter(o => o.rsi != null);
  const coverage = available.reduce((n,o) => n + o.weight, 0);
  const rsi = coverage ? available.reduce((n,o) => n + Number(o.rsi) * o.weight, 0) / coverage : null;
  const signals = available.map(o => ({kind: 'technical', sev: Number(o.rsi) >= 70 || Number(o.rsi) <= 30 ? 'high' : 'low', sym: o.symbol, text: `Daily RSI(14) ${Number(o.rsi).toFixed(1)} · ${Number(o.rsi) >= 70 ? 'overbought' : Number(o.rsi) <= 30 ? 'oversold' : 'neutral range'} · ${o.sample_size} observations · ${o.as_of}`}));
  return {rsi, macd: null, adx: null, conf: null, trend: rsi == null ? 'Unavailable' : rsi > 55 ? 'Bullish momentum' : rsi < 45 ? 'Bearish momentum' : 'Neutral', signals, summary: null, observations, coverage_weight: coverage, methodology: 'Weighted RSI over available daily histories. MACD is shown per constituent because its price units differ; ADX requires unavailable high/low bars.'};
}

/** Port of MarketService.fork_theme. Returns the new theme_id — the route
 * re-fetches getCustomThemesForUser and serializes the fresh row, matching
 * Python's `serialize_user_profile(...)["custom_themes"][new_theme.theme_id]`. */
export async function forkTheme(
  themeId: string,
  newName: string,
  userId: string,
  customThemes: Record<string, CustomTheme>,
): Promise<string> {
  const theme = resolveTheme(themeId, customThemes);
  if (!theme) throw new NotFoundError("Theme not found");

  const newId = `fork-${uuidv4().replace(/-/g, "").slice(0, 8)}`;
  const ret1m = (await computeRet1m(themeId, customThemes)) ?? 0.0;
  const inceptionDate = new Date().toISOString().slice(0, 10);
  const now = new Date();

  await prisma.market_themes.create({
    data: {
      id: uuidv4(),
      theme_id: newId,
      name: newName,
      desc: `Forked from ${theme.name}`,
      symbols: [...theme.symbols],
      ret1m,
      owner_id: userId,
      forked_from: themeId,
      inception_date: inceptionDate,
      is_public: false,
      created_at: now,
      updated_at: now,
    },
  });

  for (const [sym, wt] of Object.entries(theme.weights)) {
    await prisma.theme_weights.create({
      data: {
        id: uuidv4(),
        theme_id: newId,
        symbol: sym,
        weight: wt,
        effective_date: inceptionDate,
        created_at: now,
      },
    });
  }

  return newId;
}

/** Port of MarketService.update_theme. Throws NotFoundError ("Not authorized
 * or theme not found") when the theme doesn't exist or isn't owned by
 * userId — the API route (not this function) maps that to 403, matching
 * Python's explicit HTTPException(403) in this one case. */
export async function updateTheme(
  themeId: string,
  name: string | null | undefined,
  weights: Record<string, number> | null | undefined,
  userId: string,
  description?: string,
): Promise<void> {
  const theme = await prisma.market_themes.findFirst({ where: { theme_id: themeId, owner_id: userId } });
  if (!theme) throw new NotFoundError("Not authorized or theme not found");

  const updateData: Record<string, unknown> = {};
  if (name != null) updateData.name = name;
  if (description != null) updateData.desc = description;
  if (weights != null) updateData.symbols = Object.keys(weights);

  if (Object.keys(updateData).length > 0) {
    await prisma.market_themes.update({ where: { id: theme.id }, data: updateData });
  }

  if (weights != null) {
    await prisma.theme_weights.deleteMany({ where: { theme_id: themeId } });
    const effectiveDate = theme.inception_date ?? new Date().toISOString().slice(0, 10);
    const now = new Date();
    for (const [sym, wt] of Object.entries(weights)) {
      await prisma.theme_weights.create({
        data: { id: uuidv4(), theme_id: themeId, symbol: sym, weight: wt, effective_date: effectiveDate, created_at: now },
      });
    }
  }
}

/** Port of MarketService.delete_theme. Same 403-via-NotFoundError contract
 * as updateTheme. */
export async function deleteTheme(themeId: string, userId: string): Promise<void> {
  const theme = await prisma.market_themes.findFirst({ where: { theme_id: themeId, owner_id: userId } });
  if (!theme) throw new NotFoundError("Not authorized or theme not found");

  await prisma.theme_weights.deleteMany({ where: { theme_id: themeId } });
  await prisma.market_themes.delete({ where: { id: theme.id } });
}

/** Port of MarketService.get_themes_for_symbol. */
export async function getThemesForSymbol(symbolRaw: string, customThemes: Record<string, CustomTheme>) {
  const symbol = symbolRaw.toUpperCase().trim();
  const matched=[...Object.values(SYSTEM_THEMES),...Object.values(customThemes)].filter(t=>t.symbols.includes(symbol));
  if(!matched.length)return [];
  const asset=await prisma.asset.findUnique({where:{symbol}});
  const history=asset?await prisma.priceHistory.findMany({where:{assetId:asset.id,timestamp:{gte:new Date(Date.now()-90*86400000)}},orderBy:{timestamp:'asc'}}):[];
  const prices=Object.fromEntries(history.map(h=>[h.timestamp.toISOString().slice(0,10),Number(h.price)]));
  return Promise.all(matched.map(async t=>{
    let stats:{correlation:number|null;samples:number}={correlation:null,samples:0};
    try{const nav=await getThemeNav(t.id,90,customThemes);stats=datedReturnCorrelation(prices,Object.fromEntries(nav.dates.map((date,i)=>[date,nav.nav[i]])));}
    catch(e){if(!(e instanceof NotFoundError))throw e;}
    return {id:t.id,name:t.name,desc:t.desc,weight:t.weights[symbol]??null,relationship:'constituent',ret1m:null,...stats,correlation_method:'90-day Pearson correlation of matched daily local-currency returns; basket includes this constituent. Minimum 20 return pairs; excludes FX, fees and dividends.'};
  }));
}

export { resolveTheme, computeRet1m };
