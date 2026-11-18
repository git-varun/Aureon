import {recommendationPolicy} from "../ai/recommendationPolicy";
import { resolveAssetIdentity } from './assetIdentity';
import { getTechnicalsFromHistory, getSignal } from './assets';
import { buildAssetSnapshot } from '../evaluation/snapshot';
import { cacheAssetSnapshot } from '../evaluation/cache';
import { generateFeatures } from '../../jobs/generateFeatures';
import { ValidationError } from '../errors';

/** Evaluate stored, dated prices after ingestion has completed. Never invent missing factors. */
export async function evaluateStoredAsset(symbol: string, refreshIntelligence=true) {
  const asset = await resolveAssetIdentity(symbol);
  const policy=recommendationPolicy(asset.assetClass,asset.symbol);
  if(!policy.signals)throw new ValidationError(policy.reason);
  const technicals = await getTechnicalsFromHistory(asset.symbol);
  if (technicals.rsi == null) throw new ValidationError(technicals.sample_size<15?`RSI needs 15 daily closes with price movement; ${technicals.sample_size} available.`:'RSI is undefined for the available flat price history.');
  const snapshot = await buildAssetSnapshot(asset.id, technicals);
  await cacheAssetSnapshot(asset.id, snapshot);
  await generateFeatures(asset.id, technicals, refreshIntelligence);
  return getSignal(asset.symbol);
}
