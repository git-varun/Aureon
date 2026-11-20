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

/** First SQL inside the destructive transaction. This serializes committed
 * writes; it does not fence a provider result computed before the operation. */
export async function lockPersonalDataWrites(tx:Prisma.TransactionClient):Promise<void>{
  await tx.$executeRaw`SET LOCAL lock_timeout = '5s'`;
  await tx.$executeRaw(Prisma.sql`LOCK TABLE ${Prisma.join(PERSONAL_TABLES.map(name=>Prisma.raw(name)),', ')} IN EXCLUSIVE MODE`);
}
