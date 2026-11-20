import {Prisma} from '../../generated/prisma';
import { prisma } from "../../prisma";
import { pyRound } from "../market/round";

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

const sectorPrior = Prisma.sql`LEFT JOIN LATERAL (
  SELECT h.price FROM market.price_history h WHERE h.asset_id=q.asset_id
    AND h.timestamp < date_trunc('day',q.updated_at) AND h.timestamp >= date_trunc('day',q.updated_at)-interval '7 days'
    AND h.price > 0 AND h.price < 'Infinity'::numeric ORDER BY h.timestamp DESC,h.id DESC LIMIT 1
) prior ON true`;
const sectorDayChange = Prisma.sql`CASE WHEN q.price > 0 AND q.price < 'Infinity'::numeric THEN (q.price-prior.price)/prior.price END`;

export interface SectorSummary {
  name: string;
  wt: number;
  dayPct: number | null;
}

/** Port of MarketService.get_sectors. Reads the real Asset.metadata.sector
 * value (yfinance's info.sector, persisted by refresh_fundamentals_task). */
export async function getSectors(): Promise<SectorSummary[]> {
  const rows = await prisma.$queryRaw<Array<{name:string; wt:number; dayPct:number|null}>>`
    SELECT a.metadata->>'sector' AS name, (count(*) / sum(count(*)) OVER ())::float8 AS wt,
      avg(${sectorDayChange})::float8 AS "dayPct"
    FROM market.assets a JOIN market.latest_quotes q ON q.symbol=a.symbol
    ${sectorPrior}
    WHERE jsonb_typeof(a.metadata->'sector')='string' AND a.metadata->>'sector' <> ''
    GROUP BY a.metadata->>'sector' ORDER BY count(*) DESC,name`;
  return rows.map(row=>({...row,wt:pyRound(row.wt,4),dayPct:row.dayPct==null?null:pyRound(row.dayPct,4)}));
}

export interface SectorConstituent {
  symbol: string;
  name: string;
  price: number | null;
  dayPct: number | null;
}

/** Port of MarketService.get_sector_detail — case-insensitive exact match. */
export async function getSectorDetail(name: string): Promise<{ sector: string; constituents: SectorConstituent[]; count: number }> {
  const rows = await prisma.$queryRaw<SectorConstituent[]>`
    SELECT a.symbol,a.name,NULLIF(q.price,0)::float8 AS price,(${sectorDayChange})::float8 AS "dayPct"
    FROM market.assets a LEFT JOIN market.latest_quotes q ON q.symbol=a.symbol
    ${sectorPrior}
    WHERE jsonb_typeof(a.metadata->'sector')='string' AND lower(a.metadata->>'sector')=lower(${name}) ORDER BY a.symbol`;
  const constituents=rows.map(row=>({...row,dayPct:row.dayPct==null?null:pyRound(row.dayPct,4)}));
  return {sector:name,constituents,count:constituents.length};
}
