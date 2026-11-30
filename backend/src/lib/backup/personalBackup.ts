import {recoveryDatabase} from "../../prisma";
import { Prisma, type PrismaClient } from "../../generated/prisma";
import { ConflictError, RequestValidationError } from "../errors";
import { lockPersonalDataWrites } from "../settings/destructiveWrite";
import { TABLES, type Column } from "./tables";
import { EXCLUSIONS, VERSION, validateBundle, type Bundle, type Sections, type Row } from "./contract";

type Tx = Prisma.TransactionClient;
type Table = typeof TABLES[number];
// Identifiers come only from the closed v4 table definition. All uploaded
// records and IDs travel separately as bound parameters.
const id = (name: string) => '"' + name + '"';
const sqlTable = (t: Table) => t.sqlName.split(".").map(id).join(".");
function exportColumn(c: Column) {
  const field = 't.' + id(c.name);
  let expr = field;
  if (["json","decimal","bigint"].includes(c.type)) expr = field + "::text";
  if (c.type === "utc" || c.type === "instant") {
    const time = c.type === "instant" ? field + " AT TIME ZONE 'UTC'" : field;
    expr = `to_char(${time},'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
  }
  if (c.type === "day") expr = `to_char(${field},'YYYY-MM-DD')`;
  return expr + " AS " + id(c.name);
}
const sourceQuote = `(t.provider ~ '(_import|_statement)$' OR t.provider = 'manual'
  OR EXISTS (SELECT 1 FROM market.assets a WHERE a.symbol = t.symbol AND a.metadata->>'sector' = 'Manual'))`;
const personalAssets = `SELECT a.id, a.symbol FROM market.assets a WHERE a.is_tracked OR a.metadata->>'sector' = 'Manual'
  OR a.symbol IN (SELECT t.symbol FROM market.latest_quotes t WHERE ${sourceQuote})
  OR a.id IN (SELECT asset_id FROM portfolio.transactions UNION SELECT asset_id FROM portfolio.positions UNION SELECT asset_id FROM recommendation.recommendations)
  OR a.symbol IN (SELECT symbol FROM portfolio.transactions UNION SELECT symbol FROM portfolio.positions UNION SELECT symbol FROM watchlist.watchlist_symbols
    UNION SELECT symbol FROM ai.ai_briefings UNION SELECT asset FROM portfolio.broker_wallet_balances UNION SELECT symbol FROM portfolio.binance_backfill_progress
    UNION SELECT w.symbol FROM market.theme_weights w JOIN market.market_themes m USING(theme_id) WHERE m.owner_id IS NOT NULL)
  OR EXISTS (SELECT 1 FROM market.market_themes m WHERE m.owner_id IS NOT NULL AND m.symbols ? a.symbol)`;
function exportScope(section: string) {
  switch(section) {
    case "assets": return `WHERE t.id IN (SELECT id FROM (${personalAssets}) a)`;
    case "asset_snapshot": return `WHERE t.asset_id IN (SELECT id FROM (${personalAssets}) a UNION SELECT asset_id FROM portfolio.transactions UNION SELECT asset_id FROM portfolio.positions UNION SELECT asset_id FROM recommendation.recommendations)`;
    case "latest_quotes": return `WHERE ${sourceQuote}`;
    case "ai_generations": return "WHERE t.provider <> 'mock' AND t.model <> 'mock'";
    case "ai_evaluations": case "ai_feedback": return "WHERE t.generation_id IN (SELECT id FROM ai.ai_generations WHERE provider <> 'mock' AND model <> 'mock')";
    case "ai_briefings": return "WHERE t.model_used <> 'mock'";
    case "market_themes": return "WHERE t.owner_id IS NOT NULL";
    case "theme_weights": return "WHERE t.theme_id IN (SELECT theme_id FROM market.market_themes WHERE owner_id IS NOT NULL)";
    default: return "";
  }
}
export async function exportPersonalBackup(db: PrismaClient): Promise<Bundle> {
  return recoveryDatabase(db).$transaction(async tx=>{
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    const sections: Sections = {};
    for(const t of TABLES) {
      sections[t.section] = await tx.$queryRawUnsafe<Row[]>(
        `SELECT ${t.columns.map(exportColumn).join(",")} FROM ${sqlTable(t)} t ${exportScope(t.section)} ORDER BY t.${id(t.primary)}`);
    }
    return validateBundle({version:VERSION,exported_at:new Date().toISOString(),sections});
  },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead,timeout:60000});
}
const casts: Record<string,string> = {uuid:"uuid",int:"integer",bigint:"bigint",bool:"boolean",decimal:"numeric",json:"jsonb",text:"text",day:"date",utc:"timestamp",instant:"timestamptz"};
function inputRows(t: Table) {
  const columns=t.columns.map(c=>`(r->>'${c.name}')::${casts[c.type]} AS ${id(c.name)}`);
  return `SELECT ${columns.join(",")} FROM jsonb_array_elements($1::jsonb) AS r`;
}
// These identity fields must never be reassigned to another live record even
// if an imported primary key coincides. Other mutable content is restored.
const immutable: Record<string,string[]> = {
  assets:["symbol"], latest_quotes:["asset_id"], user_preferences:["user_id"], watchlists:["user_id"], watchlist_symbols:["watchlist_id"],
  recommendations:["asset_id"], market_themes:["owner_id","theme_id"], theme_weights:["theme_id"],
  ai_generations:["user_id"], ai_evaluations:["generation_id"], ai_feedback:["generation_id","user_id"],
  web_notifications:["user_id"], allocation_targets:["asset_class"],
};
async function preflight(tx: Tx,t:Table,rows:Row[]) {
  if (!rows.length) return;
  const unchanged=[...(immutable[t.section] ?? [])];
  if(t.columns.some(c=>c.name==="portfolio_id" && c.name!==t.primary)) unchanged.push("portfolio_id");
  const pk=id(t.primary);
  const conflicts = t.unique.map(keys=>`(d.${pk} <> s.${pk} AND ${keys.map(k=>`d.${id(k)} = s.${id(k)}`).join(" AND ")})`);
  if(unchanged.length) conflicts.push(`(d.${pk} = s.${pk} AND (${unchanged.map(k=>`d.${id(k)} IS DISTINCT FROM s.${id(k)}`).join(" OR ")}))`);
  const query = `WITH src AS MATERIALIZED (${inputRows(t)}) SELECT count(to_jsonb(s))::int AS count,
    ${conflicts.length ? `EXISTS (SELECT 1 FROM src s JOIN ${sqlTable(t)} d ON ${conflicts.join(" OR ")})` : "false"} AS conflict FROM src s`;
  let result;
  try {
    [result] = await tx.$queryRawUnsafe<{conflict:boolean}[]>(query,JSON.stringify(rows));
  } catch (error) {
    // PostgreSQL JSONB has a narrower Unicode and numeric range than JSON.
    if (error instanceof Prisma.PrismaClientKnownRequestError && String(error.meta?.code).startsWith("22")) {
      throw new RequestValidationError(`Invalid PostgreSQL value in ${t.section}`);
    }
    throw error;
  }
  if(result.conflict) throw new ConflictError(`Backup identities conflict with existing ${t.section}; the destination requires reconciliation`);
}
function isPortfolioChild(t: Table) { return t.sqlName.startsWith("portfolio.") && t.section!=="portfolios"; }

export async function restorePersonalBackup(db: PrismaClient,data:unknown,confirm:boolean) {
  const s=validateBundle(data).sections;
  return recoveryDatabase(db).$transaction(async tx=>{
    if(confirm) await lockPersonalDataWrites(tx);
    else await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    for(const t of TABLES) await preflight(tx,t,s[t.section]);
    const portfolioIds=s.portfolios.map(p=>String(p.id));
    const ledgerIds = JSON.stringify(s.transactions.map(row=>row.id));
    const targetIds = JSON.stringify(portfolioIds);
    const old = await tx.$queryRaw<{id:string; count:number; removed:number}[]>`
      WITH incoming AS (SELECT value::uuid AS id FROM jsonb_array_elements_text(${ledgerIds}::jsonb))
      SELECT p.id, count(t.id)::int AS count, count(t.id) FILTER (WHERE i.id IS NULL)::int AS removed
      FROM portfolio.portfolios p LEFT JOIN portfolio.transactions t ON t.portfolio_id=p.id
      LEFT JOIN incoming i ON i.id=t.id
      WHERE p.id IN (SELECT value::uuid FROM jsonb_array_elements_text(${targetIds}::jsonb)) GROUP BY p.id`;
    const existing = new Map(old.map(row=>[row.id,row.count]));
    const incoming = new Map<string,number>();
    for(const row of s.transactions) incoming.set(String(row.portfolio_id),(incoming.get(String(row.portfolio_id)) ?? 0)+1);
    const counts=Object.fromEntries(TABLES.map(t=>[t.section+"_count",s[t.section].length]));
    const outcomeIds=JSON.stringify(s.recommendation_outcomes.map(r=>r.recommendation_id));
    const [replaced] = await tx.$queryRaw<{conflict:boolean}[]>`
      SELECT EXISTS(SELECT FROM recommendation.recommendation_outcomes o JOIN portfolio.transactions t ON t.id=o.ledger_transaction_id
        WHERE t.portfolio_id IN (SELECT value::uuid FROM jsonb_array_elements_text(${targetIds}::jsonb))
          AND t.id NOT IN (SELECT value::uuid FROM jsonb_array_elements_text(${ledgerIds}::jsonb))
          AND o.recommendation_id NOT IN (SELECT value::uuid FROM jsonb_array_elements_text(${outcomeIds}::jsonb))) AS conflict`;
    if(replaced.conflict) throw new ConflictError("An existing recommendation outcome references a ledger row absent from this backup");
    const summary={...counts, version:VERSION, warnings:[EXCLUSIONS], portfolios_to_replace:s.portfolios.map(p=>({
      id:p.id,name:p.name,exists:existing.has(String(p.id)),existing_transactions_count:existing.get(String(p.id)) ?? 0,incoming_transactions_count:incoming.get(String(p.id)) ?? 0})),
      existing_transactions_to_delete:old.reduce((n,p)=>n+p.removed,0)};
    if(!confirm) return {status:"dry_run",...summary};
    // Remove only the absent portfolio-owned records. Foreign keys from an
    // unchanged outcome must not be nulled by deleting/reinserting its ledger.
    for(const t of [...TABLES].reverse().filter(isPortfolioChild)) {
      const keys=s[t.section].map(r=>r[t.primary]);
      await tx.$executeRawUnsafe(`DELETE FROM ${sqlTable(t)} d WHERE d.portfolio_id IN (SELECT value::uuid FROM jsonb_array_elements_text($1::jsonb))
        AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text($2::jsonb) v WHERE v.value::uuid = d.${id(t.primary)})`,JSON.stringify(portfolioIds),JSON.stringify(keys));
    }
    for(const t of TABLES) {
      if(!s[t.section].length) continue;
      const cols=t.columns.map(c=>id(c.name)), pk=id(t.primary);
      await tx.$executeRawUnsafe(`INSERT INTO ${sqlTable(t)} (${cols.join(",")}) ${inputRows(t)}
        ON CONFLICT (${pk}) DO UPDATE SET ${cols.filter(c=>c!==pk).map(c=>c+'=EXCLUDED.'+c).join(",")}`,JSON.stringify(s[t.section]));
    }
    // Allocation targets use a serial ID. Advance it transactionally when a
    // fixture or restored backup carries IDs beyond the destination sequence.
    if(s.allocation_targets.length) {
      const [seq]=await tx.$queryRaw<{next:bigint}[]>`SELECT GREATEST((SELECT COALESCE(max(id),0)::bigint+1 FROM config.allocation_targets),
        (SELECT last_value+CASE WHEN is_called THEN 1 ELSE 0 END FROM config.allocation_targets_id_seq)) AS next`;
      await tx.$executeRawUnsafe("ALTER SEQUENCE config.allocation_targets_id_seq RESTART WITH "+seq.next.toString());
    }
    return {status:"success",...summary,imported_transactions:s.transactions.length,imported_portfolios:s.portfolios.length};
  },{timeout:60000,...(!confirm ? {isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead} : {})});
}
