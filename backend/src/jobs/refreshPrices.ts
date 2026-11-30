import {operationEpoch} from "../prisma";
import { QueueEvents } from "bullmq";
import { bullmqConnection, QUOTES_QUEUE_NAME } from "../lib/jobs/queues";
import { ProviderError } from "../lib/errors";
import { prisma } from "../prisma";
import { skipQuoteIngestion, resolveQuoteProvider } from "../lib/marketProviders/routing";
import { quotesQueue } from "../queue";
import { wrapJobExecution, skipIfDisabled } from "../lib/jobs/wrapJobExecution";
import {getQuotesByIds,SYMBOL_TO_COINGECKO_ID} from "../lib/marketProviders/coingecko";
import { logger } from "../lib/logger";

/** Port of IngestionRepository.list_symbols_for_quote_ingestion — (symbol,
 * asset_class) for every symbol held in a portfolio position or watchlisted. */
async function listSymbolsForQuoteIngestion(): Promise<Array<{ symbol: string; assetClass: string | null }>> {
  const [positions, watchlisted] = await Promise.all([
    prisma.position.findMany({ select: { symbol: true }, distinct: ["symbol"] }),
    prisma.watchlistSymbol.findMany({ select: { symbol: true }, distinct: ["symbol"] }),
  ]);
  const symbols = [...new Set([...positions.map((p) => p.symbol), ...watchlisted.map((w) => w.symbol)])];
  if (symbols.length === 0) return [];

  const assets = await prisma.asset.findMany({
    where: { symbol: { in: symbols } },
    select: { symbol: true, assetClass: true },
    distinct: ["symbol"],
  });
  return assets.map((a) => ({ symbol: a.symbol, assetClass: a.assetClass }));
}

/** Port of ingest_all_quotes — enqueues one ingestQuote BullMQ job per
 * eligible held/watchlisted symbol (Celery's `.delay()` equivalent). */
export async function refreshAllQuotes(): Promise<Record<string,unknown>> {
  const assets = await listSymbolsForQuoteIngestion();
  if (assets.length === 0) {
    logger.info({ job: "refresh_prices" }, "no held/watchlisted symbols — nothing to enqueue");
    return {updated:0, warning:"No held or watchlisted symbols"};
  }
  if (!(await quotesQueue.getWorkers()).length) throw new ProviderError("Price ingestion worker is offline. Start bun run worker before refreshing holdings.");
  const events = new QueueEvents(QUOTES_QUEUE_NAME,{connection:bullmqConnection});
  await events.waitUntilReady();
  // Warm shared 60s observations once; queued workers retain their normal
  // validation, persistence and indicator pipeline without one call per coin.
  const cryptoIds=assets.filter(a=>resolveQuoteProvider(a.symbol,a.assetClass)==="coingecko").map(a=>{
    const raw=a.symbol.endsWith("-USD")?a.symbol.slice(0,-4):a.symbol;
    return SYMBOL_TO_COINGECKO_ID[raw.toUpperCase()] || (raw===raw.toLowerCase()?raw:null);
  }).filter((id):id is string=>!!id);
  const config=await prisma.providerConfig.findUnique({where:{providerName:"coingecko"}});
  if(cryptoIds.length && (!config || (config.enabled && !["PLANNED","DISABLED"].includes(config.status)))) {
    try {await getQuotesByIds([...new Set(cryptoIds)]);}
    catch(error){logger.warn({event:"market.bulk_quote_failed",provider:"coingecko",err:error},"Bulk crypto refresh failed; workers will try eligible fallbacks");}
  }
  const tasks = [];
  let enqueued = 0;
  try {
  for (const { symbol, assetClass } of assets) {
    if (skipQuoteIngestion(symbol, assetClass)) continue;
    const providerName = resolveQuoteProvider(symbol, assetClass);
    const task = await quotesQueue.add("ingestQuote", {epoch: await operationEpoch(),  providerName, symbol });
    tasks.push(task);
    enqueued++;
  }
    const outcomes=await Promise.allSettled(tasks.map(t=>t.waitUntilFinished(events,120000)));
    const failed=outcomes.filter(r=>r.status==="rejected" || r.value!==true).length;
    if(failed) throw new ProviderError(`${failed}/${enqueued} quotes failed. Review provider settings and retry.`);
    return {updated:enqueued, attempted:assets.length};
  } finally {await events.close();}
}

/** Port of refresh_prices_task (the @_skip_if_disabled("refresh_prices") /
 * @shared_task decorator pair). Cut over to a real BullMQ repeatable
 * schedule, see scripts/startWorker.ts and queue.ts's
 * SCHEDULED_JOB_HANDLERS. */
export async function refreshPricesTask(logId: number | null = null): Promise<void> {
  if (await skipIfDisabled("refresh_prices", logId)) return;
  await wrapJobExecution("refresh_prices", logId, refreshAllQuotes);
}
