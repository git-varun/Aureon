import {prisma} from "../../prisma";
import {comparisonBasis,dayChangeColumns,dayChangeFraction,dayChangeJoin,type ComparisonRow} from "../market/dayChange";
import {pyRound} from "../market/round";

export async function computeDayPct(assetId:string|null):Promise<number|null> {
  if(!assetId)return null;
  const [row]=await prisma.$queryRaw<Array<{change:number|null}>>`
    SELECT ${dayChangeFraction} AS change FROM market.assets a LEFT JOIN market.latest_quotes q ON q.symbol=a.symbol
    ${dayChangeJoin} WHERE a.id=${assetId}::uuid`;
  return row?.change??null;
}

export interface SectorSummary {
  name:string;
  wt:number;
  dayPct:number|null;
}

export async function getSectors():Promise<SectorSummary[]> {
  const rows=await prisma.$queryRaw<Array<{name:string; wt:number; dayPct:number|null}>>`
    SELECT a.metadata->>'sector' AS name,(count(*) / sum(count(*)) OVER ())::float8 AS wt,
      avg(${dayChangeFraction})::float8 AS "dayPct"
    FROM market.assets a JOIN market.latest_quotes q ON q.symbol=a.symbol
    ${dayChangeJoin}
    WHERE jsonb_typeof(a.metadata->'sector')='string' AND a.metadata->>'sector' <> ''
    GROUP BY a.metadata->>'sector' ORDER BY count(*) DESC,name`;
  return rows.map(row=>({...row,wt:pyRound(row.wt,4)}));
}

export async function getSectorDetail(name:string) {
  const rows=await prisma.$queryRaw<Array<ComparisonRow & {symbol:string;name:string}>>`
    SELECT a.symbol,a.name,${dayChangeColumns} FROM market.assets a LEFT JOIN market.latest_quotes q ON q.symbol=a.symbol
    ${dayChangeJoin}
    WHERE jsonb_typeof(a.metadata->'sector')='string' AND lower(a.metadata->>'sector')=lower(${name}) ORDER BY a.symbol`;
  const constituents=rows.map(row=>({symbol:row.symbol,name:row.name,price:row.quote_price,dayPct:row.change_fraction,day_change_basis:comparisonBasis(row)}));
  return {sector:name,constituents,count:constituents.length};
}
