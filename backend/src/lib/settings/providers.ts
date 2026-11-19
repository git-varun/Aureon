import { prisma } from "../../prisma";
import { NotFoundError, ValidationError, RequestValidationError } from "../errors";
import { logAuditAction } from "../audit";
import { encryptFernet, decryptFernet, decryptFernetHealth } from "../crypto/fernet";
import { DEFAULT_PROVIDERS } from "./providerDefaults";
import { Prisma } from "../../generated/prisma";
import type { ProviderConfig } from "../../generated/prisma";
import { logger } from "../logger";
import { aiCircuitBreaker } from "../ai/circuitBreaker";

const secret = (): string => process.env.SECRET_KEY!;

function safeJsonLoad<T>(data: string | null | undefined, fallback: T): T {
  try {
    return data ? (JSON.parse(data) as T) : fallback;
  } catch {
    return fallback;
  }
}

// Port of ConfigService.seed_defaults' provider block (config.py:811-826) —
// insert-if-absent only; never overwrites an existing row's credentials.
// Idempotent, safe to call on every process start (see routes/index wiring).
export async function seedDefaultProviders(): Promise<void> {
  for (const p of DEFAULT_PROVIDERS) {
    try {
      const exists = await prisma.providerConfig.findUnique({ where: { providerName: p.providerName } });
      if (!exists) {
        // Standing policy (2026-09): a key-required provider must not seed as
        // enabled — a fresh row has no credential, and enabled=true on an
        // unusable provider is exactly what the audit-and-enforce pass had to
        // undo. Enabling stays an explicit user action through the 03a5daa
        // enable-gate. Non-key-required rows (yahoo, binance_price, config
        // rows, PLANNED valuation rows) are unaffected.
        const keyRequired = safeJsonLoad<string[]>(p.keyNames, []).length > 0;
        await prisma.providerConfig.create({
          data: {
            providerName: p.providerName,
            providerType: p.providerType,
            enabled: !keyRequired && p.status !== "PLANNED",
            keyNames: p.keyNames,
            encryptedKeys: "{}",
            config: p.config ?? "{}",
            status: p.status,
            capabilities: p.capabilities,
            priority: p.priority ?? 100,
            health: "{}",
            timeoutSeconds: 10,
            retryPolicy: "{}",
          },
        });
      } else if (exists.status === "PLANNED" && p.status !== "PLANNED") {
        await prisma.providerConfig.update({
          where: { providerName: p.providerName },
          data: { status: p.status, capabilities: p.capabilities, priority: p.priority ?? exists.priority },
        });
      }
      // Capabilities describe implemented code, not user credentials or plan entitlements.
      if (exists && exists.capabilities !== p.capabilities) await prisma.providerConfig.update({where:{providerName:p.providerName},data:{capabilities:p.capabilities}});
    } catch (e) {
      // Matches Python's per-block `except IntegrityError: db.rollback()` in
      // seed_defaults — a unique-constraint collision on one row (e.g. a
      // concurrent process seeding the same provider) must not abort the
      // rest of the seed loop.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        logger.warn({ provider: p.providerName }, "seed_default_providers_collision");
        continue;
      }
      throw e;
    }
  }
}

// Port of _provider_to_dict.
export function providerToDict(p: ProviderConfig) {
  const encrypted = safeJsonLoad<Record<string, string>>(p.encryptedKeys, {});
  const keyNames = safeJsonLoad<string[]>(p.keyNames, []);
  const keysStatus: Record<string, boolean> = {};
  const keysHealth: Record<string, string> = {};
  for (const k of keyNames) {
    keysStatus[k] = Boolean(encrypted[k]);
    keysHealth[k] = encrypted[k] ? decryptFernetHealth(encrypted[k], secret()) : "not_set";
  }
  return {
    provider_name: p.providerName,
    display_name: p.providerName === "polygon" ? "Massive" : p.providerName,
    provider_type: p.providerType,
    enabled: p.enabled,
    key_names: keyNames,
    keys_status: keysStatus,
    keys_health: keysHealth,
    config: safeJsonLoad<Record<string, unknown>>(p.config, {}),
    status: p.status,
    capabilities: safeJsonLoad<string[]>(p.capabilities, []),
    priority: p.priority,
    health: safeJsonLoad<Record<string, unknown>>(p.health, {}),
    rate_limit: p.rateLimit,
    timeout_seconds: p.timeoutSeconds,
    retry_policy: safeJsonLoad<Record<string, unknown>>(p.retryPolicy, {}),
    cache_ttl_seconds: p.cacheTtlSeconds,
  };
}

// Only provider names present in DEFAULT_PROVIDERS are canonical. Historic
// orphan rows (finnHub, alphaVantage, twelveData, twelve_data) linger in
// some provider_configs tables from an earlier camelCase-keyed bug;
// seedDefaultProviders neither creates nor cleans them, and a key set on one
// via the Settings API "succeeds" yet is silently ignored forever. Those
// specific rows are deleted by migration 20260906_drop_orphan_provider_configs;
// this filter is the permanent guard against any future typo'd row rendering
// as an editable provider.
//
// "amfi" is added on top of DEFAULT_PROVIDERS rather than getting its own
// entry there: refreshMutualFundNavs (BUG-H) writes LatestQuote.provider =
// "amfi" for AMFI NAVAll.txt data, but AMFI needs no key/config and has no
// ProviderConfig row, so it was never a Settings-UI provider. Listed here so
// a future provider-name audit over LatestQuote.provider doesn't flag its
// real writes as an unknown/typo'd provider.
const CANONICAL_PROVIDER_NAMES = new Set([...DEFAULT_PROVIDERS.map((p) => p.providerName), "amfi"]);

export async function getAllProviders() {
  const rows = await prisma.providerConfig.findMany();
  return rows.filter((r) => CANONICAL_PROVIDER_NAMES.has(r.providerName)).map(providerToDict);
}

export async function getProviderDict(providerName: string) {
  const p = await prisma.providerConfig.findUnique({ where: { providerName } });
  return p ? providerToDict(p) : null;
}

/** Whether a provider is flagged enabled in provider_configs. A missing row
 * counts as enabled — mirrors ingestQuote's isProviderAvailable, where an
 * unconfigured provider is gated by its credential check, not this flag. */
export async function isProviderEnabled(providerName: string): Promise<boolean> {
  const p = await prisma.providerConfig.findUnique({ where: { providerName } });
  return p ? p.enabled : true;
}

export async function updateProvider(
  providerName: string,
  opts: { enabled?: boolean; config?: Record<string, unknown> },
  actorId: string,
) {
  if(opts.enabled!==undefined && typeof opts.enabled!=="boolean")throw new RequestValidationError("enabled must be a boolean");
  if(opts.config!==undefined && (!opts.config || typeof opts.config!=="object" || Array.isArray(opts.config)))throw new RequestValidationError("config must be an object");
  const existing = await prisma.providerConfig.findUnique({ where: { providerName } });

  if (!existing) throw new NotFoundError(`Provider ${providerName} not found`);

  await prisma.$transaction(async (tx) => {
    await tx.providerConfig.update({
      where: { providerName },
      data: {
        ...(opts.enabled !== undefined ? { enabled: opts.enabled } : {}),
        ...(opts.config !== undefined ? { config: JSON.stringify(opts.config) } : {}),
        updatedAt: new Date(),
      },
    });
    await logAuditAction(tx, "config_provider_update", "provider_config", actorId, providerName, {
      enabled: opts.enabled ?? null,
      config: opts.config ?? null,
    });
  });
}

async function requireAllowedKey(providerName: string, keyName: string): Promise<ProviderConfig> {
  const p = await prisma.providerConfig.findUnique({ where: { providerName } });
  if (!p) throw new NotFoundError(`Provider ${providerName} not found`);
  const allowed = safeJsonLoad<string[]>(p.keyNames, []);
  if (!allowed.includes(keyName)) {
    // Python's route catches ValueError -> HTTPException(400) here, not 422
    // (this is a business-rule rejection, not a malformed-request-shape
    // rejection) — errorHandler.ts maps ValidationError -> 400 directly.
    throw new ValidationError(`Invalid key name ${keyName} for provider ${providerName}`);
  }
  return p;
}

export async function setProviderKey(providerName: string, keyName: string, value: string, actorId?: string | null): Promise<void> {
  if(typeof keyName!=="string" || typeof value!=="string" || value.length>16384)throw new RequestValidationError("key_name and value must be strings; credential length is limited to 16384 characters");
  const p = await requireAllowedKey(providerName, keyName);
  const keys = safeJsonLoad<Record<string, string>>(p.encryptedKeys, {});
  keys[keyName] = value ? encryptFernet(value, secret()) : "";
  await prisma.$transaction(async (tx) => {
    await tx.providerConfig.update({ where: { providerName }, data: { encryptedKeys: JSON.stringify(keys), updatedAt: new Date() } });
    await logAuditAction(tx, "config_provider_key_set", "provider_config", actorId, providerName, { key_name: keyName, is_value_empty: !value });
  });

  // Key rotation on an AI provider: drop any live circuit-breaker cooldown
  // for it (BUG-P deferred follow-up) so a freshly-fixed key recovers now
  // rather than after the 5-minute AUTH_FAILED TTL. Only on a real value —
  // clearing a key is not a recovery.
  if (value && p.providerType === "ai") {
    const cleared = await aiCircuitBreaker.clearByPrefix(providerName);
    if (cleared > 0) {
      logger.info({ category: "SECURITY", provider: providerName, cleared }, "AI circuit-breaker cooldown cleared on key rotation");
    }
  }
}

export async function removeProviderKey(providerName: string, keyName: string, actorId: string): Promise<boolean> {
  const p = await requireAllowedKey(providerName, keyName);
  const keys = safeJsonLoad<Record<string, string>>(p.encryptedKeys, {});
  if (!(keyName in keys)) return false;
  delete keys[keyName];
  await prisma.$transaction(async (tx) => {
    await tx.providerConfig.update({ where: { providerName }, data: { encryptedKeys: JSON.stringify(keys), updatedAt: new Date() } });
    await logAuditAction(tx, "config_provider_key_removed", "provider_config", actorId, providerName, { key_name: keyName });
  });
  return true;
}

export async function getDecryptedKey(providerName: string, keyName: string): Promise<string | null> {
  const p = await prisma.providerConfig.findUnique({ where: { providerName } });
  if (!p) return null;
  const keys = safeJsonLoad<Record<string, string>>(p.encryptedKeys, {});
  const encrypted = keys[keyName] ?? "";
  return encrypted ? decryptFernet(encrypted, secret(), `${providerName}.${keyName}`) : null;
}
