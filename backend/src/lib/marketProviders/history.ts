import { ProviderError } from "../errors";
import { finiteNumber, nonnegativeVolume, observationTime } from "./normalization";

export interface DailyHistoryRow { timestamp: Date; close: number; volume: number | null; open?: number; high?: number; low?: number; }
export function historyDays(period: string): number {
  const days: Record<string,number> = {"1mo":30,"3mo":90,"6mo":180,"1y":365,"2y":730,"5y":1825};
  if (!days[period]) throw new ProviderError("Unsupported daily history period");
  return days[period];
}
/** A bad bar cannot create fake wicks; invalid/undated/nonpositive closes are rejected. */
export function dailyBar(time: unknown, close: unknown, volume: unknown, open?: unknown, high?: unknown, low?: unknown): DailyHistoryRow | null {
  const c = finiteNumber(close);
  if (c === null || c <= 0) return null;
  let timestamp: Date;
  try { timestamp = observationTime(time, "milliseconds"); } catch { return null; }
  const row: DailyHistoryRow = {timestamp,close:c,volume:nonnegativeVolume(volume)};
  const o = finiteNumber(open), h = finiteNumber(high), l = finiteNumber(low);
  if (o !== null && h !== null && l !== null && o > 0 && l > 0 && h >= Math.max(o,c) && l <= Math.min(o,c)) Object.assign(row,{open:o,high:h,low:l});
  return row;
}
