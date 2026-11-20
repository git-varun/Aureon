# Screens, features and API coverage

As of 2026-11-20. 14 functional screen types including first-launch onboarding, plus one unknown-route recovery screen. Tabs, aliases and individual asset instances are not extra screens.

## Counts

| Measure | Count |
|---|---:|
| screens | 15 |
| screen features | 173 |
| shared features | 11 |
| total features | 184 |
| api backed features | 161 |
| local features not requiring api | 23 |
| missing route connections | 0 |
| registered endpoints | 157 |
| api client methods with requests | 147 |
| production mock ai paths | 0 |
| test only mock ai paths | 1 |
| removed static financial substitutes | 8 |
| new endpoints | 4 |

A feature is a separately named user capability below, not every button, field or asset instance. API-backed includes legitimate deterministic calculations and database CRUD; it does not mean the feature uses AI or that live data is currently available. Local preferences, chart controls, filters and navigation are not missing APIs. Before this work: 152 endpoints; one missing lineage endpoint two incorrectly substituted Run-menu operations, and an atomic basket-copy flow needed dedicated APIs. After: 157 endpoints and no unresolved route reference in this feature manifest. Remaining data/calculation limits are explicitly listed in AUDIT_FINDINGS.md.

## Screen list

| # | Screen | Route / entry | Features | API-backed | Local |
|---|---|---|---:|---:|---:|
| 1 | Onboarding | `First launch` | 9 | 7 | 2 |
| 2 | Dashboard | `/dashboard` | 16 | 14 | 2 |
| 3 | Decisions | `/decisions` | 15 | 14 | 1 |
| 4 | Markets | `/markets` | 12 | 11 | 1 |
| 5 | Market Terminal | `/terminal and /terminal/:sym` | 14 | 13 | 1 |
| 6 | Watchlists | `/watchlist` | 11 | 8 | 3 |
| 7 | Portfolio | `/portfolio` | 13 | 13 | 0 |
| 8 | Held assets by class | `/assets` | 5 | 4 | 1 |
| 9 | Asset detail | `/assets/:ticker` | 15 | 14 | 1 |
| 10 | Basket detail | `/markets/themes/:themeId` | 14 | 13 | 1 |
| 11 | Sector detail | `/markets/sectors/:sectorName` | 8 | 7 | 1 |
| 12 | Transactions | `/transactions` | 11 | 9 | 2 |
| 13 | Settings | `/settings` | 25 | 24 | 1 |
| 14 | Notifications | `/notifications` | 4 | 3 | 1 |
| 15 | Unknown-route recovery | `Unrecognized route` | 1 | 0 | 1 |

## Onboarding

Source: [frontend/src/pages/aureon/Onboarding.jsx](../../frontend/src/pages/aureon/Onboarding.jsx).

Views: Portfolio, Providers, Import, Summary.

| Feature | API catalog IDs | Notes / limits |
|---|---|---|
| Create portfolio | API-099 | Persisted portfolio |
| Save portfolio base currency preference | API-099 | Optional stored setup preference; valuation endpoints disclose their actual reporting currency. |
| Save portfolio type preference | API-099 | Investment, retirement or trading; existing records retain unknown metadata. |
| Review provider readiness | API-034 | Readiness is loaded, but onboarding imports currently swallow failures; fixed in this audit. |
| Import broker CSV | API-105 |  |
| Import CAS | API-107 | Readable statements; protected/image files use Settings preview |
| Manual opening transactions | API-125 |  |
| Setup summary | Local; no API needed | Derived from form entries |
| Remember completion | Local; no API needed | Browser localStorage |

## Dashboard

Source: [frontend/src/pages/aureon/Dashboard.jsx](../../frontend/src/pages/aureon/Dashboard.jsx).

Views: Single workspace; filters/anchors do not create extra screens.

| Feature | API catalog IDs | Notes / limits |
|---|---|---|
| Holdings and valuation coverage | API-119, API-024 |  |
| Snapshot metadata | API-120 | Partial valuation is disclosed |
| Portfolio history chart | API-104 | Recorded valuations, not cash-flow-adjusted returns |
| Recorded research decisions | API-135, API-137, API-140 | Recording a decision must not fabricate a trade |
| Asset signals | API-119, API-024 | Technical observations only |
| Allocation drift | API-119, API-027 |  |
| Portfolio health | API-051 | Rule-based analytics, not AI |
| Diversification | API-047 |  |
| Concentration | API-046 |  |
| Cash deployment | API-045 | Rules and stored cash availability |
| Goal progress | API-049 | getGoalProgress existed but was unwired; actual YTD/net savings remain unavailable without verified cash flows |
| Research activity | API-135, API-124 |  |
| Freshness | API-119, API-029, API-007 |  |
| Open imports | Local; no API needed | Navigation |
| Open market research | Local; no API needed | Navigation |
| Open AI chat | API-004 | Shared chat submits only on user action |

## Decisions

Source: [frontend/src/pages/aureon/Decisions.jsx](../../frontend/src/pages/aureon/Decisions.jsx).

Views: Recommendations, Signals, Briefings, Outcomes, AI Usage, Historical Accuracy, History.

| Feature | API catalog IDs | Notes / limits |
|---|---|---|
| List and filter recommendations | API-135 | Filters are local over returned records |
| Generate signals and recommendations | API-141 | Deterministic rule engine, not an AI completion |
| Record decision | API-137 | Fixed 1-unit ledger trade and +/-5% prediction removed in this audit |
| Dismiss or restore | API-138, API-140 |  |
| Calibration | API-044 | Only recorded realized outcomes |
| Explain with AI | API-005 |  |
| Decision lineage | API-139 |  |
| Stage and snooze decisions | Local; no API needed | Browser session state, not persisted decisions |
| View technical signals | API-024, API-119 | Only observed signal kinds are offered |
| Generate portfolio briefing | API-002 | Real configured AI provider |
| Saved briefings and feedback | API-007, API-001 |  |
| Recorded outcomes | API-015 | Hypothetical dated asset returns, not executed P&L |
| AI usage | API-013 | Operational recorded requests; missing tokens remain unknown |
| Historical accuracy | API-015 | No measured result until dated observations exist |
| Decision and AI history | API-014 |  |

## Markets

Source: [frontend/src/pages/aureon/Markets.jsx](../../frontend/src/pages/aureon/Markets.jsx).

Views: Single workspace; filters/anchors do not create extra screens.

| Feature | API catalog IDs | Notes / limits |
|---|---|---|
| Regions and indices | API-058 |  |
| Gainers and losers | API-059 | Available comparisons, no synthetic movers |
| Sector overview | API-062 |  |
| Asset Explorer and pagination | API-079 | Country, exchange/market, category and search filters |
| Asset selection | Local; no API needed | Deep link with full symbol identity |
| Market context | API-055 | Stored observation coverage |
| Crypto context | API-056 | Provider availability varies |
| Market coverage and workers | API-064 |  |
| Refresh market | API-060 |  |
| Country-scoped AI basket generation | API-078 | getJobLogs tracks enrichment; configured AI |
| Saved thematic baskets | API-067 |  |
| Enrichment job status | API-031 |  |

## Market Terminal

Source: [frontend/src/pages/aureon/Terminal.jsx](../../frontend/src/pages/aureon/Terminal.jsx).

Views: Single workspace; filters/anchors do not create extra screens.

| Feature | API catalog IDs | Notes / limits |
|---|---|---|
| Full catalog search | API-061, API-079 |  |
| Indices selector | API-058 |  |
| Quote and provenance | API-020 |  |
| Line, bar and candle chart | API-018 | Only observed OHLC data |
| Chart range and chart type | Local; no API needed | Presentation state |
| Calculated technical indicators | API-023 | Native deterministic algorithms, not AI substitutes |
| Rule signal read and generate | API-145, API-146 |  |
| Asset metadata and fundamentals | API-019 |  |
| Asset refresh | API-021 |  |
| Asset news read and refresh | API-090, API-091 |  |
| Related themes and correlation | API-069 |  |
| Saved AI analysis and run status | API-011, API-012, API-008 | GET never triggers generation |
| Watchlist membership | API-149, API-153, API-154, API-150 |  |
| Contextual chat | API-004 |  |

## Watchlists

Source: [frontend/src/pages/aureon/Watchlist.jsx](../../frontend/src/pages/aureon/Watchlist.jsx).

Views: Single workspace; filters/anchors do not create extra screens.

| Feature | API catalog IDs | Notes / limits |
|---|---|---|
| Lists and saved asset data | API-149 |  |
| Create and rename | API-150, API-152 |  |
| Delete list | API-151 | Explicit destructive action |
| Add and remove symbols | API-153, API-154 |  |
| Symbol search | API-016 |  |
| Prices and Research views | Local; no API needed | Local view selection over API records |
| Duplicate list | API-150, API-153 |  |
| Default list and ordering | Local; no API needed | Browser localStorage preferences |
| Price alert create and clear | API-156, API-155 |  |
| Re-evaluate armed alerts | API-157 | NEW endpoint; previously refreshed market prices instead |
| Open asset research | Local; no API needed | Deep link navigation |

## Portfolio

Source: [frontend/src/pages/aureon/Portfolio.jsx](../../frontend/src/pages/aureon/Portfolio.jsx).

Views: Holdings, Performance, Allocation, Activity, Import.

| Feature | API catalog IDs | Notes / limits |
|---|---|---|
| Holdings and source valuations | API-119, API-024 |  |
| Portfolio totals | API-120 |  |
| Record valuation snapshot | API-121 |  |
| Performance History | API-104 | Valuation change; not a complete investment return |
| Allocation and targets | API-119, API-027 |  |
| Health and diversification trends | API-052, API-048 | Coverage-dependent historical reconstruction |
| Concentration | API-046 |  |
| Recent activity | API-124 |  |
| Manual asset and valuation | API-117, API-118 |  |
| Record trade | API-125 |  |
| Import securities and CAS | API-105, API-107 |  |
| Retirement import previews | API-116, API-110 |  |
| Source freshness | API-119, API-029 |  |

## Held assets by class

Source: [frontend/src/pages/aureon/AssetsIndex.jsx](../../frontend/src/pages/aureon/AssetsIndex.jsx).

Views: Single workspace; filters/anchors do not create extra screens.

| Feature | API catalog IDs | Notes / limits |
|---|---|---|
| Grouped holdings | API-119, API-024 |  |
| Class totals and allocation | API-119 |  |
| Allocation targets | API-027 |  |
| Recommendation badges | API-135 |  |
| Open held asset | Local; no API needed | Navigation |

## Asset detail

Source: [frontend/src/pages/aureon/AssetDetail.jsx](../../frontend/src/pages/aureon/AssetDetail.jsx).

Views: Overview, Financials, Technicals, Analysts, AI analysis, News.

| Feature | API catalog IDs | Notes / limits |
|---|---|---|
| Asset context and holding | API-025 |  |
| Quote and history | API-018, API-020 |  |
| Fundamentals and coverage | API-019 |  |
| Financial statements | API-022 | Provider and asset-class coverage varies |
| Technical indicators | API-023 |  |
| Analyst consensus | API-017 | Unavailable for unsupported assets, no synthetic consensus |
| Rule signal and evaluation | API-145, API-146 |  |
| Refresh missing observations | API-021 |  |
| AI analysis saved and generated | API-011, API-012, API-008 |  |
| AI feedback | API-001 |  |
| News and refresh | API-090, API-091 |  |
| Related baskets | API-069 |  |
| Record or dismiss recommendation | API-137, API-138 |  |
| Contextual AI chat | API-004 |  |
| Research section navigation | Local; no API needed | Local anchors |

## Basket detail

Source: [frontend/src/pages/aureon/ThemeDetail.jsx](../../frontend/src/pages/aureon/ThemeDetail.jsx).

Views: Overview, Holdings, Signals, Recommendations, Related, Fundamentals, Technical, AI, Performance.

| Feature | API catalog IDs | Notes / limits |
|---|---|---|
| Overview and saved AI rationale | API-071 |  |
| Constituents and weights | API-071 |  |
| Signals | API-077 |  |
| Recommendations | API-075 |  |
| Related baskets | API-071 | Shared constituents, not economic similarity |
| Aggregated fundamentals | API-071 | Available constituent observations only |
| Aggregated technicals | API-077 |  |
| Performance index | API-074 | Renormalized local-currency index; excludes FX, dividends and fees |
| Enrichment refresh and status | API-076, API-031 |  |
| Fork basket | API-068 | Reviewed constituent weights are saved atomically; supports sector sources as well as theme sources. No portfolio trade is created. |
| Edit basket | API-072 |  |
| Delete custom basket | API-070 |  |
| AI basket chat | API-004 |  |
| Open holding in terminal | Local; no API needed | Deep link with identity |

## Sector detail

Source: [frontend/src/pages/aureon/ThemeDetail.jsx](../../frontend/src/pages/aureon/ThemeDetail.jsx).

Views: Overview, Holdings, Signals, Recommendations, Related, Fundamentals, Technical, AI, Performance.

| Feature | API catalog IDs | Notes / limits |
|---|---|---|
| Sector overview and constituent observations | API-063 |  |
| Sector signal summary | API-063 |  |
| Constituent recommendations | API-063 |  |
| Sector fundamentals and technical coverage | API-063 |  |
| Historical index | API-063 | Only available dated observations |
| Sector chat | API-004 |  |
| Fork into editable basket | API-068 | Reviewed constituent weights are saved atomically; supports sector sources as well as theme sources. No portfolio trade is created. |
| Open constituent | Local; no API needed | Navigation |

## Transactions

Source: [frontend/src/pages/aureon/Transactions.jsx](../../frontend/src/pages/aureon/Transactions.jsx).

Views: Confirmed, Data gaps, Import history.

| Feature | API catalog IDs | Notes / limits |
|---|---|---|
| Ledger list and totals | API-124 |  |
| Search, date and column filters | Local; no API needed | Client-side current ledger |
| Create trade or income | API-125 |  |
| Edit and delete manual record | API-128, API-126 | Source records are read-only |
| Manual retirement or other asset | API-117, API-118 |  |
| Asset lookup | API-016 |  |
| Provider source coverage | API-134, API-129 |  |
| Source-specific resync | API-132 |  |
| Used statement coverage | API-113 |  |
| Import history and detail | API-113, API-115 |  |
| Upload navigation | Local; no API needed | Settings imports |

## Settings

Source: [frontend/src/pages/aureon/Settings.jsx](../../frontend/src/pages/aureon/Settings.jsx).

Views: Profile, Import Data, Management, Allocation, Retirement rates, Connections, Automation, History, Export, Restore, Monitoring, Data Reset.

| Feature | API catalog IDs | Notes / limits |
|---|---|---|
| Profile and financial objectives | API-147, API-148 | Saved objectives are user assumptions |
| Create and rename portfolios | API-099, API-102 |  |
| Choose active portfolio | Local; no API needed | Browser localStorage selection |
| Archive and restore portfolio | API-103, API-130 |  |
| Permanent archived-portfolio delete | API-100 |  |
| Allocation targets | API-027, API-028 |  |
| EPF annual rates | API-034, API-035 | Configured rates, not invented live rates |
| Provider configuration | API-034, API-035 |  |
| Credential save and removal | API-037, API-038 | Encrypted storage |
| Connector health check | API-036 |  |
| Zerodha login URL | API-040 | Adapter live-sync limits remain disclosed |
| AI provider readiness | API-010 |  |
| Groww and Binance sync | API-132, API-134 |  |
| Binance Spot backfill | API-122, API-123 | Discovered-pair history; not proven lifetime completeness |
| Automation schedules | API-029, API-030, API-032 |  |
| Job logs and filters | API-033, API-031 |  |
| CSV and readable CAS import | API-105, API-107 |  |
| Local CAS OCR and Claude parsing | API-109, API-108 | Explicit preview; sends authorized pages only when requested |
| NPS and EPF preview and commit | API-116, API-110 |  |
| Saved statement reviews | API-106, API-114, API-113 |  |
| Export backup | API-097 |  |
| Restore preview and commit | API-131 |  |
| Dependencies and provider monitoring | API-082, API-087 |  |
| Ingestion and integrity monitoring | API-083, API-088, API-086 |  |
| Reset preview, backup receipt and confirmed reset | API-143, API-097, API-142 |  |

## Notifications

Source: [frontend/src/pages/aureon/Notifications.jsx](../../frontend/src/pages/aureon/Notifications.jsx).

Views: Single workspace; filters/anchors do not create extra screens.

| Feature | API catalog IDs | Notes / limits |
|---|---|---|
| Notification inbox | API-093 |  |
| Mark one read | API-095 |  |
| Mark all read | API-096 |  |
| Read/unread filtering | Local; no API needed | Client-side display filter |

## Unknown-route recovery

Source: [frontend/src/pages/aureon/NotFound.jsx](../../frontend/src/pages/aureon/NotFound.jsx).

Views: Single workspace; filters/anchors do not create extra screens.

| Feature | API catalog IDs | Notes / limits |
|---|---|---|
| Explain unknown address and return to Dashboard or Markets | Local; no API needed |  |

## Shared controls (not additional screens)

| Feature | API catalog IDs | Notes / limits |
|---|---|---|
| Global catalog search | API-061 |  |
| Cross-app context chat and conversation turns | API-004 |  |
| Display currency with real FX | API-057 |  |
| Collapse sidebar and navigation | Local; no API needed |  |
| Run configured broker syncs | API-133 | NEW endpoint; replaces default unsupported Zerodha call |
| Recompute portfolio analytics | API-121 | Existing API; fixed wrong refresh-prices wiring |
| Run price, news, briefing and basket jobs | API-060, API-009, API-002, API-078 |  |
| Track saved analysis jobs | API-008 |  |
| Confirm consequential changes and retain failed actions | Local; no API needed | Shared accessible interaction behavior; existing domain APIs perform the requested action. |
| Protect unsaved modal and drawer forms | Local; no API needed | Shared accessible interaction behavior; existing domain APIs perform the requested action. |
| Announce loading, error and recovery states | Local; no API needed | Shared accessible interaction behavior; existing domain APIs perform the requested action. |

See [the complete API list](API_CATALOG.md), [machine-readable API contracts](api-catalog.json), [reviewed screen manifest](screens.json), and [data-source findings](AUDIT_FINDINGS.md).
