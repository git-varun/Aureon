import {describe, it, expect, vi} from 'vitest';
import {parseListings} from './discoverAssetCatalog';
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
