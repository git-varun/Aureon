import {describe,it,expect} from "vitest";
import {statementRowIssue,validateStatementCoverage,statementBatchSchema,type StatementRow} from "./statementAi";
const row:StatementRow={page:1,record_type:"trade",source_row:"1",isin:"INF109K012M7",asset_name:"Example fund",account_ref:"fixture-account",date:"2026-01-01",action:"BUY",quantity:2,unit_price:100,amount:200,currency:"INR",transaction_ref:"txn1",description:"Purchase",confidence:"high"};
describe("statement evidence validation",()=>{
 it("permits explicitly priced, reconciled trades",()=>expect(statementRowIssue(row)).toBeNull());
 it("normalizes a source redemption sign without changing its SELL side",()=>{expect(statementRowIssue({...row,action:"SELL",quantity:-2,amount:-200})).toBeNull();expect(statementRowIssue({...row,quantity:-2})).toContain("Quantity");});
 it("keeps unpriced movements in review instead of making zero-price buys",()=>expect(statementRowIssue({...row,record_type:"movement",unit_price:null,action:"CREDIT"})).toContain("retained in review"));
 it("does not silently import unreadable, undated or unpriced rows",()=>{
  expect(statementRowIssue({...row,confidence:"low"})).toContain("review");
  expect(statementRowIssue({...row,date:"2026-02-31"})).toContain("date");
  expect(statementRowIssue({...row,unit_price:null})).toContain("price");
 });
 it("rejects inconsistent totals",()=>expect(statementRowIssue({...row,amount:400})).toContain("does not reconcile"));
 it("requires complete, unique source page coverage",()=>{
  const batch=statementBatchSchema.parse({document_type:"CAS",period_start:null,period_end:null,pages:[{page:1,page_type:"transactions",text:"fixture",rows:[],totals:[],warnings:[]}]});
  expect(()=>validateStatementCoverage(batch,[1,2])).toThrow("omitted");
  expect(()=>validateStatementCoverage({...batch,pages:[...batch.pages,...batch.pages]},[1,2])).toThrow("duplicated");
 });
});
