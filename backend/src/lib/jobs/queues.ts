import { Queue } from "bullmq";
import IORedis from "ioredis";

// BullMQ requires maxRetriesPerRequest: null on its Redis connection.
const connection = new IORedis(process.env.REDIS_URL!, { maxRetriesPerRequest: null });

// Queue definitions live here (not in ../../queue.ts, which also defines
// the worker functions) so job modules like jobs/ingestQuote.ts can enqueue
// into watchlistAlertsQueue without a queue.ts <-> jobs/ingestQuote.ts
// import cycle (queue.ts imports ingestQuote.ts to build its worker).

// Mirrors Python's q_ingestion queue name (celery_app.py's task_routes) —
// same conceptual queue, not a shared literal broker queue (Celery and
// BullMQ use incompatible wire formats on Redis; this is a fresh queue on
// the same Redis instance, not cross-consumption).
export const QUOTES_QUEUE_NAME = "q_ingestion";

export const quotesQueue = new Queue(QUOTES_QUEUE_NAME, { connection });

export interface IngestQuoteJobData {
  epoch?: number;
  providerName: string;
  symbol: string;
}

// Separate queue from q_ingestion — evaluate_watchlist_alerts is dispatched
// per-quote-write (like Celery's .delay(symbol)), not part of the price
// ingestion pipeline itself, so it gets its own queue name.
export const WATCHLIST_ALERTS_QUEUE_NAME = "q_watchlist_alerts";

export const watchlistAlertsQueue = new Queue(WATCHLIST_ALERTS_QUEUE_NAME, { connection });

export interface EvaluateWatchlistAlertsJobData {
  epoch?: number;
  symbol: string;
}

// First job cut over to a real BullMQ repeatable schedule (see queue.ts) —
// its own queue since it's cron-driven, not enqueued per-item like the two
// queues above.
export const SCHEDULED_JOBS_QUEUE_NAME = "q_scheduled_jobs";

export const scheduledJobsQueue = new Queue(SCHEDULED_JOBS_QUEUE_NAME, { connection });

// Only manual jobs with potentially large broker or catalog histories use this
// slot. Persist the choice on the run; existing queue entries stay put.
export const BULK_JOBS_QUEUE_NAME = "q_bulk_jobs";
export const bulkJobsQueue = new Queue(BULK_JOBS_QUEUE_NAME, { connection });
export const bulkJobNames = new Set([
  "sync_zerodha", "sync_groww", "sync_binance", "backfill_binance_spot",
  "backfill_mutual_fund_nav_history", "seed_price_history", "seed_tracked_universes",
  "discover_asset_catalog", "refresh_market_data",
]);

export { connection as bullmqConnection };
