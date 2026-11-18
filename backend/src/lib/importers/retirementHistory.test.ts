import {beforeEach,afterEach,describe,it,expect} from "vitest";
import {randomUUID} from "node:crypto";
import {prisma} from "../../prisma";
import {persistRetirementHistory,previewRetirementHistory,type RetirementStatement} from "./retirementHistory";
let portfolioId:string,runId:string,prefix:string;
const statement=(date:string,quantity=10,letter="E",tier=1,txnQty=8):RetirementStatement=>({
 holdings:[{symbol:`${prefix}-${letter}-T${tier}`,name:`Example Scheme ${letter}`,tier,quantity,current_nav:120,as_of_date:new Date(date)}],
 transactions:[{symbol:`${prefix}-${letter}-T${tier}`,type:"BUY",quantity:txnQty,price:100,amount:txnQty*100,date:new Date("2024-11-01"),description:"Contribution",broker_reference:`${prefix}-${letter}-T${tier}|2024-11-01|Contribution`}],summary:{},
});
const save=(data:RetirementStatement)=>prisma.$transaction(tx=>persistRetirementHistory(tx,portfolioId,runId,"nps",data),{timeout:30000});
beforeEach(async()=>{
 portfolioId=randomUUID();runId=randomUUID();prefix=`NPS-TEST${portfolioId.slice(0,8)}`.toUpperCase();const now=new Date();
 await prisma.portfolio.create({data:{id:portfolioId,name:"Retirement history fixture",createdAt:now,updatedAt:now}});
 await prisma.import_runs.create({data:{id:runId,portfolio_id:portfolioId,source:"nps",filename:"fixture.csv",status:"RUNNING",rows_committed:0,rows_skipped:0,started_at:now,duration_ms:0,created_at:now,updated_at:now}});
});
afterEach(async()=>{
 await prisma.transaction.deleteMany({where:{portfolioId}});await prisma.position.deleteMany({where:{portfolioId}});
 await prisma.import_runs.deleteMany({where:{portfolio_id:portfolioId}});await prisma.portfolio.delete({where:{id:portfolioId}});
 const assets=await prisma.asset.findMany({where:{symbol:{startsWith:prefix}}});
 await prisma.latestQuote.deleteMany({where:{symbol:{startsWith:prefix}}});await prisma.assetSnapshot.deleteMany({where:{assetId:{in:assets.map(a=>a.id)}}});await prisma.asset.deleteMany({where:{symbol:{startsWith:prefix}}});
});
describe("retirement history reconciliation",()=>{
 it("previews records without writing ledger, balances or positions",async()=>{
  const result=await previewRetirementHistory(prisma,portfolioId,"nps",statement("2026-03-31"));
  expect(result.transactions_new).toBe(1);expect(result.observation_dates).toEqual(["2026-03-31"]);
  expect(await prisma.transaction.count({where:{portfolioId}})).toBe(0);expect(await prisma.position.count({where:{portfolioId}})).toBe(0);
 });
 it("adds older history without replacing a newer account balance or quantity",async()=>{
  await save(statement("2026-03-31",10));
  const result=await save(statement("2025-03-31",5,"E",1,3));
  expect(result).toMatchObject({transactions_committed:1,older_snapshots_skipped:1});
  const position=await prisma.position.findFirstOrThrow({where:{portfolioId}});expect(Number(position.quantity)).toBe(10);
  const snapshot=await prisma.transaction.findFirstOrThrow({where:{portfolioId,kind:"broker_snapshot"}});expect(snapshot.transactionDate).toEqual(new Date("2026-03-31"));
  expect(Number((await prisma.latestQuote.findUniqueOrThrow({where:{symbol:`${prefix}-E-T1`}})).price)).toBe(120);
 });
 it("skips reuploaded transactions and previews them as already saved",async()=>{
  const data=statement("2026-03-31");await save(data);
  expect(await save(data)).toMatchObject({transactions_committed:0,transactions_skipped:1});
  expect((await previewRetirementHistory(prisma,portfolioId,"nps",data)).transactions_new).toBe(0);
 });
 it("retains distinct same-day amounts instead of deduplicating only by date/description",async()=>{
  const data=statement("2026-03-31");const another={...data.transactions[0],quantity:3,amount:300};data.transactions.push(another);
  expect(await save(data)).toMatchObject({transactions_committed:2});
 });
 it("does not close Tier I schemes when Tier II is imported",async()=>{
  await save(statement("2025-03-31",10,"E",1));await save(statement("2026-03-31",4,"C",2));
  expect(await prisma.position.count({where:{portfolioId}})).toBe(2);
 });
 it("does not resurrect a merged scheme by importing an older statement later",async()=>{
  await save(statement("2025-03-31",4,"A"));await save(statement("2026-03-31",10,"C"));await save(statement("2025-03-31",4,"A"));
  expect(await prisma.position.count({where:{portfolioId,symbol:`${prefix}-A-T1`}})).toBe(0);
  expect(await prisma.position.count({where:{portfolioId,symbol:`${prefix}-C-T1`}})).toBe(1);
 });
});

const epf=(symbol:string,value:number,date:string):RetirementStatement=>({holdings:[{symbol,name:'EPF fixture',uan:'fixture',member_id:symbol,member_name:'fixture',establishment_name:null,quantity:1,current_value:value,as_of_date:new Date(date)}],transactions:[],summary:{}});
const saveEpf=(data:RetirementStatement)=>prisma.$transaction(tx=>persistRetirementHistory(tx,portfolioId,runId,'epf',data),{timeout:30000});
describe('EPF member transfer reconciliation',()=>{
 it('closes a covered old balance and prevents an old upload from resurrecting it',async()=>{
  const old=prefix+'-OLD',current=prefix+'-CURRENT';
  await saveEpf(epf(old,40000,'2023-03-31'));
  const data=epf(current,80000,'2026-03-31');data.transfers=[{source_symbol:old,destination_symbol:current,date:new Date('2024-09-01'),amount:45000,interest_only:false}];
  expect(await saveEpf(data)).toMatchObject({transferred_accounts_closed:1});
  await saveEpf(epf(old,40000,'2023-03-31'));await saveEpf(data);
  expect(await prisma.position.count({where:{portfolioId,symbol:old}})).toBe(0);
  expect(await prisma.position.count({where:{portfolioId,symbol:current}})).toBe(1);
  expect(await prisma.transaction.count({where:{portfolioId,kind:'epf_transfer'}})).toBe(1);
 });
 it('handles the destination file arriving before the source history',async()=>{
  const old=prefix+'-OLD',current=prefix+'-CURRENT';const data=epf(current,80000,'2026-03-31');
  data.transfers=[{source_symbol:old,destination_symbol:current,date:new Date('2024-09-01'),amount:45000,interest_only:false}];
  await saveEpf(data);await saveEpf(epf(old,40000,'2023-03-31'));
  expect(await prisma.position.count({where:{portfolioId,symbol:old}})).toBe(0);
 });
 it('keeps a partial transfer or interest-only credit from closing a larger source balance',async()=>{
  const old=prefix+'-OLD',current=prefix+'-CURRENT';await saveEpf(epf(old,40000,'2023-03-31'));const data=epf(current,80000,'2026-03-31');
  data.transfers=[{source_symbol:old,destination_symbol:current,date:new Date('2024-09-01'),amount:1000,interest_only:false},{source_symbol:old,destination_symbol:current,date:new Date('2025-03-01'),amount:45000,interest_only:true}];
  await saveEpf(data);expect(await prisma.position.count({where:{portfolioId,symbol:old}})).toBe(1);
 });
});
