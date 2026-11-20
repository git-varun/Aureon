import {lockLedgerImport} from "./ledgerImportLock";
import {createHash, randomUUID} from "node:crypto";
import type {Prisma, Transaction} from "../../generated/prisma";
import {ensureAssetExists} from "../assets";
import {recalculatePosition} from "../positions";
import {ImportParseError} from "./errors";
import type {NpsHolding,NpsTxn} from "./npsImport";
import type {EpfHolding,EpfTxn,EpfTransfer} from "./epfImport";

type Db = Prisma.TransactionClient;
export type RetirementSource = "nps"|"epf";
export interface RetirementStatement {
  holdings:(NpsHolding|EpfHolding)[];
  transactions:(NpsTxn|EpfTxn)[];
  summary:object;
  transfers?:EpfTransfer[];
  source_sha256?:string;
  source_rows?:string[][];
  source_pages?:string[];
}
function normalized(source:RetirementSource,statement:RetirementStatement) {
  return statement.transactions.map(t=>{
    const quantity = "quantity" in t ? t.quantity : 1;
    const price = "price" in t ? t.price : t.amount;
    const legacy = t.broker_reference;
    const key = `history:v2:${createHash("sha256").update([source,legacy,quantity,price,t.type].join("|")).digest("hex")}`;
    return {...t,quantity,price,legacy,key};
  });
}
function alreadySaved(existing:Transaction[],row:ReturnType<typeof normalized>[number]) {
  return existing.some(t=>t.brokerReference === row.key || (t.brokerReference === row.legacy && Number(t.quantity) === row.quantity && Number(t.price) === row.price));
}
async function existingRows(db:Db,portfolioId:string,source:RetirementSource,rows:ReturnType<typeof normalized>) {
  return db.transaction.findMany({where:{portfolioId,broker:source,brokerReference:{in:rows.flatMap(row=>[row.key,row.legacy])}}});
}
export async function previewRetirementHistory(db:Db,portfolioId:string,source:RetirementSource,statement:RetirementStatement) {
  const rows = normalized(source,statement);
  const existing = await existingRows(db,portfolioId,source,rows);
  const dates = rows.map(row=>row.date.toISOString().slice(0,10)).sort();
  const seen = new Set<string>();
  const keys = rows.map(row=>{
    const duplicate = seen.has(row.key) || alreadySaved(existing,row);
    seen.add(row.key);
    return {key:row.key,duplicate};
  });
  const observations = statement.holdings.map(h=>h.as_of_date?.toISOString().slice(0,10)).filter(Boolean);
  return {preview:true,source,holdings_count:statement.holdings.length,transactions_parsed:rows.length,transactions_new:keys.filter(k=>!k.duplicate).length,transactions_skipped:keys.filter(k=>k.duplicate).length,transaction_keys:keys,first_date:dates[0]||null,last_date:dates.at(-1)||null,observation_dates:[...new Set(observations)],warnings:"warnings" in statement.summary && Array.isArray(statement.summary.warnings) ? statement.summary.warnings : [],summary:statement.summary};
}

/** History is append-only. Latest dated account snapshots remain authoritative
 * even when older statements are subsequently used to fill ledger gaps. */
export async function persistRetirementHistory(db:Db,portfolioId:string,runId:string,source:RetirementSource,statement:RetirementStatement) {
  await lockLedgerImport(db,portfolioId);
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${portfolioId}),hashtext(${source}))`;
  const rows = normalized(source,statement);
  const existing = await existingRows(db,portfolioId,source,rows);
  const seen = new Set<string>();
  const symbols = new Set<string>();
  let committed=0,skipped=0,holdingsUpdated=0,olderSnapshots=0;
  const now = new Date();
  // Transfer evidence survives upload order and remains outside contributions
  // and position replay. Only balances dated before a covering transfer close.
  for(const transfer of statement.transfers || []) {
    if(transfer.interest_only)continue;
    const key=`epf-transfer:${createHash("sha256").update(JSON.stringify(transfer)).digest("hex")}`;
    if(!await db.transaction.findFirst({where:{portfolioId,brokerReference:key}})) {
      const assetId=await ensureAssetExists(db,transfer.source_symbol,undefined,"epf");
      await db.transaction.create({data:{id:randomUUID(),portfolioId,symbol:transfer.source_symbol,assetId,transactionType:"TRANSFER",quantity:1,price:transfer.amount,transactionDate:transfer.date,fees:0,taxes:0,broker:"epf",brokerReference:key,kind:"epf_transfer",wallet:"spot",notes:`Transferred to ${transfer.destination_symbol}; source passbook confirms a transfer-in, not a new contribution.`,importRunId:runId,createdAt:now,updatedAt:now}});
    }
    symbols.add(transfer.source_symbol);
  }
  for (const h of statement.holdings) {
    if (!h.as_of_date) throw new ImportParseError("A dated account balance is required; no snapshot was imported.");
    if (h.as_of_date > now) throw new ImportParseError("The statement has a future balance date. Verify the statement before importing.");
    const assetId=await ensureAssetExists(db,h.symbol,h.name,source,"tier" in h ? h.tier : undefined);
    const snapshot=await db.transaction.findFirst({where:{portfolioId,broker:source,symbol:h.symbol,kind:"broker_snapshot",wallet:"spot"}});
    symbols.add(h.symbol);
    if (snapshot && snapshot.transactionDate > h.as_of_date) {olderSnapshots++;continue;}
    if(source==="nps")await db.asset.update({where:{id:assetId},data:{name:h.name}});
    const price="current_nav" in h ? h.current_nav : h.current_value;
    const data={assetId,quantity:h.quantity,price,transactionDate:h.as_of_date,importRunId:runId,updatedAt:now};
    if (snapshot) await db.transaction.update({where:{id:snapshot.id},data});
    else await db.transaction.create({data:{id:randomUUID(),portfolioId,broker:source,symbol:h.symbol,kind:"broker_snapshot",wallet:"spot",transactionType:"BUY",fees:0,taxes:0,createdAt:now,...data}});
    holdingsUpdated++;
    if (source === "nps") {
      const quote=await db.latestQuote.findUnique({where:{symbol:h.symbol}});
      if (!quote || quote.updatedAt <= h.as_of_date) await db.latestQuote.upsert({where:{symbol:h.symbol},create:{symbol:h.symbol,assetId,price,provider:"nps_statement",createdAt:now,updatedAt:h.as_of_date},update:{assetId,price,provider:"nps_statement",updatedAt:h.as_of_date}});
    }
  }
  // A newer complete NPS scheme summary can close a merged scheme. Its old
  // historical statement must not resurrect that holding on later uploads.
  if (source === "nps" && statement.holdings.length) {
    const tierSuffix=statement.holdings[0].symbol.match(/-T\d+$/)?.[0] || "";
    const prefixes=new Set(statement.holdings.map(h=>h.symbol.replace(/-[A-Z]-T\d+$/, "")));
    for (const prefix of prefixes) {
      const incoming=statement.holdings.filter(h=>h.symbol.startsWith(prefix+"-") && h.symbol.endsWith(tierSuffix));
      const date=incoming[0].as_of_date!;
      const snapshots=await db.transaction.findMany({where:{portfolioId,broker:source,kind:"broker_snapshot",symbol:{startsWith:prefix+"-",endsWith:tierSuffix}}});
      for (const old of snapshots) if (old.transactionDate <= date && !incoming.some(h=>h.symbol === old.symbol)) {
        await db.transaction.update({where:{id:old.id},data:{quantity:0,transactionDate:date,importRunId:runId,updatedAt:now}});
        symbols.add(old.symbol);
      }
    }
  }
  for (const row of rows) {
    const transfer=source==="epf" && "event_type" in row && row.event_type==="transfer";
    if (seen.has(row.key) || alreadySaved(existing,row)) {
      if(transfer)await db.transaction.updateMany({where:{portfolioId,broker:source,brokerReference:{in:[row.key,row.legacy]}},data:{kind:"broker_transfer",notes:row.description}});
      skipped++;continue;
    }
    seen.add(row.key);
    const assetId=await ensureAssetExists(db,row.symbol,undefined,source);
    await db.transaction.create({data:{id:randomUUID(),portfolioId,symbol:row.symbol,assetId,transactionType:row.type,quantity:row.quantity,price:row.price,transactionDate:row.date,fees:0,taxes:0,broker:source,brokerReference:row.key,kind:source === "epf" ? (transfer?"broker_transfer":"broker_trade") : "trade",notes:row.description,wallet:"spot",importRunId:runId,createdAt:now,updatedAt:now}});
    committed++;symbols.add(row.symbol);
  }
  let transferredAccountsClosed=0;
  if(source==="epf")for(const symbol of symbols) {
    const snapshot=await db.transaction.findFirst({where:{portfolioId,broker:source,symbol,kind:"broker_snapshot"},orderBy:{transactionDate:"desc"}});
    if(!snapshot || Number(snapshot.quantity)<=0)continue;
    const transfer=await db.transaction.findFirst({where:{portfolioId,broker:source,symbol,kind:"epf_transfer",transactionDate:{gte:snapshot.transactionDate},price:{gte:snapshot.price}},orderBy:{transactionDate:"desc"}});
    if(transfer) {
      await db.transaction.update({where:{id:snapshot.id},data:{quantity:0,transactionDate:transfer.transactionDate,notes:`Prior reported balance ${snapshot.price} as of ${snapshot.transactionDate.toISOString().slice(0,10)}. Excluded from active holdings after a covering transfer; evidence ${transfer.id}.`,updatedAt:now}});
      transferredAccountsClosed++;
    }
  }
  for (const symbol of symbols) {
    await recalculatePosition(db,portfolioId,symbol);
    if (source === "nps") {
      const snapshot=await db.transaction.findFirst({where:{portfolioId,broker:source,symbol,kind:"broker_snapshot"},orderBy:{transactionDate:"desc"}});
      if (!snapshot) continue;
      const position=await db.position.findFirst({where:{portfolioId,symbol,wallet:"spot"}});
      if (Number(snapshot.quantity) <= 0) {if(position)await db.position.delete({where:{id:position.id}});continue;}
      if (position) await db.position.update({where:{id:position.id},data:{quantity:snapshot.quantity}});
      else await db.position.create({data:{id:randomUUID(),portfolioId,symbol,assetId:snapshot.assetId,quantity:snapshot.quantity,avgBuyPrice:snapshot.price,wallet:"spot",createdAt:now,updatedAt:now}});
    }
  }
  await db.import_runs.update({where:{id:runId},data:{review_payload:JSON.parse(JSON.stringify({schema_version:1,source,statement,transferred_accounts_closed:transferredAccountsClosed})) as Prisma.InputJsonValue}});
  return {transferred_accounts_closed:transferredAccountsClosed,holdings_imported:holdingsUpdated,older_snapshots_skipped:olderSnapshots,transactions_committed:committed,transactions_skipped:skipped,errors:[],summary:statement.summary};
}
