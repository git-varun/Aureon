import { ProviderError } from "../errors";

/** Provider JSON often encodes numbers as strings. Type assertions do not parse them. */
export function finiteNumber(value: unknown): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string" && !value.trim()) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function positivePrice(value: unknown): number {
  const number = finiteNumber(value);
  if (number === null || number <= 0) throw new ProviderError("Provider returned no valid positive price");
  return number;
}

export function nonnegativeVolume(value: unknown): number | null {
  const number = finiteNumber(value);
  return number !== null && number >= 0 ? number : null;
}

/** Reject unknown time instead of relabelling an old observation as a live quote. */
export function observationTime(value: unknown, unit: "seconds" | "milliseconds" | "iso"): Date {
  const numeric = unit === "iso" ? null : finiteNumber(value);
  const millis = unit === "iso" ? (typeof value === "string" || value instanceof Date ? new Date(value).getTime() : NaN)
    : numeric === null || numeric <= 0 ? NaN : numeric * (unit === "seconds" ? 1000 : 1);
  if (!Number.isFinite(millis) || millis <= 0 || millis > Date.now() + 300_000) {
    throw new ProviderError("Provider returned no valid observation timestamp");
  }
  return new Date(millis);
}
