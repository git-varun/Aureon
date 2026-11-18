import { RequestCache } from "./requestCache";
import { marketFetch } from "./providerHttp";
import { prisma } from "../../prisma";
import { ProviderError } from "../errors";

const NAV_ALL_URL = "https://www.amfiindia.com/spages/NAVAll.txt";

export interface AmfiNavRecord {
  schemeCode: number;
  schemeName: string;
  isinGrowth: string | null;
  isinReinvestment: string | null;
  plan: string | null;
  option: string | null;
  nav: number;
  date: Date;
}

/** Accept both legacy six-column and current eight-column AMFI reports.
 * Dates belong to each published NAV, never to the time of retrieval. */
export function parseNavAllRecords(text: string): Map<string, AmfiNavRecord> {
  const records = new Map<string, AmfiNavRecord>();
  for (const line of text.split("\n")) {
    const parts = line.trim().split(";").map(p => p.trim());
    if (parts.length !== 6 && parts.length !== 8) continue;
    const schemeCode = Number(parts[0]);
    const nav = Number(parts[parts.length - 2]);
    const match = /^(\d{2})-([A-Za-z]{3})-(\d{4})$/.exec(parts[parts.length - 1]);
    if (!Number.isSafeInteger(schemeCode) || schemeCode <= 0 || !Number.isFinite(nav) || nav <= 0 || !match) continue;
    const month = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].indexOf(match[2].toLowerCase());
    const date = new Date(Date.UTC(Number(match[3]), month, Number(match[1])));
    if (month < 0 || date.getUTCMonth() !== month || date.getUTCDate() !== Number(match[1])) continue;
    const isin = (value: string): string | null => /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/.test(value) ? value : null;
    const record: AmfiNavRecord = { schemeCode, schemeName: parts[3], isinGrowth: isin(parts[1]), isinReinvestment: isin(parts[2]), plan: parts.length === 8 ? parts[4] : null, option: parts.length === 8 ? parts[5] : null, nav, date };
    for (const key of [record.isinGrowth, record.isinReinvestment]) if (key) records.set(key, record);
  }
  return records;
}

const navRequests = new RequestCache<Map<string, AmfiNavRecord>>(15 * 60_000, 1);
export const clearNavCache = () => navRequests.clear();

export async function getAllNavRecords(): Promise<Map<string, AmfiNavRecord>> {
  const config = await prisma.providerConfig.findUnique({ where: { providerName: "mfapi" } });
  if (config && !config.enabled) throw new ProviderError("AMFI NAV feed is disabled in Connections");
  return navRequests.get("NAVAll", async () => {
  try {
    const res = await marketFetch("amfi", NAV_ALL_URL, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const records = parseNavAllRecords(await res.text());
    if (!records.size) throw new Error("No valid NAV records returned");
    return records;
  } catch (e) {
    throw new ProviderError(`AMFI NAVAll.txt fetch failed: ${(e as Error).message}`);
  }
  });
}

/** Compatibility facade for existing number-map consumers. */
export async function getAllNavs(): Promise<Map<string, number>> {
  return new Map([...await getAllNavRecords()].map(([isin, record]) => [isin, record.nav]));
}

export async function healthCheck(): Promise<boolean> {
  try { return (await getAllNavRecords()).size > 0; } catch { return false; }
}
