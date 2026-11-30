import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import express from "express";
import type {AddressInfo} from "node:net";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { PrismaClient } from "../../generated/prisma";
import { DEFAULT_USER_ID } from "../users";
import { MAX_BACKUP_BYTES, validateBundle } from "./contract";
import { preflightLegacy, validateLegacy } from "./legacy";
import { exportPersonalBackup, restorePersonalBackup } from "./personalBackup";

// Both sides are newly migrated, uniquely named databases. The shared test
// database only opens the administrative connection used to create them.
const admin = new PrismaClient();
const disposable: {name:string; db:PrismaClient}[] = [];
let source:PrismaClient, destination:PrismaClient;
async function freshDatabase(label:string) {
  const url=new URL(process.env.DATABASE_URL!);
  if (!["localhost","127.0.0.1"].includes(url.hostname) || !url.pathname.includes("test")) throw Error("Recovery fixture requires local TEST_DATABASE_URL");
  const name="aureon_recovery_test_"+label+"_"+randomUUID().replaceAll("-","");
  await admin.$executeRawUnsafe("CREATE DATABASE "+name+" TEMPLATE template0");
  url.pathname="/"+name;
  const db=new PrismaClient({datasourceUrl:url.href});
  disposable.push({name,db});
  execFileSync("bun",["node_modules/prisma/build/index.js","migrate","deploy"],{env:{...process.env,DATABASE_URL:url.href},stdio:"pipe"});
  return db;
}
beforeAll(async()=>{
  source=await freshDatabase("src");
  destination=await freshDatabase("dst");
  await seedSource(source);
},60000);
afterAll(async()=>{
  for(const {name,db} of disposable){
    await db.$disconnect();
    await admin.$executeRawUnsafe("DROP DATABASE "+name);
  }
  await admin.$disconnect();
});

const id=()=>randomUUID();
const portfolio=id(), manual=id(), nps=id(), epf=id(), future=id(), run=id(), generation=id(), rec=id(), ledger=id(), watch=id();
const ts="2026-09-05T12:30:00.123456Z";
const precise="12345678901234567890.123456789012345678901";
const day=new Date(ts);
const dates={createdAt:day,updatedAt:day};
const stamps={created_at:day,updated_at:day};

async function seedSource(db:PrismaClient) {
  await db.user.create({data:{id:DEFAULT_USER_ID,email:"fixture@local",firstName:"Fixture",isActive:true,...dates}});
  await db.user_preferences.create({data:{id:id(),user_id:DEFAULT_USER_ID,monthly_saving:precise,swing_trading_enabled:false,...stamps}});
  await db.allocation_targets.create({data:{id:57,asset_class:"epf",target_pct:22}});
  await db.web_notifications.create({data:{id:id(),user_id:DEFAULT_USER_ID,title:"Review",message:"Read the statement",type:"review",read:true,...stamps}});
  await db.portfolio.create({data:{id:portfolio,name:"Retirement",portfolioType:"retirement",baseCurrency:"INR",...dates}});
  await db.portfolio.create({data:{id:id(),name:"Retirement",isArchived:true,...dates}});
  const assets=[
    {id:manual,symbol:"MANUAL-FIX",assetClass:"property",metadata:{sector:"Manual"}},
    {id:nps,symbol:"NPS-FIX",assetClass:"nps",metadata:{currency:"INR"}},
    {id:epf,symbol:"EPF-FIX",assetClass:"epf",metadata:{currency:"INR"}},
    {id:future,symbol:"ETH",assetClass:"crypto",metadata:{currency:"USD"}},
  ];
  for(const a of assets){
    await db.asset.create({data:{...a,name:a.symbol,...dates}});
    await db.assetSnapshot.create({data:{assetId:a.id,price:precise,payload:{source_document:"fixture-reconciliation",instrument:a.symbol},...dates}});
    await db.position.create({data:{id:id(),portfolioId:portfolio,assetId:a.id,symbol:a.symbol,quantity:precise,avgBuyPrice:"1.000001",
      wallet:a.id===future?"usdm":"spot",...(a.id===future?{side:"SHORT",marginUsd:"8.123",unrealizedPnl:"-1.2",leverage:"7.12",liquidationPrice:"2381.91"}:{}),...dates}});
  }
  await db.latestQuote.createMany({data:[
    {assetId:manual,symbol:"MANUAL-FIX",price:precise,provider:null,...dates},
    {assetId:nps,symbol:"NPS-FIX",price:"17.123456",provider:"nps_statement",...dates},
    {assetId:future,symbol:"ETH",price:"2000",provider:"binance",...dates},
  ]});
  await db.ai_generations.create({data:{id:generation,user_id:DEFAULT_USER_ID,feature_name:"statement_ocr",provider:"claude_cli",model:"fixture-record",
    prompt_text:"Fixture extracted text",context_payload:{portfolio_id:portfolio,file_sha256:"a".repeat(64)},response_text:'{"pages":[]}',generation_parameters:{},payload_retention_state:"full",...stamps}});
  await db.ai_evaluations.create({data:{id:id(),generation_id:generation,faithfulness_score:"0.998",data_reference_validated:true,...stamps}});
  await db.ai_feedback.create({data:{id:id(),generation_id:generation,user_id:DEFAULT_USER_ID,rating:4,...stamps}});
  await db.ai_briefings.create({data:{id:id(),briefing_type:"daily",content:{text:"Stored briefing"},model_used:"fixture-record",...stamps}});
  await db.ai_briefings.create({data:{id:id(),briefing_type:"daily",content:{text:"Explicit test mock"},model_used:"mock",...stamps}});
  await db.import_runs.create({data:{id:run,portfolio_id:portfolio,source:"cdsl_ai_history",filename:"fixture.pdf",status:"PARTIAL",review_payload:{generation_ids:[generation]},
    rows_committed:1,rows_skipped:2,started_at:day,duration_ms:123,...stamps}});
  await db.recommendations.create({data:{id:rec,asset_id:nps,recommendation_state:"hold",confidence_score:"0.950001",status:"closed",version:"v2",...stamps}});
  await db.recommendation_explanations.create({data:{recommendation_id:rec,rules_matched:["cash"],reasoning:"Fixture",confidence_factors:{risk:3}}});
  await db.transaction.createMany({data:[
    {id:ledger,symbol:"NPS-FIX",assetId:nps,broker:"nps",kind:"contribution",recommendationId:rec,importRunId:run},
    {id:id(),symbol:"EPF-FIX",assetId:epf,broker:"epf",kind:"epf_transfer"},
    {id:id(),symbol:"MANUAL-FIX",assetId:manual,broker:"manual",kind:"valuation"},
  ].map(t=>({...t,portfolioId:portfolio,transactionType:"BUY",quantity:precise,price:"8.29001",transactionDate:day,fees:0,taxes:0,...dates}))});
  await db.$executeRaw`UPDATE portfolio.transactions SET transaction_date=${ts}::timestamp WHERE id=${ledger}::uuid`;
  await db.$executeRaw`UPDATE ai.ai_generations SET generation_parameters='{"precision":12345678901234567890.987654321}'::jsonb WHERE id=${generation}::uuid`;
  await db.recommendation_outcomes.create({data:{recommendation_id:rec,ledger_transaction_id:ledger,status:"accepted",action_taken_at:day,realized_impact:"-0.0045"}});
  await db.snapshots.create({data:{portfolio_id:portfolio,cash_balance:null,market_value:precise,...stamps}});
  await db.snapshot_history.create({data:{id:id(),portfolio_id:portfolio,captured_on:day,market_value:precise,created_at:day}});
  await db.broker_wallet_balances.create({data:{id:id(),portfolio_id:portfolio,broker:"binance",wallet:"usdm",asset:"USDT",balance:precise,updated_at:day}});
  await db.binance_backfill_progress.create({data:{id:id(),portfolio_id:portfolio,symbol:"ETH",last_from_id:9007199254740999n,trades_fetched:123,trades_imported:121,done:true,...stamps}});
  await db.watchlists.create({data:{id:watch,user_id:DEFAULT_USER_ID,name:"Retirement watch",...stamps}});
  await db.watchlistSymbol.create({data:{id:id(),watchlistId:watch,symbol:"NPS-FIX",alertPrice:"17.2345",alertDirection:"gte",alertTriggered:true,createdAt:day}});
  await db.market_themes.create({data:{id:id(),theme_id:"mine",name:"Fixture",desc:"My theme",symbols:["NPS-FIX"],ret1m:0,owner_id:DEFAULT_USER_ID,is_public:false,...stamps}});
  await db.theme_weights.create({data:{id:id(),theme_id:"mine",symbol:"NPS-FIX",weight:1,effective_date:"2026-09-05",created_at:day}});
}

it("restores all personal sections into a separate migrated database, preserving exact values and references",async()=>{
  const bundle=await exportPersonalBackup(source);
  expect(Object.keys(bundle.sections)).toHaveLength(26);
  expect(Object.values(bundle.sections).every(rows=>rows.length>0)).toBe(true);
  expect(bundle.sections.latest_quotes.map(r=>r.symbol)).toEqual(["MANUAL-FIX","NPS-FIX"]);
  expect(bundle.sections.ai_briefings).toHaveLength(1);
  const roundTrip=validateBundle(JSON.parse(JSON.stringify(bundle)));
  const preview=await restorePersonalBackup(destination,roundTrip,false);
  expect(preview).toMatchObject({status:"dry_run",positions_count:4,portfolios_count:2});
  expect(await destination.user.count()).toBe(0);
  expect(await destination.position.count()).toBe(0);
  await restorePersonalBackup(destination,roundTrip,true);
  expect((await exportPersonalBackup(destination)).sections).toEqual(bundle.sections);
  expect(bundle.sections.transactions.find(t=>t.id===ledger)).toMatchObject({transaction_date:ts,quantity:precise,recommendation_id:rec,import_run_id:run});
  expect(bundle.sections.binance_backfill_progress[0].last_from_id).toBe("9007199254740999");
  expect(bundle.sections.ai_generations[0].generation_parameters).toContain("12345678901234567890.987654321");
  const snapshot=await destination.assetSnapshot.findUniqueOrThrow({where:{assetId:future}});
  expect(snapshot.price?.toFixed()).toBe(precise);
  expect(snapshot.payload).toEqual({source_document:"fixture-reconciliation",instrument:"ETH"});
  expect(await destination.recommendation_outcomes.findUnique({where:{recommendation_id:rec}})).toMatchObject({ledger_transaction_id:ledger});
  expect(await destination.position.findFirst({where:{wallet:"usdm"}})).toMatchObject({side:"SHORT",symbol:"ETH"});
  await restorePersonalBackup(destination,roundTrip,true);
  expect((await exportPersonalBackup(destination)).sections).toEqual(bundle.sections);
  expect(await destination.allocation_targets.create({data:{asset_class:"cash",target_pct:1}})).toMatchObject({id:58});
},60000);

it("rejects broken references, unsupported fields and destination collisions before writes",async()=>{
  const bundle=await exportPersonalBackup(source);
  await restorePersonalBackup(destination,bundle,true);
  const invalid=structuredClone(bundle);
  invalid.sections.transactions[0].import_run_id=id();
  expect(()=>validateBundle(invalid)).toThrow(/Unresolved/);
  expect(()=>validateBundle({...bundle,provider_configs:[]})).toThrow(/unexpected/);
  const changed=structuredClone(bundle);
  await destination.asset.update({where:{id:future},data:{symbol:"EXISTING-TICKER"}});
  changed.sections.users[0].first_name="Must not commit";
  for(const confirm of [false,true]) await expect(restorePersonalBackup(destination,changed,confirm)).rejects.toThrow(/conflict/i);
  expect((await destination.user.findUniqueOrThrow({where:{id:DEFAULT_USER_ID}})).firstName).toBe("Fixture");
  await destination.asset.update({where:{id:future},data:{symbol:"ETH"}});
});

it("refuses ambiguous v3 names, occupied portfolios and missing history references",async()=>{
  const legacy={version:"3.0.0",portfolios:[{name:"Retirement",transactions:[]}]};
  expect(()=>validateLegacy(legacy)).not.toThrow();
  await expect(preflightLegacy(source,legacy)).rejects.toThrow(/multiple/);
  await source.portfolio.updateMany({where:{isArchived:true},data:{name:"Archived"}});
  await expect(preflightLegacy(source,legacy)).rejects.toThrow(/occupied/);
  expect(()=>validateLegacy({...legacy,ai_feedback:[{rating:3,generation_id:id()}]})).toThrow(/Unresolved/);
});

it("downloads v4 and validates the actual multipart preview and confirmation against a disposable database",async()=>{
  // Route singletons are bound only to the disposable fixture. Receipts and
  // cache invalidation are separately tested Redis operations.
  await restorePersonalBackup(destination,await exportPersonalBackup(source),true);
  vi.doMock("../../prisma",async(importOriginal)=>({...await importOriginal<typeof import("../../prisma")>(),prisma:destination}));
  vi.doMock("../settings/resetRedis",()=>({storeBackupReceipt:vi.fn()}));
  vi.doMock("../portfolioCache",()=>({invalidatePortfolioCaches:vi.fn()}));
  const {backupRouter}=await import("../../routes/portfolio/backup");
  const {errorHandler}=await import("../errorHandler");
  const app=express();
  app.use("/portfolio",backupRouter);
  app.use(errorHandler);
  const server=app.listen(0,"127.0.0.1");
  await new Promise<void>(resolve=>server.once("listening",resolve));
  const url="http://127.0.0.1:"+(server.address() as AddressInfo).port+"/portfolio";
  async function upload(json:string,confirm:boolean) {
    const form=new FormData();
    form.append("file",new Blob([json],{type:"application/json"}),"fixture.json");
    return fetch(url+"/restore?confirm="+confirm,{method:"POST",body:form});
  }
  try {
    const response=await fetch(url+"/backup");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-disposition")).toMatch(/attachment.*aureon_backup_/);
    expect(response.headers.get("x-backup-receipt")).toBeTruthy();
    const bundle=validateBundle(await response.json());
    bundle.sections.users[0].first_name="Restored";
    const text=JSON.stringify(bundle);
    const limit=MAX_BACKUP_BYTES-Buffer.byteLength(text);
    expect((await upload(text+" ".repeat(limit),false)).status).toBe(200);
    expect((await upload(text+" ".repeat(limit+1),false)).status).toBe(413);
    expect((await destination.user.findUniqueOrThrow({where:{id:DEFAULT_USER_ID}})).firstName).toBe("Fixture");
    const collision=await destination.asset.update({where:{id:future},data:{symbol:"COLLISION"}});
    expect((await upload(text,true)).status).toBe(409);
    expect((await destination.user.findUniqueOrThrow({where:{id:DEFAULT_USER_ID}})).firstName).toBe("Fixture");
    await destination.asset.update({where:{id:collision.id},data:{symbol:"ETH"}});
    expect((await upload(text,true)).status).toBe(200);
    expect((await destination.user.findUniqueOrThrow({where:{id:DEFAULT_USER_ID}})).firstName).toBe("Restored");
    const legacy={version:"3.0.0",portfolios:[{name:"Legacy fixture",transactions:[{symbol:"LEGACY",type:"BUY",qty:2,price:7,date:"2026-09-05"}]}]};
    const legacyPreview=await upload(JSON.stringify(legacy),false);
    expect(await legacyPreview.json()).toMatchObject({status:"dry_run",warnings:[expect.stringContaining("Version 3")]});
    expect((await upload(JSON.stringify(legacy),true)).status).toBe(200);
    expect((await upload(JSON.stringify(legacy),true)).status).toBe(409);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve=>server.close(()=>resolve()));
    vi.doUnmock("../../prisma");
    vi.doUnmock("../settings/resetRedis");
    vi.doUnmock("../portfolioCache");
  }
},60000);

it("rolls back earlier profile and ledger changes when a late insert fails",async()=>{
  const bundle=await exportPersonalBackup(source);
  await restorePersonalBackup(destination,bundle,true);
  const extra=await destination.transaction.create({data:{
    id:id(),portfolioId:portfolio,symbol:"ETH",assetId:future,transactionType:"BUY",kind:"trade",quantity:1,price:2,
    transactionDate:day,fees:0,taxes:0,...dates,
  }});
  const extraPortfolio=await destination.portfolio.create({data:{id:id(),name:"Other account",...dates}});
  bundle.sections.users[0].first_name="Rolled back";
  const preview=await restorePersonalBackup(destination,bundle,false);
  expect(preview.existing_transactions_to_delete).toBe(1);
  await destination.$executeRawUnsafe("CREATE FUNCTION public.reject_recovery_fixture() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'recovery fixture injected failure'; END $$");
  await destination.$executeRawUnsafe("CREATE TRIGGER reject_recovery_fixture BEFORE INSERT OR UPDATE ON market.theme_weights FOR EACH ROW EXECUTE FUNCTION public.reject_recovery_fixture()");
  try {
    await expect(restorePersonalBackup(destination,bundle,true)).rejects.toThrow(/recovery fixture injected failure/);
    expect((await destination.user.findUniqueOrThrow({where:{id:DEFAULT_USER_ID}})).firstName).toBe("Fixture");
    expect(await destination.transaction.count({where:{id:extra.id}})).toBe(1);
  } finally {
    await destination.$executeRawUnsafe("DROP TRIGGER reject_recovery_fixture ON market.theme_weights");
  }
  await restorePersonalBackup(destination,bundle,true);
  expect(await destination.transaction.count({where:{id:extra.id}})).toBe(0);
  expect(await destination.portfolio.count({where:{id:extraPortfolio.id}})).toBe(1);
});
