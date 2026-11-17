import { prisma } from "../../prisma";
import { pyRound } from "../market/round";

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sectorOf(metadata: unknown): string | null {
  if (!isPlainObject(metadata)) return null;
  const sector = metadata.sector;
  return typeof sector === "string" && sector ? sector : null;
}

/** Latest canonical quote versus the last positive observation before its UTC
 * calendar day, no older than seven days. No first-ever or synthetic-zero fallback. */
export async function computeDayPct(assetId: string | null): Promise<number | null> {
  if (!assetId) return null;
  const quote = await prisma.latestQuote.findFirst({where:{assetId}});
  if (!quote || !Number.isFinite(Number(quote.price)) || Number(quote.price) <= 0) return null;
  const day = new Date(quote.updatedAt.toISOString().slice(0,10));
  const prior = await prisma.priceHistory.findFirst({
    where:{assetId,timestamp:{lt:day,gte:new Date(day.getTime()-7*86400000)},price:{gt:0}},
    orderBy:{timestamp:"desc"},
  });
  if (!prior || !Number.isFinite(Number(prior.price))) return null;
  return pyRound((Number(quote.price) - Number(prior.price))/Number(prior.price),4);
}

export interface SectorSummary {
  name: string;
  wt: number;
  dayPct: number | null;
}

/** Port of MarketService.get_sectors. Reads the real Asset.metadata.sector
 * value (yfinance's info.sector, persisted by refresh_fundamentals_task). */
export async function getSectors(): Promise<SectorSummary[]> {
  const assets=await prisma.$queryRaw<Array<{symbol:string;metadata:unknown;assetId:string|null;price:unknown}>>`SELECT a.symbol,a.metadata,q.asset_id AS "assetId",q.price FROM market.assets a JOIN market.latest_quotes q ON q.symbol=a.symbol WHERE COALESCE(a.metadata->>'sector','') <> ''`;
  const quoteBySymbol=new Map(assets.map(a=>[a.symbol,a]));
  const sectorEntries = new Map<string, Array<[number, number | null]>>();

  for (const asset of assets) {
    const sector = sectorOf(asset.metadata);
    if (!sector) continue;
    const quote = quoteBySymbol.get(asset.symbol);
    if (!quote) continue;
    const dayPct = await computeDayPct(quote.assetId);
    const entries = sectorEntries.get(sector) ?? [];
    entries.push([Number(quote.price), dayPct]);
    sectorEntries.set(sector, entries);
  }

  const totalCount = [...sectorEntries.values()].reduce((n,entries)=>n+entries.length,0);

  const results: SectorSummary[] = [];
  for (const [sector, entries] of sectorEntries) {
    const wt = totalCount ? entries.length / totalCount : 0;
    const knownPcts = entries.map(([, pct]) => pct).filter((pct): pct is number => pct !== null);
    const avgDayPct = knownPcts.length ? knownPcts.reduce((a, b) => a + b, 0) / knownPcts.length : null;
    results.push({
      name: sector,
      wt: pyRound(wt, 4),
      dayPct: avgDayPct !== null ? pyRound(avgDayPct, 4) : null,
    });
  }

  return results.sort((a, b) => b.wt - a.wt);
}

export interface SectorConstituent {
  symbol: string;
  name: string;
  price: number | null;
  dayPct: number | null;
}

/** Port of MarketService.get_sector_detail — case-insensitive exact match. */
export async function getSectorDetail(name: string): Promise<{ sector: string; constituents: SectorConstituent[]; count: number }> {
  const assets = await prisma.asset.findMany();
  const matched: SectorConstituent[] = [];

  for (const asset of assets) {
    const sector = sectorOf(asset.metadata);
    if (!sector || sector.toLowerCase() !== name.toLowerCase()) continue;
    const quote = await prisma.latestQuote.findUnique({ where: { symbol: asset.symbol } });
    const price = quote && quote.price !== null && Number(quote.price) !== 0 ? Number(quote.price) : null;
    matched.push({
      symbol: asset.symbol,
      name: asset.name,
      price,
      dayPct: quote ? await computeDayPct(quote.assetId) : null,
    });
  }

  return { sector: name, constituents: matched, count: matched.length };
}
