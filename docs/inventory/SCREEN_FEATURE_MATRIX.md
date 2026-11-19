# Screens, features and API coverage

As of 2026-11-19. Distinct routed page types, plus first-launch onboarding; query tabs, aliases and parameter instances are not extra screens. Shared controls counted separately.

## Counts

| Measure | Count |
|---|---:|
| screens | 14 |
| screen features | 172 |
| shared features | 8 |
| total features | 180 |
| api backed features | 161 |
| local features not requiring api | 19 |
| missing route connections | 0 |
| registered endpoints | 155 |
| api client methods with requests | 144 |
| production mock ai paths | 0 |
| test only mock ai paths | 1 |
| removed static financial substitutes | 8 |
| new endpoints | 3 |

A feature is a separately named user capability below, not every button, field or asset instance. API-backed includes legitimate deterministic calculations and database CRUD; it does not mean the feature uses AI or that live data is currently available. Local preferences, chart controls, filters and navigation are not missing APIs. Before this work: 152 endpoints; one missing lineage endpoint and two incorrectly substituted Run-menu operations needed dedicated APIs. After: 155 endpoints and no unresolved route reference in this feature manifest. Remaining data/calculation limits are explicitly listed in AUDIT_FINDINGS.md.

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

## Onboarding

Source: [frontend/src/pages/aureon/Onboarding.jsx](../../frontend/src/pages/aureon/Onboarding.jsx).

Views: Portfolio, Providers, Import, Summary.

| Feature | API catalog IDs | Notes / limits |
|---|---|---|
| Create portfolio | API-097 | Persisted portfolio |
| Save portfolio base currency preference | API-097 | Optional stored setup preference; valuation endpoints disclose their actual reporting currency. |
| Save portfolio type preference | API-097 | Investment, retirement or trading; existing records retain unknown metadata. |
| Review provider readiness | API-034 | Readiness is loaded, but onboarding imports currently swallow failures; fixed in this audit. |
| Import broker CSV | API-103 |  |
| Import CAS | API-105 | Readable statements; protected/image files use Settings preview |
| Manual opening transactions | API-123 |  |
| Setup summary | Local; no API needed | Derived from form entries |
| Remember completion | Local; no API needed | Browser localStorage |

## Dashboard

Source: [frontend/src/pages/aureon/Dashboard.jsx](../../frontend/src/pages/aureon/Dashboard.jsx).

Views: Single workspace; filters/anchors do not create extra screens.

| Feature | API catalog IDs | Notes / limits |
|---|---|---|
| Holdings and valuation coverage | API-117, API-024 |  |
| Snapshot metadata | API-118 | Partial valuation is disclosed |
| Portfolio history chart | API-102 | Recorded valuations, not cash-flow-adjusted returns |
| Recorded research decisions | API-133, API-135, API-138 | Recording a decision must not fabricate a trade |
| Asset signals | API-117, API-024 | Technical observations only |
| Allocation drift | API-117, API-027 |  |
| Portfolio health | API-051 | Rule-based analytics, not AI |
| Diversification | API-047 |  |
| Concentration | API-046 |  |
| Cash deployment | API-045 | Rules and stored cash availability |
| Goal progress | API-049 | getGoalProgress existed but was unwired; actual YTD/net savings remain unavailable without verified cash flows |
| Research activity | API-133, API-122 |  |
| Freshness | API-117, API-029, API-007 |  |
| Open imports | Local; no API needed | Navigation |
| Open market research | Local; no API needed | Navigation |
| Open AI chat | API-004 | Shared chat submits only on user action |

## Decisions

Source: [frontend/src/pages/aureon/Decisions.jsx](../../frontend/src/pages/aureon/Decisions.jsx).

Views: Recommendations, Signals, Briefings, Outcomes, AI Usage, Historical Accuracy, History.

| Feature | API catalog IDs | Notes / limits |
|---|---|---|
| List and filter recommendations | API-133 | Filters are local over returned records |
| Generate signals and recommendations | API-139 | Deterministic rule engine, not an AI completion |
| Record decision | API-135 | Fixed 1-unit ledger trade and +/-5% prediction removed in this audit |
| Dismiss or restore | API-136, API-138 |  |
| Calibration | API-044 | Only recorded realized outcomes |
| Explain with AI | API-005 |  |
| Decision lineage | API-137 |  |
| Stage and snooze decisions | Local; no API needed | Browser session state, not persisted decisions |
| View technical signals | API-024, API-117 | Only observed signal kinds are offered |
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
| Asset Explorer and pagination | API-078 | Country, exchange/market, category and search filters |
| Asset selection | Local; no API needed | Deep link with full symbol identity |
| Market context | API-055 | Stored observation coverage |
| Crypto context | API-056 | Provider availability varies |
| Market coverage and workers | API-064 |  |
| Refresh market | API-060 |  |
| Country-scoped AI basket generation | API-077 | getJobLogs tracks enrichment; configured AI |
| Saved thematic baskets | API-067 |  |
| Enrichment job status | API-031 |  |

## Market Terminal

Source: [frontend/src/pages/aureon/Terminal.jsx](../../frontend/src/pages/aureon/Terminal.jsx).

Views: Single workspace; filters/anchors do not create extra screens.

| Feature | API catalog IDs | Notes / limits |
|---|---|---|
| Full catalog search | API-061, API-078 |  |
| Indices selector | API-058 |  |
| Quote and provenance | API-020 |  |
| Line, bar and candle chart | API-018 | Only observed OHLC data |
| Chart range and chart type | Local; no API needed | Presentation state |
| Calculated technical indicators | API-023 | Native deterministic algorithms, not AI substitutes |
| Rule signal read and generate | API-143, API-144 |  |
| Asset metadata and fundamentals | API-019 |  |
| Asset refresh | API-021 |  |
| Asset news read and refresh | API-088, API-089 |  |
| Related themes and correlation | API-068 |  |
| Saved AI analysis and run status | API-011, API-012, API-008 | GET never triggers generation |
| Watchlist membership | API-147, API-151, API-152, API-148 |  |
| Contextual chat | API-004 |  |

## Watchlists

Source: [frontend/src/pages/aureon/Watchlist.jsx](../../frontend/src/pages/aureon/Watchlist.jsx).

Views: Single workspace; filters/anchors do not create extra screens.

| Feature | API catalog IDs | Notes / limits |
|---|---|---|
| Lists and saved asset data | API-147 |  |
| Create and rename | API-148, API-150 |  |
| Delete list | API-149 | Explicit destructive action |
| Add and remove symbols | API-151, API-152 |  |
| Symbol search | API-016 |  |
| Prices and Research views | Local; no API needed | Local view selection over API records |
| Duplicate list | API-148, API-151 |  |
| Default list and ordering | Local; no API needed | Browser localStorage preferences |
| Price alert create and clear | API-154, API-153 |  |
| Re-evaluate armed alerts | API-155 | NEW endpoint; previously refreshed market prices instead |
| Open asset research | Local; no API needed | Deep link navigation |

## Portfolio

Source: [frontend/src/pages/aureon/Portfolio.jsx](../../frontend/src/pages/aureon/Portfolio.jsx).

Views: Holdings, Performance, Allocation, Activity, Import.

| Feature | API catalog IDs | Notes / limits |
|---|---|---|
| Holdings and source valuations | API-117, API-024 |  |
| Portfolio totals | API-118 |  |
| Record valuation snapshot | API-119 |  |
| Performance History | API-102 | Valuation change; not a complete investment return |
| Allocation and targets | API-117, API-027 |  |
| Health and diversification trends | API-052, API-048 | Coverage-dependent historical reconstruction |
| Concentration | API-046 |  |
| Recent activity | API-122 |  |
| Manual asset and valuation | API-115, API-116 |  |
| Record trade | API-123 |  |
| Import securities and CAS | API-103, API-105 |  |
| Retirement import previews | API-114, API-108 |  |
| Source freshness | API-117, API-029 |  |

## Held assets by class

Source: [frontend/src/pages/aureon/AssetsIndex.jsx](../../frontend/src/pages/aureon/AssetsIndex.jsx).

Views: Single workspace; filters/anchors do not create extra screens.

| Feature | API catalog IDs | Notes / limits |
|---|---|---|
| Grouped holdings | API-117, API-024 |  |
| Class totals and allocation | API-117 |  |
| Allocation targets | API-027 |  |
| Recommendation badges | API-133 |  |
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
| Rule signal and evaluation | API-143, API-144 |  |
| Refresh missing observations | API-021 |  |
| AI analysis saved and generated | API-011, API-012, API-008 |  |
| AI feedback | API-001 |  |
| News and refresh | API-088, API-089 |  |
| Related baskets | API-068 |  |
| Record or dismiss recommendation | API-135, API-136 |  |
| Contextual AI chat | API-004 |  |
| Research section navigation | Local; no API needed | Local anchors |

## Basket detail

Source: [frontend/src/pages/aureon/ThemeDetail.jsx](../../frontend/src/pages/aureon/ThemeDetail.jsx).

Views: Overview, Holdings, Signals, Recommendations, Related, Fundamentals, Technical, AI, Performance.

| Feature | API catalog IDs | Notes / limits |
|---|---|---|
| Overview and saved AI rationale | API-070 |  |
| Constituents and weights | API-070 |  |
| Signals | API-076 |  |
| Recommendations | API-074 |  |
| Related baskets | API-070 | Shared constituents, not economic similarity |
| Aggregated fundamentals | API-070 | Available constituent observations only |
| Aggregated technicals | API-076 |  |
| Performance index | API-073 | Renormalized local-currency index; excludes FX, dividends and fees |
| Enrichment refresh and status | API-075, API-031 |  |
| Fork basket | API-072 |  |
| Edit basket | API-071 |  |
| Delete custom basket | API-069 |  |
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
| Fork into editable basket | API-072 |  |
| Open constituent | Local; no API needed | Navigation |

## Transactions

Source: [frontend/src/pages/aureon/Transactions.jsx](../../frontend/src/pages/aureon/Transactions.jsx).

Views: Confirmed, Data gaps, Import history.

| Feature | API catalog IDs | Notes / limits |
|---|---|---|
| Ledger list and totals | API-122 |  |
| Search, date and column filters | Local; no API needed | Client-side current ledger |
| Create trade or income | API-123 |  |
| Edit and delete manual record | API-126, API-124 | Source records are read-only |
| Manual retirement or other asset | API-115, API-116 |  |
| Asset lookup | API-016 |  |
| Provider source coverage | API-132, API-127 |  |
| Source-specific resync | API-130 |  |
| Used statement coverage | API-111 |  |
| Import history and detail | API-111, API-113 |  |
| Upload navigation | Local; no API needed | Settings imports |

## Settings

Source: [frontend/src/pages/aureon/Settings.jsx](../../frontend/src/pages/aureon/Settings.jsx).

Views: Profile, Import Data, Management, Allocation, Retirement rates, Connections, Automation, History, Export, Restore, Monitoring, Data Reset.

| Feature | API catalog IDs | Notes / limits |
|---|---|---|
| Profile and financial objectives | API-145, API-146 | Saved objectives are user assumptions |
| Create and rename portfolios | API-097, API-100 |  |
| Choose active portfolio | Local; no API needed | Browser localStorage selection |
| Archive and restore portfolio | API-101, API-128 |  |
| Permanent archived-portfolio delete | API-098 |  |
| Allocation targets | API-027, API-028 |  |
| EPF annual rates | API-034, API-035 | Configured rates, not invented live rates |
| Provider configuration | API-034, API-035 |  |
| Credential save and removal | API-037, API-038 | Encrypted storage |
| Connector health check | API-036 |  |
| Zerodha login URL | API-040 | Adapter live-sync limits remain disclosed |
| AI provider readiness | API-010 |  |
| Groww and Binance sync | API-130, API-132 |  |
| Binance Spot backfill | API-120, API-121 | Discovered-pair history; not proven lifetime completeness |
| Automation schedules | API-029, API-030, API-032 |  |
| Job logs and filters | API-033, API-031 |  |
| CSV and readable CAS import | API-103, API-105 |  |
| Local CAS OCR and Claude parsing | API-107, API-106 | Explicit preview; sends authorized pages only when requested |
| NPS and EPF preview and commit | API-114, API-108 |  |
| Saved statement reviews | API-104, API-112, API-111 |  |
| Export backup | API-095 |  |
| Restore preview and commit | API-129 |  |
| Dependencies and provider monitoring | API-080, API-085 |  |
| Ingestion and integrity monitoring | API-081, API-086, API-084 |  |
| Reset preview, backup receipt and confirmed reset | API-141, API-095, API-140 |  |

## Notifications

Source: [frontend/src/pages/aureon/Notifications.jsx](../../frontend/src/pages/aureon/Notifications.jsx).

Views: Single workspace; filters/anchors do not create extra screens.

| Feature | API catalog IDs | Notes / limits |
|---|---|---|
| Notification inbox | API-091 |  |
| Mark one read | API-093 |  |
| Mark all read | API-094 |  |
| Read/unread filtering | Local; no API needed | Client-side display filter |

## Shared controls (not additional screens)

| Feature | API catalog IDs | Notes / limits |
|---|---|---|
| Global catalog search | API-061 |  |
| Cross-app context chat and conversation turns | API-004 |  |
| Display currency with real FX | API-057 |  |
| Collapse sidebar and navigation | Local; no API needed |  |
| Run configured broker syncs | API-131 | NEW endpoint; replaces default unsupported Zerodha call |
| Recompute portfolio analytics | API-119 | Existing API; fixed wrong refresh-prices wiring |
| Run price, news, briefing and basket jobs | API-060, API-009, API-002, API-077 |  |
| Track saved analysis jobs | API-008 |  |

See [the complete API list](API_CATALOG.md), [machine-readable API contracts](api-catalog.json), [reviewed screen manifest](screens.json), and [data-source findings](AUDIT_FINDINGS.md).
