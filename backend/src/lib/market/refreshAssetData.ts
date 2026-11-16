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
      return "updated";
    },
    history: async () => {
      if (!supported || asset.assetClass === "crypto_futures") return "not_applicable";
      return await backfillHistory(asset.id, symbol, provider) > 0 ? "updated" : "unavailable";
    },
    news: async () => supported ? (await fetchAndStore(symbol) > 0 ? "updated" : "no_new_articles") : "not_applicable",
  };
  const steps = Object.fromEntries(await Promise.all(Object.entries(operations).map(async ([name, run]) => {
    try { return [name, { status: await run(), error: null }]; }
    catch (err) { return [name, { status: "error", error: err instanceof Error ? err.message.slice(0, 300) : "Provider failed" }]; }
  })));
  await linkNewsAssets(symbol);
  if (supported) {
    try { await evaluateStoredAsset(symbol); steps.evaluation = {status: "updated", error: null}; }
    catch (error) { steps.evaluation = {status: "error", error: error instanceof Error ? error.message : "Evaluation failed"}; }
  }
  return { symbol, fundamentals: await getFundamentals(symbol), steps };
}
