import { prisma } from "../../prisma";
import { NotFoundError, ValidationError } from "../errors";

/** Display tickers may omit an Indian exchange suffix. Resolve only an
 * unambiguous stored identity; never guess between different instruments. */
export async function resolveAssetIdentities(inputs: string[]) {
  const candidates = inputs.map(raw => {
    const exact = raw.trim();
    const ticker = exact.toUpperCase().replace(/\.BS$/, ".BO").replace(/^([A-Z]{1,5})\.([ABC])$/, "$1-$2");
    return {raw, exact, ticker, aliases:[`${ticker}.NS`, `${ticker}.BO`, `${ticker}_MF`]};
  });
  const symbols = [...new Set(candidates.flatMap(c=>[c.exact,c.ticker,...c.aliases]))];
  const assets = symbols.length ? await prisma.asset.findMany({where:{symbol:{in:symbols}}}) : [];
  const bySymbol = new Map(assets.map(a=>[a.symbol,a]));
  const resolved = new Map<string, typeof assets[number] | NotFoundError | ValidationError>();
  for(const {raw,exact,ticker,aliases} of candidates) {
    const asset = bySymbol.get(exact) ?? bySymbol.get(ticker);
    const matches = aliases.flatMap(key=>bySymbol.get(key)??[]);
    resolved.set(raw, asset ?? (matches.length === 1 ? matches[0] : matches.length > 1
      ? new ValidationError(`Ambiguous asset ${ticker}; use the exact .NS or .BO symbol`)
      : new NotFoundError(`Asset ${ticker} not found. Add or refresh the asset first.`)));
  }
  return resolved;
}

export async function resolveAssetIdentity(raw: string) {
  const result = (await resolveAssetIdentities([raw])).get(raw)!;
  if(result instanceof Error) throw result;
  return result;
}
