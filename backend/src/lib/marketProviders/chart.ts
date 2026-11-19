import {logger} from "../logger";
import { RequestCache } from "./requestCache";
import { getPriceHistory as futuresHistory } from "./binancePrice";
import { getPriceHistory as twelveHistory } from "./twelvedata";
import { getPriceHistory as massiveHistory } from "./polygon";
import type { DailyHistoryRow } from "./history";
import { isNonUsExchangeSymbol } from "./routing";
import {bulkInsertPriceHistory} from "../jobs/ingestionRepo";
import {v5 as uuidv5} from "uuid";
import {resolveAssetIdentity} from "../market/assetIdentity";
import { Prisma } from "../../generated/prisma";
import { prisma } from "../../prisma";
import { getMarketChart } from "./yahoo";
import { skipQuoteIngestion, yahooCanServeCryptoSymbol } from "./routing";
import { NotFoundError } from "../errors";

export interface ChartPoint {
  time: number;
  close: number;
  open?: number | null;
  high?: number | null;
  low?: number | null;
  volume: number | null;
}

const alternateCharts = new RequestCache<DailyHistoryRow[]>(60_000);

/** Prefer genuine provider OHLC, falling back to stored close samples when
 * the source is disabled or unavailable. Never synthesize candle wicks. */
export async function getChart(symbol: string, days: number): Promise<ChartPoint[]> {
  const identity = await resolveAssetIdentity(symbol).catch(e=>{if(e instanceof NotFoundError)return null;throw e;});
  const sym = identity?.symbol ?? symbol.toUpperCase().trim();
  const quote = await prisma.latestQuote.findUnique({ where: { symbol: sym } });
  if (!quote && !identity) throw new NotFoundError("Asset not found");
  const asset = identity ?? (quote?.assetId ? await prisma.asset.findUnique({where: {id: quote.assetId}}) : null);
  const assetId = asset?.id ?? quote?.assetId;
  const config = await prisma.providerConfig.findUnique({where: {providerName: "yahoo"}});
  const supported = asset && !skipQuoteIngestion(sym, asset.assetClass) && asset.assetClass !== "crypto_futures"
    && (!["crypto", "stablecoin"].includes(asset.assetClass) || yahooCanServeCryptoSymbol(sym));
  if (supported && config?.enabled !== false) {
    try {
      const live = await getMarketChart(sym, days);
      if (live.bars.length) {
        if(days>1&&assetId)await bulkInsertPriceHistory(live.bars.map(b=>({id:uuidv5(`${sym}-${new Date(b.time*1000).toISOString().slice(0,10)}`,uuidv5.DNS),assetId,symbol:sym,price:b.close,volume:b.volume,timestamp:new Date(b.time*1000)})));
        return live.bars;
      }
    } catch(err) {logger.warn({event:"market.chart_fallback",provider:"yahoo",symbol:sym,err},"OHLC source failed; trying eligible alternatives or stored closes");}
  }
  if (asset && days > 1) {
    const candidates = asset.assetClass === "crypto_futures" ? [{name:"binance_price",read:futuresHistory}]
      : ["equity","etf"].includes(asset.assetClass) && !isNonUsExchangeSymbol(sym) ? [{name:"twelvedata",read:twelveHistory},{name:"polygon",read:massiveHistory}] : [];
    for (const candidate of candidates) {
      const provider = await prisma.providerConfig.findUnique({where:{providerName:candidate.name}});
      if (provider && (!provider.enabled || ["PLANNED","DISABLED"].includes(provider.status))) continue;
      try {
        const period = days <= 30 ? "1mo" : days <= 90 ? "3mo" : days <= 180 ? "6mo" : days <= 365 ? "1y" : days <= 730 ? "2y" : "5y";
        const history = await alternateCharts.get(`${candidate.name}:${sym}:${period}`,() => candidate.read(sym,period,"1d"));
        const bars:ChartPoint[] = history.filter(row => row.timestamp.getTime() >= Date.now()-days*86400_000)
          .map(row => ({time:Math.floor(row.timestamp.getTime()/1000),close:row.close,volume:row.volume,open:row.open ?? null,high:row.high ?? null,low:row.low ?? null}));
        if (bars.length) {
          if (assetId) await bulkInsertPriceHistory(bars.map(bar=>({id:uuidv5(`${sym}-${new Date(bar.time*1000).toISOString().slice(0,10)}`,uuidv5.DNS),assetId,symbol:sym,price:bar.close,volume:bar.volume,timestamp:new Date(bar.time*1000)})));
          return bars;
        }
      } catch(err) {logger.warn({event:"market.chart_fallback",provider:candidate.name,symbol:sym,err},"Alternate OHLC source failed; trying stored closes");}
    }
  }
  if (!assetId) return [];

  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  // Prisma's Decimal layer silently coerces Postgres NUMERIC 'NaN' to 0 on
  // read (confirmed empirically — Number(row.price) is 0, not NaN, for a
  // known-NaN row), which defeats a JS-side Number.isNaN(close) skip: the
  // NaN is already gone by the time it reaches JS. Filtered here in SQL
  // instead, where Postgres numeric semantics make NaN <> NaN true's
  // opposite (NaN = NaN, unlike IEEE float) — `price <> 'NaN'::numeric`
  // correctly excludes exactly the NaN rows.
  const history = await prisma.$queryRaw<Array<{ price: Prisma.Decimal; volume: Prisma.Decimal | null; timestamp: Date }>>`
    SELECT price, volume, timestamp
    FROM market.price_history
    WHERE asset_id = ${assetId}::uuid
      AND timestamp >= ${cutoff}
      AND price <> 'NaN'::numeric
    ORDER BY timestamp ASC
  `;

  // `time` is a unix-second timestamp (lightweight-charts requires strictly
  // ascending, unique `time` values) — deduped defensively in case two rows
  // land in the same second, keeping the latest sample for that second.
  const points = new Map<number | string, ChartPoint>();
  for (const h of history) {
    const close = Number(h.price);
    if (!Number.isFinite(close) || close <= 0) continue;
    const ts = Math.floor(h.timestamp.getTime() / 1000);
    let volume: number | null = h.volume !== null ? Number(h.volume) : null;
    if (volume !== null && Number.isNaN(volume)) volume = null;
    points.set(days > 1 ? h.timestamp.toISOString().slice(0,10) : ts, { time: ts, close, volume });
  }

  return [...points.values()].sort((a,b)=>a.time-b.time);
}
