import type {Prisma} from "../../generated/prisma";
import {prisma} from "../../prisma";
import {NotFoundError, ValidationError} from "../errors";

type Catalog = Pick<Prisma.TransactionClient,"asset">;

/** Exact stored spelling takes priority, including opaque provider IDs. */
export async function resolveAssetIdentities(inputs: string[], db: Catalog = prisma) {
  const candidates = [...new Set(inputs)].map(raw => {
    const exact = raw.trim();
    const ticker = exact.toUpperCase().replace(/\.BS$/, ".BO").replace(/^([A-Z]{1,5})\.([ABC])$/, "$1-$2");
    return {raw, exact, ticker, aliases:[`${ticker}.NS`, `${ticker}.BO`, `${ticker}_MF`]};
  });
  const symbols = [...new Set(candidates.flatMap(c=>[c.exact,c.ticker,...c.aliases]))];
  const assets = symbols.length ? await db.asset.findMany({where:{symbol:{in:symbols}}}) : [];
  type Asset = typeof assets[number];
  const bySymbol = new Map(assets.map(a=>[a.symbol,a]));
  const resolved = new Map<string,Asset | NotFoundError | ValidationError>();
  const missing = [];
  for(const candidate of candidates) {
    const {raw,exact,ticker,aliases}=candidate;
    const asset=bySymbol.get(exact) ?? bySymbol.get(ticker);
    const matches=aliases.flatMap(key=>bySymbol.get(key)??[]);
    if(asset) resolved.set(raw,asset);
    else if(matches.length===1) resolved.set(raw,matches[0]);
    else if(matches.length>1) resolved.set(raw,new ValidationError(`Ambiguous asset ${ticker}; use the exact exchange symbol`));
    else missing.push(candidate);
  }
  if(missing.length) {
    // Prisma's case-insensitive equality uses ILIKE; escape pattern characters.
    const patterns=[...new Set(missing.map(c=>c.exact.replace(/[\\%_]/g,'\\$&')))];
    const folded=await db.asset.findMany({where:{OR:patterns.map(symbol=>({symbol:{equals:symbol,mode:"insensitive"}}))}});
    const byFolded=new Map<string,Asset[]>();
    for(const asset of folded) {
      const key=asset.symbol.toUpperCase();
      byFolded.set(key,[...(byFolded.get(key)??[]),asset]);
    }
    for(const {raw,exact,ticker} of missing) {
      const matches=byFolded.get(exact.toUpperCase())??[];
      if(matches.length===1) resolved.set(raw,matches[0]);
      else if(matches.length>1) resolved.set(raw,new ValidationError(`Ambiguous asset ${exact}; use the exact stored spelling`));
      else resolved.set(raw,new NotFoundError(`Asset ${ticker} not found. Add or refresh the asset first.`));
    }
  }
  return resolved;
}

export async function resolveAssetIdentity(raw: string) {
  const result = (await resolveAssetIdentities([raw])).get(raw)!;
  if(result instanceof Error) throw result;
  return result;
}

/** Legacy news and system baskets can reference tickers absent from the catalog. */
export async function findAssetIdentity(raw: string, db: Catalog = prisma) {
  const result = (await resolveAssetIdentities([raw],db)).get(raw)!;
  if(result instanceof NotFoundError) return null;
  if(result instanceof Error) throw result;
  return result;
}
