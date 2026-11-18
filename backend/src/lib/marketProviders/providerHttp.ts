import { ProviderError } from "../errors";
import { logger } from "../logger";

/** Outbound network timing only; never log URLs, query strings, bodies or credentials. */
export async function marketFetch(provider: string, input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const started = performance.now();
  const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
  const fields = { event: "market.provider_request", provider, host: url.hostname, endpoint: url.pathname,
    // Alpha Vantage shares one path. Only the known operation name is safe to record.
    operation: /^[A-Z_]+$/.test(url.searchParams.get("function") ?? "") ? url.searchParams.get("function") : undefined };
  try {
    const response = await fetch(input, init);
    const category = response.status === 429 ? "quota" : [401, 403].includes(response.status) ? "access"
      : response.ok ? "success" : "http_error";
    logger.info({ ...fields, status: response.status, category, duration_ms: Math.round(performance.now() - started) }, "Market provider request completed");
    return response;
  } catch (error) {
    const category = error instanceof Error && ["TimeoutError", "AbortError"].includes(error.name) ? "timeout" : "transport";
    logger.warn({ ...fields, category, duration_ms: Math.round(performance.now() - started) }, "Market provider request failed");
    throw new ProviderError(`${provider}: ${category === "timeout" ? "request timed out" : "transport unavailable"}`);
  }
}
