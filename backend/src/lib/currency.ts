// Port of app/modules/market/services/market.py infer_currency + _SUFFIX_CURRENCY.
const SUFFIX_CURRENCY: Record<string, string> = {
  ".T": "JPY",
  ".HK": "HKD",
  ".DE": "EUR",
  ".PA": "EUR",
  ".AS": "EUR",
  ".MI": "EUR",
  ".MC": "EUR",
  ".BR": "EUR",
  ".LS": "EUR",
  ".VI": "EUR",
  ".HE": "EUR",
  ".ST": "SEK",
  ".CO": "DKK",
  ".OL": "NOK",
  ".SW": "CHF",
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function inferCurrency(
  assetClass: string | null | undefined,
  symbol: string,
  metadata: unknown,
): string {
  if (isPlainObject(metadata) && metadata.currency) {
    return metadata.currency as string;
  }
  if (assetClass === "epf" || assetClass === "nps" || assetClass === "mutual_fund") {
    return "INR";
  }
  if (symbol.endsWith(".NS") || symbol.endsWith(".BO")) {
    return "INR";
  }
  for (const [suffix, currency] of Object.entries(SUFFIX_CURRENCY)) {
    if (symbol.endsWith(suffix)) {
      return currency;
    }
  }
  if (symbol.endsWith(".L")) {
    return "GBP";
  }
  return "USD";
}

// Port of app/modules/market/services/market.py infer_exchange_region.
export function inferExchangeRegion(symbolRaw: string): { exchange: string; region: string } {
  const symbol = symbolRaw.toUpperCase().replace(/\.BS$/, ".BO");
  if (symbol.endsWith("_MF")) return {exchange:"AMFI",region:"IN"};
  if (symbol.endsWith(".NS")) return { exchange: "NSE", region: "IN" };
  if (symbol.endsWith(".BO")) return { exchange: "BSE", region: "IN" };
  if (symbol.endsWith("-USD") || symbol.endsWith("-USDM") || symbol.endsWith("-COINM")) return { exchange: "CRYPTO", region: "GLOBAL" };
  const indexRegions: Record<string, string> = {"^NSEI": "IN", "^BSESN": "IN", "^NSEBANK": "IN", "^CNXIT": "IN", "^GSPC": "US", "^IXIC": "US", "^FTSE": "EU", "^N225": "AS"};
  if (symbol.startsWith("^")) return {exchange: "INDEX", region: indexRegions[symbol] ?? "GLOBAL"};
  const exchanges: Record<string, [string, string]> = {".L": ["LSE", "EU"], ".T": ["TSE", "AS"], ".HK": ["HKEX", "AS"], ".DE": ["XETRA", "EU"], ".PA": ["EURONEXT", "EU"], ".AS": ["EURONEXT", "EU"], ".MI": ["MILAN", "EU"], ".MC": ["MADRID", "EU"], ".ST": ["STOCKHOLM", "EU"], ".CO": ["COPENHAGEN", "EU"], ".HE": ["HELSINKI", "EU"], ".BR": ["BRUSSELS", "EU"], ".LS": ["LISBON", "EU"], ".VI": ["VIENNA", "EU"], ".OL": ["OSLO", "EU"], ".SW": ["SIX", "EU"]};
  for (const [suffix, [exchange, region]] of Object.entries(exchanges)) if (symbol.endsWith(suffix)) return {exchange, region};
  // A bare US symbol does not establish its listing exchange.
  return { exchange: "US", region: "US" };
}
