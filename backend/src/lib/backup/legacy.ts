import { Prisma } from "../../generated/prisma";
import { DEFAULT_USER_ID } from "../users";
import { resolveAssetIdentities } from "../market/assetIdentity";
import { NotFoundError, ConflictError } from "../errors";
import { portfolioMetadata } from "../portfolioMetadata";
import { parseApiDate } from "../validation";
import { invalid, object, validText, validValue } from "./contract";
import {TABLES} from "./tables";

const histories=["ai_generations","ai_evaluations","ai_feedback","ai_briefings","recommendations","recommendation_explanations","recommendation_outcomes","market_themes","theme_weights"];
const permitted=(r:Record<string,unknown>,keys:string[],path:string)=>{
  if(Object.keys(r).some(k=>!keys.includes(k))) invalid(`Unexpected field in ${path}`);
};
function records(v:unknown,path:string):Record<string,unknown>[] {
  if(!Array.isArray(v) || !v.every(object)) invalid(`${path} must be a list of records`);
  return v;
}
function str(v:unknown) {return validText(v) && v.trim().length>0;}
function uuid(v:unknown) {return validValue({name:"id",type:"uuid",nullable:false},v);}
function num(v:unknown) {return typeof v==="number" && Number.isFinite(v);}
export function validateLegacy(data:Record<string,unknown>) {
  // The legacy format embeds JSON values directly. Prisma and PostgreSQL must
  // be able to represent every nested value, including property names.
  const pending: unknown[] = [data];
  while (pending.length) {
    const value = pending.pop();
    if (typeof value === "string" && !validText(value)) invalid("Invalid Unicode in version 3 backup");
    if (typeof value === "number" && !Number.isFinite(value)) invalid("Non-finite number in version 3 backup");
    if (value && typeof value === "object") {
      for (const [key, child] of Object.entries(value)) {
        if (!validText(key)) invalid("Invalid Unicode in version 3 JSON key");
        pending.push(child);
      }
    }
  }
  permitted(data,["version","exported_at","user_id","portfolios","watchlists",...histories],"version 3 backup");
  for (const section of ["watchlists",...histories]) if (Object.hasOwn(data,section)) records(data[section],section);
  if(data.version!=="3.0.0") invalid("Unsupported backup version");
  if(data.exported_at!==undefined) parseApiDate(data.exported_at,"exported_at");
  if(data.user_id!==undefined && !uuid(data.user_id)) invalid("Invalid user_id");
  const names=new Set<string>(), txIds=new Set<unknown>();
  for(const p of records(data.portfolios,"portfolios")) {
    permitted(p,["name","is_archived","base_currency","portfolio_type","transactions"],"portfolio");
    if(!str(p.name) || !String(p.name).trim() || names.has(String(p.name))) invalid("Version 3 requires distinct nonempty portfolio names");
    names.add(String(p.name)); portfolioMetadata(p);
    if(p.is_archived!==undefined && typeof p.is_archived!=="boolean") invalid("Invalid archive flag");
    for(const t of records(p.transactions,"transactions")) {
      permitted(t,["id","symbol","type","qty","price","date","fees","taxes","notes","broker","broker_reference","kind","wallet","asset_id","recommendation_id","created_at","updated_at"],"transaction");
      if(!str(t.symbol)||!String(t.symbol).trim()||!str(t.type)||!String(t.type).trim()||!num(t.qty)||!num(t.price)) invalid("Invalid transaction");
      parseApiDate(t.date,"transaction date");
      for(const k of ["created_at","updated_at"]) if(t[k]!=null) parseApiDate(t[k],k);
      for(const k of ["fees","taxes"]) if(t[k]!=null && !num(t[k])) invalid(`Invalid transaction ${k}`);
      for(const k of ["notes","broker","broker_reference","kind","wallet"]) if(t[k]!=null && typeof t[k]!=="string") invalid(`Invalid transaction ${k}`);
      for(const k of ["id","asset_id","recommendation_id"]) if(t[k]!=null && !uuid(t[k])) invalid(`Invalid transaction ${k}`);
      if(t.id && txIds.has(t.id)) invalid("Duplicate transaction ID");
      txIds.add(t.id);
    }
  }
  const watchNames=new Set<unknown>();
  for(const w of records(data.watchlists ?? [],"watchlists")) {
    permitted(w,["name","symbols"],"watchlist");
    if(!str(w.name)||String(w.name).length>120||watchNames.has(w.name)||!Array.isArray(w.symbols)) invalid("Invalid or duplicate watchlist");
    watchNames.add(w.name);
    const symbols=new Set<string>();
    for(const entry of w.symbols) {
      const s=typeof entry==="string" ? {symbol:entry} : entry;
      if(!object(s)) invalid("Invalid watchlist entry");
      permitted(s,["symbol","alert_price","alert_direction","alert_triggered"],"watchlist symbol");
      if(!str(s.symbol)||String(s.symbol).length>60 || (s.alert_price!=null&&!num(s.alert_price)) ||
        (s.alert_direction!=null && (typeof s.alert_direction!=="string"||s.alert_direction.length>3)) ||
        (s.alert_triggered!==undefined && typeof s.alert_triggered!=="boolean")) invalid("Invalid watchlist entry");
      const symbol=String(s.symbol).trim().toUpperCase();
      if(!symbol || symbols.has(symbol)) invalid("Invalid or duplicate watchlist symbol");
      symbols.add(symbol);
    }
  }
  for(const section of histories) {
    const table=TABLES.find(t=>t.section===section)!;
    const ids=new Set<unknown>();
    for(const row of records(data[section] ?? [],section)) {
      const columns=table.columns.filter(c=>!(section==="market_themes" && c.name==="owner_id"));
      permitted(row,columns.map(c=>c.name),section);
      for(const c of columns) {
        const value=row[c.name];
        if (value===undefined && (c.nullable || ["id","created_at","updated_at"].includes(c.name) || ["generation_parameters","payload_retention_state"].includes(c.name))) continue;
        if(value===null && c.nullable) continue;
        if(c.type==="utc" || c.type==="instant") {parseApiDate(value,c.name);continue;}
        if(c.type==="json") {if(value===undefined) invalid(`Missing ${section}.${c.name}`);continue;}
        if(c.type==="decimal" ? !num(value) : !validValue(c,value)) invalid(`Invalid ${section}.${c.name}`);
      }
      if(row[table.primary]!=null && ids.has(row[table.primary])) invalid(`Duplicate ${section} ID`);
      ids.add(row[table.primary]);
    }
  }
  const history = (section:string) => records(data[section] ?? [], section);
  const recommendations = new Set(history("recommendations").map(r=>r.id));
  const generations = new Set(history("ai_generations").map(r=>r.id));
  const themes = new Set(history("market_themes").map(r=>r.theme_id));
  if (themes.size !== history("market_themes").length) invalid("Duplicate legacy theme identifier");
  for (const r of [...history("ai_feedback"), ...history("ai_evaluations")])
    if (!generations.has(r.generation_id)) invalid("Unresolved legacy generation");
  for (const p of records(data.portfolios,"portfolios"))
    for (const t of records(p.transactions,"transactions"))
      if (t.recommendation_id != null && !recommendations.has(t.recommendation_id)) invalid("Unresolved legacy transaction recommendation");
  for (const r of [...history("recommendation_explanations"), ...history("recommendation_outcomes")]) {
    if (!recommendations.has(r.recommendation_id)) invalid("Unresolved legacy recommendation");
    if (r.ledger_transaction_id != null && !txIds.has(r.ledger_transaction_id)) invalid("Unresolved legacy ledger transaction");
  }
  for (const r of history("theme_weights"))
    if (!themes.has(r.theme_id)) invalid("Unresolved legacy theme");
}

// Fail before the first mutation, including when confirming without a preview.
// V3 lacks newer columns and ownership evidence. Existing global history with
// overlapping IDs must be reconciled explicitly, even if the portfolio is empty.
export async function preflightLegacy(tx:Prisma.TransactionClient,data:Record<string,unknown>) {
  const entries=records(data.portfolios,"portfolios");
  const targets=await legacyTargets(tx, entries.map(p=>String(p.name)));
  const transactions=entries.flatMap(p=>records(p.transactions,"transactions"));
  const watchlists=records(data.watchlists ?? [],"watchlists");
  const symbols=transactions.map(t=>String(t.symbol));
  const identities=await resolveAssetIdentities(symbols, tx);
  for (const t of transactions) {
    const canonical=identities.get(String(t.symbol));
    if (canonical instanceof NotFoundError) continue;
    if (canonical instanceof Error) throw canonical;
    if (canonical && t.asset_id && canonical.id !== t.asset_id) throw new ConflictError("Legacy asset IDs disagree with the destination catalog");
  }
  if (watchlists.length && await tx.watchlists.count({where:{user_id:DEFAULT_USER_ID,name:{in:watchlists.map(w=>String(w.name))}}})) {
    throw new ConflictError("Legacy watchlist names overlap existing lists with independent alerts");
  }
  for (const section of ["transactions", ...histories]) {
    const table=TABLES.find(t=>t.section===section)!;
    const rows=section==="transactions" ? transactions : records(data[section] ?? [],section);
    const ids=rows.map(r=>r[table.primary]).filter(id=>id!=null);
    if (!ids.length) continue;
    const [match]=await tx.$queryRawUnsafe<{found:boolean}[]>(
      `SELECT EXISTS(SELECT FROM ${table.sqlName} WHERE ${table.primary} IN (SELECT value::uuid FROM jsonb_array_elements_text($1::jsonb))) AS found`, JSON.stringify(ids));
    if(match.found) throw new ConflictError(`Legacy ${section} IDs overlap existing records`);
  }
  const themes=records(data.market_themes ?? [],"market_themes").map(r=>String(r.theme_id));
  if(themes.length && await tx.market_themes.count({where:{theme_id:{in:themes}}})) throw new ConflictError("Legacy theme names overlap existing themes");
  const assetIds=[...new Set(records(data.recommendations ?? [],"recommendations").map(r=>String(r.asset_id)))];
  if (assetIds.length && await tx.assetSnapshot.count({where:{assetId:{in:assetIds}}}) !== assetIds.length) invalid("Version 3 recommendations require their original asset identities in the destination");
  const userIds=[...new Set(["ai_generations","ai_feedback"].flatMap(section=>records(data[section] ?? [],section)).map(r=>r.user_id).filter(id=>id!=null && id!==DEFAULT_USER_ID).map(String))];
  if (userIds.length && await tx.user.count({where:{id:{in:userIds}}}) !== userIds.length) invalid("Missing legacy AI user reference");
  const emailOwner=await tx.user.findUnique({where:{email:"local@aureon.app"}, select:{id:true}});
  if (emailOwner && emailOwner.id!==DEFAULT_USER_ID && !await tx.user.findUnique({where:{id:DEFAULT_USER_ID}})) throw new ConflictError("Legacy default profile email is already in use");
  return targets;
}

// Version 3 has no portfolio IDs or position/evidence records. Consistently
// refuse an occupied or ambiguous target instead of destroying newer data.
export async function legacyTargets(tx:Prisma.TransactionClient,names:string[]) {
  const portfolios=await tx.portfolio.findMany({where:{name:{in:names}},include:{_count:{select:{transactions:true,positions:true,snapshot_history:true,broker_wallet_balances:true,binance_backfill_progress:true,import_runs:true}},snapshot:{select:{portfolio_id:true}}}});
  const targets=new Map<string,string>();
  for(const p of portfolios) {
    if(targets.has(p.name)) throw new ConflictError("Version 3 portfolio name matches multiple destination portfolios");
    targets.set(p.name,p.id);
  }
  if(portfolios.some(p=>p.snapshot || Object.values(p._count).some(n=>n>0))) throw new ConflictError("Version 3 cannot replace an occupied portfolio. Restore into an empty destination to preserve source evidence and valuations.");
  return targets;
}
