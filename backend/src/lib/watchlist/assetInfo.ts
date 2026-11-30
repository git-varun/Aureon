import {comparisonBasis,readDayChanges} from "../market/dayChange";
import { prisma } from "../../prisma";
import { inferCurrency, inferExchangeRegion } from "../currency";

export interface AssetInfo {
  name: string;
  exchange: string;
  currentPrice: number | null;
  previousClose: number | null;
  dayPct:number|null;
  day_change_basis:ReturnType<typeof comparisonBasis>;
  assetType: string;
  currency: string;
  spark: number[];
}

async function recentPrices(symbols:string[]) {
  const rows=await prisma.$queryRaw<Array<{symbol:string;price:number}>>`
    SELECT a.symbol,h.price::float8 AS price FROM market.assets a CROSS JOIN LATERAL (
      SELECT price,timestamp,id FROM market.price_history WHERE asset_id=a.id
        AND price>0 AND price<'Infinity'::numeric AND timestamp<=(now() AT TIME ZONE 'UTC')
      ORDER BY timestamp DESC,id DESC LIMIT 30
    ) h WHERE a.symbol=ANY(${symbols}::text[]) ORDER BY a.symbol,h.timestamp,h.id`;
  const bySymbol=new Map<string,number[]>();
  for(const row of rows) {
    const prices=bySymbol.get(row.symbol)??[];
    prices.push(row.price);
    bySymbol.set(row.symbol,prices);
  }
  return bySymbol;
}

export async function fetchAssetInfo(symbols: string[]): Promise<Map<string, AssetInfo>> {
  const result = new Map<string, AssetInfo>();
  if (symbols.length === 0) return result;

  const [quotes, assets, historyBySymbol] = await Promise.all([
    readDayChanges(symbols),
    prisma.asset.findMany({ where: { symbol: { in: symbols } } }),
    recentPrices(symbols),
  ]);

  const assetBySymbol = new Map(assets.map((a) => [a.symbol, a]));

  for (const symbol of symbols) {
    const quote = quotes.get(symbol)!;
    const asset = assetBySymbol.get(symbol);
    const price=quote.quote_price;
    const { exchange } = inferExchangeRegion(symbol);
    const history = historyBySymbol.get(symbol) ?? [];
    const spark = history.length > 0 ? history : price !== null ? [price] : [];

    result.set(symbol, {
      name: asset ? asset.name : symbol,
      exchange,
      currentPrice: price,
      previousClose:quote.prior_price,
      dayPct:quote.change_fraction,
      day_change_basis:comparisonBasis(quote),
      assetType: asset ? asset.assetClass : "equity",
      currency: inferCurrency(asset ? asset.assetClass : null, symbol, asset ? asset.metadata : null),
      spark,
    });
  }
  return result;
}
