# Application UI review and proposed roadmap

Reviewed 18 November 2026. This is a decision document: no application UI or behavior was changed during this review.

## Scope and evidence

Walked through the running Dashboard, Terminal, Watchlist, Portfolio, Decisions, Connections, Automation, Run History, Transactions, asset detail, Markets and an existing AI basket. Opened the shared chat without submitting a question. Reviewed source for populated portfolio/dashboard variants, decision subviews, asset-class overview, search, mobile navigation, notifications, onboarding and reusable forms/status components.

The active portfolio was empty. Consequently, populated holdings/dashboard layouts were reviewed in source, while their live empty states were inspected visually. No portfolio was switched, no recommendation/job was run, no transaction/import was submitted and no credential or setting was changed. The user's existing tabs were left in place; the temporary review tab was closed.

The priorities below are product/design recommendations based on those observations, not claims that every suggested feature is already supported by data APIs.

## Reference applications

| Reference | Verified pattern worth adopting | Most relevant Aureon areas |
| --- | --- | --- |
| [TradingView — watchlist views](https://www.tradingview.com/support/solutions/43000771546-watchlist-advanced-view-mode/) | Separate price, financial, performance and technical views; show the relevant metrics for the current task. | Watchlist, Terminal, asset research. |
| [Koyfin — Watchlist Views](https://www.koyfin.com/help/my-views/) | Reusable column sets, grouping and sorting shared between lists and dashboards. Start Aureon with a few useful presets. | Watchlist, holdings, market tables and baskets. |
| [IBKR PortfolioAnalyst — dashboard widgets](https://www.interactivebrokers.com/campus/trading-lessons/portfolioanalyst-widgets/) | Overview widgets lead to detailed analysis; performance, allocation and concentration have distinct roles. | Dashboard and Portfolio organization. |
| [Sharesight — Portfolio Investments](https://help.sharesight.com/show_portfolio/) | A selected reporting period gives holdings and portfolio performance a common frame of reference. | Portfolio, returns and transaction activity. |
| [justETF — screener filters](https://www.justetf.com/en-be/tutorial/etf-search/filter-etfs-with-the-etf-screener.html) | Clearly named geographic, asset-class and theme filters, with removable filters and reset. | Markets, funds and basket discovery. |

Use these patterns with Aureon's existing dark palette and gold accents. Current requirements still favor one active portfolio in the main app, with others managed in Settings.

## Shared issues to address first

1. **Asset names and identity.** Explorer now makes the company/fund name primary. Watchlist, Terminal, asset detail, top holdings and portfolio holdings still frequently lead with symbols or identifiers. Use one name-first identity component, with symbol/ISIN, market and asset type underneath. Preserve identifiers for navigation and disambiguation.
2. **Readable hierarchy.** Essential metadata is repeatedly 9–11px with low-contrast gray text. Increase essential reading text toward 13–14px, keep primary names clearly emphasized, and reserve smaller text for secondary metadata. Apply explicit control backgrounds, borders and focus states like Explorer. Verify contrast rather than relying on opacity.
3. **Consistent financial display.** Watchlist displayed NIFTY/SENSEX levels with a rupee symbol, while Terminal correctly used points. This is a confirmed display-formatting inconsistency. Use one asset-aware formatter and distinguish native currency, selected display currency, points and NAV. Show a consistent source/date convention including the year; include timezone when intraday time is shown.
4. **Truthful data states.** Distinguish genuine zero, not held, not applicable, insufficient history, stale observation, failed request and not yet generated. Keep short explanations with relevant actions. Show sample counts, date range and scope alongside evaluation percentages.
5. **Shared table and action patterns.** Reuse Explorer's table/filter approach for comparable data, with clear sorting, keyboard navigation, visible asset links, mobile layouts and recoverable errors. Give each screen a primary action and move less common actions into a secondary menu.

These are shared rules, not a proposal to replace every screen with the same table.

## Prioritized component list

### 1. Terminal — high priority

**Observed:** The selected asset appears in the full-width header and again in the left quote card. A global search and local symbol search compete for space. Generate Signal, Run AI and a panel-level Run analysis sit alongside the global Run menu. The fixed 224px / flexible / 288px three-column grid constrains the chart; quote/indicator metadata is small. Some side panels are empty.

**Proposal:** Use one sticky name-first asset header with price, change, market, source/time and watchlist membership. Make the chart the dominant area. Put quote statistics in a compact strip and research in a right panel with Overview / Technicals / News / AI views. Expose one Run analysis action. Put signal recalculation, data refresh and history repair in a secondary menu. At phone width, stack chart and research instead of retaining the desktop grid.

**Reference:** TradingView's task-specific views; Koyfin's consistent views. Layout and formatting can largely use existing data. True job-stage progress would require an API-backed event/status contract.

### 2. Watchlist — high priority

**Observed:** Symbol-first identity; small Add alert controls; Signal, AI Rating and Eval Status columns are largely empty in the reviewed list. Index levels display as currency. List management is visually separate from the table, with substantial unused space.

**Proposal:** Apply Explorer's name-first rows and readable toolbar. Default to Name, Price/Points, Change, Alert and Observation time. Provide Price / Technicals / AI presets when those observations exist. Make Add asset and Manage list clear actions, and keep alerts readable without exposing an empty ratings column on every row.

**Reference:** TradingView and Koyfin. Preserve actual watchlist membership persistence and current canonical asset links.

### 3. AI analysis and shared chat — high priority

**Observed:** The basket chat title exposes an internal `ai-...` UUID. Chat can be reached from the floating launcher, basket action and basket tab. Text-heavy rationale competes with research content. The existing request reference and saved conversation are useful.

**Proposal:** Use one consistent chat drawer, titled with the asset or basket name. Label context as Current asset, Current basket or Active portfolio. Keep conversation continuity and make context changes explicit. Lead analysis with a short conclusion, supporting observations, key risks and missing evidence; expand sources and full text on demand. Keep request IDs/log details in a technical disclosure. Progress labels must reflect actual backend states.

**Reference:** Koyfin's persistent research context is relevant; the specific chat design is an Aureon recommendation. Human titles and formatting are UI work; streaming real job stages is additional API work.

### 4. Portfolio — high priority

**Observed:** Summary, performance, allocation, holdings, activity, health, concentration, trend and import form a long page. The empty portfolio still shows a zero-value chart and several large unavailable/empty sections. The main import shortcut is below the analysis sections. Holdings source still uses compact eight-column, symbol-first rows.

**Proposal:** Use Overview / Holdings / Performance / Activity views. Keep value, invested amount, P&L and coverage together, followed by the principal chart. Move detailed allocation, concentration and health into the relevant overview/risk section. Show one useful empty-state entry point with import/record actions near the top. Do not present empty valuation history as meaningful performance. Use name-first holdings with optional secondary columns.

**Reference:** Sharesight and IBKR. A selected date range and plain distinctions between valuation change, P&L and investment return are essential. New benchmark/attribution calculations would be separate data work.

### 5. Dashboard — medium/high priority

**Observed:** The live empty-state setup card is clear and useful. Populated source places four risk/health cards, progress, freshness, lifecycle, cash deployment and goals before recommendations and top positions.

**Proposal:** Keep the good setup state. For populated portfolios, lead with value/change, a compact performance view, items needing attention, a concise AI briefing and top positions. Move detailed risk/exposure/goal analysis to Portfolio, with drill-through links. Use a few fixed, useful sections before considering user-configurable widgets.

**Reference:** IBKR overview-to-detail pattern. Populated layout recommendations are source-based and should be checked with a populated portfolio during implementation.

### 6. Asset detail and asset-class overview — high priority

**Observed:** Asset detail still leads with the ticker. Header actions include Trigger Historical Backfill, and the page is a long sequence of quote, fundamentals, technicals, analyst, AI, news and related content. Terminal and asset detail repeat research functions. The Buy / Record label needs a clearer distinction from placing an order. Asset-class overview source also offers another holdings presentation.

**Proposal:** Position asset detail as the research profile and Terminal as the chart workspace, with an obvious switch between them. Use Overview / Financials / Technicals / News & AI sections and a shared asset header. Tailor fields to stocks, funds, crypto and indices. Rename user-facing maintenance actions to plain language and place them under More. Label transaction recording according to what the operation actually does. Consider making the asset-class overview a Portfolio view rather than another competing destination.

**Reference:** TradingView's separated data views, Koyfin research views and justETF's asset-specific organization. Fund-specific fees/holdings/benchmark fields should only be offered when supported by real data.

### 7. Markets outside Explorer — medium priority

**Observed:** Large market-context and worker-status text precedes the content. Region selection exists both at page level and inside Explorer. Indices, movers, global crypto, sectors and themes accumulate into a long page. Several rows remain symbol-first.

**Proposal:** Keep Explorer as the clear discovery entry point. Reduce context to a compact coverage summary with expandable source/date information; put queue internals in Monitoring. Make regional scope clear across market sections. Group Market overview, Crypto and Themes into focused sections/views. Keep the existing index cards and separate gainers/losers, while applying shared identity and formatting.

**Reference:** TradingView and justETF. No new market-data source is implied by changing the layout.

### 8. Baskets, themes and sectors — medium/high priority

**Observed:** The reviewed basket has nine research tabs. Four header actions constrain the title and description. A long AI rationale and constituent bullet list occupy the overview. Some current financial observations sit alongside an older catalog-only AI rationale.

**Proposal:** Group content into Overview / Holdings / Analysis / History. Show the country, basket type, generation date and coverage prominently. Distinguish the evidence available at generation from newer enrichment. Move fork/edit actions into More. Use concise thesis/risk/evidence summaries and Explorer-style name-first holdings. Label returns with period and methodology; unavailable benchmark or risk fields need a short coverage explanation.

**Reference:** justETF for scoped discovery and comparison; Koyfin for holdings/analysis views. More advanced correlation/attribution displays depend on adequate data and methodology.

### 9. Decisions — medium/high priority

**Observed:** Seven primary tabs mix recommendations, signals, briefings, outcomes, AI operational usage, accuracy and history. Calibration percentages lack prominent on-screen sample count/scope. Apply and Commit wording in recommendation components can be mistaken for execution.

**Proposal:** Lead with Recommendations / Briefings / History. Group signals, outcomes and accuracy under a clearly named Evaluation view. Move operational AI Usage to Settings → AI activity. Show evaluated sample count, horizon and portfolio/global scope with percentages, and distinguish an evaluated zero from insufficient evidence. Clarify decision-recording actions without changing their underlying behavior.

**Reference:** IBKR's separation of overview and analytical reports. This is an information-architecture proposal; current evaluation features should not be labelled unimplemented merely because the portfolio is empty.

### 10. Connections and personal Settings — medium priority

**Observed:** Connections has key-count chips, several status indicators and repeated Check / Enable / Configure / Connect actions. Explaining credentials, connection health and data capabilities requires reading small text. Settings has useful categories already.

**Proposal:** Retain Settings navigation and portfolio management there. Group providers into Brokers, Market data, News and AI. Each row should state its purpose, connection state, last check and one Manage/Connect action; expand credentials and plan/capability detail underneath. Keep configured, enabled, reachable and entitled meanings distinct. Personal goals/allocation inputs need grouped labels, units, saved-state feedback and concise helper text.

**Reference:** Apply the same overview/detail hierarchy as IBKR; specific provider-management recommendations come from Aureon's current workflow. Automatic plan discovery would be backend work, not a cosmetic badge change.

### 11. Automation, Run History and Monitoring — medium priority

**Observed:** Automation mixes Run all groups with scheduled/manual job rows. Run History has status filtering and load-more pagination already, but presents raw milliseconds and expandable JSON. Repetitive maintenance jobs dominate the reviewed list.

**Proposal:** Show readable job name, affected asset/scope, state, start time, elapsed time and result summary. Add date/job/asset filters where supported; separate routine maintenance from user-triggered work. Put raw payloads, stack details, worker counts and request references in a details drawer. Group upcoming/scheduled and manual jobs, with clear descriptions of Run all scope and prerequisites. Preserve existing status filtering and pagination.

**Reference:** General overview/detail pattern from IBKR; implementation specifics derive from Aureon's jobs. Additional filters need backend support where absent.

### 12. Transactions and imports — medium priority

**Observed:** Confirmed / Data gaps / Import history grouping and the empty-state action already work well. The main table reserves many columns for fees, taxes and notes; search and date controls repeat the older low-contrast style.

**Proposal:** Keep the three workflow tabs. Default to Date, Asset name, Type, Quantity, Price and Total; reveal origin, fees, taxes and notes in row detail or a suitable preset. Use a shared date-range/filter bar and clear origin labels. Keep import preview, data gaps and import history linked as stages of one task. Use Record transaction wording where it helps distinguish a ledger entry from an order.

**Reference:** Sharesight's coherent holdings/performance/activity framing; preset tables from Koyfin. Server pagination/virtualization should be considered based on real ledger size, not added speculatively.

### 13. Search, navigation, notifications and mobile shell — medium priority

**Observed:** Desktop navigation has no direct Notifications entry in its visible sidebar/top bar, although a notifications route exists and mobile More includes it. The global and Terminal search surfaces overlap. Mobile More already exists; core screens still need consistent responsive content patterns.

**Proposal:** Make alerts discoverable from a compact desktop notification entry. Keep the current simple sidebar and mobile More rather than adding another navigation layer. Make global search categories explicit; use one asset selector within Terminal. Apply name-first result rows, visible selected state, consistent Escape/focus behavior and safe overflow handling across search, popovers, watchlist pickers and forms. Review mobile chart/side-panel stacking and wide holdings/research tables specifically.

**Reference:** Koyfin's reusable views and research navigation, with Aureon's existing navigation as the baseline. Notification grouping/filtering already exists and should be retained.

### 14. Shared states, forms and onboarding — incremental priority

**Observed:** Several custom skeletons, section cards, empty states, buttons and form layouts coexist. The Dashboard empty state gives good next steps, while Portfolio repeats empty analytical sections. Onboarding source already has optional import/skip paths.

**Proposal:** Consolidate the useful patterns into a small shared set: section header, readable field/select, primary/secondary action, status badge, loading state, meaningful empty state and retry state. Reuse the same connection/import feedback in onboarding and Settings. Keep advanced diagnostic details expandable. Preserve working skip/import behavior.

## Recommended implementation sequence

1. **Shared readability, name-first identity and correct units.** Carry Explorer's improvements across existing components and correct the index formatting inconsistency.
2. **Watchlist.** A contained screen with obvious benefits and limited workflow risk.
3. **Terminal and shared AI/chat.** The largest improvement to the user's research and AI workflow.
4. **Portfolio and Dashboard.** Agree the core overview and drill-through structure, then verify with populated data.
5. **Connections, Automation and Run History.** Improve operational clarity while retaining useful diagnostics.
6. **Baskets, Decisions, remaining Markets and transaction refinements.** Consolidate overlapping views and expose evidence clearly.

Each phase should preserve deep links, canonical asset identity, watchlist persistence, existing stored evidence and honest missing-data handling. Decide the next screen/layout before implementing the larger structural phases.
