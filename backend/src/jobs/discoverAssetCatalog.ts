import {ensureRegionalCatalog} from "../lib/market/regionalCatalog";
import {invalidatePortfolioCaches} from "../lib/portfolioCache";
import {getAllNavRecords, type AmfiNavRecord} from "../lib/marketProviders/amfi";
import { getSchemeList, type MfapiSchemeListEntry } from "../lib/marketProviders/mfapi";
import { parse } from "csv-parse/sync";
import { v5 as uuidv5 } from "uuid";
import { prisma } from "../prisma";
import { SYMBOL_TO_COINGECKO_ID } from "../lib/marketProviders/coingecko";
import { wrapJobExecution, skipIfDisabled } from "../lib/jobs/wrapJobExecution";

export type CatalogAsset = {symbol: string; name: string; assetClass: string; metadata: {exchange: string; region: string; catalog_source: string; isin?: string; scheme_code?: number; scheme_name?: string; isin_option?: string;plan?:string|null;option?:string|null}};
export function parseListings(text: string, source: string): CatalogAsset[] {
  if (text.trimStart().startsWith('<')) throw new Error(`${source} returned HTML instead of listings`);
  const rows = parse(text, {columns: (headers: string[]) => headers.map(h => h.trim()), delimiter: source === 'nse' ? ',' : '|', trim: true, bom: true, skip_empty_lines: true, relax_column_count: true}) as Record<string, string>[];
  return rows.filter(r => (r.SYMBOL || r.Symbol || r['ACT Symbol']) && r['Test Issue'] !== 'Y').map(r => {
    const raw = r.SYMBOL || r.Symbol || r['ACT Symbol'];
    return {symbol: source === 'nse' ? `${raw}.NS` : raw.replaceAll('.', '-'), name: r['NAME OF COMPANY'] || r['Security Name'] || raw, assetClass: r.ETF === 'Y' ? 'etf' : 'equity', metadata: {exchange: source === 'nse' ? 'NSE' : source === 'nasdaq' ? 'NASDAQ' : ({N: 'NYSE', A: 'NYSE American', P: 'NYSE Arca', Z: 'Cboe', V: 'IEX'} as Record<string, string>)[r.Exchange] || r.Exchange, region: source === 'nse' ? 'India' : 'US', catalog_source: source}};
  }).filter(r => !r.symbol.startsWith('File Creation') && r.name && r.symbol.length <= 100);
}
/** An ISIN is the identity; names retain the provider's plan/option wording.
 * Schemes without a usable ISIN remain unresolved instead of inventing tickers. */
export function mutualFundCatalog(schemes: MfapiSchemeListEntry[]): CatalogAsset[] {
  const assets = new Map<string, CatalogAsset>();
  for (const scheme of schemes) {
    for (const [isin, option] of [[scheme.isinGrowth, "growth_or_payout"], [scheme.isinDivReinvestment, "reinvestment"]] as const) {
      if (!isin || !/^[A-Z]{2}[A-Z0-9]{9}[0-9]$/.test(isin)) continue;
      const symbol = `${isin}_MF`;
      if (assets.has(symbol)) continue;
      assets.set(symbol, { symbol, name: scheme.schemeName, assetClass: "mutual_fund", metadata: {
        exchange: "AMFI", region: "India", catalog_source: "mfapi", isin,
        scheme_code: scheme.schemeCode, scheme_name: scheme.schemeName, isin_option: option,
      } });
    }
  }
  return [...assets.values()];
}

export async function discoverAssetCatalog(logId: number): Promise<Record<string, unknown>> {
  const sources = [
    ['nasdaq', 'https://www.nasdaqtrader.com/dynamic/SymDir/nasdaqlisted.txt'],
    ['us_other', 'https://www.nasdaqtrader.com/dynamic/SymDir/otherlisted.txt'],
    ['nse', 'https://archives.nseindia.com/content/equities/EQUITY_L.csv'],
    ['coingecko', 'https://api.coingecko.com/api/v3/coins/list'],
    ['amfi', ''],
  ];
  const result: Record<string, unknown> = {regional_curated: await ensureRegionalCatalog()};
  for (const [source, url] of sources) {
    try {
      let assets: CatalogAsset[];
      const fundNavs=new Map<string,AmfiNavRecord>();
      if(source === "amfi"){
        try{
          const records=await getAllNavRecords();
          assets=[...records].map(([isin,record])=>{const symbol=`${isin}_MF`;fundNavs.set(symbol,record);return {symbol,name:[record.schemeName,...[record.plan,record.option,isin===record.isinReinvestment?"Reinvestment":null].filter((v):v is string=>!!v&&!record.schemeName.toLowerCase().includes(v.toLowerCase()))].join(" · "),assetClass:"mutual_fund",metadata:{exchange:"AMFI",region:"India",catalog_source:"amfi",isin,scheme_code:record.schemeCode,scheme_name:record.schemeName,plan:record.plan,option:record.option}};});
        }catch{assets=mutualFundCatalog(await getSchemeList());}
      }
      else {
      const response = await fetch(url, {signal: AbortSignal.timeout(30000)});
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const text = await response.text();
      if (source === 'coingecko') {
        const coins: {id: string; symbol: string; name: string}[] = JSON.parse(text);
        if (!Array.isArray(coins)) throw new Error('Invalid coin catalog');
        const canonical = new Map(Object.entries(SYMBOL_TO_COINGECKO_ID).map(([symbol, id]) => [id, symbol]));
        assets = coins.filter(c => c.id && c.name).map(c => ({symbol: `${canonical.get(c.id) || c.id}-USD`, name: c.name, assetClass: 'crypto', metadata: {exchange: 'CoinGecko', region: 'Global', catalog_source: source}}));
      } else assets = parseListings(text, source);
      }
      if (!assets.length) throw new Error('No listings returned');
      let inserted = 0;
      for (let i = 0; i < assets.length; i += 500) {
        const existing = await prisma.asset.findMany({where: {symbol: {in: assets.slice(i, i + 500).map(a => a.symbol)}}, select: {id: true, symbol: true, name: true, metadata: true}});
        const identities=JSON.stringify(assets.slice(i,i+500).map(a=>({symbol:a.symbol,name:a.name,metadata:a.metadata})));
        await prisma.$executeRaw`UPDATE market.assets a SET name=s.name,metadata=(CASE WHEN jsonb_typeof(a.metadata)='object' THEN a.metadata ELSE '{}'::jsonb END)||s.metadata,updated_at=NOW() FROM jsonb_to_recordset(${identities}::jsonb) AS s(symbol text,name text,metadata jsonb) WHERE a.symbol=s.symbol AND (a.name IS DISTINCT FROM s.name OR NOT (COALESCE(a.metadata,'{}'::jsonb) @> s.metadata))`;
        const now = new Date();
        const batch = assets.slice(i, i + 500).map(a => ({...a, id: uuidv5(a.symbol, uuidv5.DNS), createdAt: now, updatedAt: now, isTracked: false}));
        inserted += (await prisma.asset.createMany({data: batch, skipDuplicates: true})).count;
        if(fundNavs.size){
          const oldIds=new Map(existing.map(a=>[a.symbol,a.id]));
          const observations=batch.map(a=>{const r=fundNavs.get(a.symbol)!;return {symbol:a.symbol,asset_id:oldIds.get(a.symbol)||a.id,price:r.nav,ts:r.date.toISOString(),history_id:uuidv5(`${a.symbol}-${r.date.toISOString().slice(0,10)}`,uuidv5.DNS)};});
          const json=JSON.stringify(observations);
          await prisma.$executeRaw`INSERT INTO market.latest_quotes (symbol,asset_id,price,volume,provider,created_at,updated_at) SELECT symbol,asset_id,price,NULL,'amfi',ts,ts FROM jsonb_to_recordset(${json}::jsonb) AS x(symbol text,asset_id uuid,price numeric,ts timestamp,history_id uuid) ON CONFLICT(symbol) DO UPDATE SET price=excluded.price,asset_id=excluded.asset_id,provider='amfi',updated_at=excluded.updated_at WHERE market.latest_quotes.updated_at <= excluded.updated_at`;
          await prisma.$executeRaw`INSERT INTO market.price_history (id,asset_id,symbol,price,volume,timestamp) SELECT history_id,asset_id,symbol,price,NULL,ts FROM jsonb_to_recordset(${json}::jsonb) AS x(symbol text,asset_id uuid,price numeric,ts timestamp,history_id uuid) ON CONFLICT(id) DO UPDATE SET price=excluded.price,timestamp=excluded.timestamp`;
        }
      }
      result[source] = {available: assets.length, inserted, ...(fundNavs.size ? {nav_observations:fundNavs.size,source:"amfi"} : {})};
    } catch (e) { result[source] = {error: e instanceof Error ? e.message : String(e)}; }
    await prisma.jobLog.update({where: {id: logId}, data: {resultSummary: JSON.parse(JSON.stringify(result))}});
  }
  const portfolios = await prisma.position.findMany({select:{portfolioId:true},distinct:["portfolioId"]});
  await Promise.all(portfolios.map(p=>invalidatePortfolioCaches(p.portfolioId)));
  if (Object.values(result).some(v => !!(v as {error?: string}).error)) throw new Error('One or more public catalogs failed; successful catalogs were saved. See job details and retry.');
  return result;
}
export async function discoverAssetCatalogTask(logId: number | null = null): Promise<void> {
  if (await skipIfDisabled('discover_asset_catalog', logId)) return;
  const id = logId ?? (await prisma.jobLog.create({data: {jobName: 'discover_asset_catalog', status: 'RUNNING'}})).id;
  await wrapJobExecution('discover_asset_catalog', id, () => discoverAssetCatalog(id));
}
