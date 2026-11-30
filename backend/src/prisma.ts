import { AsyncLocalStorage } from "node:async_hooks";
import { PrismaClient, type Prisma } from "./generated/prisma";
import { ConflictError } from "./lib/errors";

const database = new PrismaClient();
const operation = new AsyncLocalStorage<number>();
const insideBatch = new AsyncLocalStorage<boolean>();
const stale = () => new ConflictError("Personal data changed during this operation. Start it again with fresh data.");

export function currentOperationEpoch() {
  return operation.getStore();
}

export function epochCacheKey(key: string) {
  const epoch = currentOperationEpoch();
  return epoch === undefined ? key : `epoch:${epoch}:${key}`;
}

export async function readOperationEpoch() {
  const [row] = await database.$queryRaw<{epoch: number}[]>`SELECT epoch FROM system.personal_data_epoch WHERE singleton`;
  return row.epoch;
}

export function operationEpoch() {
  return currentOperationEpoch() ?? readOperationEpoch();
}

export async function withOperationEpoch<T>(work: () => T, expected?: number): Promise<Awaited<T>> {
  const epoch = await readOperationEpoch();
  if (expected !== undefined && expected !== epoch) throw stale();
  // Prisma promises are lazy. Assimilate thenables inside the scope too.
  return await operation.run(epoch, async () => await work());
}

// A legacy manually enqueued job predates the first protected reset. Once
// that epoch is gone its stored portfolio IDs, evidence or prompts are stale.
export function withQueuedEpoch<T>(expected: number | undefined, work: () => T) {
  return withOperationEpoch(work, expected ?? 0);
}

function guard(tx: Prisma.TransactionClient, epoch: number) {
  return tx.$queryRaw`SELECT system.assert_personal_data_epoch(${epoch}::integer)`;
}

// A standalone write and its guard are two statements in ONE batch transaction.
// Interactive transactions below use the original client, so their statements
// neither open nested transactions nor acquire locks on another connection.
const scoped = database.$extends({
  query: {
    async $allOperations({model, operation: method, args, query}) {
      const epoch = currentOperationEpoch();
      if (epoch === undefined) throw new Error("Database operation lost its personal data context");
      // Raw queries can contain writable CTEs or invoke write functions.
      if (insideBatch.getStore() || model === "JobLog" ||
          /^(find|count|groupBy|aggregate)/.test(method)) return query(args);
      const [, result] = await database.$transaction([guard(database, epoch), query(args)]);
      return result;
    },
  },
});

type TxOptions = {isolationLevel?: Prisma.TransactionIsolationLevel; maxWait?: number; timeout?: number};
function transaction<T>(input: ((tx: Prisma.TransactionClient) => Promise<T>) | Prisma.PrismaPromise<unknown>[], options?: TxOptions) {
  const epoch = currentOperationEpoch();
  if (Array.isArray(input)) {
    if (epoch === undefined) return database.$transaction(input, options);
    return insideBatch.run(true, async () => {
      const [, ...results] = await database.$transaction([guard(database, epoch), ...input], options);
      return results;
    });
  }
  return database.$transaction(async tx => {
    if (epoch !== undefined) await guard(tx, epoch);
    return input(tx);
  }, options);
}

export const prisma = new Proxy(database, {
  get(target, property) {
    if (property === "$transaction") return transaction;
    return Reflect.get(currentOperationEpoch() === undefined ? target : scoped, property);
  },
});

// Recovery uses either SET TRANSACTION READ ONLY or the stronger exclusive
// fence as its first statement. Keep injectable clients for backup fixtures.
export function recoveryDatabase(client: PrismaClient) {
  return client === prisma ? database : client;
}
