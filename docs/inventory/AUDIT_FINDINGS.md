# Screen/API audit findings

> This is the 19 November audit baseline. For the current 20 November follow-up (15 screen types, 156 endpoints and updated validation), see [Screen and interaction review](../reviews/2026-11-20-screen-flow-review.md).

Scope: all 14 routed screen types and first-launch flow, their mounted child components, shared hooks/context, the API client, server mounts and registered route handlers. Parameter variants and legacy redirects are not extra screens. This is source/contract coverage plus focused and regression tests; it is not a claim that every external provider call has been live-verified.

## Counts and interpretation

- 14 screens; 172 screen-specific capabilities plus 8 shared controls = 180 explicitly enumerated features.
- 161 API-backed capabilities; 19 local controls that do not require an API. A feature can use several endpoints; endpoint and feature counts are different.
- Before: 152 endpoints. Missing required operation contracts: **3** (saved recommendation lineage, configured broker sync dispatch, explicit watchlist alert evaluation). The latter two had misleading substitute calls rather than the promised operation.
- After: **155 endpoints**, all in the route snapshot, Postman inventory and generated collection. Every method referenced by frontend source exists, and every statically declared request in the API client matches a registered route. The generated feature matrix independently validates its API references.
- **0 enabled production mock-AI paths** were found; **1 test-only mock-AI implementation** remains and rejects execution outside the test environment. Test/browser fixtures remain isolated from real API data.
- **8 static financial substitutes removed across 4 capability areas:** a fabricated one-unit trade; a fixed ±5% prediction; an invented goal balance; an invented saving amount; assumed RSI 50; cost-to-price mini-chart points; an assumed 0% allocation target while targets are unknown; and unmeasured all-time returns on statement/unpriced holdings. These were deterministic placeholders, not missing AI subscriptions.
- **4 intentional static/reference families:** labels/asset-class/currency/exchange metadata; application preference/suggested-allocation defaults; explicit rule/model/risk configuration and thresholds; curated catalog/universe metadata and descriptions. These are not observed prices or AI-generated research. They remain reference/configuration values and must not be mistaken for measured results.

## Implemented contracts and connections

| Feature | Before | After |
|---|---|---|
| Recommendation lineage | Drawer called an undefined client method; no backend route | `GET /api/v1/recommendation/recommendations/:id/lineage` and wired Lineage button. Returns persisted explanation, decision/outcome and any linked legacy ledger row. Current signals are not substituted for saved evidence. No invented class/sector accuracy. |
| Run → Sync providers | Defaulted to Zerodha even though live adapter support is unavailable | `POST /api/v1/portfolio/sync/configured`: queues only enabled, credentialed Groww/Binance adapters; reports unsupported/missing-credential/dispatch failures without exposing credentials. Queue acceptance is distinct from sync completion. |
| Run → Re-evaluate alerts | Refreshed market prices instead | `POST /api/v1/watchlist/evaluate`: reads armed saved alerts and recorded quotes, updates crossed state, emits actual notifications once per crossing, reports missing quotes and failures. It does not fetch a new market quote. |
| Run → Recompute analytics | Refreshed market prices | Existing portfolio snapshot/analytics API, using the active portfolio ID. |
| Dashboard goal progress | Permanently null client constants; existing goals API unwired; API invented a balance and saving amount | Existing `/intelligence/goals` connected. Missing source balance/preferences remain null. Cash-flow-aware YTD return and actual net savings are explicitly unavailable rather than invented or permanently “loading.” |
| Record decision | Created a 1-unit transaction at latest quote, with fixed ±5% predicted impact | Records research status and audit/outcome only. No trade or forecast created. Actual trades remain the explicit Transactions flow. Existing saved ledger rows are not rewritten/deleted by this audit. |
| Onboarding setup preferences | Currency/type radio selections were discarded by the name-only contract | Extended existing create/update/list/detail and backup/restore contracts with optional validated currency/type metadata. Additive nullable columns preserve unknown metadata for old portfolios. This does not change the currency of financial reporting. |
| Onboarding imports | CSV/CAS/manual failures were swallowed; manual BUY was lowercase | Import errors remain visible; retries reuse the created portfolio and skip already-completed manual rows in the current flow. No false setup completion. This is not a database-wide import idempotency guarantee. |
| Held-assets chart and badge | Two fabricated sparkline points and object/ID badge mismatch | Requires observed series and matches actual active recommendation IDs. |
| Signal filters and conflict actions | Offered five never-produced kinds; conflict actions were no-ops | Filters use observed kinds. Conflict review navigates to real Decisions actions; asset Undo uses the existing API. |
| Unused account-delete stub | Client exposed DELETE `/users/me`, but no screen called it and no route existed | Removed dead client stub. Personal-data reset remains the existing explicit backup/preview/confirm workflow; no new account/auth model introduced. |

## What remains unavailable and why

These are calculation/data-source limitations, **not missing route definitions**. Creating a route that returns made-up results would not implement them.

- **Cash-flow-aware daily/YTD portfolio returns, verified actual monthly net savings and target-corpus projections:** require reconciled external deposits/withdrawals, historical valuations, FX and coverage. The current ledger is incomplete across brokers and statement sources. Goals API exposes nulls and the reason; portfolio charts show recorded valuations. No 0% or guessed corpus substituted.
- **Transaction settlement date:** no persisted settlement-date field/import mapping exists. The drawer does not claim that trade date proves settlement.
- **Sentiment/allocation/fundamental/macro/news signal categories:** Decisions' current signal feed produces technical momentum/volatility observations. Standalone fundamentals/news/market-context APIs exist; they do not establish a tested signal classifier for the other categories. Unproduced filter choices are hidden, not backed with fake signals.
- **Open-source provider coverage:** mutual-fund NAV, broker history, crypto OHLC, equity statements, analyst targets and news vary by asset, region, adapter, credentials, entitlement, quota and stored dates. An HTTP endpoint is not proof a provider supplies every field. API results retain coverage/missing states.
- **Basket performance and correlation:** based on available constituent observations and matched returns. Index renormalization, currency, dividends and fees differ from an executable portfolio. Related baskets currently means shared constituents. No generic AI request can manufacture historical prices.
- **Historical accuracy and realized outcomes:** need matured dated observations or explicitly recorded outcomes. Genuine saved recommendations/generations remain; no backdated sample records inserted.
- **Local preferences/session state:** sidebar collapse, display currency selection, watchlist default/order, staging/snoozing, navigation and table/chart filters remain local by design. They are the 19 “no API needed” capabilities, not server coverage gaps.

## Artifacts and reproduction

1. [All screens and features](SCREEN_FEATURE_MATRIX.md)
2. [All API methods and paths, purposes, request templates and handler links](API_CATALOG.md)
3. [Machine-readable screen manifest](screens.json)
4. [Machine-readable API catalog and counts](api-catalog.json)
5. `bun run --cwd backend inventory:generate` regenerates and validates the catalogs.
6. `bun run --cwd backend postman:coverage` checks route/contract/Postman coverage.

Validation results are recorded in VALIDATION.md. API catalogs contain example request templates only; credentials, environment files and personal statement contents are excluded.
