# Application UI improvements — compatible implementation pass

Implemented the presentation and navigation improvements from the [UI roadmap](2026-11-18-application-ui-roadmap.md), keeping existing routes, API contracts, portfolio records, AI generation and AI Usage accessible. No database migration, provider change, new dependency or worker change is included.

| Review area | Implemented change |
| --- | --- |
| Shared presentation | Reusable name-first asset identity; canonical symbols remain visible. Improved text contrast, focus rings, placeholders and selects. Shared index-point and elapsed-time formatting. |
| Terminal | One instrument header, compact action row, no duplicate empty-state AI generation button. Flexible chart grid with chart-first phone layout. Signal generation, AI generation, chart modes, indicators, refresh, watchlists and saved analysis remain available. |
| Watchlist | Prices preset by default; Research & AI restores signal/rating/evaluation columns. Index quotes and alerts use points. Readable names and contained horizontal scrolling; stacked list management on phones. |
| Shared chat | Terminal and basket chat entry points open the existing shared drawer. Loaded asset/basket names replace raw context IDs in headings. Long answers have a preview plus full reply. Session history, request/generation references, errors and retry input are retained. Escape closes the drawer. |
| Portfolio | Section links to holdings, performance, allocation, activity and import. Empty portfolios lead with import/record/manual entry actions; historical valuations remain available in an expandable section even after positions are closed. Holdings use name-first identity and scroll safely. |
| Dashboard | Recommendations and top positions follow the main summary/chart. Detailed health, allocation and goal cards remain in an expandable group. Existing onboarding state stays intact. Removed the artificial cost-to-price sparkline fallback. |
| Asset research and classes | Name-first headers/cards; section links for overview, fundamentals, technicals, analysts, AI and news. Plain “Update price history” and “Record transaction” wording. Existing class destinations are retained. |
| Markets | Observation sources/dates/coverage and worker diagnostics are expandable. Regional Explorer, indices, gainers/losers, crypto and themes remain available. |
| Baskets/themes | Overview / Holdings / Analysis / Performance grouping; all prior research views remain under Analysis. Fork/edit are secondary actions under More. Scope, holdings count and generation date are exposed when available. Concise thesis and expandable constituent reasons; generation evidence is explicitly distinguished from newer enrichment. |
| Decisions | Clear decision-recording wording; all existing tabs including AI Usage retained. Calibration shows recorded recommendation counts and explains its global scope and existing calculation. |
| Connections and profile | Provider purpose filters, provider search, separate News grouping, expandable credential coverage and clearer Manage wording. Saved keys, enablement, health checks and endpoint entitlement are distinguished. Profile fields stack on phones and saved feedback is announced. |
| Automation, History and Monitoring | Run History table with status/start/elapsed/detail columns. Existing server status filtering, polling and load-more pagination remain. Search explicitly covers loaded runs, not the entire database. Technical payloads/errors stay expandable. Automation groups support keyboard disclosure, explain Run all scope and use human durations. Market worker internals are secondary diagnostics. |
| Transactions/imports | Essential/full ledger column presets, names when supplied by the API, full dates and labelled date filters. Origin, fees, taxes and notes remain in All details. Existing import/data-gap/history workflows and pagination remain. |
| Navigation, mobile, forms and onboarding | Direct desktop notification entry with unread count. Search placeholder describes actual capabilities. Responsive Terminal/Watchlist/profile layouts and shared control/focus treatment; existing mobile More and onboarding skip/import flows retained. |

## Validation

- Frontend production build passed.
- ESLint passed for modified/new frontend source and browser tests.
- Full browser regression suite: 39 passed. Added nine cases for Watchlist presets and units, concise/friendly chat, History filtering/pagination, empty Portfolio, mobile Terminal/Watchlist, ledger presets, basket research groups and direct notifications/AI Usage.
- Final focused regression run: 11 passed after the last presentation adjustments and updated name-first search selector.
- Live local UI inspected at `127.0.0.1:3000`: Terminal, Watchlist desktop/phone, Connections and Run History. Real AI jobs, credentials and ledger records were not modified during visual verification.
- Local screenshots: `/Users/rishav/Documents/ChatGPT/Aureon/review-evidence/application-ui/`.

## Practical limits

This pass deliberately avoids replacing the app's routing or backend. It does not introduce benchmark/attribution/correlation calculations, fund-specific financial fields, server-side History date/asset search, or a new historical-accuracy methodology. Existing calibration uses applied recommendations and treats missing realized outcomes as zero; the UI now discloses that limitation rather than presenting it as a fixed-horizon backtest. Missing provider data remains explicitly unavailable.

Populated portfolio behavior is covered with browser fixtures; the active local portfolio is empty. No positions were created or portfolios switched to stage a screenshot. The local build succeeds but reports the pre-existing Node 20.13/Vite version warning; runtime upgrades are outside this UI change.

## Follow-up: broker connector versus sync enablement

The Portfolio Sync group previously collapsed its Groww/Binance switches, while provider enablement and job enablement were independent. Broker adapters are marked PARTIAL for implementation coverage; this is not a credential-health verdict.

- Portfolio Sync now opens by default, with a visible enabled-job count and individually labelled switches.
- Instructions distinguish enabling provider access, enabling/saving a job, and explicitly running a Manual only job. No jobs or schedules are enabled automatically.
- Broker rows explain Partial coverage and link directly to sync automation.
- Connection counts include enabled, credentialed PARTIAL adapters rather than treating their limited coverage as missing configuration.
- Regression coverage verifies separate job saving, visible controls, Partial messaging and the automation link. Credential-saving regression remains covered.
