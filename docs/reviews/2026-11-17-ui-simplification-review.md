# UI simplification and missing-items review

## Review basis

Reviewed the local empty-portfolio dashboard, Decisions/accuracy, Portfolio, Settings profile/connections/import/history, Watchlist and Transactions in the browser, including keyboard activation and a 390px narrow-screen check. Asset detail, Terminal, Markets and basket flows also use the direct browser observations from the immediately preceding review, cross-checked against current source. No real portfolio was modified or external trade executed. Findings below distinguish implemented corrections from design recommendations and source-data limitations.

## Corrections applied

| Issue | Correction |
|---|---|
| Empty dashboard buried setup under unavailable analytics and repeated counters | A single setup card offers Import holdings, Record a transaction and Explore markets. Analytics remain available for populated portfolios. API errors do not qualify as an empty-portfolio success. |
| Empty recommendations claimed allocation was on target and offered dead controls | Removed unsupported allocation/frequency claims and the unwired sensitivity button. Review recent signals now navigates to Decisions. |
| Benchmark/drift placeholders permanently showed dashes | Removed unsupported statistics from Portfolio progress and stopped promising a benchmark comparison. Missing history has an explicit message instead of a permanent skeleton. |
| Dashboard freshness restarted at every render | Uses the backend snapshot timestamp; absent timestamps read Unavailable. Job recency labels say Recent rather than Live. |
| Job percentages were calculated from arbitrary duration estimates | Removed fake percentages/bars from Run menu and global running-jobs pill, along with their 80ms rerender timers. Actual request state remains visible as Working. All jobs opens Automation directly. |
| Settings section navigation was mouse-only clickable divs | Native buttons with active-page semantics support keyboard activation. Verified Enter opens History. |
| Watchlist lacked a desktop entry; mobile Signals routed through a redirect | Added desktop Watchlist. Mobile Decisions points directly to the Decisions hub. |
| New routes could retain the old page scroll position | Reset the main content scroll on pathname changes and reserve bottom space for fixed navigation/chat controls. |
| Individual Portfolio embedded an all-portfolios outcomes table already in Decisions | Removed that duplicate panel; Outcomes remains available in Decisions with its actual scope disclosure. |
| Fixed chart labels claimed 60 days/today irrespective of data | Shared price chart labels now identify first/latest observations. Asset detail labels native chart currency and removes a promise of decision markers that were not passed into the chart. |
| AI Performance was actually generation/token/latency reporting | Renamed its visible label to AI Usage. Route/query identifiers are preserved. |

## Remaining priorities

### P1 — usability and truthful state

**Confirmed incomplete action:** `dashboard/WiredDecisionUnit.jsx` still passes a console-warning callback for conflict resolution, and `primitives.jsx` displays Resolve in the evaluation panel. It does not perform resolution. Replace this with a real review/blocker navigation or hide/disable it with an explanation until the workflow exists; never treat a console log as a completed action. This path needs a dedicated conflict fixture before changing recommendation state. It remains unresolved in this patch.

1. **Responsive Settings layout.** `Settings.jsx` keeps a fixed 182px sticky left navigation next to the content; provider rows also use six desktop columns. On a narrow viewport the content becomes cramped. Replace navigation with a labeled section selector or horizontal drawer and stack provider actions. Desktop keyboard semantics are fixed; the mobile layout still needs this focused redesign.
2. **Chart request states and dates.** `AssetDetail.jsx` chart loading catches errors silently and can keep an older series while the selected period changes. Introduce a chart-specific loading/error/empty state keyed by ticker and period, retain source dates, and offer Retry. First/latest labels are now honest, but an actual dated axis and source caption are still missing from the shared simple SVG chart.
3. **Scope controls in Decisions.** Accuracy, outcomes and AI usage intentionally describe all portfolios, whereas the surrounding shell selects one portfolio. The text discloses this, but a visible All portfolios/Selected portfolio control is needed before they read as personal results. Do not simply relabel global data as portfolio data.
4. **Simplify Connections by capability.** Key-status chips repeat the rows below; Check, Enable, Configure and Connect compete for attention. Lead with the active Claude provider, configured connections and one clear next action. Put unused optional adapters behind Add a connection. Keep implementation restrictions visible in the row rather than relying on hover text. A credential being present is not proof that broker sync works.
5. **Consistent recovery for missing data.** News, fundamentals, technicals and related themes have different empty/error wording. Every section should distinguish not applicable, not fetched, provider unavailable, stale and insufficient history, and offer the specific supported action. Avoid one generic Refresh implying every missing value can be supplied.

### P2 — remove repeated components and choices

6. **Dashboard versus Portfolio.** For populated portfolios, the hero chart and expandable progress repeat history, while health, diversification and concentration repeat Portfolio. Keep Dashboard to summary, actionable decisions and top positions; move risk/history detail behind a single Portfolio link or optional details section. The empty-portfolio branch is already simplified.
7. **Decision tabs.** Seven peer tabs mix daily decisions, research and diagnostics. Recommended grouping: Recommendations, Signals, Briefings, History, with Outcomes/Decision accuracy under Results and AI Usage under Settings diagnostics. Preserve deep links and the distinction between hypothetical rule results and AI operations.
8. **LifecycleStrip and SupportingStrip.** Multiple counters repeat signals, pending recommendations and applied items. Keep one compact status area only if it links to a useful filtered view. Remove the literal Supporting strip product heading and the redundant lifecycle explanation from routine daily use. No underlying data needs deletion.
9. **Asset detail versus Terminal.** Both expose quote, chart, technicals, AI and news. Make Asset detail the readable summary and holding activity; retain dense analysis/tools in Terminal. Use the same evidence, currency and date primitives. Avoid duplicating both floating and inline chat controls in the same visible area.
10. **Fundamental field presentation.** Twenty-plus metrics with repeated provenance badges are hard to scan. Lead with relevant equity/fund/crypto metrics, show a coverage summary once, and collapse advanced fields. Preserve per-field dates and unavailable reasons in details.
11. **Market page ordering.** Indices, context, sectors, curated themes, saved AI themes and explorer create a long page. Use Overview / Explore / Baskets sections or tabs. Keep ten-row API pagination, and bound the visible saved-basket list rather than growing the page with every generation.
12. **Transaction empty state.** Empty-ledger users see counts, filters and an empty table before a primary setup action. Put Log transaction / Import first, defer filters until records exist, and label symbol/date filters for assistive technology. Existing transaction/import functionality should be retained.

## Missing useful items

- A compact source/as-of/coverage line shared by charts, quotes and AI summaries, including native versus display currency.
- Explicit chart request errors and dated axes; no assumption that a selected period has a complete series.
- Readable refresh progress with completed/failed step counts, plus a direct last-run error link where supported; no elapsed-time percentage.
- Stronger primary navigation to Settings on desktop (currently nested under the account menu) and consistently named Decisions on mobile.
- A selected-portfolio scope indicator on global analytics panels.
- Keyboard/focus and narrow-screen coverage for modals, dense tables, provider rows and chat overlay, beyond the settings and dashboard paths verified here.

News/reporting dates, matured decision outcomes, ETF company ratios and missing holdings are data/applicability states, not automatically missing UI implementations. A stale quote needs a visible date, not fabricated replacement data. Insurance policies remain statement-based until a verified adapter exists.

## Code complexity

Settings (~1,341 lines), Terminal (~1,081), AssetDetail (~1,021), ThemeDetail (~862) and Markets (~838) combine fetching, state normalization, controls and layout. Split by existing page sections when changing those flows; avoid a broad rewrite. Keep the current React Query, shared API client, lightweight-charts and Markdown renderer instead of adding another UI/data framework. Reuse small primitives for request state, provenance and currency. Remove duplicate rendered panels first; do not delete apparently unused components without checking all imports and routes.

## Verification

Production frontend build passed. Eight browser regressions passed, including empty-dashboard setup, desktop Watchlist entry and Enter-key Settings navigation. Changed-file lint passed except the pre-existing `react-refresh/only-export-components` finding in `ui.jsx`; targeted checking of that file with only that rule disabled verifies the edited chart labels. Final narrow-screen Decisions navigation also passed. Route-scroll reset was inspected in the shared shell; it has not been separately exercised against a populated portfolio. No backend behavior or schema was changed.

Screenshots/logs: `/Users/rishav/Documents/ChatGPT/Aureon/review-evidence/ui-review/`.
