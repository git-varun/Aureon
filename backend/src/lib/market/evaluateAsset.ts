import { resolveAssetIdentity } from './assetIdentity';
import { getTechnicalsFromHistory, getSignal } from './assets';
import { buildAssetSnapshot } from '../evaluation/snapshot';
import { cacheAssetSnapshot } from '../evaluation/cache';
import { generateFeatures } from '../../jobs/generateFeatures';
import { ValidationError } from '../errors';

/** Evaluate stored, dated prices after ingestion has completed. Never invent missing factors. */
export async function evaluateStoredAsset(symbol: string) {
  const asset = await resolveAssetIdentity(symbol);
  const technicals = await getTechnicalsFromHistory(asset.symbol);
  if (technicals.rsi == null) throw new ValidationError('Signal needs at least 26 daily price observations. Refresh market data or backfill history first.');
  const snapshot = await buildAssetSnapshot(asset.id, technicals);
  await cacheAssetSnapshot(asset.id, snapshot);
  await generateFeatures(asset.id, technicals);
  return getSignal(asset.symbol);
}
