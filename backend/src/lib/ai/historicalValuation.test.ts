import {describe, it, expect} from 'vitest';
import {getPortfolioStateAtDate} from './intelligence';
import type {Asset, Transaction} from '../../generated/prisma';
const date = new Date('2026-06-10T12:00:00Z');
const asset: Asset = {id: 'test-asset', symbol: 'TEST.NS', name: 'Test', assetClass: 'equity', metadata: {currency: 'INR'}, createdAt: date, updatedAt: date, classification: null, tier: null, lastNewsFetchAt: null, isTracked: true};
const trade = {symbol: asset.symbol, assetId: asset.id, transactionType: 'BUY', kind: 'trade', quantity: 2, price: 100, transactionDate: new Date('2026-06-01')} as unknown as Transaction;
const assets = new Map([[asset.symbol, asset]]);
describe('historical portfolio valuations', () => {
  it('does not backfill a missing historical value with a future price', async () => {
    const state = await getPortfolioStateAtDate(date, [trade], new Map([[asset.id, [[new Date('2026-06-11'), 200]]]]), assets, true);
    expect(state.missing_prices).toContain(asset.symbol);
    expect(state.total_value).toBe(0);
  });
  it('uses a recent prior quote and rejects a stale quote', async () => {
    const recent = await getPortfolioStateAtDate(date, [trade], new Map([[asset.id, [[new Date('2026-06-09'), 120]]]]), assets, true);
    expect(recent.total_value).toBe(240);
    const stale = await getPortfolioStateAtDate(date, [trade], new Map([[asset.id, [[new Date('2026-06-01'), 120]]]]), assets, true);
    expect(stale.missing_prices).toContain(asset.symbol);
  });
});
