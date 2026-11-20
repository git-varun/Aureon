import {findAssetIdentity} from "./market/assetIdentity";
import { v5 as uuidv5 } from "uuid";
import type { Prisma } from "../generated/prisma";

type Tx = Prisma.TransactionClient;

const UUID_NAMESPACE_DNS = "6ba7b810-9dad-11d1-80b4-00c04fd430c8";

/** Port of app/modules/market/services/market.py ensure_asset_exists.
 * Deterministic asset_id from the symbol; always ensures the canonical `assets` identity, even when
 * no display name is supplied, but always ensures an `asset_snapshot` row exists
 * (transactions.asset_id FKs to asset_snapshot.asset_id, not assets.id). */
export async function ensureAssetWithSnapshot(
  tx: Tx,
  symbolRaw: string,
  name?: string,
  assetClass = "equity",
  tier?: number,
) {
  let asset = await findAssetIdentity(symbolRaw,tx);
  const symbol = asset?.symbol ?? symbolRaw.trim().toUpperCase();
  if (!asset) {
    // Portfolios lock their own ledgers, but share the catalog. A competing
    // import or catalog refresh may have inserted its own ID for this symbol.
    await tx.asset.createMany({
      data: {
        id: uuidv5(symbol, UUID_NAMESPACE_DNS), symbol, name: name || symbol,
        assetClass, tier: tier ?? null, createdAt: new Date(), updatedAt: new Date(),
      },
      skipDuplicates: true,
    });
    asset = await tx.asset.findUniqueOrThrow({ where: { symbol } });
  }
  const assetId = asset.id;
  const data: Prisma.AssetUpdateInput = {};
  if (name && (!asset.name || asset.name === symbol) && name !== asset.name) data.name = name;
  if (tier !== undefined && asset.tier !== tier) data.tier = tier;
  if (Object.keys(data).length) await tx.asset.update({ where: { symbol }, data });

  const quote = await tx.latestQuote.findUnique({ where: { symbol } });

  const snapshot = await tx.assetSnapshot.findUnique({ where: { assetId } });
  if (!snapshot) {
    const now = new Date();
    await tx.assetSnapshot.createMany({
      skipDuplicates: true,
      data: {
        assetId,
        price: quote ? quote.price : null,
        marketCap: null,
        peRatio: null,
        rsi: null,
        momentumScore: null,
        volatilityScore: null,
        sentimentScore: null,
        payload: {},
        createdAt: now,
        updatedAt: now,
      },
    });
  }

  return {id:assetId,symbol};
}

export async function ensureAssetExists(tx: Tx, symbol: string, name?: string, assetClass="equity", tier?: number) {
  return (await ensureAssetWithSnapshot(tx,symbol,name,assetClass,tier)).id;
}
