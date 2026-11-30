import {currentOperationEpoch} from "../../prisma";
import {ConflictError} from "../errors";
import {Prisma} from '../../generated/prisma';

// Fixed identifiers only. Shared by reset and personal-data restore; never accept
// table names from a request. Normal SELECTs remain available while writes wait.
const PERSONAL_TABLES=[
  'ai.ai_briefings','ai.ai_evaluations','ai.ai_feedback','ai.ai_generations',
  'config.allocation_targets','market.asset_snapshot','market.assets','market.latest_quotes',
  'market.market_themes','market.theme_weights','notification.web_notifications',
  'portfolio.binance_backfill_progress','portfolio.broker_wallet_balances','portfolio.import_runs',
  'portfolio.portfolios','portfolio.positions','portfolio.snapshot_history','portfolio.snapshots','portfolio.transactions',
  'recommendation.recommendation_explanations','recommendation.recommendation_outcomes','recommendation.recommendations',
  'system.user_preferences','system.users','watchlist.watchlist_symbols','watchlist.watchlists',
].sort();

/** First SQL inside the destructive transaction. Acquire the epoch before the tables, in the same order as writers. */
export async function lockPersonalDataWrites(tx:Prisma.TransactionClient):Promise<void>{
  await tx.$executeRaw`SET LOCAL lock_timeout = '5s'`;
  const expected = currentOperationEpoch();
  const changed = await tx.$executeRaw`UPDATE system.personal_data_epoch SET epoch = epoch + 1
    WHERE singleton AND (${expected ?? null}::integer IS NULL OR epoch = ${expected ?? null})`;
  if (!changed) throw new ConflictError("Personal data changed. Review the backup or reset and try again.");
  await tx.$executeRaw(Prisma.sql`LOCK TABLE ${Prisma.join(PERSONAL_TABLES.map(name=>Prisma.raw(name)),', ')} IN EXCLUSIVE MODE`);
}
