import {Prisma} from '../../generated/prisma';
import {prisma} from '../../prisma';

const rolling = Prisma.sql`a.asset_class IN ('crypto','stablecoin','crypto_futures')`;
const utcNow = Prisma.sql`(now() AT TIME ZONE 'UTC')`;
const datedQuote = Prisma.sql`right(coalesce(q.provider,''),7) <> '_import'`;
const earliestQuote = Prisma.sql`${utcNow} - CASE WHEN ${rolling} THEN interval '24 hours' ELSE interval '7 days' END`;
const finitePrice = Prisma.sql`q.price > 0 AND q.price < 'Infinity'::numeric`;

/** a = catalog identity, q = latest quote. The prior lookup and quote always
 * belong to the same SQL statement and therefore the same database snapshot. */
export const dayChangeJoin = Prisma.sql`LEFT JOIN LATERAL (
  SELECT h.price,h.timestamp FROM market.price_history h
  WHERE h.asset_id=a.id AND (q.asset_id IS NULL OR q.asset_id=a.id)
    AND ${finitePrice} AND ${datedQuote}
    AND q.updated_at BETWEEN ${earliestQuote} AND ${utcNow}
    AND h.price>0 AND h.price<'Infinity'::numeric
    AND h.timestamp >= q.updated_at - CASE WHEN ${rolling} THEN interval '30 hours' ELSE interval '7 days' END
    AND h.timestamp <= CASE WHEN ${rolling} THEN q.updated_at-interval '24 hours' ELSE date_trunc('day',q.updated_at) END
    AND (${rolling} OR h.timestamp<date_trunc('day',q.updated_at))
  ORDER BY h.timestamp DESC,h.id DESC LIMIT 1
) prior ON true`;

export const dayChangeFraction = Prisma.sql`((q.price-prior.price)/prior.price)::float8`;
export const dayChangeColumns = Prisma.sql`
  CASE WHEN ${finitePrice} THEN q.price::float8 END AS quote_price,
  CASE WHEN ${datedQuote} THEN q.updated_at END AS quote_as_of,q.provider AS quote_source,
  CASE WHEN ${rolling} THEN 'rolling_24h' ELSE 'prior_utc_day' END AS comparison_interval,
  CASE WHEN q.updated_at IS NULL THEN 'missing_quote' WHEN NOT (${finitePrice}) THEN 'invalid_quote_price'
    WHEN NOT (${datedQuote}) THEN 'undated_import' WHEN q.updated_at>${utcNow} THEN 'future_quote'
    WHEN q.updated_at<${earliestQuote} THEN 'stale_quote' WHEN a.id IS NULL OR (q.asset_id IS NOT NULL AND q.asset_id<>a.id) THEN 'missing_asset_identity'
    WHEN prior.timestamp IS NULL THEN 'missing_prior_in_window' END AS unavailable_reason,
  prior.price::float8 AS prior_price,prior.timestamp AS prior_as_of,${dayChangeFraction} AS change_fraction`;

export interface ComparisonRow {
  quote_price:number|null;
  quote_as_of:Date|null;
  quote_source:string|null;
  comparison_interval:'rolling_24h'|'prior_utc_day';
  unavailable_reason:string|null;
  prior_price:number|null;
  prior_as_of:Date|null;
  change_fraction:number|null;
}

export function comparisonBasis(row: ComparisonRow) {
  return {
    interval:row.comparison_interval,
    quote_as_of:row.quote_as_of?.toISOString()??null,
    quote_source:row.quote_source,
    prior_as_of:row.prior_as_of?.toISOString()??null,
    unavailable_reason:row.unavailable_reason,
    prior_price:row.prior_price,
    prior_source:null, // price_history has no provider column.
  };
}

/** Includes quote-only legacy watchlist rows; those have no comparable history. */
export async function readDayChanges(symbols:string[]) {
  if(!symbols.length) return new Map<string,ComparisonRow & {volume:number|null}>();
  const rows=await prisma.$queryRaw<Array<ComparisonRow & {symbol:string;volume:number|null}>>`
    SELECT requested.symbol, q.volume::float8 AS volume,${dayChangeColumns}
    FROM unnest(${[...new Set(symbols)]}::text[]) requested(symbol)
    LEFT JOIN market.assets a ON a.symbol=requested.symbol
    LEFT JOIN market.latest_quotes q ON q.symbol=requested.symbol
    ${dayChangeJoin}`;
  return new Map(rows.map(row=>[row.symbol,row]));
}
