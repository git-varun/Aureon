import {describe, it, expect, afterAll, beforeAll} from 'vitest';
import {v4 as uuid} from 'uuid';
import {testPrisma} from '../../testUtils/testPrisma';
import {searchAssets} from './assets';
import {getUniverse} from './market';
const id = uuid(), symbol = `SEARCH${id.slice(0, 6).toUpperCase()}.NS`, name = `UnheldCaseExample ${id}`;
beforeAll(async () => { const now = new Date(); await testPrisma.asset.create({data: {id, symbol, name, assetClass: 'equity', isTracked: false, createdAt: now, updatedAt: now}}); });
afterAll(async () => { await testPrisma.asset.deleteMany({where: {id}}); });
describe('database-wide asset search', () => {
  it('finds an untracked, unheld asset by mixed-case name and returns the palette contract', async () => {
    const result = await searchAssets(name.toLowerCase());
    expect(result.data).toEqual(expect.arrayContaining([expect.objectContaining({symbol, sym: symbol, name, exchange: 'NSE'})]));
  });
  it('applies regional explorer filtering before limiting database results', async () => {
    expect((await getUniverse(name.toLowerCase(), 'IN')).map(a => a.sym)).toContain(symbol);
    expect((await getUniverse(name.toLowerCase(), 'US')).map(a => a.sym)).not.toContain(symbol);
  });
});
