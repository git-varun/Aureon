# Full application flow audit — 19 November 2026

Follow-up: [financial integrity stabilization and current verification](/Users/rishav/Documents/ChatGPT/Aureon/implementation/docs/reviews/2026-11-19-financial-integrity-stabilization.md). Findings below describe the audited baseline; the follow-up identifies completed fixes and remaining work.

## Scope and evidence

Reviewed Binance, Groww, crypto, stocks, mutual funds, EPF, NPS, Market, Terminal and their shared portfolio, imports, jobs, AI, watchlist, history and valuation paths. Baseline: `c8075c8`. This is a review of the current local application and implementation, not certification that every external account's lifetime history is complete.

Evidence combines live local HTTP responses, read-only database aggregates, a read-only Groww holdings request, browser inspection, source tracing, the full automated suites and the previously saved statement reconciliation results. Browser checks used a separate background tab. No orders were placed, ledger rows edited/deleted, statements reimported or credentials changed during this audit. Some GET endpoints refresh market caches/history or materialize a missing portfolio snapshot; these are not strictly database-read-only even though they do not change financial transactions.

The local API, frontend, PostgreSQL and Redis responded. All four inspected queues had a worker, zero waiting/active jobs and no pending/running JobLogs at the status snapshot. Retained failures existed: ingestion 59, scheduled jobs 13; AI queues 0. These are historical failures, not evidence of currently stuck services. Timings below describe this local run with warm caches, not production latency guarantees. User-facing dates use IST.

## Flow status

| Flow | Working and verified | Incomplete or unsafe to trust yet |
|---|---|---|
| Binance | Latest saved sync persisted 18 Spot balances, 7 Earn positions, 5 USD-M and 2 COIN-M positions; quote refresh completed. Spot/Earn separated. | Lifetime history and monetary ledger semantics incomplete; hedge mode can overwrite a side; sync targets every portfolio. |
| Groww | A fresh read returned 15 holdings; saved sync succeeded; 15 stock positions have quotes. | Holdings-only adapter, discarded ISIN/exchange details, no complete historical trade ledger; malformed successful response can be mistaken for an empty account. |
| Crypto | 16 distinct spot crypto assets plus 2 stablecoin identities quoted; real histories repaired for S, UNI and SUI; crypto context returned global metrics and trending data without warnings. | Unknown cost bases, mixed quote timing, non-stable quote pairs skipped, COIN-M income conversion incomplete. |
| Stocks | RELIANCE quote, OHLC, volume, fundamentals, 52-week values and technicals returned. Catalog search finds non-held securities. | News empty for the sampled stock; reporting periods unknown; ETF classification and broker/CAS identity overlap distort allocation. |
| Mutual funds | Eight held identities now have NAV histories and exact scheme mappings; paginated fund catalog works; plan/option names retained. | ETF NAV identities coexist with exchange ticker positions; custody/date reconciliation absent. NAV is not intraday market price. Full trade history still incomplete. |
| EPF | One active balance ₹111,683; previous-employer balance excluded after evidenced transfer; employee/employer vs EPS components retained. | Statement-based coverage only; no live contribution feed or guarantee missing months have been posted. |
| NPS | Three active schemes; latest saved statement valuation approximately ₹43,864.26; all retirement source checks pass. | Live NAV/contribution coverage not implemented; rounded printed NAV limits precision; no complete lifetime return calculation. |
| Market / Terminal | 56,054-symbol catalog, 10 results/page, regional/category filters, correct selected-asset navigation, charts/indicators, shared chat entry point and Escape-to-close search. | Thin regional observations, region-independent sector panel, mixed timestamps/providers, missing news/theme coverage and incomplete outcome statistics. |

Counts refer to stored positions unless described as distinct assets. The portfolio has 60 position rows, including one zero-quantity mutual-fund row, across 52 distinct identities. Separate Spot/Earn or folio/demat positions can be valid; duplicates cannot be decided from symbol equality alone.

## Priority findings

### P1 — 1. Broker and CAS identities can count the same security twice

**Confirmed identity overlap; probable duplicate custody observation.** A fresh Groww response contains `TATAGOLD`, ISIN `INF277KA1976`, quantity 3,985. The database also holds 3,985 units as `TATAGOLD.NS` in Spot and 3,985 as `INF277KA1976_MF` in demat. Both contribute to portfolio totals. Gold's CAS identity is approximately ₹51,577 at its saved NAV. Tata Silver also exists as an exchange ticker and an ISIN fund identity, with differing quantities and observation dates.

The connector ignores Groww's ISIN; CAS builds a separate ISIN symbol. An ETF exchange price and its NAV can legitimately differ, but they do not prove two separate holdings. Reconcile broker account/custody, ISIN, effective date and source precedence before merging anything. Do not delete balances based solely on a matching name or unit count. Until reconciled, net worth, allocation, concentration and recommendations using portfolio weights may be overstated. This is separate from the already corrected EPF transfer duplicate.

Source: [Groww mapping](/Users/rishav/Documents/ChatGPT/Aureon/implementation/backend/src/lib/broker/brokerSync.ts:169), [CAS identity construction](/Users/rishav/Documents/ChatGPT/Aureon/implementation/backend/src/lib/importers/mfSymbol.ts:43). Groww's official holdings contract explicitly supplies ISIN: [Groww portfolio API](https://groww.in/trade-api/docs/curl/portfolio).

### P1 — 2. Binance income quantities masquerade as monetary values

42 non-stablecoin `broker_income` rows have `price=1`. These represent settlement coin units, not a verified one-dollar quote. The ledger calculates quantity × price and formats it as money, producing false amounts. Preserve signed asset units, settlement currency and event type; expose a monetary value only when a dated conversion is available. Keep unknown value null, with its reason. Recompute derived financial figures only after reconciliation, preserving original source events.

Source: [income ingestion](/Users/rishav/Documents/ChatGPT/Aureon/implementation/backend/src/lib/broker/brokerSync.ts:454), [ledger value](/Users/rishav/Documents/ChatGPT/Aureon/implementation/frontend/src/pages/aureon/Transactions.jsx:45).

### P1 — 3. Imported authoritative events remain editable through the API

The ledger recognizes only some imported kinds as Synced. Income, dust, dividend and transfer events can appear as CSV/manual records. In this portfolio, 871 Binance income/dust/dividend events fall outside the kind allowlist, although futures suffixes protect some income rows in the UI. PUT/DELETE endpoints have no server-side guard for authoritative source events. Editing/deleting can invalidate balances or history; completed backfill checkpoints do not guarantee restoration.

Use one source-authority policy in API and UI. Corrections should be explicit, traceable adjustments or an audited reimport, rather than mutation of original events. Validate transaction type against supported actions; currently any nonempty string is accepted and may be ignored by position replay. Reject non-finite numeric values as well.

Source: [transaction mutation routes](/Users/rishav/Documents/ChatGPT/Aureon/implementation/backend/src/routes/portfolio/transactions.ts:213), [UI origin classification](/Users/rishav/Documents/ChatGPT/Aureon/implementation/frontend/src/pages/aureon/Transactions.jsx:37).

### P1 — 4. “Full history backfilled” exceeds the evidence

Connections currently displays “Full history backfilled · 87 symbols · 0 trades imported.” Completion means the discovered pair checkpoints finished, not that all historical activity was discovered. Current Spot/Earn balances and saved trade references seed pair discovery; sold/delisted or otherwise undiscovered pairs can be absent. Completed pairs are skipped on rerun. Invalid-symbol responses can become empty pages, marked done. Non-USD-stable quoted trades are explicitly skipped at import. Twenty-one Spot trade rows exist; the 87 completed checkpoints do not establish lifetime completeness.

Change the label to the actual covered scope and dates; add discovery provenance, retry/unavailable status and explicit reopening of a pair. Support quote-asset conversion and broker export reconciliation. Futures account-history streams require separate implementations; do not describe every missing futures stream as an API impossibility. [Binance's own trade-history guidance](https://www.binance.com/en/academy/articles/how-to-get-account-trade-history-via-api) documents symbol-based requests and pagination.

Source: [backfill loop](/Users/rishav/Documents/ChatGPT/Aureon/implementation/backend/src/lib/broker/brokerSync.ts:847), [stable-quote restriction](/Users/rishav/Documents/ChatGPT/Aureon/implementation/backend/src/lib/broker/brokerSync.ts:328).

### P1 — 5. Groww can interpret a malformed response as an empty account

The HTTP client checks transport status but returns `payload?.holdings ?? []`, without validating the provider's business status or required array shape. Snapshot sync removes holdings absent from the returned list. Therefore an HTTP-200 error/schema change could wipe that broker's local snapshots during sync. This failure path was established by source tracing; it was not executed against the user's account.

Validate response status, array shape and numeric fields before reconciliation. Treat verified empty holdings separately from unavailable holdings. Persist ISIN and exchange capabilities; use an explicit exchange mapping instead of defaulting every unsuffixed symbol to NSE. The official endpoint is for current demat stock holdings, not a guarantee of mutual-fund or lifetime-trade coverage. [Groww portfolio API](https://groww.in/trade-api/docs/curl/portfolio).

Source: [client response handling](/Users/rishav/Documents/ChatGPT/Aureon/implementation/backend/src/lib/broker/groww/client.ts:92), [snapshot removal](/Users/rishav/Documents/ChatGPT/Aureon/implementation/backend/src/lib/broker/brokerSync.ts:124).

### P1 — 6. Sync ownership is global, not tied to the selected portfolio

Broker sync enumerates every portfolio, including archived portfolios because there is no archive filter. The existing saved Binance run wrote two portfolios, including the local demo portfolio. Incremental watermarks are computed across all portfolios for a broker/event stream. A newly created or previously failed portfolio can start from another portfolio's newer watermark and miss older events.

Bind each connector account to explicit portfolio destinations, keep per-destination/per-stream checkpoints and reconcile partial writes. Preserve the user's chosen one-active-portfolio UI; account routing is a backend concern, not a reason to restore a large portfolio selector.

Source: [sync destinations and watermarks](/Users/rishav/Documents/ChatGPT/Aureon/implementation/backend/src/lib/broker/runBrokerSync.ts:14).

### P1 — 7. Futures hedge positions lack separate identity

Futures sync searches an existing position by portfolio + symbol, while the schema's unique key is portfolio + symbol + wallet. Position side is not part of either identity. Simultaneous LONG and SHORT rows for one contract can overwrite each other. Current inspected positions are LONG; no live hedge-mode loss was demonstrated. This is a reproducible structural risk requiring isolated fixture coverage before enabling hedge accounts.

Preserve broker account, contract, wallet and position side as the source identity. Do not reuse Spot BUY/SELL recommendation recording for margin or hedge positions.

Source: [futures upsert](/Users/rishav/Documents/ChatGPT/Aureon/implementation/backend/src/lib/broker/brokerSync.ts:234), [Position key](/Users/rishav/Documents/ChatGPT/Aureon/implementation/backend/prisma/schema.prisma:486).

### P1 — 8. Portfolio performance remains an incomplete valuation history

Only two captured daily valuations currently exist. The UI correctly says the chart includes deposits/withdrawals, and XIRR/CAGR are unavailable. The snapshot's `total_return` is current value minus current carrying cost plus selected USD-M income; it is not complete realized investment return. Sold stock/Spot profits, COIN-M income conversion, fees in different commission assets, unknown acquisition costs and cash balances are not fully reconciled.

Thirteen crypto position rows and all four stablecoin rows have zero carrying cost, which is not proof of free acquisition. Futures live valuation uses margin + unrealized P&L, whereas historical replay excludes futures; joining those historical values with captured live snapshots can change the chart's scope. Historical FX falls back to today's observed FX when historical fixing is unavailable. Some trend paths select the nearest price; strict portfolio history avoids future observations, but the shared default still permits them. Imported statements and mutable broker snapshots cannot reconstruct all prior daily balances.

Establish a cash-flow ledger, explicit cost-basis completeness and a consistent performance universe before implementing TWR/XIRR. Return historical coverage and FX approximations in the API. Missing position prices must not silently make a purported complete total equal zero for that holding.

Source: [snapshot accounting](/Users/rishav/Documents/ChatGPT/Aureon/implementation/backend/src/lib/snapshot.ts:29), [historical replay](/Users/rishav/Documents/ChatGPT/Aureon/implementation/backend/src/lib/ai/intelligence.ts:890), [price fallback](/Users/rishav/Documents/ChatGPT/Aureon/implementation/backend/src/lib/prices.ts:235).

### P2 — 9. Market refresh bypasses the safer asset-aware quote job

The broad refresh routes every tracked asset through generic quote ingestion, unlike the dedicated refresh-prices flow. Its last saved run had 82 updated / 17 failed (9 fund, 4 retirement, 4 crypto failures), yet JobLog status is SUCCESS. It also labels an asset updated without checking whether history returned zero observations. These failures can waste provider budgets on unsupported instruments.

Use the existing asset-class routing and bulk crypto ingestion, skip statement-valued assets, refresh funds through NAV adapters and summarize partial failure explicitly. A successful quote and successful history should have separate outcomes. Job status must derive from the work summary, not merely absence of an exception.

Source: [broad refresh](/Users/rishav/Documents/ChatGPT/Aureon/implementation/backend/src/lib/market/market.ts:180), [job wrapper](/Users/rishav/Documents/ChatGPT/Aureon/implementation/backend/src/lib/jobs/wrapJobExecution.ts:33).

### P2 — 10. History storage loses OHLC and source provenance

Stored PriceHistory contains close, volume and timestamp, without OHLC, provider, retrieval time or adjustment basis. Live chart adapters supply genuine candles; after provider failure only closes remain, so ATR/candles cannot be reconstructed honestly. Historical fetches use a bounded one-year request, and upsert counts mean observations processed rather than newly added records. Technicals use the latest stored sample per UTC date, which can mix intraday observations with daily closes.

Persist genuine daily bars with provider/session/adjustment metadata, distinguish provisional session values from finalized closes and report inserted/updated/unchanged counts. Keep close-only history visibly separate from OHLC. Never manufacture high/low/open from close. Align session calendars before asserting a missing date or Sunday point is invalid.

Source: [PriceHistory schema](/Users/rishav/Documents/ChatGPT/Aureon/implementation/backend/prisma/schema.prisma:333), [chart fallback](/Users/rishav/Documents/ChatGPT/Aureon/implementation/backend/src/lib/marketProviders/chart.ts:23), [bounded persistence](/Users/rishav/Documents/ChatGPT/Aureon/implementation/backend/src/lib/market/backfillHistory.ts:83).

### P2 — 11. Decision outcomes and confidence calibration overstate what was measured

The calibration API returns 0% win rates and zero average returns when there are no applied samples. Missing realized outcomes also become zero and enter denominators. “Decision outcomes” in portfolio health is recommendation acceptance rate, not outcome quality; any generated recommendations activate that score, so unaccepted research can reduce health. Sync-generated snapshot BUYs also inflate “activity consistency” and appear as zero-value buys in recent activity.

Show null/“No evaluated outcomes” and the denominator; separate generated/applied/mature/evaluated records. Rename acceptance metrics accurately. Filter balance snapshots out of trade activity and behavioral scoring. Keep hypothetical directional accuracy separate from executed P&L and AI quality.

The audit additionally found an integration regression: the immutable-history gate accepted only v2.1.0 and excluded all 40 v2.2.0 records. A narrow compatibility fix and regression test accompany this report; both known immutable versions are now accepted. This does not manufacture mature outcomes—30/90/180-day windows still need elapsed time and real prices.

Source: [calibration](/Users/rishav/Documents/ChatGPT/Aureon/implementation/backend/src/lib/ai/intelligence.ts:640), [health inputs](/Users/rishav/Documents/ChatGPT/Aureon/implementation/backend/src/lib/ai/intelligence.ts:714), [version gate](/Users/rishav/Documents/ChatGPT/Aureon/implementation/backend/src/lib/ai/decisionMetrics.ts:4), [activity rendering](/Users/rishav/Documents/ChatGPT/Aureon/implementation/frontend/src/components/aureon/portfolio/PfActivityFeed.jsx:35).

### P2 — 12. Regional and category views mix scopes

Europe catalog: 77 identities, 11 quoted. Asia catalog: 138 identities, 11 quoted. Both gainers and losers returned, as did the US lists. These are stored-observation subsets rather than exchange-wide scans. Market context measures “recent” using a blanket three-day threshold and returns global category counts even when a region is selected. The Sectors API call has no region argument; browser inspection confirmed the same sector breakdown under Asia as India.

Filter sectors and counts by the selected scope, state observed sample sizes and use instrument/session-aware freshness. API uses region `AS` and category `funds`; unsupported `ASIA` / `mutual_fund` produce empty results rather than validation errors. The UI uses the correct values. Standardize/validate public filter enums to avoid this integration trap. Fund and exchange ETF classifications also need a canonical identity.

Source: [market page fetching](/Users/rishav/Documents/ChatGPT/Aureon/implementation/frontend/src/pages/aureon/Markets.jsx:166), [coverage](/Users/rishav/Documents/ChatGPT/Aureon/implementation/backend/src/lib/market/marketStatus.ts:7), [catalog filter mapping](/Users/rishav/Documents/ChatGPT/Aureon/implementation/backend/src/lib/market/catalog.ts:6).

### P2 — 13. News and fundamental periods remain genuine evidence gaps

RELIANCE returned no stored articles. Available fundamentals have sources and retrieval times but reporting/observation dates remain null. The provider's retrieval date is not the fiscal reporting period. Technical volatility exists in the technical response while the legacy fundamentals `vol_30d` field can still be null; these separate APIs should expose consistent applicability and semantics.

The news worker fetches a bounded batch of ten symbols; not every catalog asset has automatic timely coverage. Finnhub intentionally omits non-US exchange symbols; Yahoo relevance filtering may leave no usable articles. An empty local list is not proof that the company has no news or that news caused a price move. Return last attempt, providers attempted, rejected/accepted article counts, freshness and failure reasons. Avoid applying stock-news assumptions to funds or retirement accounts. Preserve unknown reporting dates until a source supplies them.

Source: [news ingestion](/Users/rishav/Documents/ChatGPT/Aureon/implementation/backend/src/lib/news/news.ts:41), [bounded news job](/Users/rishav/Documents/ChatGPT/Aureon/implementation/backend/src/jobs/fetchNews.ts:20).

### P2 — 14. AI is connected, but evidence coverage and portfolio scope need work

Claude CLI status returned worker_connected=true; both AI queues were idle with workers present. Saved RELIANCE analysis/history is reachable. Shared research chat is wired to page/portfolio contexts, keeps a session conversation and logs request references. No new private statement extraction or new AI completion was triggered for this review.

The latest held-asset generation produced 38 rule-engine assessments, 45 distinct technical signals, one data gap, six tracking-only identities and seven technical-only derivative identities. Of the 38 assessments, 37 are provisional and one fully covered under its applicable requirements. BLSPOLY still has only 11 actual daily observations. A provisional rule-based HOLD is not a confirmed Claude recommendation.

Global chat evidence currently includes all non-archived portfolios, including the duplicate demo copy; it does not automatically use the UI's active portfolio. Its label “portfolio” should state the scope or accept an explicit portfolio ID. Session chat continuity is not durable cross-device conversation storage. AI cannot solve missing accounting identifiers or missing source periods by inference. Preserve the current AI functionality while improving supplied evidence and traceability.

Source: [portfolio evidence scope](/Users/rishav/Documents/ChatGPT/Aureon/implementation/backend/src/lib/ai/assetEvidence.ts:59), [shared chat](/Users/rishav/Documents/ChatGPT/Aureon/implementation/frontend/src/components/aureon/AureonChat.jsx:10).

### P2 — 15. Baskets work for covered constituents, not uniformly

The sampled curated `rate-cut` basket returned four constituents, four signals, full available-weight coverage, 65 NAV observations over the requested 90 days, two stored constituent recommendations and no related baskets. “No related baskets” can be correct: related currently means shared constituents, not economic similarity or correlation.

Country-scoped AI generation validates supplied symbols and weights, saves rationale plus dated evidence and queues enrichment. NAV is a local-currency, available-constituent price index; missing constituents are renormalized, with gaps carried forward. It excludes FX, dividends and fees. It must not be presented as an executable portfolio's realized performance. Fundamentals average the available constituent observations; correlation needs matched return samples. Sparse histories or no constituent overlap should show specific coverage reasons, rather than imply an endpoint is broken. Country-scoped baskets do not yet exist for every region.

Source: [basket NAV methodology](/Users/rishav/Documents/ChatGPT/Aureon/implementation/backend/src/lib/market/themes.ts:152), [generation evidence](/Users/rishav/Documents/ChatGPT/Aureon/implementation/backend/src/lib/market/generateThemes.ts:46), [correlation minimum](/Users/rishav/Documents/ChatGPT/Aureon/implementation/backend/src/lib/market/correlation.ts:3).

### P2 — 16. Credential, capability, quota and job states are different concepts

Connections correctly explains Partial broker capability independently of enabled credentials. Massive is displayed under its new name while retaining the `polygon` storage alias. Decryptable keys are not proof that a plan includes the requested endpoint. Provider configuration rate-limit fields are not a complete reflection of adapter hardcoded budgets. Some planned/internal provider records add noise without usable actions.

Expose four separate facts: configured credentials, last successful endpoint verification, adapter coverage and current quota/cooldown. Use a compact capability table and hide unavailable providers by default. Record per-stage fetched/saved/skipped/failed counts in every sync/backfill summary: Groww success currently stores `{}`, and Binance backfill stores only the portfolio ID. A success badge cannot substitute for proof that data was imported.

## Retirement and statement procedure

### EPF end to end

Upload/read local PDF → deterministic source parser → employee/employer/EPS component extraction → source total checks → preview/duplicate detection → append transaction history → latest dated authoritative balance → transfer closure → portfolio statement valuation → retained Import History review.

All 11 retirement reviews currently pass. One active EPF balance is ₹111,683 (employee ₹85,543 + employer ₹26,140); EPS ₹25,000 is retained separately and excluded from net worth. Old member value is not still counted after the covering transfer. Previous fixes and tests cover transfer upload order, old statement replay and partial transfers. Estimate only with configured/published applicable rates; missing rates retain the dated statement balance. Do not infer that every missing contribution is an import defect: compare source periods and posting status first.

Remaining work: period-coverage timeline, explicit source-account mapping, per-month missing/overlap checks, adjustment/reversal handling and automatic reconciliation when a new employer/member statement arrives. No generic daily trading signal or equity fundamentals are required for an EPF balance.

### NPS end to end

CSV upload → deterministic scheme/tier/date/units parser → source check → preview and overlap deduplication → append contributions → latest dated scheme snapshots → old merged scheme closure → statement NAV/quantity valuation → saved review.

Three active schemes agree with the latest statement within ₹0.02 printed-NAV rounding. NPS quotes are labeled `nps_statement`, not a live market feed. Prior supplied-file review found 77 distinct NPS and 41 EPF transactions; repeat preview found no new retirement rows. This is supplied-document completeness, not proof of lifetime account completeness.

Remaining work: independent live NAV identity/source, source-period coverage, annual fee/tax/withdrawal and scheme-switch accounting, cash-flow-aware returns and a clear “as of” date throughout. Preserve Tier I/II distinctions and avoid resurrecting a merged scheme from an older file.

### CAS / securities history end to end

Local decrypt/render → Claude CLI page extraction under the user's existing authorization → structured schema → all-page/source hash checks → cover-total reconciliation → preview → priced audit trade import → retain other source rows and review reasons. Current saved evidence: 47 pages, 277 source rows, two priced audit trades; 275 remaining rows are stored for review rather than invented as priced trades. CAS holding observations do not overwrite newer broker positions in the AI history path.

The older CAS holdings path can still create distinct ISIN holdings beside broker tickers; address finding 1 before treating the consolidated total as reconciled. Preserve account identity, date and source lineage across both import paths. Do not equate all extracted rows with tradable transactions.

Detailed existing procedure: [statement framework](/Users/rishav/Documents/ChatGPT/Aureon/implementation/docs/reviews/2026-11-19-statement-import-framework.md). AMFI offers current NAV and dated historical downloads; its historical download form limits each request to 90 days, so an official-source backfill should iterate bounded windows instead of claiming history is impossible: [AMFI NAV download](https://www.amfiindia.com/net-asset-value/nav-download).

## UI, security and code quality

- Market → selected HSBC row opened `/terminal/0005.HK` with the correct name and data. Terminal reports the full 56,054-symbol catalog. Global-search Escape closed the palette. The watchlist dialog exposed existing list membership controls and create-and-add; membership writes were not exercised against the user's saved lists in this audit (covered by browser fixtures).
- Technical indicators are present and compact: RSI, MACD/signal/histogram, SMA20/50/200, EMA20, Bollinger, ATR and daily volatility. RELIANCE returned 250 observations and non-null ATR. Samples, units and dates are visible. Signal text can still say BUY while RSI shows Neutral because the signal classifier and indicator badge use different thresholds; unify terminology and show the actual rule.
- Recent activity shows broker balance snapshots as BUY at ₹0.00; this should become a separate sync event. Add broker/account and source badges, source dates, coverage and actionable repair links instead of more tabs or large popups.
- Main navigation uses one active portfolio, with management in Settings. Connections, Automation, History and Monitoring exist; reduce redundant health/status surfaces and retain one drill-down with request/job references.
- Backend defaults to loopback, checks browser Origin/Host, bounds JSON uploads, sets restrictive headers, encrypts provider credentials and emits request/job correlation IDs. Chat renders Markdown without raw HTML; source review text is escaped. These are verified implementation controls, not a penetration test.
- Authoritative event mutation is the most direct remaining integrity gap (finding 3). Provider response schemas and import source lineage need stronger validation. Review durable error text/retention and nested redaction before expanding logs: existing logger redacts known fields at the top and one nested level, not arbitrary depth. “Add logs everywhere” should mean safe stage/count/timing events, not statements, passwords, prompts or financial source bodies.
- Reuse existing asset-aware routing, quote persistence, import review, queue and indicator functions; remove duplicated refresh paths after behavior is unified. Do not undertake another framework rewrite. Comments describing the removed Python service or saying fund history is impossible are stale and make current behavior harder to understand.

## Validation results and limits

- Full browser suite: **51/51 passed**. These are controlled UI/API fixtures; they do not prove live broker coverage.
- Full backend suite at baseline: **298 passed, 4 failed, 302 total, 72 files**. Three failures are Postman endpoint inventory/collection drift (147 expected vs 151 scanned, with missing newly added import/history routes and a literal `${source}` scanner artifact). The fourth is a mutual-fund assertion expecting only its one fixture while another imported fund remains in the shared test database. It also reproduces when those two test files run against that existing isolated DB; cleanup/isolation needs repair. These failures remain open.
- The decision-version compatibility regression test and the six existing decision-metrics tests passed. Backend TypeScript build passed after the narrow fix. This review does not label the full backend suite green.
- After activating the compatibility fix, the API returned healthy and all 63 then-current decision records were eligible, with no legacy exclusions; all evaluation windows remained pending and hit rates null. Background enrichment can create additional records, so counts differ from the earlier baseline snapshot.
- A launch check found dependency drift in the original checkout: `@napi-rs/canvas` and `pino-pretty` were missing despite being in the committed dependency set. Startup exited through an exception handler whose logger then timed out flushing. A frozen-lockfile install restored the dependencies; the original checkout subsequently returned healthy on temporary loopback port 8011. The working app remains on 8010. Generated absolute-path-only Prisma changes from installation were discarded. Logging should surface startup failures even when its transport cannot initialize.
- Live HTTP probes: 21 primary endpoints returned 200, mostly 3–480 ms, decision metrics approximately 955 ms and portfolio history approximately 1.14 s; additional regional/fund/mover/basket/fundamental probes also returned 200. A 200 can still contain missing or misleading data, as the findings demonstrate.
- No broker orders, hedge-mode mutation tests, destructive restore/reset operations, new private-document transmission or new AI completion were performed. Binance conclusions use saved successful runs plus current DB/API evidence; Groww additionally had a fresh read-only request. External market sources are not independently exchange-certified.
- Current stored data cannot establish lifetime completeness. In particular, sparse observations, unsupported instruments and missing source periods must not be filled by AI or fabricated neutral values.

## Stabilization order and acceptance criteria

1. **Financial identity and authority:** reconcile ISIN/ticker/custody duplicates; preserve broker source events; reject malformed Groww responses; make cost/value completeness explicit. Acceptance: repeated mixed broker/CAS imports produce one authoritative balance per custody instrument and never delete holdings on an unavailable response.
2. **Broker history:** per-account/per-portfolio stream checkpoints, explicit pair discovery, reopenable backfills, quote/commission-asset conversion and hedge-side identity. Acceptance: reconcile broker exports by event counts, signed quantities, cashflows and dates; no “full history” label without a coverage proof.
3. **Quotes and jobs:** one asset-aware refresh path, persisted OHLC/provenance, truthful partial statuses and counts, observed provider quotas. Acceptance: retirement/fund assets never consume equity quote fallbacks; every failed or empty stage is visible and retryable.
4. **Accounting and performance:** transaction/cash-flow coverage, current-vs-historical scope, cost-basis completeness, maturity-aware outcomes and nullable calibration. Acceptance: portfolio totals reconcile with source accounts, history never leaks future prices and missing history produces unavailable metrics rather than zero returns.
5. **Research and usability:** active-portfolio AI scope, region-filtered sectors, news coverage diagnostics, basket evidence coverage and concise shared screens. Acceptance: every displayed number exposes its source/date/scope; an unavailable tab explains exactly what data or action it needs; AI remains available.
6. **Release checks:** repair shared-test cleanup and generated API coverage, then run the full suites once. Acceptance: all required tests green with isolated disposable databases and no credentials/source financial documents in logs or tracked artifacts.

Evidence screenshot: [Connections and overstated backfill label](/Users/rishav/Documents/ChatGPT/Aureon/review-evidence/application-ui/full-audit-connectors.png). Raw local API probe data remains private outside the repository; this report contains aggregate evidence and public instrument identifiers, not credentials or full account identifiers.
