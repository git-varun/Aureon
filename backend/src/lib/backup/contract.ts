import { RequestValidationError } from "../errors";
import { parseApiDate } from "../validation";
import { portfolioMetadata } from "../portfolioMetadata";
import { TABLES, type Column } from "./tables";

export type Row = Record<string,string | number | boolean | null>;
export type Sections = Record<string,Row[]>;
export const VERSION = "4.0.0";
export const MAX_BACKUP_BYTES = 25 * 1024 * 1024;
export interface Bundle { version: typeof VERSION; exported_at: string; sections: Sections }
export const EXCLUSIONS = "Asset snapshots linked to personal records are included. Provider credentials and configuration, encryption keys, raw source documents, unrelated public market data and price series, test-only AI results, schedules, queues, and operational logs are excluded.";
export const LEGACY_WARNING = "Version 3 contains ledger transactions and selected history. It omits recorded positions, wallets, valuations, source evidence, settings and portfolio IDs. Restore it into empty portfolio targets. Matching history IDs require reconciliation. Recommendations require their original asset snapshot IDs.";
export function invalid(message: string): never { throw new RequestValidationError(message); }
export function object(value: unknown): value is Record<string,unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function exactKeys(value: Record<string,unknown>, expected: string[], path: string) {
  if (Object.keys(value).length !== expected.length || expected.some(k=>!Object.hasOwn(value,k))) invalid(`${path} has missing or unexpected fields`);
}
export function validText(value: unknown): value is string {
  return typeof value === "string" && !value.includes("\0") && !/\p{Surrogate}/u.test(value);
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function validValue(c: Column, v: unknown) {
  if (v === null) return c.nullable;
  if (c.type === "bool") return typeof v === "boolean";
  if (c.type === "int") return typeof v === "number" && Number.isInteger(v) && v >= -2147483648 && v <= 2147483647;
  if (!validText(v)) return false;
  switch (c.type) {
    case "uuid": return uuid.test(v);
    case "text": return !c.limit || [...v].length <= c.limit;
    case "decimal": {
      if (!/^-?\d+(?:\.\d+)?$/.test(v)) return false;
      const [whole, fraction] = v.replace("-","").split(".");
      return whole.length <= 131072 && (fraction?.length ?? 0) <= 16383;
    }
    case "bigint": return /^-?(?:0|[1-9]\d{0,18})$/.test(v) && BigInt(v)>=-9223372036854775808n && BigInt(v)<=9223372036854775807n;
    case "json": try {JSON.parse(v);return true;} catch {return false;}
    case "utc": case "instant": case "day": {
      if (!(c.type === "day" ? /^\d{4}-\d\d-\d\d$/ : /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?Z$/).test(v) || v.startsWith("0000")) return false;
      parseApiDate(v,c.name); return true;
    }
    default: return false;
  }
}
function assertUnique(rows: Row[], keys: string[], section: string) {
  const seen = new Set<string>();
  for (const row of rows) {
    const values=keys.map(k=>row[k]);
    if (values.includes(null)) continue;
    const key=JSON.stringify(values);
    if (seen.has(key)) invalid(`Duplicate ${section} identity (${keys.join(", ")})`);
    seen.add(key);
  }
}
export function validateBundle(value: unknown): Bundle {
  if (!object(value) || value.version !== VERSION || !object(value.sections)) invalid("Unsupported backup version or format");
  exactKeys(value,["version","exported_at","sections"],"Backup");
  if (!validValue({name:"exported_at",type:"utc",nullable:false},value.exported_at)) invalid("Invalid backup export timestamp");
  exactKeys(value.sections,TABLES.map(t=>t.section),"Backup sections");
  for (const t of TABLES) {
    const rows = value.sections[t.section];
    if (!Array.isArray(rows)) invalid(`${t.section} must be a list`);
    const names=t.columns.map(c=>c.name);
    for (const [index,row] of rows.entries()) {
      const path=`${t.section}[${index}]`;
      if (!object(row)) invalid(`${path} must be a record`);
      exactKeys(row,names,path);
      for(const c of t.columns) if (!validValue(c,row[c.name])) invalid(`Invalid ${path}.${c.name}`);
    }
    for(const keys of [[t.primary],...t.unique]) assertUnique(rows as Row[],keys,t.section);
  }
  const sections=value.sections as Sections;
  const indices=new Map(TABLES.map(t=>[t.section,new Map(sections[t.section].map(r=>[r[t.primary],r]))]));
  function check(section:string, field:string, target:string) {
    for(const r of sections[section]) if(r[field]!==null && !indices.get(target)!.has(r[field])) invalid(`Unresolved ${section}.${field} reference to ${target}`);
  }
  for(const t of TABLES) {
    if(t.columns.some(c=>c.name==="portfolio_id")) check(t.section,"portfolio_id","portfolios");
    for(const [field,target] of [["user_id","users"],["owner_id","users"],["watchlist_id","watchlists"],["generation_id","ai_generations"],
      ["recommendation_id","recommendations"],["import_run_id","import_runs"],["ledger_transaction_id","transactions"]]) {
      if(t.columns.some(c=>c.name===field)) check(t.section,field,target);
    }
  }
  for(const section of ["transactions","positions","recommendations"]) check(section,"asset_id","asset_snapshot");
  for(const row of sections.portfolios) {
    if (!String(row.name).trim()) invalid("Portfolio name is empty");
    portfolioMetadata(row);
  }
  const assetsBySymbol=new Map(sections.assets.map(r=>[r.symbol,r]));
  for(const section of ["transactions","positions","latest_quotes"]) {
    for(const r of sections[section]) {
      const a=r.asset_id === null ? undefined : indices.get("assets")!.get(r.asset_id);
      const bySymbol=assetsBySymbol.get(r.symbol);
      if(r.asset_id!==null && ((a && a.symbol!==r.symbol) || (bySymbol && bySymbol.id!==r.asset_id))) invalid(`Conflicting ${section} asset ID and symbol`);
    }
  }
  for (const quote of sections.latest_quotes) {
    const asset = assetsBySymbol.get(quote.symbol);
    const metadata = asset?.metadata ? JSON.parse(String(asset.metadata)) : null;
    if (!asset || (quote.asset_id !== null && quote.asset_id !== asset.id)) invalid("Unresolved latest quote asset");
    if (metadata?.sector !== "Manual" && quote.provider !== "manual" && !/(_import|_statement)$/.test(String(quote.provider))) invalid("Quote requires a manual or statement source");
  }
  if (sections.ai_generations.some(g=>g.provider==="mock" || g.model==="mock") || sections.ai_briefings.some(b=>b.model_used==="mock")) invalid("Test-only AI results are outside this backup format");
  for(const r of sections.transactions) {
    const run=indices.get("import_runs")!.get(r.import_run_id);
    if(run && run.portfolio_id!==r.portfolio_id) invalid("Transaction and import run belong to different portfolios");
  }
  const knownThemes = new Set(sections.market_themes.map(t=>t.theme_id));
  if(sections.market_themes.some(t=>t.owner_id===null) || sections.theme_weights.some(w=>!knownThemes.has(w.theme_id))) invalid("Custom theme or theme weight has no owner");
  for(const row of sections.import_runs) {
    let review = row.review_payload ? JSON.parse(String(row.review_payload)) : null;
    if (row.source === "cdsl_ai_history" && !review && typeof row.error_summary === "string" && row.error_summary.trimStart().startsWith("{")) {
      try {review = JSON.parse(row.error_summary);} catch {invalid("Invalid legacy statement review manifest");}
    }
    if (review?.generation_ids !== undefined) {
      if (!Array.isArray(review.generation_ids) || new Set(review.generation_ids).size !== review.generation_ids.length) invalid("Invalid statement review generation IDs");
      for (const id of review.generation_ids) {
        const generation = indices.get("ai_generations")!.get(id);
        if (!generation) invalid("Import review references a missing AI generation");
        if (row.source === "cdsl_ai_history" && (generation.feature_name !== "statement_ocr" ||
          JSON.parse(String(generation.context_payload))?.portfolio_id !== row.portfolio_id)) invalid("Statement review and AI evidence belong to different scopes");
      }
    }
  }
  return {version:VERSION,exported_at:String(value.exported_at),sections};
}
