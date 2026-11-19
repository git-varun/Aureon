import {ProviderError} from "../errors";
import {logger} from "../logger";
import {getAllNavRecords} from "../marketProviders/amfi";
import {getSchemeHistory} from "../marketProviders/mfapi";
import {saveQuote,bulkInsertPriceHistory} from "../jobs/ingestionRepo";
import {prisma} from "../../prisma";
import {v5 as uuidv5} from "uuid";
import { resolveAssetIdentity } from "./assetIdentity";
import { evaluateStoredAsset } from "./evaluateAsset";
import { resolveQuoteProvider, skipQuoteIngestion } from "../marketProviders/routing";
import { ingestQuote } from "../../jobs/ingestQuote";
import { backfillHistory } from "./backfillHistory";
import { getFundamentals, refreshAssetFundamentals } from "../marketProviders/fundamentals";
import { fetchAndStore, linkNewsAssets } from "../news/news";

/** User-triggered, per-asset refresh with explicit partial outcomes. */
export async function refreshAssetData(symbolRaw: string) {
  const asset = await resolveAssetIdentity(symbolRaw);
  const symbol = asset.symbol;
  if(asset.assetClass === "mutual_fund"){
    const records=await getAllNavRecords();
    const record=records.get(symbol.replace(/_MF$/,""));
    if(!record)throw new ProviderError("No AMFI record for this exact ISIN; do not substitute a similarly named fund or share class");
    await saveQuote("amfi",{symbol,price:record.nav,currency:"INR",volume:null,timestamp:record.date,priceKind:"nav",retrievedAt:new Date(),provider:"amfi"});
    const history=await getSchemeHistory(record.schemeCode);
    await bulkInsertPriceHistory(history.filter(p=>p.date.getTime()>=Date.now()-1825*86400000).map(p=>({id:uuidv5(`${symbol}-${p.date.toISOString().slice(0,10)}`,uuidv5.DNS),assetId:asset.id,symbol,price:p.nav,volume:null,timestamp:p.date})));
    await prisma.asset.update({where:{id:asset.id},data:{isTracked:true}});
    return {symbol,fundamentals:await getFundamentals(symbol),steps:{quote:{status:"updated",error:null},history:{status:"updated",rows:history.length,error:null},fundamentals:{status:"not_applicable",error:null}},as_of:record.date.toISOString(),source:"amfi+mfapi"};
  }
  const provider = resolveQuoteProvider(symbol, asset.assetClass);
  const supported = !skipQuoteIngestion(symbol, asset.assetClass);
  const operations = {
    quote: async () => {
      if (!supported) return "not_applicable";
      if (!await ingestQuote(provider, symbol)) throw new Error("Quote refresh failed; check provider configuration and retry");
      return "updated";
    },
    fundamentals: async () => {
      if (!["equity", "crypto", "stablecoin"].includes(asset.assetClass)) return "not_applicable";
      await refreshAssetFundamentals(symbol, asset.id, asset.assetClass);
      const result = await prisma.assetFundamentals.findUnique({where:{assetId:asset.id},select:{lastRefreshError:true}});
      return result?.lastRefreshError ? "partial" : "updated";
    },
    history: async () => {
      if (!supported) return "not_applicable";
      return await backfillHistory(asset.id, symbol, provider) > 0 ? "updated" : "unavailable";
    },
    news: async () => supported ? (await fetchAndStore(symbol) > 0 ? "updated" : "no_new_articles") : "not_applicable",
  };
  const steps = Object.fromEntries(await Promise.all(Object.entries(operations).map(async ([name, run]):Promise<[string,{status:string;error:string|null}]> => {
    const started=Date.now();
    try { const status=await run();logger.info({event:'asset.refresh_step_completed',symbol,step:name,status,duration_ms:Date.now()-started},'Asset refresh step completed');return [name,{status,error:null}]; }
    catch (err) {logger.warn({event:'asset.refresh_step_failed',symbol,step:name,duration_ms:Date.now()-started,err},'Asset refresh step failed');return [name, { status: "error", error: err instanceof Error ? err.message.slice(0, 300) : "Provider failed" }]; }
  })));
  await linkNewsAssets(symbol);
  if (supported) {
    try { await evaluateStoredAsset(symbol); steps.evaluation = {status: "updated", error: null}; }
    catch (error) { steps.evaluation = {status: "error", error: error instanceof Error ? error.message : "Evaluation failed"}; }
  }
  const status=Object.values(steps).some(step=>["error","partial","unavailable"].includes(step.status))?"partial":"completed";
  logger[status==="partial"?"warn":"info"]({event:"asset.refresh_completed",symbol,status,failed_steps:Object.entries(steps).filter(([,step])=>["error","partial","unavailable"].includes(step.status)).map(([name])=>name)},"Asset refresh finished");
  return { symbol, status, fundamentals: await getFundamentals(symbol), steps };
}
