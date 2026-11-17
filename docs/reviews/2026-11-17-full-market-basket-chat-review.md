# Market, basket and shared-chat repair review — 17 November 2026

## Result and scope

Implemented and exercised the market/search/chart, discovery, basket and common-chat flows in a local isolated demo. The demo contains an empty personal portfolio and public market observations; verification did not send personal positions or costs to Claude. Astra supplied initial market and basket code reviews and data-source research. Its later review attempts reached the model usage limit; the primary agent completed implementation and validation. This is not a claim that Astra reviewed every final line.

## Root causes and repairs

| Reported problem | Cause | Implemented behavior |
|---|---|---|
| Terminal showed approximately 57 symbols and incorrect matches | Warm-page/holding search was treated as the universe; a render-sensitive effect retriggered requests and cancelled deep-link resolution | Database-wide ranked search with exact/prefix/name matching, canonical listing resolution and stable query effects. Selecting a result updates the URL and AI context. |
| Indian suffixes and US share classes failed | Providers need different symbol forms | Preserve canonical `.NS`/`.BO` listings, accept `.BS` as `.BO`, strip NSE suffix only for the NSE adapter, resolve `BRK.B` to `BRK-B`, and retain mutual-fund ISIN/scheme-code identity. |
| Huge explorer and slow page | Whole-catalog retrieval and client-side filtering | Server pagination defaults to 10, capped at 50; listing-country/region, exchange, category, sector, search and supported sorting happen before limit. Rows disclose quote source/date. Country changes clear previous-country content while loading. |
| Incorrect open/low and candle/bar rendering | Close-only history was being used where true OHLC was needed; source-host failures blocked fallback | Bounded cached native Yahoo OHLC, raw price consistency, genuine open/high/low/close and timestamps. Area, line, candles and OHLC bars supported; close-only data does not produce synthetic candles. Chart native currency is labeled separately from display-currency conversion. |
| Missing or stale prices/history | query2 DNS failures, slow NSE sessions, first daily sample frozen by insert-only writes | Prefer working query1 with deadlines and bounded fallback; NSE transport cooldown; daily values upsert and backfills correct existing observations. Chart closes also populate shared history. |
| Mutual-fund discovery failed | Directory rate limiting, insufficient identifier/plan handling | Official AMFI bulk feed is primary; bounded cached MFapi pagination/history remains a fallback. Preserve exact scheme codes, ISIN, Direct/Regular, Growth/IDCW, reinvestment and publication dates. Bulk SQL updates avoid thousands of individual network requests. |
| Refresh appeared stuck | Long work in interactive request paths; job/log creation race and unreconciled pending records | Market/basket refreshes return 202 immediately and run durable BullMQ jobs with persisted progress. Create analysis logs before enqueue; reconcile terminal and stale pending states. Coverage panel shows queue workers, active and waiting counts. |
| Country had only losers/no context | Filtering after global limits and limited tracked cohort | Apply country before ranking, enforce positive/negative signs, omit invalid comparisons. US uses cached public predefined screening snapshots plus stored observations. Country coverage/source/freshness and observation-count sector weights are visible. |
| AI baskets had no explanation/evidence | Catalog-only prompt and mismatched downstream data shapes | Generate within listing country/region using bounded catalog identities and dated available quotes, fundamentals and linked news; validate constituents and weights. Persist model, evidence and scope. Earlier catalog-only generations remain explicitly labeled. |
| Basket tabs empty or misleading | Signal response mismatch, numeric NAV normalization to zero, placeholder Related/chat and missing endpoints | Real holdings, technical signals, weighted fundamental coverage, common-start NAV returns, real recommendation observations, shared-constituent links and durable refresh/evaluation. Correct technical labels and percentage units; chart labels refer to actual observation span. |
| Chat disconnected across pages | Separate local conversations and placeholder surfaces | Shared session conversation across Terminal, basket and floating app chat, bounded history and current route context sent to Claude CLI. Replies default to concise evidence-grounded answers. |
| Settings polling added render churn | Redundant enabled-state synchronization and initial loading state updates | Derive unsaved toggle overrides from server values; initial request and bounded polling update asynchronously. |

The top-bar regular NSE session clock now uses 09:15–15:30 IST and excludes weekends, consistent with Markets. It is a regular-hours clock, not an exchange holiday-calendar service.

## Live verification

- Catalog: **55,748 records**. AMFI import: **17,975 fund ISIN records**, each with published-date NAV observations. Old NAV dates remain old; retrieval does not make them current.
- Explorer: India and US filtering; mutual-fund filter; 10-row pages; next-page navigation; Terminal `BRK.B` resolves to Berkshire `BRK-B` outside the warm page.
- Public Yahoo AAPL returned 21 true OHLC bars. BRK-B candle rendering, dated open/high/low and native USD chart caption verified in browser.
- US Markets displayed five gainers and five losers from public screening snapshots, with source/time. India displayed five gainers and two eligible losers from stored comparisons. These counts reflect available evidence, not a complete live exchange feed.
- Market refresh accepted in approximately 7 ms, returning 202; completed background refresh preserved per-asset results. All four queue groups reported one worker online and no active/waiting work after completion.
- Six-asset US basket refresh completed quotes/history/news; equity fundamentals populated and ETF company fundamentals were correctly inapplicable. Five constituents had 65 technical samples. ACHP had only 23 days against a 26-day minimum, disclosed rather than filled.
- Browser basket review: Signals, Technical, Fundamentals, Performance, Recommendations and Related populated. Technical weight coverage 80%; fundamental metrics disclose 30–40% coverage. Three stored HOLD recommendation observations and three related baskets were visible. Annualized returns stay unavailable under 180 days.
- Country-scoped Claude generation completed with three baskets and eleven tracked constituents. Newly grounded baskets retain source evidence; older baskets retain their original catalog-only disclosure.
- Live Claude chat answered the selected BRK-B identity with its dated public quote; navigating to Markets retained the exact conversation in the floating chat. Application → API → AI queue → Claude CLI → saved response → application was exercised locally.

## Automated validation

- Backend: **168 tests passed across 45 files**; TypeScript build and backend lint passed.
- Frontend: **6 browser regressions passed**, including full-catalog navigation and preventing the Terminal search request storm. Production build passed; lint passed for the changed frontend files.
- Route inventory/Postman updated to **146 endpoints** (134 automated entries); no schema migration or dependency addition.
- Existing Node 20.13 emits a Vite engine warning (requires 20.19+ or 22.12+). Builds succeeded; Bun is the project runtime. Upgrade the optional Node toolchain when maintaining the development environment.

## Data and feature limits

Discovery is broader than quote coverage. Public providers can omit or delay prices, financials, news and historical series. A discovered identity is not proof that every downstream field exists. US predefined gainers/losers cover the provider screening cohort, not all listings. Country means listing market/region, not issuer headquarters or economic exposure; sector summary describes the observed classified cohort.

Basket returns use covered constituents, a common observation start, local-currency prices and carried-forward gaps. They exclude FX, dividends and fees, and do not measure personal portfolio performance. Company ratios generally do not apply to ETFs/funds. Recommendations require eligible stored evidence; an unavailable metric or absent recommendation is an explained state, not a generated substitute. Historical AI accuracy/outcome statistics also require actual saved forecasts and matured observations; this repair does not manufacture backdated performance.

Insurance policy value requires policy-specific units, premiums and contract terms. No universal free insurance-policy valuation API was verified. Manual/statement-based insurance records remain available; public insurer ULIP NAVs would need separate SFIN adapters. See [source R&D](2026-11-17-astra-data-sources.md) for verified primary sources and prospective integrations.

## Local review artifacts

App: http://localhost:3000 (isolated demo API on port 8010). Screenshots and validation logs are saved outside the application repository under `/Users/rishav/Documents/ChatGPT/Aureon/review-evidence/full-market-review/`.
