# Screen and interaction review — 20 November 2026

This follow-up reviews all 14 functional screen types, their mounted forms, route/API connections, loading and empty states, failure recovery, notifications, destructive actions and keyboard dismissal. It adds one unknown-address recovery screen. It preserves the existing visual language, AI access and genuine saved research. This is a source/contract review, automated regression and focused desktop/mobile visual verification; it is not a live verification of every provider or every screen reader.

## Inventory

The generated [screen/feature matrix](../inventory/SCREEN_FEATURE_MATRIX.md) lists **15 screen types, 184 capabilities, 161 API-backed capabilities, 23 local capabilities and 156 registered endpoints**. “API-backed” means a matching registered contract, not guaranteed provider coverage or an AI implementation. Local navigation, filters, confirmations and session drafts do not need server APIs. See the [complete API catalog](../inventory/API_CATALOG.md) for methods, paths, purposes, request templates and handler links.

The previous audit added three contracts to the original 152. This follow-up adds `POST /api/v1/market/themes`, bringing the total to 156. It saves reviewed catalog constituents and weights in one database transaction, including forks originating from a sector. It validates name, symbols, duplicates, count and total weight before writing. A new basket has unknown performance until dated observations exist; saving it creates no trade or AI generation.

## Screen-by-screen results

“Existing” means reviewed behavior retained, not new implementation in this change.

| Screen / flow | Review result and implemented changes | Remaining limits / recovery |
|---|---|---|
| Onboarding | Existing create-portfolio, currency/type preferences, provider readiness, CSV/CAS/manual entry and summary remain connected. Regression verifies import errors are visible and a retry reuses the portfolio instead of creating another. | Image/protected statements use the explicit Settings preview. A supplied statement must still be parsed and reviewed; setup does not invent past holdings. |
| Dashboard | Shared portfolio loading now starts in a pending state. A failed portfolio request has a persistent Retry portfolios action; no selected portfolio has a Settings path. Existing holdings, coverage, history, goal and AI actions remain connected. | Recorded valuation history is not a reconciled cash-flow return. Missing savings/returns remain unknown. |
| Decisions | Existing tabs, research recording, lineage, dismissal reason and AI access retained. Modal focus/Escape handling is shared. Run receipts distinguish queued work from completed work. Tests cover mobile keyboard navigation, real lineage, empty accuracy/usage/history and data gaps. | Accuracy and outcomes require mature saved observations. Recording research does not execute a trade. Unsupported signal classes remain absent rather than fabricated. |
| Markets / explorer | Failed context and service-status requests now have distinct messages and retries, retaining last-known data. Context failures no longer leave perpetual Loading. Existing pagination, filters, asset links and theme navigation remain connected. | Quotes/news vary by region, asset, provider and observation date. A successful API response is not proof all fields exist. |
| Market Terminal | Catalog/index/watchlist bootstrap failures now show retryable notices. Active-recommendation lookup uses actual recommendation IDs. Existing search, chart modes, technicals, analysis, watchlist and shared chat remain connected. | Some optional symbol-resolution fallbacks remain best-effort. Missing provider history cannot be repaired by a presentation change. |
| Watchlists | Consolidated create/rename dialogs with labelled fields, pending state, retained name and inline failure. List/asset/alert removal uses explicit confirmation. Removed global Enter-to-delete behavior. Alert target starts blank, validates positive values, preserves fractional crypto prices and saves explicit above/below direction. Partial duplicate-list copies report skipped items. Escape returns focus; dirty drafts ask before dismissal. | Percentage alert entry needs a quote and becomes an absolute threshold at save time; this is explained in the form. Evaluation uses recorded quotes, not a promised live-feed subscription. |
| Portfolio | Existing single-active-portfolio and Settings management retained. Manual-asset forms now label inputs, protect unsaved changes, block dismissal while saving and keep errors/entries visible. Trade dialogs use the shared keyboard behavior. | Source statements remain read-only where appropriate. Missing original account history is not reconstructed by this review. |
| Held assets by class | Added explicit loading, failed-load retry, import/explore empty-state actions and a screen heading. Unclassified real holdings are included instead of being omitted by a fixed class order. | Missing targets/returns stay unknown; no invented sparkline or statement P&L. |
| Asset detail | Existing quote/history/technicals/fundamentals/news, research, watchlist, source/quality and backfill paths reviewed through source and regression. Shared trade/dismissal overlays inherit focus fixes. | Missing fields retain source/coverage states. Backfill reports the actual job result, including failure. No made-up news, sentiment or price series. |
| Basket detail | Fork/edit drawers now protect changed names/weights, identify errors, disable pending actions and expose labels. Only owned editable themes offer Edit. Fork uses one atomic save instead of fork-then-update, avoiding half-saved baskets. Equalized weights distribute rounding to total exactly 100%, including seven-asset baskets. Custom-theme legacy zero-return cache is no longer exposed as observed performance. | Performance/correlation require constituent observations; related baskets means shared constituents. Saving a fork is research, not an executable allocation. |
| Sector detail | Fixed Fork basket: sector IDs were offered to a theme-ID-only API. Reviewed sector constituents now use the atomic basket-create contract. Errors remain in the drawer for correction/retry. | Catalog membership and valid weights are required. The backend does not manufacture absent constituent data. |
| Transactions | New/edit drawer and delete confirmation have dialog names, shared focus/Escape handling and busy state. Filled drafts ask before close; failed writes retain inputs. Close is labelled and disabled during submission. Existing trade/NPS/EPF/import/history/data-gap flows retained. | No persisted settlement-date mapping exists yet. Imported transaction truth and statement balances still require reconciliation; this review does not alter real ledger rows. |
| Settings | Profile-load failure has retry and blocks blind saving. Failed saves retain edits; a session draft survives app navigation, while explicit section discard asks confirmation. Credential and EPF-rate removal require confirmation and retain failures for retry. Backup restore retains its typed/checkbox safeguards in a keyboard-accessible shell. Job-log failures show retry instead of an empty log. Existing import review, connector readiness, export, reset and portfolio management preserved. | Profile drafts are session memory, not durable autosave. Existing provider authentication/entitlements still apply. Reset/restore are consequential explicit flows, not automatic repair actions. |
| Notifications | Failed read updates preserve unread state and provide Retry update. Concurrent read actions are disabled while pending; success invalidates the shared inbox query. Poll failures retain cached notices and offer retry, rather than falsely claiming All caught up. | In-app inbox only; this change does not add email/push delivery. |
| Unknown address | Added a real Page not found screen with Dashboard and Explore markets links, replacing a silent redirect. | Parameterized asset/theme “not found” states remain their owning screen's responsibility. |

## Shared interaction decisions

- One overlay stack owns keyboard handling. Escape closes only the top dialog; Tab stays within it; focus returns to the opener or parent dialog. Body scroll stays locked until the last overlay closes.
- Confirmations are used for deletion, credential/rate removal and discarding changed inputs. Routine research, filtering and successful reads do not acquire unnecessary confirmation steps.
- Failed writes stay actionable in their form/dialog. Toasts are supplementary: error toasts use alert semantics and do not display a success tick; ordinary messages use status semantics. Long messages wrap, with mobile placement above navigation.
- Queued jobs are labelled queued and point to Automation history. Queue acceptance is not reported as completed data refresh.
- Existing shared chat and AI analysis remain available. This review did not transmit statements, run paid generations, sync broker accounts or delete genuine data.

## Research used

The review used the existing frontend-design skill and primary accessibility/design guidance, adapting it to Aureon's established graphite/gold UI:

- [W3C modal dialog pattern](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/): keyboard containment, Escape, accessible naming and return focus.
- [W3C alert pattern](https://www.w3.org/WAI/ARIA/apg/patterns/alert/) and [status messages](https://www.w3.org/WAI/WCAG21/Understanding/status-messages): announce results without forcing focus or interrupting every action.
- [W3C error identification](https://www.w3.org/WAI/WCAG22/Understanding/error-identification) and [GOV.UK error summary guidance](https://design-system.service.gov.uk/components/error-summary/): explain the failure and correction in a persistent location. Compact single-action forms use inline errors; a large generic error modal is not added to every failed request.

These are design inputs, not a claim of formal WCAG conformance. Manual assistive-technology testing and broader provider-specific live testing remain useful follow-ups.

## Validation

- Backend: **78 test files, 340 tests passed**, using a separate PostgreSQL/Redis test environment.
- Browser: **74 distinct tests passed** (73 in the full run, plus the final basket-rounding regression), including failed writes, retries, unread-state retention, missing routes, nested focus, profile drafts, credential confirmation and sector basket creation.
- Backend TypeScript build and frontend production build passed.
- ESLint passed for changed frontend source/new shared components and changed backend handlers/libraries/tests.
- Generated screen manifest/API inventory and Postman coverage passed: no missing endpoint/collection entry and no stale endpoint entry.
- Desktop (1280×720) and mobile (390×844) native-app visual verification of the transaction/discard flow: draft retained on Keep editing; discard closed both overlays and returned focus to New transaction. No transaction saved. Viewport reset afterwards.
- Read-only local smoke: health and market-status endpoints returned 200; all four ingestion/scheduling/AI queues reported one worker each.
- No database migrations or genuine account mutations were required for this follow-up.

Screenshots are local review evidence in `/Users/rishav/Documents/ChatGPT/Aureon/review-evidence/screen-flow-review/`.

The [prior audit's data/calculation limits](../inventory/AUDIT_FINDINGS.md#what-remains-unavailable-and-why) still apply. Matching APIs and clearer errors do not imply recovered historical holdings, verified broker backfills, complete regional coverage or calculated portfolio YTD returns.
