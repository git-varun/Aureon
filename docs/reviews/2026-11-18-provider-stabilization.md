# Provider stabilization — 18 November 2026

Implemented the correctness and availability fixes from the [provider audit](2026-11-18-data-provider-audit.md). The work covers existing adapters, shared ingestion, history repair, chart fallbacks, fundamentals composition, FX and diagnostics. Existing credentials were retained; no subscription was purchased and no additional provider account was created.

## What changed

- **Numeric contracts:** Twelve Data prices/volumes now parse actual JSON strings. Nonfinite/nonpositive prices fail before a provider wins the ingestion fallback chain. Finnhub profile market capitalization converts from millions to currency units. Existing ratio conventions remain unchanged.
- **Source time and provenance:** Finnhub, Twelve Data, Alpha Vantage, Binance futures, CoinGecko and Yahoo's SDK fallback use provider times rather than assigning fetch time. Twelve prefers `last_quote_at`; interval opening time is explicitly labelled when that is all the response supplies. Alpha's daily quote is labelled previous close with trading-date precision. Unknown required timestamps fail validation. Retrieval time and price kind persist alongside accepted quotes and are returned by the quote API. Massive previous-close values are labelled in asset detail and Terminal.
- **Consistent technicals:** Scheduled evaluation now reads the same stored daily series as the UI. It no longer fetches a separate one-month adjusted series or performs an extra news API call. Snapshot recomputation no longer appends a synthetic evaluation-time price tick; accepted ingestion quotes own deterministic daily observation writes. Futures can produce stored-history signals once sufficient data exists.
- **Existing bad timestamps:** Same-provider quotes from adapters that formerly always stored retrieval time can receive one correction when no provenance exists. Subsequent older quotes cannot overwrite the corrected value; different-provider newer observations remain protected. This is exercised against the database.
- **NSE responsiveness:** Cookie warmup and quote share a three-second deadline. Transport failures activate the existing five-minute circuit breaker; history has a bounded deadline across chunks. Historical timestamps convert to the IST session date without unconditionally adding a calendar day. A quote with no usable market timestamp falls back instead of looking freshly observed.
- **Massive entitlements:** A last-trade 403 creates a one-hour, key-scoped Redis entry. Following requests select the permitted previous-day endpoint directly. Changing the key creates a separate entitlement lookup. This retains the legacy `polygon` configuration ID and saved keys.
- **Routing and quotas:** US quote fallback tries Yahoo before scarce Twelve/Alpha credits. Non-US symbols skip US-only alternatives. Health checks validate parsed quote payloads, not only HTTP status; quote checks use the ordinary request budgets. Twelve now models its daily allowance and weighted statistics cost. Unsupported statistics requests are skipped before sending traffic.
- **History coverage:** Shared backfill and the manual history-repair job use one registry and a one-year default. CoinGecko daily observations, Binance futures klines, Twelve daily bars and Massive aggregates now have readers. Curated crypto prefers Yahoo history to conserve CoinGecko calls; raw CoinGecko IDs use their actual provider. Invalid/future/duplicate daily observations are filtered before deterministic upserts. Futures history is available through asset refresh. Genuine daily OHLC from Binance and enabled US alternatives can supply chart candles when the primary chart path is unavailable.
- **Fundamentals:** Partial Yahoo data can receive eligible Finnhub, Twelve and Alpha enrichment, subject to enabled status, exchange coverage and budget. Failures remain visible even when another source supplies some fields. Newly observed fields retain their own provenance; failed refreshes preserve old values. Available source dates are retained, including Alpha reporting-quarter dates for applicable ratios and CoinGecko observation times. Missing reporting dates remain unknown. Refresh reports partial enrichment explicitly.
- **Caching:** CoinGecko quote/fundamental requests for the same coin share a short cache and an in-flight request. AMFI bulk NAV and MFAPI scheme history use bounded caches with request coalescing. MFAPI rejects invalid scheme codes and rolled-over calendar dates. Connection health covers both AMFI NAV and MFAPI history rather than checking one service on behalf of both.
- **FX:** Removed fixed conversion constants and implicit parity for unknown currencies from backend and frontend. Live rates retain the provider date; dated last-known rates may be used for up to seven days with `stale` status. With no usable observation, same-currency amounts remain available and cross-currency formatting shows `—`. Unsupported conversions block writes rather than storing an invented valuation. Zero amounts need no conversion. Failed conversions do not overwrite the persisted portfolio snapshot.
- **Truthful capabilities:** Removed advertised Alpha OHLC and Massive corporate-action functionality that is not wired. Added actual Yahoo capabilities and identified CoinGecko daily close history separately from OHLC. Default seeding synchronizes implementation capabilities without replacing saved credentials, priorities or enable preferences. Newly seeded planned providers start disabled.
- **Diagnostics:** Market adapters and FX share a request wrapper recording provider, endpoint path, HTTP status, duration and access/quota/transport/timeout classification. It excludes query strings, authorization headers and response bodies. Quote normalization and news filtering have separate events so HTTP success is distinguishable from usable data. News logs include raw/retained/rejected counts without weakening relevance matching.

## Live verification

Read-only verification used existing credentials on 18 November at approximately 17:18–17:19 IST. [Sanitized live results](evidence/2026-11-18-provider-stabilization-verification.json) preserve the exact sample values and timestamps.

| Check | Before | After |
| --- | --- | --- |
| Twelve quote | String price; timestamp set to retrieval | Number; market time retained; 432 ms |
| Finnhub AAPL market cap | About 5.114 million | About 5.114 trillion, closely agreeing with Yahoo |
| NSE unavailable quote | 15.4-second timeout | 3.005-second deadline; next call rejected through cooldown in 1 ms |
| Massive second request | Repeats inaccessible last-trade request | Selects previous close directly; 400 ms versus first call's 1,287 ms |
| AAPL history | Three-month probe: 63 bars | One-year probe: 251 bars |
| Binance futures history | No shared reader | 364 completed daily bars, all with genuine OHLC |
| FX | Fixed values possible after failure | Live source date and observed USD/INR rate returned |
| Crypto quote | Fetch-time timestamp, no currency | CoinGecko observation time and USD currency retained |

These are individual checks, not p95 or uptime guarantees. NSE remained unavailable during verification; the successful fix is bounded waiting and immediate subsequent fallback, not a claim that exchange access was restored.

## Existing local history repaired

Ran the corrected backfill with two concurrent tasks against the existing tracked assets in the running local application database. Holdings and provider settings were not changed. [Repair evidence](evidence/2026-11-18-history-repair.json) records each result.

- Processed 38 supported tracked assets and 9,754 daily observations through idempotent upserts.
- 36 of those 38 now have enough stored observations for SMA200; AINF and ACHP returned only 65 and 24 daily source bars respectively. Their indicator remains unavailable rather than being manufactured.
- The mutual fund uses its separate AMFI/MFAPI history path and was not processed by this exchange-history repair.
- Technical calculations still use the existing local indicator implementation; this work did not add a paid technical-indicator API.

## Optional configuration

Existing anonymous CoinGecko mode stays conservative. To use a free Demo key, set `COINGECKO_DEMO_API_KEY` in the backend environment and restart API/workers. The adapter uses the `x-cg-demo-api-key` header ([official setup guide](https://support.coingecko.com/articles/9471335603-user-guide-how-to-sign-up-for-coingecko-demo-api-and-generate-an-api-key)), a separate 100/minute counter and a 10,000/calendar-month guard. No Demo key was supplied or activated by this change. Provider-side quotas also include activity outside this application, so local counters do not represent authoritative account balances. See [CoinGecko rate limits](https://docs.coingecko.com/docs/errors-and-rate-limits) and [pricing](https://www.coingecko.com/en/api/pricing).

Twelve defaults remain `TWELVE_DATA_CREDITS_PER_MINUTE=8` and `TWELVE_DATA_CREDITS_PER_DAY=800`. Set different values only to match an actual account allowance. Its [statistics endpoint](https://twelvedata.com/docs/fundamentals/statistics) costs 50 credits and has plan restrictions, so Basic cannot use it under these guards. The [quote documentation](https://twelvedata.com/docs/market-data/quote) distinguishes last-minute observation time from interval opening time.

## Validation

Regression tests cover provider payload parsing, normalization, observed versus retrieved time, payload-error health checks, budgets, safe request logs, timeout/cooldown behavior, plan-aware fallback, real chart OHLC, country routing, daily deduplication, idempotent writes, legacy timestamp correction, field provenance and missing/stale FX.

The running local API returned HTTP 200 with 250 stored daily samples and SMA200 available for AAPL after repair. Ingestion and AI workers were reloaded after idle-queue checks.

The frontend browser suite covers existing asset/Terminal/Market/Settings/chat flows plus added previous-close and unavailable-FX regressions. No real AI generation is needed by these browser fixtures.

- Backend: 244 tests passed across 59 files.
- Browser: all 23 existing regressions plus the two new regressions passed.
- Backend TypeScript and frontend production builds passed.
- Changed backend files passed ESLint. Frontend changed-file lint reports two existing `react-refresh/only-export-components` violations in `V4Context.jsx`; running lint against the pre-change version reproduces both. No new frontend lint violations were introduced.
- Live adapter checks and the real-data history repair are recorded above; unit/browser fixtures alone are not presented as proof of live provider coverage.

## Remaining source limitations

- Empty Indian/non-US news remains a coverage limitation. This change makes the outcome diagnosable; it does not invent headlines or silently activate the planned RSS/NewsAPI adapters.
- Some fundamental reporting periods are absent upstream. A filings ingestion service with period/unit mapping remains a separate addition.
- History depth still depends on provider coverage and the instrument's available lifespan. CoinGecko close observations cannot provide true OHLC. Futures intraday charts and durable offline OHLC storage are not added by this change; the current history table persists close/volume while available daily candle readers return real OHLC.
- Exchange holiday calendars and corporate-action-adjusted analytics need a separate explicit data policy. Current shared history/chart closes retain the existing raw-price convention; do not interpret this repair as full calendar or corporate-action certification.
- Aggregated p50/p95 dashboards and per-account entitlement discovery remain future observability work. The underlying request events now provide useful evidence for that work.
