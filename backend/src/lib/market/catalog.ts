import {comparisonBasis,dayChangeColumns,dayChangeJoin,type ComparisonRow} from './dayChange';
import {RequestValidationError} from '../errors';
import {inferCurrency} from "../currency";
import { Prisma } from '../../generated/prisma';
import { prisma } from '../../prisma';
import type { SearchResultOut } from './market';
export type CatalogFilters = {search?: string; region?: string; exchange?: string; category?: string; sector?: string; page?: number; pageSize?: number; sort?: string; direction?: string};
export const catalogRegionSql = Prisma.sql`CASE WHEN a.asset_class IN ('crypto','stablecoin','crypto_futures') THEN 'GLOBAL'
       WHEN a.symbol ~ '\\.(NS|BO)$' OR (a.asset_class = 'mutual_fund' AND right(a.symbol,3) = '_MF') THEN 'IN'
       WHEN a.symbol IN ('^NSEI','^BSESN','^NSEBANK','^CNXIT') THEN 'IN'
       WHEN a.symbol IN ('^GSPC','^IXIC') THEN 'US'
       WHEN a.symbol = '^N225' THEN 'AS' WHEN a.symbol = '^FTSE' THEN 'EU'
       WHEN a.symbol ~ '\\.(T|HK)$' THEN 'AS'
       WHEN a.symbol ~ '\\.(L|DE|PA|AS|MI|MC|ST|CO|HE|BR|LS|VI|OL|SW)$' THEN 'EU'
       WHEN a.symbol ~ '(-USD|-USDM|-COINM)$' OR a.symbol LIKE '^%' THEN 'GLOBAL' ELSE 'US' END`;
const base = Prisma.sql`SELECT a.*, q.price AS quote_price,q.asset_id AS quote_asset_id, q.updated_at AS quote_updated_at, q.provider AS quote_source, f.market_cap AS market_cap,
  ${catalogRegionSql} AS region,
  COALESCE(NULLIF(a.metadata->>'exchange',''), CASE WHEN a.symbol LIKE '%.NS' THEN 'NSE' WHEN a.symbol LIKE '%.BO' THEN 'BSE' WHEN a.asset_class = 'mutual_fund' AND right(a.symbol,3) = '_MF' THEN 'AMFI' WHEN a.asset_class LIKE '%crypto%' THEN 'CRYPTO' WHEN a.symbol LIKE '^%' THEN 'INDEX' ELSE 'US' END) AS exchange,
  CASE WHEN a.asset_class = 'etf' THEN 'etf' WHEN a.asset_class = 'mutual_fund' THEN 'funds' WHEN a.asset_class LIKE '%crypto%' OR a.asset_class = 'stablecoin' THEN 'crypto' WHEN a.asset_class = 'equity' THEN 'stocks' ELSE a.asset_class END AS category,
  COALESCE(NULLIF(a.metadata->>'sector',''),'Unclassified') AS sector
  FROM market.assets a LEFT JOIN market.latest_quotes q ON q.symbol = a.symbol LEFT JOIN market.asset_fundamentals f ON f.asset_id=a.id`;
export async function getCatalogPage(f: CatalogFilters = {}) {
  if([f.page,f.pageSize].some(n=>n!==undefined && (!Number.isFinite(n)||!Number.isInteger(n)||n<1)))throw new RequestValidationError("page and page_size must be finite positive integers");
  const page = Math.max(1, Math.min(1000000, Math.floor(f.page || 1)));
  const pageSize = Math.max(1, Math.min(50, Math.floor(f.pageSize || 10)));
  const search = (f.search || '').trim().replace(/\.BS$/i, '.BO').replace(/^([A-Z]{1,5})\.([ABC])$/i, '$1-$2');
  const literal = search.replace(/[\\%_]/g, c => `\\${c}`);
  const contains = `%${literal}%`, prefix = `${literal}%`;
  const where = Prisma.sql`(symbol ILIKE ${contains} OR name ILIKE ${contains} OR metadata->>'scheme_code'=${search})
    AND (${f.region || 'ALL'} = 'ALL' OR region = ${f.region || 'ALL'})
    AND (${f.exchange || 'all'} = 'all' OR exchange = ${f.exchange || 'all'})
    AND (${f.category || 'all'} = 'all' OR category = ${f.category || 'all'})
    AND (${f.sector || 'all'} = 'all' OR sector = ${f.sector || 'all'})`;
  const order = Prisma.raw(({price: 'quote_price', sym: 'symbol', name: 'name'} as Record<string,string>)[f.sort || ''] || 'symbol');
  const direction = Prisma.raw(f.direction === 'desc' ? 'DESC' : 'ASC');
  const pageOrder=Prisma.sql`CASE WHEN UPPER(symbol) = ${search.toUpperCase()} OR metadata->>'scheme_code'=${search} THEN 0 WHEN UPPER(regexp_replace(symbol,'\\.(NS|BO)$','')) = ${search.toUpperCase()} THEN 1 WHEN symbol ILIKE ${prefix} THEN 2 WHEN name ILIKE ${prefix} THEN 3 ELSE 4 END,
      CASE WHEN ${search !== ""} THEN 0 WHEN quote_updated_at >= NOW() - interval '3 days' THEN 0 WHEN is_tracked THEN 1 WHEN quote_price IS NOT NULL THEN 2 ELSE 3 END, ${order} ${direction} NULLS LAST, symbol ASC`;
  type Row = ComparisonRow & {asset_class:string;metadata:unknown;market_cap:Prisma.Decimal|null;symbol:string; name:string; region:string; exchange:string; category:string; sector:string};
  const [rows, counts, facets] = await Promise.all([
    prisma.$queryRaw<Row[]>(Prisma.sql`WITH catalog AS (${base}), page AS (
      SELECT * FROM catalog WHERE ${where} ORDER BY ${pageOrder} LIMIT ${pageSize} OFFSET ${(page-1)*pageSize}
    )
    SELECT a.asset_class,a.metadata,a.market_cap,a.symbol,a.name,a.region,a.exchange,a.category,a.sector,${dayChangeColumns}
    FROM page a CROSS JOIN LATERAL (SELECT a.quote_asset_id AS asset_id,a.quote_price AS price,a.quote_source AS provider,a.quote_updated_at AS updated_at) q
    ${dayChangeJoin} ORDER BY ${pageOrder}`),
    prisma.$queryRaw<{total:number}[]>(Prisma.sql`WITH catalog AS (${base}) SELECT COUNT(*)::int AS total FROM catalog WHERE ${where}`),
    prisma.$queryRaw<{exchanges:string[]|null;categories:string[]|null;sectors:string[]|null}[]>(Prisma.sql`WITH catalog AS (${base})
      SELECT array_agg(DISTINCT exchange) AS exchanges,array_agg(DISTINCT category) AS categories,array_agg(DISTINCT sector) AS sectors
      FROM catalog WHERE (${f.region || 'ALL'} = 'ALL' OR region = ${f.region || 'ALL'})`),
  ]);
  const items: SearchResultOut[] = rows.map(r => {const rawCurrency=inferCurrency(r.asset_class,r.symbol,r.metadata);const currency=["GBp","GBX"].includes(rawCurrency)?"GBP":rawCurrency;return {sym:r.symbol,name:r.name,price:r.quote_price == null ? null : Number(r.quote_price),dayPct:r.change_fraction,day_change_basis:comparisonBasis(r),ex:r.exchange,region:r.region,class:r.category,sector:r.sector,currency,price_as_of:r.quote_as_of?.toISOString()??null,quote_source:r.quote_source,mcap:r.market_cap==null?null:`${currency} ${new Intl.NumberFormat('en',{notation:'compact',maximumFractionDigits:1}).format(Number(r.market_cap))}`};});
  return {items,total:counts[0]?.total || 0,page,page_size:pageSize,total_pages:Math.max(1,Math.ceil((counts[0]?.total || 0)/pageSize)),filters:{exchanges:(facets[0]?.exchanges??[]).sort(),categories:(facets[0]?.categories??[]).sort(),sectors:(facets[0]?.sectors??[]).sort()}};
}
