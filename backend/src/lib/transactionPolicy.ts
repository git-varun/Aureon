import {STABLECOIN_ASSETS} from './broker/binanceConstants';

export function isAuthoritativeTransaction(t: {kind: string; broker: string | null; symbol: string}): boolean {
  return t.kind.startsWith('broker_') || ['statement_trade', 'epf_transfer'].includes(t.kind)
    || ['nps', 'epf'].includes(t.broker ?? '') || /-(USDM|COINM)$/.test(t.symbol);
}

/** Legacy income price=1 is a unit marker, not a historical USD quote. */
export function hasUnvaluedIncome(t: {kind: string; symbol: string}): boolean {
  return t.kind === 'broker_income' && !STABLECOIN_ASSETS.some(asset => t.symbol === `${asset}-USD`);
}
