import {describe,it,expect} from 'vitest';
import {parseNpsStatement} from './npsImport';
const fixture=(value=1000,closing=10,nav='100')=>Buffer.from([
'Tier I Account',"PRAN,'100000000001",'Investment Details - Scheme Wise Summary',
'Particulars,Value,Units,NAV as on 31-Mar-2026',`Example SCHEME E - TIER I,${value},10,${nav}`,'',
'Transaction Details','Example SCHEME E - TIER I','Date,Particulars,Amount,NAV,Units',
'01-Apr-2025,Opening balance,,,5','01-May-2025,By Voluntary Contributions,500,100,5',`31-Mar-2026,Closing Balance,,,${closing}`,
].join('\n'));
describe('NPS source reconciliation',()=>{
 it('checks scheme value and unit movements against the source',async()=>{
  const result=await parseNpsStatement(fixture());
  expect(result.summary).toMatchObject({reported_value:1000,calculated_value:1000,reconciliation:{status:'matched',scheme_balances_checked:1}});
  expect(result.transactions).toHaveLength(1);expect(result.source_rows.length).toBeGreaterThan(0);
 });
 it('blocks a mismatching reported scheme value',async()=>await expect(parseNpsStatement(fixture(1500))).rejects.toThrow('units × NAV'));
 it('blocks a missing scheme NAV instead of making a zero value',async()=>await expect(parseNpsStatement(fixture(1000,10,''))).rejects.toThrow('units × NAV'));
 it('blocks unbalanced source unit movements',async()=>await expect(parseNpsStatement(fixture(1000,12))).rejects.toThrow('closing units'));
});
