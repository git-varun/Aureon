import {describe, it, expect, vi} from 'vitest';
import {parseListings, mutualFundCatalog} from './discoverAssetCatalog';
vi.mock('../lib/marketProviders/coingecko', () => ({SYMBOL_TO_COINGECKO_ID: {BTC: 'bitcoin'}}));
describe('public listing parsing', () => {
  it('excludes test issues and footer records, maps share classes and ETFs', () => {
    const rows = parseListings('ACT Symbol|Security Name|Exchange|ETF|Test Issue\nBRK.B|Berkshire Hathaway|N|N|N\nSPY|SPDR S&P 500|P|Y|N\nTEST|Test|N|N|Y\nFile Creation Time: now||||', 'us_other');
    expect(rows.map(a => a.symbol)).toEqual(['BRK-B', 'SPY']);
    expect(rows[1].assetClass).toBe('etf');
  });
  it('parses quoted NSE names and trimmed headers', () => {
    const [asset] = parseListings('SYMBOL,NAME OF COMPANY, SERIES\nRELIANCE,"Reliance, Ltd",EQ', 'nse');
    expect(asset.symbol).toBe('RELIANCE.NS');
    expect(asset.name).toBe('Reliance, Ltd');
  });
  it('rejects an HTML error page', () => expect(() => parseListings('<html>Blocked</html>', 'nse')).toThrow());
});

describe('mutual fund catalog identity', () => {
  it('keeps separate plan ISINs, deduplicates identities and skips unresolved schemes', () => {
    const rows = mutualFundCatalog([
      {schemeCode: 1, schemeName: 'Fund Direct Growth', isinGrowth: 'INF846K01WO1', isinDivReinvestment: null},
      {schemeCode: 2, schemeName: 'Fund Regular Growth', isinGrowth: 'INF846K01WJ1', isinDivReinvestment: 'INF846K01WP8'},
      {schemeCode: 3, schemeName: 'Unresolved', isinGrowth: '-', isinDivReinvestment: null},
      {schemeCode: 1, schemeName: 'Fund Direct Growth', isinGrowth: 'INF846K01WO1', isinDivReinvestment: null},
    ]);
    expect(rows.map(r => r.symbol)).toEqual(['INF846K01WO1_MF', 'INF846K01WJ1_MF', 'INF846K01WP8_MF']);
    expect(rows[0]).toMatchObject({assetClass: 'mutual_fund', name: 'Fund Direct Growth', metadata: {scheme_code: 1, isin: 'INF846K01WO1'}});
    expect(rows[2].metadata.isin_option).toBe('reinvestment');
  });
});
