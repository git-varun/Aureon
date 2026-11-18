import {isProviderCoolingDown,setProviderCooldown} from "./redisRateLimit";
import { RequestCache } from "./requestCache";
import { marketFetch } from "./providerHttp";
import { ProviderError } from "../errors";

async function assertAvailable() {
 if(await isProviderCoolingDown("mfapi"))throw new ProviderError("mfapi.in rate limit cooldown is active; retry after the provider resets.");
}
async function checkResponse(response:Response) {
 if(response.status===429) {
  const header=response.headers?.get("retry-after"),seconds=Number(header);
  const wait=header&&Number.isFinite(seconds)&&seconds>0?seconds:header?(Date.parse(header)-Date.now())/1000:60;
  await setProviderCooldown("mfapi",Number.isFinite(wait)?Math.max(1,Math.min(3600,Math.ceil(wait))):60);
  throw new ProviderError("mfapi.in rate limited; cooldown saved before another request can run.");
 }
 if(!response.ok)throw new Error(`HTTP ${response.status}`);
}

const MFAPI_BASE = "https://api.mfapi.in/mf";

export interface MfapiSchemeListEntry {
  schemeCode: number;
  schemeName: string;
  isinGrowth: string | null;
  isinDivReinvestment: string | null;
}

export interface MfapiHistoryPoint {
  date: Date;
  nav: number;
}

function parseDdMmYyyy(s: string): Date {
  if (!/^\d{2}-\d{2}-\d{4}$/.test(s)) return new Date(NaN);
  const [dd, mm, yyyy] = s.split("-").map(Number);
  const date = new Date(Date.UTC(yyyy, mm - 1, dd));
  return date.getUTCFullYear() === yyyy && date.getUTCMonth() === mm - 1 && date.getUTCDate() === dd ? date : new Date(NaN);
}

const CATALOG_TTL_MS = 24 * 60 * 60 * 1000;
const PAGE_SIZE = 1000;
const MAX_PAGES = 100;
let catalogCache: { expires: number; rows: MfapiSchemeListEntry[] } | undefined;
let catalogRequest: Promise<MfapiSchemeListEntry[]> | undefined;

/** In-process daily cache and single-flight prevent repeated full-catalog downloads.
 * Pagination is documented by MFapi; a hard bound prevents an ignored offset
 * or malformed service response from creating an unbounded ingestion job. */
export function clearSchemeListCache(): void {
  catalogCache = undefined;
  catalogRequest = undefined;
}

export async function getSchemeList(): Promise<MfapiSchemeListEntry[]> {
  if (catalogCache && catalogCache.expires > Date.now()) return catalogCache.rows;
  if (catalogRequest) return catalogRequest;
  catalogRequest = (async () => {
    await assertAvailable();
    const rows: MfapiSchemeListEntry[] = [];
    const seen = new Set<number>();
    for (let page = 0; page < MAX_PAGES; page++) {
      // Conservative serial pacing; MFapi publishes no numeric rate allowance.
      if (page > 0) await new Promise(resolve => setTimeout(resolve, 250));
      const res = await marketFetch("mfapi", `${MFAPI_BASE}?limit=${PAGE_SIZE}&offset=${page * PAGE_SIZE}`, { signal: AbortSignal.timeout(30_000) });
      await checkResponse(res);
      const raw: unknown = await res.json();
      if (!Array.isArray(raw)) throw new Error("Invalid scheme catalog response");
      for (const r of raw) {
        if (!Number.isSafeInteger(r.schemeCode) || r.schemeCode <= 0 || typeof r.schemeName !== "string" || !r.schemeName.trim()) throw new Error("Invalid scheme catalog entry");
        if (seen.has(r.schemeCode)) throw new Error("Repeated scheme code in paginated catalog");
        seen.add(r.schemeCode);
        rows.push({ schemeCode: r.schemeCode, schemeName: r.schemeName,
          isinGrowth: typeof r.isinGrowth === "string" ? r.isinGrowth : null,
          isinDivReinvestment: typeof r.isinDivReinvestment === "string" ? r.isinDivReinvestment : null });
      }
      if (raw.length < PAGE_SIZE) {
        catalogCache = { rows, expires: Date.now() + CATALOG_TTL_MS };
        return rows;
      }
    }
    throw new Error("Scheme catalog exceeded pagination safety limit");
  })();
  try { return await catalogRequest; }
  catch (e) { throw new ProviderError(`mfapi.in scheme list fetch failed: ${(e as Error).message}`); }
  finally { catalogRequest = undefined; }
}

/** Full daily NAV history for one scheme code, oldest-to-newest (mfapi.in
 * returns newest-first). */
const historyRequests = new RequestCache<MfapiHistoryPoint[]>(15 * 60_000);
export const clearSchemeHistoryCache = () => historyRequests.clear();

export async function getSchemeHistory(schemeCode: number): Promise<MfapiHistoryPoint[]> {
  if (!Number.isSafeInteger(schemeCode) || schemeCode <= 0) throw new ProviderError("Invalid mutual fund scheme code");
  return historyRequests.get(String(schemeCode), async () => {
  try {
    await assertAvailable();
    const res = await marketFetch("mfapi", `${MFAPI_BASE}/${schemeCode}`, { signal: AbortSignal.timeout(30_000) });
    await checkResponse(res);
    const body = (await res.json()) as { data: Array<{ date: string; nav: string }> };
    if (!Array.isArray(body.data)) throw new ProviderError("MFAPI returned no history list");
    return body.data
      .map((d) => ({ date: parseDdMmYyyy(d.date), nav: Number(d.nav) }))
      .filter((p) => Number.isFinite(p.nav) && p.nav > 0 && !Number.isNaN(p.date.getTime()))
      .sort((a,b) => a.date.getTime() - b.date.getTime());
  } catch (e) {
    throw new ProviderError(`mfapi.in history fetch failed for scheme ${schemeCode}: ${(e as Error).message}`);
  }
  });
}

/** Server-side name search — used only to resolve slug-only (no-ISIN) held
 * MFs. Results are NOT auto-trusted; callers apply an exact-match policy
 * (see mfSchemeMatch.ts). */
export async function searchSchemesByName(name: string): Promise<Array<{ schemeCode: number; schemeName: string }>> {
  try {
    await assertAvailable();
    const res = await marketFetch("mfapi", `${MFAPI_BASE}/search?q=${encodeURIComponent(name)}`, { signal: AbortSignal.timeout(15_000) });
    await checkResponse(res);
    return (await res.json()) as Array<{ schemeCode: number; schemeName: string }>;
  } catch (e) {
    throw new ProviderError(`mfapi.in search failed for "${name}": ${(e as Error).message}`);
  }
}

export async function healthCheck(): Promise<boolean> {
  try { return (await getSchemeHistory(119551)).length > 0; } catch { return false; }
}
