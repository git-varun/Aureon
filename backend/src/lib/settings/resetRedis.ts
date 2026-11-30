import {epochCacheKey} from "../../prisma";
import Redis from "ioredis";
import { logger } from "../logger";

const redis = new Redis(process.env.REDIS_URL!);
redis.on("error", (err) => logger.error({ err }, "resetRedis: redis connection error"));

const RESET_LOCK_KEY = "reset:in_progress";

/** Port of try_acquire_reset_lock — no error swallowing, a Redis outage must
 * surface rather than silently let a reset proceed unguarded. */
export async function tryAcquireResetLock(token: string, ttlSeconds: number): Promise<boolean> {
  const result = await redis.set(RESET_LOCK_KEY, token, "EX", ttlSeconds, "NX");
  return result === "OK";
}

/** Port of release_reset_lock — atomic ownership-checked release. */
export async function releaseResetLock(token: string): Promise<void> {
  await redis.eval("if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('DEL',KEYS[1]) else return 0 end",1,RESET_LOCK_KEY,token);
}

function backupReceiptKey(): string {
  return epochCacheKey("backup:receipt");
}

/** Port of store_backup_receipt — best-effort, swallows Redis errors like
 * Python's version (export succeeding matters more than the receipt write). */
export async function storeBackupReceipt(receipt: string, ttlSeconds = 600): Promise<void> {
  try {
    await redis.set(backupReceiptKey(), receipt, "EX", ttlSeconds);
  } catch (e) {
    logger.warn({ operation: "store_backup_receipt", err: e }, "redis_operation_failed");
  }
}

/** Port of consume_backup_receipt — atomic single-use ownership-checked consume. */
export async function consumeBackupReceipt(receipt: string): Promise<boolean> {
  if(typeof receipt!=="string"||!receipt)return false;
  return await redis.eval("if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('DEL',KEYS[1]) else return 0 end",1,backupReceiptKey(),receipt)===1;
}
