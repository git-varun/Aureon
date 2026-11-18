import {describe,it,expect} from "vitest";
import {parseEpfPages} from "./epfImport";
const page=(member="TESTMEMBER0001")=>({text:`EPF Passbook [ Financial Year - 2026-2027 ]\nEstablishment ID/Name TEST / Example Employer\nMember ID/Name ${member} / Example Member\nUAN 100000000001\nPrinted On : 18-11-2026\nCR`,tables:[[
  ["OB Int. Updated upto 31/03/2026","10000","3000","5000"],
  ["Mar-2026 01-04-2026","CR","15000","15000","1800","550","1250"],
  ["Closing Balance as on 31/03/2027","11800","3550","6250"],
]]});
describe("EPFO populated passbook parsing",()=>{
 it("reads combined wage/date cells and dashed dates without adding EPS to EPF",()=>{
  const result=parseEpfPages([page()]);
  expect(result.transactions).toHaveLength(1);
  expect(result.transactions[0]).toMatchObject({amount:2350,type:"BUY",date:new Date("2026-04-01T00:00:00Z")});
  expect(result.holdings[0].current_value).toBe(15350);
  expect(result.summary.pension_balance).toBe(6250);
  expect(result.summary.page2_cross_check_ok).toBeNull();
 });
 it("uses the printed observation date instead of a future year-end label",()=>{
  expect(parseEpfPages([page()]).holdings[0].as_of_date).toEqual(new Date("2026-11-18T00:00:00Z"));
 });
 it("keeps two member IDs separate under the same UAN",()=>{
  expect(parseEpfPages([page("MEMBER1")]).holdings[0].symbol).not.toBe(parseEpfPages([page("MEMBER2")]).holdings[0].symbol);
 });
 it("produces the same transaction key when a statement is reuploaded",()=>{
  expect(parseEpfPages([page()]).transactions[0].broker_reference).toBe(parseEpfPages([page()]).transactions[0].broker_reference);
 });
 it("does not silently accept unreadable contribution rows",()=>{
  const input=page();input.tables[0].splice(1,1);
  expect(()=>parseEpfPages([input])).toThrow("contains transactions");
 });
});

describe('EPF transfer evidence and totals',()=>{
 it('captures a prior member transfer without attaching it to the next contribution',()=>{
  const input=page();input.tables[0].splice(1,0,['TRANSFER IN - SAME OFFICE'],['(Old Member Id-'],['Jul-2026 01-08-2026','CR','0','0','10000','3000','0'],[':TNMAS00000000000000001'],[')']);
  const result=parseEpfPages([input]);
  expect(result.transfers).toHaveLength(1);
  expect(result.transactions.map(t=>t.event_type)).toEqual(["transfer","contribution"]);
  expect(result.transfers[0]).toMatchObject({amount:13000,interest_only:false});
  expect(result.transactions[1].description).not.toContain('Transfer from');
 });
 it('blocks a statement whose declared account totals do not add up',()=>{
  const input=page();input.tables[0].push(['Total Contributions','1800','550','1250'],['Total Transfer-Ins','0','0','0'],['Total Withdrawals','0','0','0'],['Int. Updated upto 31/03/2027','100','0','0']);
  expect(()=>parseEpfPages([input])).toThrow('does not reconcile');
 });
});

it('blocks missing detailed rows even if printed closing totals reconcile',()=>{
 const input=page();input.tables[0][2]=["Closing Balance as on 31/03/2027","14000","4000","6250"];
 input.tables[0].push(["Total Contributions","4000","1000","1250"],["Total Transfer-Ins","0","0","0"],["Total Withdrawals","0","0","0"],["Int. Updated upto 31/03/2027","0","0","0"]);
 expect(()=>parseEpfPages([input])).toThrow('detailed transaction rows');
});
