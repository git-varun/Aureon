import {describe,it,expect} from 'vitest';
import {resolveQuoteProvider} from './routing';
describe('Binance contract routing',()=>{
 it('uses the contract identity even when legacy metadata says equity',()=>{
  expect(resolveQuoteProvider('BTCUSD_PERP-COINM','equity')).toBe('binance_price');
  expect(resolveQuoteProvider('SOLUSDT-USDM',null)).toBe('binance_price');
  expect(resolveQuoteProvider('BTC-USD','crypto')).toBe('coingecko');
 });
});
