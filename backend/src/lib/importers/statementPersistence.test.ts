import {afterEach,beforeEach,describe,it,expect} from "vitest";
import {randomUUID} from "node:crypto";
import {prisma} from "../../prisma";
import {commitStatementReview,loadStatementReview,validStatementIsin} from "./statementAi";
let portfolioId:string,generationId:string,symbol:string;
beforeEach(async()=>{
 portfolioId=randomUUID();generationId=randomUUID();symbol='IN'+String(BigInt('0x'+randomUUID().replaceAll('-',''))%1000000000n).padStart(9,'0');for(let check=0;check<10;check++){if(validStatementIsin(symbol+check)){symbol+=check;break;}};const now=new Date();
 await prisma.portfolio.create({data:{id:portfolioId,name:'Statement review fixture',createdAt:now,updatedAt:now}});
 const priced={record_type:'trade',source_row:'1',isin:symbol,asset_name:'Example fund',account_ref:'fixture-folio',date:'2026-01-01',action:'BUY',quantity:2,unit_price:100,amount:200,currency:'INR',transaction_ref:portfolioId,description:'Purchase',confidence:'high'};
 const unpriced={...priced,record_type:'movement',source_row:'2',unit_price:null,action:'CREDIT'};
 const batch={document_type:'CAS',period_start:'2026-01-01',period_end:'2026-01-31',pages:[{page:1,page_type:'transactions',text:'Example source evidence',rows:[priced,unpriced],totals:[],warnings:[]}]};
 await prisma.ai_generations.create({data:{id:generationId,feature_name:'statement_ocr',provider:'fixture',model:'fixture',prompt_text:'fixture',response_text:JSON.stringify(batch),context_payload:{portfolio_id:portfolioId,file_sha256:'fixture-file',start_page:1},retrieval_metadata:{total_pages:1},payload_retention_state:'full',generation_parameters:{},created_at:now,updated_at:now}});
});
afterEach(async()=>{
 await prisma.transaction.deleteMany({where:{portfolioId}});await prisma.import_runs.deleteMany({where:{portfolio_id:portfolioId}});await prisma.ai_generations.deleteMany({where:{id:generationId}});await prisma.portfolio.delete({where:{id:portfolioId}});await prisma.asset.deleteMany({where:{symbol}});
});
describe('Claude review persistence',()=>{
 it('checks a saved review without writing ledger data',async()=>{
  const result=await commitStatementReview(portfolioId,[generationId],'fixture.pdf',true);
  expect(result).toMatchObject({preview:true,ready_trades:1,rows_retained_for_review:1});
  expect(await prisma.transaction.count({where:{portfolioId}})).toBe(0);
 });
 it('stores priced audit history, retains unpriced source evidence and prevents reimport duplicates',async()=>{
  const result=await commitStatementReview(portfolioId,[generationId],'fixture.pdf');
  expect(result).toMatchObject({rows_imported:1,rows_retained_for_review:1});
  const transaction=await prisma.transaction.findFirstOrThrow({where:{portfolioId}});
  expect(transaction.kind).toBe('statement_trade');expect(Number(transaction.price)).toBe(100);
  expect(await prisma.position.count({where:{portfolioId}})).toBe(0);
  const review=await loadStatementReview(portfolioId,'import_run_id' in result?result.import_run_id:'');
  expect(review.pages[0].rows).toHaveLength(2);expect(review.pages[0].rows[1].import_issue).toContain('retained in review');
  expect(await commitStatementReview(portfolioId,[generationId],'overlap.pdf')).toMatchObject({rows_imported:0,duplicates:1});
 });
 it('rejects another portfolio using the review',async()=>{
  await expect(commitStatementReview(randomUUID(),[generationId],'fixture.pdf')).rejects.toThrow('another portfolio');
 });
});
