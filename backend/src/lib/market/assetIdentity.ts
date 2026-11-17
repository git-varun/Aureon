import { prisma } from "../../prisma";
import { NotFoundError, ValidationError } from "../errors";

/** Display tickers may omit an Indian exchange suffix. Resolve only an
 * unambiguous stored identity; never guess between different instruments. */
export async function resolveAssetIdentity(raw: string) {
  const canonical = await prisma.asset.findUnique({ where: { symbol: raw.trim() } });
  if (canonical) return canonical;
  const symbol = raw.trim().toUpperCase().replace(/\.BS$/, ".BO").replace(/^([A-Z]{1,5})\.([ABC])$/, "$1-$2");
  const exact = await prisma.asset.findUnique({ where: { symbol } });
  if (exact) return exact;
  const candidates = await prisma.asset.findMany({ where: { symbol: { in: [`${symbol}.NS`, `${symbol}.BO`, `${symbol}_MF`] } } });
  if (candidates.length === 1) return candidates[0];
  if (candidates.length > 1) throw new ValidationError(`Ambiguous asset ${symbol}; use the exact .NS or .BO symbol`);
  throw new NotFoundError(`Asset ${symbol} not found. Add or refresh the asset first.`);
}
