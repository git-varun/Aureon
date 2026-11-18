import {getAllNavRecords} from "../marketProviders/amfi";
import {getSchemeList,getSchemeHistory} from "../marketProviders/mfapi";
import {matchIsinToSchemeCode} from "../jobs/mfSchemeMatch";
import {saveQuote} from "../jobs/ingestionRepo";
import { getPriceHistory as getCoinGeckoHistory } from "../marketProviders/coingecko";
import { getPriceHistory as getBinanceHistory } from "../marketProviders/binancePrice";
import { getPriceHistory as getTwelveHistory } from "../marketProviders/twelvedata";
import { getPriceHistory as getMassiveHistory } from "../marketProviders/polygon";
import { prisma } from "../../prisma";
import { v5 as uuidv5 } from "uuid";
import { QUOTE_FALLBACK_CANDIDATES, yahooCanServeCryptoSymbol, isNonUsExchangeSymbol } from "../marketProviders/routing";
import { getPriceHistory as getYahooPriceHistory } from "../marketProviders/yahoo";
import { getPriceHistory as getNsePriceHistory } from "../marketProviders/nseDirect";
import { bulkInsertPriceHistory, type PriceHistoryRow } from "../jobs/ingestionRepo";
import { logger } from "../logger";

const UUID_NAMESPACE_DNS = "6ba7b810-9dad-11d1-80b4-00c04fd430c8";

interface HistoryRow {
  timestamp: Date;
  close: number;
  volume: number | null;
}

// Only implemented history readers belong in this registry.
const HISTORY_PROVIDERS: Partial<Record<string, (symbol: string, period: string, interval: string) => Promise<HistoryRow[]>>> = {
  yahoo: getYahooPriceHistory, nse_direct: getNsePriceHistory,
  coingecko: getCoinGeckoHistory, binance_price: getBinanceHistory,
  twelvedata: getTwelveHistory, polygon: getMassiveHistory,
};

export async function fetchDailyHistory(symbol:string,providerName:string):Promise<HistoryRow[]> {
  if(providerName==="mfapi") {
    const config=await prisma.providerConfig.findUnique({where:{providerName:"mfapi"}});
    if(config && (!config.enabled || ["PLANNED","DISABLED"].includes(config.status)))return [];
    const asset=await prisma.asset.findUnique({where:{symbol}});
    const isin=symbol.replace(/_MF$/,""),metadata=asset?.metadata as {amfiSchemeCode?:number;isin?:string}|null;
    let code=metadata?.isin===isin && Number.isSafeInteger(metadata.amfiSchemeCode)?metadata.amfiSchemeCode:null;
    if(!code) {
      try {code=(await getAllNavRecords()).get(isin)?.schemeCode || null;}
      catch(error){logger.warn({event:"market.fund_mapping_unavailable",provider:"amfi",err:error},"AMFI mapping unavailable; trying exact historical catalog");}
    }
    if(!code)code=matchIsinToSchemeCode(isin,await getSchemeList());
    if(!asset || !code)return [];
    const rows=(await getSchemeHistory(code)).filter(row=>Number.isFinite(row.nav)&&row.nav>0&&row.date<=new Date()).map(row=>({timestamp:row.date,close:row.nav,volume:null})).sort((a,b)=>a.timestamp.getTime()-b.timestamp.getTime());
    const latest=rows.at(-1);
    if(latest) {
      await saveQuote("mfapi",{symbol,provider:"mfapi",price:latest.close,volume:null,currency:"INR",timestamp:latest.timestamp,retrievedAt:new Date(),priceKind:"nav"});
      await prisma.asset.update({where:{id:asset.id},data:{metadata:{...((asset.metadata as Record<string,unknown>)||{}),amfiSchemeCode:code,isin,currency:"INR"}}});
    }
    return rows;
  }
  let candidates = [providerName,...(QUOTE_FALLBACK_CANDIDATES[providerName] ?? [])];
  // Prefer the lower-latency history route; use quota-limited crypto history only when needed.
  if (providerName === "nse_direct") candidates = ["yahoo","nse_direct"];
  if (providerName === "coingecko") candidates = yahooCanServeCryptoSymbol(symbol) ? ["yahoo","coingecko"] : ["coingecko"];
  if (providerName === "finnhub") candidates = ["yahoo","twelvedata","polygon"];
  if (isNonUsExchangeSymbol(symbol)) candidates = candidates.filter(name => !["finnhub","twelvedata","polygon","alphavantage"].includes(name));
  for (const name of [...new Set(candidates)]) {
    const config = await prisma.providerConfig.findUnique({where:{providerName:name}});
    if (config && (!config.enabled || ["PLANNED","DISABLED"].includes(config.status))) continue;
    const fetcher = HISTORY_PROVIDERS[name];
    if (!fetcher) continue;
    try {
      const rows = await fetcher(symbol,"1y","1d");
      const daily = new Map<string,HistoryRow>();
      for (const row of rows) {
        if (!Number.isFinite(row.close) || row.close <= 0 || !Number.isFinite(row.timestamp.getTime()) || row.timestamp.getTime() > Date.now()) continue;
        const key = row.timestamp.toISOString().slice(0,10);
        if (!daily.has(key) || row.timestamp > daily.get(key)!.timestamp) daily.set(key,row);
      }
      if (daily.size) return [...daily.values()].sort((a,b) => a.timestamp.getTime()-b.timestamp.getTime());
    } catch (error) { logger.warn({event:"market.history_failed",symbol,provider:name,err:error},"History provider failed; trying eligible fallback"); }
  }
  return [];
}

/** Persist one year of valid daily observations with deterministic per-session IDs. */
export async function backfillHistory(assetId: string, symbol: string, providerName: string): Promise<number> {
  const histRows = await fetchDailyHistory(symbol,providerName);
  const rows:PriceHistoryRow[] = histRows.map(row => ({id:uuidv5(`${symbol}-${row.timestamp.toISOString().slice(0,10)}`,UUID_NAMESPACE_DNS),assetId,symbol,price:row.close,volume:row.volume,timestamp:row.timestamp}));
  await bulkInsertPriceHistory(rows);
  return rows.length;
}
