import { parse } from "csv-parse/sync";
import { v5 as uuidv5 } from "uuid";
import { prisma } from "../prisma";
import { SYMBOL_TO_COINGECKO_ID } from "../lib/marketProviders/coingecko";
import { wrapJobExecution, skipIfDisabled } from "../lib/jobs/wrapJobExecution";

export type CatalogAsset = {symbol: string; name: string; assetClass: string; metadata: {exchange: string; region: string; catalog_source: string}};
export function parseListings(text: string, source: string): CatalogAsset[] {
  if (text.trimStart().startsWith('<')) throw new Error(`${source} returned HTML instead of listings`);
  const rows = parse(text, {columns: (headers: string[]) => headers.map(h => h.trim()), delimiter: source === 'nse' ? ',' : '|', trim: true, bom: true, skip_empty_lines: true, relax_column_count: true}) as Record<string, string>[];
  return rows.filter(r => (r.SYMBOL || r.Symbol || r['ACT Symbol']) && r['Test Issue'] !== 'Y').map(r => {
    const raw = r.SYMBOL || r.Symbol || r['ACT Symbol'];
    return {symbol: source === 'nse' ? `${raw}.NS` : raw.replaceAll('.', '-'), name: r['NAME OF COMPANY'] || r['Security Name'] || raw, assetClass: r.ETF === 'Y' ? 'etf' : 'equity', metadata: {exchange: source === 'nse' ? 'NSE' : source === 'nasdaq' ? 'NASDAQ' : ({N: 'NYSE', A: 'NYSE American', P: 'NYSE Arca', Z: 'Cboe', V: 'IEX'} as Record<string, string>)[r.Exchange] || r.Exchange, region: source === 'nse' ? 'India' : 'US', catalog_source: source}};
  }).filter(r => !r.symbol.startsWith('File Creation') && r.name && r.symbol.length <= 100);
}
export async function discoverAssetCatalog(logId: number): Promise<Record<string, unknown>> {
  const sources = [
    ['nasdaq', 'https://www.nasdaqtrader.com/dynamic/SymDir/nasdaqlisted.txt'],
    ['us_other', 'https://www.nasdaqtrader.com/dynamic/SymDir/otherlisted.txt'],
    ['nse', 'https://archives.nseindia.com/content/equities/EQUITY_L.csv'],
    ['coingecko', 'https://api.coingecko.com/api/v3/coins/list'],
  ];
  const result: Record<string, unknown> = {};
  for (const [source, url] of sources) {
    try {
      const response = await fetch(url, {signal: AbortSignal.timeout(30000)});
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const text = await response.text();
      let assets: CatalogAsset[];
      if (source === 'coingecko') {
        const coins: {id: string; symbol: string; name: string}[] = JSON.parse(text);
        if (!Array.isArray(coins)) throw new Error('Invalid coin catalog');
        const canonical = new Map(Object.entries(SYMBOL_TO_COINGECKO_ID).map(([symbol, id]) => [id, symbol]));
        assets = coins.filter(c => c.id && c.name).map(c => ({symbol: `${canonical.get(c.id) || c.id}-USD`, name: c.name, assetClass: 'crypto', metadata: {exchange: 'CoinGecko', region: 'Global', catalog_source: source}}));
      } else assets = parseListings(text, source);
      if (!assets.length) throw new Error('No listings returned');
      let inserted = 0;
      for (let i = 0; i < assets.length; i += 500) {
        const existing = await prisma.asset.findMany({where: {symbol: {in: assets.slice(i, i + 500).map(a => a.symbol)}}, select: {id: true, symbol: true, name: true, metadata: true}});
        const bySymbol = new Map(assets.slice(i, i + 500).map(a => [a.symbol, a]));
        for (const row of existing) {
          const identity = bySymbol.get(row.symbol)!;
          const previous = row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata) ? row.metadata : {};
          if (row.name === identity.name && previous.catalog_source === identity.metadata.catalog_source && previous.exchange === identity.metadata.exchange && previous.region === identity.metadata.region) continue;
          await prisma.asset.update({where: {id: row.id}, data: {name: identity.name, metadata: {...previous, ...identity.metadata}, updatedAt: new Date()}});
        }
        const now = new Date();
        const batch = assets.slice(i, i + 500).map(a => ({...a, id: uuidv5(a.symbol, uuidv5.DNS), createdAt: now, updatedAt: now, isTracked: false}));
        inserted += (await prisma.asset.createMany({data: batch, skipDuplicates: true})).count;
      }
      result[source] = {available: assets.length, inserted};
    } catch (e) { result[source] = {error: e instanceof Error ? e.message : String(e)}; }
    await prisma.jobLog.update({where: {id: logId}, data: {resultSummary: JSON.parse(JSON.stringify(result))}});
  }
  if (Object.values(result).some(v => !!(v as {error?: string}).error)) throw new Error('One or more public catalogs failed; successful catalogs were saved. See job details and retry.');
  return result;
}
export async function discoverAssetCatalogTask(logId: number | null = null): Promise<void> {
  if (await skipIfDisabled('discover_asset_catalog', logId)) return;
  const id = logId ?? (await prisma.jobLog.create({data: {jobName: 'discover_asset_catalog', status: 'RUNNING'}})).id;
  await wrapJobExecution('discover_asset_catalog', id, () => discoverAssetCatalog(id));
}
