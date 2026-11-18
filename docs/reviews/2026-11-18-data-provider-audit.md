# Data-provider integration audit — 18 November 2026

Implementation follow-up: [provider stabilization](2026-11-18-provider-stabilization.md). The findings below describe the pre-fix audit snapshot.

The main problems are normalization, routing, and incomplete capability implementation. The APIs are not uniformly slow. One integration timed out; several others responded quickly but returned values the application mishandles or cannot use fully.

## Scope and evidence

Reviewed quote, history, fundamentals, technicals, news, crypto context, mutual-fund NAV, discovery, FX, provider configuration and health-check code. Ran 20 representative read-only adapter probes using the existing configured credentials between 15:09:17 and 15:09:41 IST. No holdings, credentials, provider priorities or application behavior were changed. Normal caches, rate-budget counters and diagnostic logs may update during reads.

The accompanying [sanitized measurements](evidence/2026-11-18-provider-measurements.json) contain public market values, aggregate database coverage and request host/path/status/duration; credentials and request query strings are excluded. Each duration is one application-level sample, including adapter processing and any fallback. These are not production latency percentiles, uptime measurements, or comprehensive exchange coverage tests. The database snapshot is the local audit/demo environment, not a claim about every installation.

Many sources here are free/freemium commercial services or unofficial feeds, rather than open-source data APIs. An open-source client does not establish data rights, service guarantees or exchange coverage. For example, [yahoo-finance2](https://github.com/gadicc/yahoo-finance2) is an open-source client for an unofficial Yahoo service.

## Measured provider results

| Integration | Representative result | Main issue / improvement |
| --- | --- | --- |
| Yahoo | AAPL quote 317 ms; ASML.AS 97 ms; AAPL fundamentals 430 ms; daily history 125 ms | Broadest working coverage, but excessive dependence on an unofficial feed. Preserve source timestamps and implement independent history fallbacks. |
| NSE Direct | RELIANCE.NS quote timed out after 15,428 ms | Largest observed delay. Use health-aware routing, a shorter interactive deadline and a circuit breaker; avoid waiting for repeated cookie/quote attempts before fallback. |
| Finnhub | AAPL quote 638 ms; fundamentals 490 ms; news 490 ms | Market-cap scale mismatch; quote timestamp replaced by retrieval time; currency missing. Route by supported exchange/capability. |
| Twelve Data | AAPL quote 519 ms; fundamentals 429 ms | Price and volume are strings in the normalized result. Price fails downstream finite-number validation. Only four numeric fundamental fields returned. |
| Alpha Vantage | AAPL quote 762 ms | Daily-budget constraints make it unsuitable for routine hot-path fallback. Quote freshness is incorrectly represented as retrieval time. |
| Massive, formerly Polygon | AAPL quote 1,262 ms | Last-trade request returned 403, then previous-day aggregate succeeded. Repeating a known unauthorized endpoint adds delay and consumes requests. |
| Binance public futures | BTCUSDT-USDM quote 284 ms | Fast quote reader, but futures are distinct from spot assets. History is not wired into the shared market-history backfill. Currency and source-time metadata are missing. |
| CoinGecko | BTC fundamentals 346 ms; context 3 ms from cache | Shared local anonymous-call budget restricts throughput. The context sample made no upstream request, so 3 ms is not CoinGecko network latency. |
| AMFI | NAV feed 677 ms total; 17,981 ISIN records | Working. Cache and parse the bulk feed once per refresh cycle. Do not present daily NAV as an intraday quote. |
| MFAPI | Scheme 119551 history 338 ms; 3,351 rows | Working. Cache/coalesce scheme-history requests and measure its health separately from AMFI. |
| Local technical calculations | AAPL 5 ms; RSI and MACD available | Computation is fast. History length, OHLC completeness and shared calculation inputs need attention before buying another indicators API. |
| FX: ExchangeRate-API / Frankfurter | Code review only; not live benchmarked | Current FX can silently fall back to fixed constants. Preserve dated last-known rates and expose stale/unavailable conversions. |
| Discovery: Nasdaq Trader, NSE archives, CoinGecko list, fund catalogs | Code review only; not live benchmarked | Catalog availability does not mean all catalog assets have quotes, history, fundamentals or news. Report coverage independently. |

RSS is enabled but marked planned, with no working news capability. NewsAPI and CoinMarketCap are planned/disabled entries, not operational fallback sources. Do not count them as integrated coverage.

## Critical correctness findings

### 1. Twelve Data quotes do not satisfy the shared contract

In `backend/src/lib/marketProviders/twelvedata.ts`, `data.close as number` and the volume assertion change the TypeScript type only; they do not parse JSON strings. The live AAPL result had `price: "351.91000"` and string volume. Downstream ingestion requires `Number.isFinite(quote.price)`, so an HTTP-successful quote can be rejected.

Parse numeric strings explicitly; reject malformed/nonfinite values; normalize currency and upstream market time. Validate the adapter result before declaring the provider successful. Add a contract test with the actual string-shaped response and a test through ingestion.

### 2. Finnhub market capitalization has incompatible units

Live AAPL market caps were approximately 5,114,020,000,000 from Yahoo/Twelve and 5,114,020 from Finnhub. The million-fold discrepancy is confirmed; it is consistent with Finnhub reporting millions. `finnhub.ts` passes `profile.marketCapitalization` straight into the shared field without scale conversion. The fundamentals composer can store that value if the primary source lacks market cap.

Confirm the upstream field unit against the account's schema, then convert exactly once at the adapter boundary. Record the normalized currency/unit and test cross-provider comparability. Do not average these values or apply an unlabelled magnitude heuristic.

### 3. Retrieval time is mistaken for market observation time

Yahoo's AAPL quote carried the previous session's source timestamp. Finnhub, Twelve Data and Alpha Vantage returned the same price but labelled it with the current fetch time. Binance/CoinGecko quote paths also need source-time handling. This makes stale values look fresh and explains apparent discrepancies between pages.

Keep `observed_at` and `retrieved_at` separately, plus currency, session and price kind (trade, delayed quote, previous close or NAV). Massive's previous-day bar is not a current last trade even when the HTTP request succeeds. Compare equivalent sessions and adjusted/unadjusted price kinds before flagging disagreement.

### 4. FX can distort portfolio totals independently of asset prices

`backend/src/lib/fx.ts` falls back to fixed rates, including USD/INR 83.2 and EUR/INR 90.6, when live retrieval fails. The client response exposes a fallback source, but `toInr()` returns a plain number and can also default an unsupported currency to parity.

Persist source-dated FX observations, use an explicitly stale last-known rate when permitted, and return unavailable for unsupported currencies. Carry conversion quality into portfolio totals and AI context. A correct quote combined with an old FX constant can still produce an incorrect valuation.

## Why pages wait or show missing data

### NSE and sequential fallbacks

The measured NSE request timed out. The adapter allows 15 seconds for cookie warmup and another 15 for the quote; history has separate warmup/request deadlines. Sequential fallback can therefore delay the useful result substantially. Existing cooldown reduces subsequent failures but does not eliminate the first long wait.

Use a short interactive deadline, capability-specific recent health, cached last-good data with age, and a circuit breaker. Prefer a recently healthy route; deduplicate concurrent page/job requests for the same asset. Do not solve NSE failures by bypassing exchange protections. One timeout does not establish a permanent outage.

### History and indicators

`backend/src/lib/market/backfillHistory.ts` wires only Yahoo and NSE into the shared history backfill. Several provider configurations advertise OHLC even though no reader is connected there. Mutual-fund and broker-history jobs are separate paths, so this is a shared market-history gap, not a claim that the application has no other history ingestion.

Default backfill asks for three months: the AAPL probe returned 63 bars. The local snapshot had 39 tracked assets with quotes retrieved within three days, but only six with at least 200 stored daily dates. That count alone does not guarantee 200 valid trading-session bars. RSI/MACD can work while SMA200 remains unavailable.

Backfill at least one trading year where supported; persist real open/high/low/close/volume and adjustment policy, enforce one bar per asset/session/interval, and validate exchange calendars. Wire entitled history endpoints into the capability registry, including Binance klines for futures and a separately identified spot path. Compute indicators locally from the same validated bars used by charts. Show required/available sample counts when an indicator cannot be calculated.

### Fundamentals are only partially composed

`backend/src/lib/marketProviders/fundamentals.ts` uses Yahoo first, then Finnhub for missing fields, but Alpha Vantage only when there are no values at all. Twelve Data has a fundamentals adapter that the composer never calls. Finnhub fallback is not sufficiently constrained by exchange. Provider errors may be swallowed while partial results appear successful. Fundamental field metadata always sets `observed_at` to null.

Use a field-level coverage matrix by asset class, country, exchange and actual entitlement. Distinguish not applicable, unavailable, failed, stale and not yet fetched. Preserve reporting periods and per-field provenance rather than assigning the retrieval date as a reporting period. Seven existing fundamental records in the audit database had refresh errors; they require inspection by symbol/capability, not indiscriminate retries.

For an additional US source, [SEC company facts and submissions](https://www.sec.gov/search-filings/edgar-application-programming-interfaces) provide filed financials with periods and units. This would require concept mapping and amendment handling; it would not replace quotes or cover non-US issuers. It is a proposed addition, not an existing integration.

### News coverage, rather than slow news calls

Yahoo returned four matching AAPL articles in 341 ms and zero matching RELIANCE.NS articles in 495 ms. Finnhub returned 20 AAPL articles in 490 ms. A zero match is a coverage/relevance outcome, not proof of an outage or proof that no news exists.

Only Yahoo and Finnhub are operational news adapters. Finnhub's implementation gates non-US symbols; Yahoo's strict related-ticker filtering can discard articles without appropriate tags. Log raw, retained and rejected article counts, plus rejection reason. Add official issuer/exchange announcements or implemented RSS sources with issuer identifiers and conservative entity matching. Keep empty results separate from fetch failures, and make asset selection/rotation coverage visible. Avoid loosening matching so much that unrelated headlines reach the AI.

### Crypto context and mutual funds

CoinGecko context now supports independent cached sections, but quotes, fundamentals and context still share a conservative local anonymous budget of two calls/minute. Batch quote IDs using the existing batch method, coalesce requests and cache by capability. Add an explicit optional authenticated Demo mode with its own quota accounting. Do not simply raise anonymous traffic: [CoinGecko documents variable, shared-IP keyless limits](https://docs.coingecko.com/docs/keyless-public-api); its [Demo limits differ](https://docs.coingecko.com/docs/errors-and-rate-limits).

AMFI and MFAPI probes succeeded. AMFI returned NAV dates of 17 November; daily NAV is not expected to behave like intraday exchange trading. [MFAPI publishes a multiple-times-daily refresh schedule](https://www.mfapi.in/). Preserve scheme code, ISIN, Direct/Regular and Growth/Distribution identity; do not merge similarly named schemes. Connection checks should distinguish the AMFI bulk feed from MFAPI scheme history.

## Quotas, entitlements and misleading health indicators

- [Twelve Data Basic](https://twelvedata.com/pricing) currently lists eight credits/minute and 800/day. Code enforces only the minute budget and does not fully model endpoint credit weights or daily consumption. Actual exchange/fundamental access depends on endpoint and plan; a stored key is not proof of access.
- [Alpha Vantage](https://www.alphavantage.co/support/) lists 25 daily requests for the standard free service. Reserve it for cached, deliberate enrichment rather than repeated quote fallback. Health probes must count against budgets too. Special verified-project allowances should not be assumed for this installation.
- Massive's measured last-trade 403 followed by a successful previous-day bar demonstrates differing endpoint access, not an entirely broken key. Cache entitlement knowledge and select an allowed endpoint directly. Its [previous-day aggregate](https://massive.com/docs/rest/stocks/aggregates/previous-day-bar) should be labelled as such.
- Finnhub, Twelve and Alpha health checks can accept HTTP 200 without detecting an error/limit payload. Check normalized required fields and payload errors. A reference endpoint passing does not establish quote/history entitlement.
- Maintain one source of provider-health truth with per-capability status; configuration health and runtime provider state can otherwise disagree. Remove unsupported capability badges and present planned adapters as unavailable until implemented.

## Recommended source strategy

| Requirement | Practical direction |
| --- | --- |
| Indian equities / indices | Healthy Yahoo route plus conditional NSE access; stable symbol identity and explicit exchange suffix mapping. |
| US quotes | Plan-aware Yahoo/Finnhub/Massive routing with comparable session, currency and delay metadata. |
| Europe / Asia | Yahoo presently supplies much of the implemented coverage; disclose that dependency and test any alternate per exchange before enabling it. |
| Crypto spot / futures | Separate instrument identities and feeds; batch CoinGecko spot metadata/prices, retain Binance futures support, add a real spot adapter where needed. |
| Technicals | Shared local calculations over validated, adequately long OHLCV history. |
| Fundamentals | Field-specific provenance and units; enrich through currently entitled endpoints; consider SEC for US filed financials. |
| Indian mutual funds | AMFI latest NAV plus cached MFAPI history and verified ISIN/scheme mappings. |
| News / themes | Existing Yahoo/Finnhub plus explicitly implemented country-specific announcements/RSS. Themes should cite the actual retained news and asset evidence. |
| FX | Dated live/historical rates with explicit stale/unavailable handling. |

## Prioritized implementation plan and acceptance criteria

1. **Correctness first:** fix Twelve numeric parsing, confirm/normalize Finnhub market-cap units, preserve source timestamps/currency/price kind, and eliminate silent fixed/parity FX conversions. Test real payload shapes, malformed values, previous-close timestamps and unsupported currencies. Verify the same observation yields consistent values in Market, Terminal, portfolio totals and AI context.
2. **Stop blocking pages:** apply short interactive deadlines, coalescing, health-aware routing and NSE circuit breaking. Remember Massive endpoint entitlements. Verify an unavailable primary does not hold the interactive request for 15–30 seconds; label cached/stale results.
3. **Restore history coverage:** implement and register promised history readers, extend backfill, enforce session-level uniqueness and OHLC validity. Verify a newly tracked supported asset gets sufficient real data for advertised indicators; otherwise show the precise coverage gap.
4. **Complete enrichment:** field-level fundamentals fallback, reporting dates, country-aware news and separate AMFI/MFAPI status. Verify partial primary fundamentals trigger eligible enrichment and news distinguishes zero matches from errors.
5. **Measure ongoing performance:** add a shared outbound instrumentation wrapper recording provider, capability, country/exchange, HTTP status, timeout/quota/auth classification, cache state, duration, returned row count and normalized validation outcome. Never log API keys or credential-bearing URLs. Track p50/p95, failure rate, freshness and field coverage over time; the current spot checks cannot supply those statistics.
6. **Simplify Settings:** retain working adapters, label planned integrations clearly, expose actual capability/plan limits, and show budget remaining and last successful market observation rather than a single green connection badge.

This audit changes documentation and preserves measurements only. The behavioral fixes above remain implementation work; no credentials, provider priorities or plan subscriptions were changed.
