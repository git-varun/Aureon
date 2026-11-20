# API catalog

Generated from registered route declarations and Postman contracts by `bun backend/postman/generateScreenInventory.ts`. 157 unique HTTP method + path endpoints. Base URL: `http://127.0.0.1:8010`. Local single-user API; route registration and coverage do not prove a provider has credentials, quota or data. Writes are cataloged, not automatically executed. Query/body examples are request templates, not financial records.

## ai

| ID | Method | Path | Purpose | Query / body template | Source |
|---|---|---|---|---|---|
| API-001 | POST | `/api/v1/ai/feedback` | Submit AI feedback | {"query":{},"body":{"generation_id":"{{aiGenerationId}}","rating":1,"comment":"Helpful"}} | [handler](../../backend/src/routes/ai/ai.ts) |
| API-002 | POST | `/api/v1/ai/global` | Generate global briefing | {"query":{},"body":null} | [handler](../../backend/src/routes/ai/ai.ts) |
| API-003 | POST | `/api/v1/ai/monthly` | Generate monthly briefing | {"query":{},"body":null} | [handler](../../backend/src/routes/ai/ai.ts) |
| API-004 | POST | `/api/v1/ai/qa` | Ask Aureon Q&A | {"query":{},"body":{"context_type":"portfolio","context_id":"{{portfolioId}}","question":"How is my portfolio doing?"}} | [handler](../../backend/src/routes/ai/ai.ts) |
| API-005 | POST | `/api/v1/ai/recommendations/:id/explain` | Explain recommendation | {"query":{},"body":null} | [handler](../../backend/src/routes/ai/ai.ts) |
| API-006 | POST | `/api/v1/ai/weekly` | Generate weekly briefing | {"query":{},"body":null} | [handler](../../backend/src/routes/ai/ai.ts) |
| API-007 | GET | `/api/v1/analytics/ai/briefings` | Get briefing history | {"query":{"limit":"10"},"body":null} | [handler](../../backend/src/routes/ai/ai.ts) |
| API-008 | GET | `/api/v1/analytics/ai/jobs/:id` | Get AI analysis job | {"query":{},"body":null} | [handler](../../backend/src/routes/ai/ai.ts) |
| API-009 | POST | `/api/v1/analytics/ai/news/batch` | Dispatch news batch analysis | {"query":{},"body":null} | [handler](../../backend/src/routes/ai/ai.ts) |
| API-010 | GET | `/api/v1/analytics/ai/provider` | Get active AI provider | {"query":{},"body":null} | [handler](../../backend/src/routes/ai/ai.ts) |
| API-011 | GET | `/api/v1/analytics/ai/single/:symbol` | Get single-asset take | {"query":{},"body":null} | [handler](../../backend/src/routes/ai/ai.ts) |
| API-012 | POST | `/api/v1/analytics/ai/single/:symbol` | Generate single-asset take | {"query":{},"body":null} | [handler](../../backend/src/routes/ai/ai.ts) |
| API-013 | GET | `/api/v1/analytics/ai/usage` | Get AI usage summary | {"query":{},"body":null} | [handler](../../backend/src/routes/ai/ai.ts) |
| API-014 | GET | `/api/v1/analytics/decisions/history` | Decision and AI history | {"query":{},"body":null} | [handler](../../backend/src/routes/ai/ai.ts) |
| API-015 | GET | `/api/v1/analytics/decisions/metrics` | Decision outcome metrics | {"query":{},"body":null} | [handler](../../backend/src/routes/ai/ai.ts) |

## assets

| ID | Method | Path | Purpose | Query / body template | Source |
|---|---|---|---|---|---|
| API-016 | GET | `/api/v1/assets` | Search assets | {"query":{"search":"AAPL"},"body":null} | [handler](../../backend/src/routes/market/assets.ts) |
| API-017 | GET | `/api/v1/assets/:symbol/analyst-signals` | Get analyst signals | {"query":{},"body":null} | [handler](../../backend/src/routes/market/assets.ts) |
| API-018 | GET | `/api/v1/assets/:symbol/chart` | Get asset chart | {"query":{"days":"365"},"body":null} | [handler](../../backend/src/routes/market/assets.ts) |
| API-019 | GET | `/api/v1/assets/:symbol/fundamentals` | Get asset fundamentals | {"query":{},"body":null} | [handler](../../backend/src/routes/market/assets.ts) |
| API-020 | GET | `/api/v1/assets/:symbol/quote` | Get asset quote | {"query":{},"body":null} | [handler](../../backend/src/routes/market/assets.ts) |
| API-021 | POST | `/api/v1/assets/:symbol/refresh` | Refresh asset data | {"query":{},"body":null} | [handler](../../backend/src/routes/market/assets.ts) |
| API-022 | GET | `/api/v1/assets/:symbol/statements/:type` | Get asset financial statement | {"query":{},"body":null} | [handler](../../backend/src/routes/market/assets.ts) |
| API-023 | GET | `/api/v1/assets/:symbol/technicals` | Get asset technicals | {"query":{},"body":null} | [handler](../../backend/src/routes/market/assets.ts) |
| API-024 | GET | `/api/v1/assets/batch` | Get assets batch | {"query":{"symbols":"{{symbol}}"},"body":null} | [handler](../../backend/src/routes/market/assets.ts) |
| API-025 | GET | `/api/v1/aureon/assets/:ticker` | Get Aureon asset | {"query":{"portfolio_id":"{{portfolioId}}"},"body":null} | [handler](../../backend/src/routes/market/assets.ts) |
| API-145 | GET | `/api/v1/signals/:symbol` | Get signal | {"query":{},"body":null} | [handler](../../backend/src/routes/market/assets.ts) |
| API-146 | POST | `/api/v1/signals/generate/:symbol` | Generate signal (not implemented) | {"query":{},"body":null} | [handler](../../backend/src/routes/market/assets.ts) |

## recommendations

| ID | Method | Path | Purpose | Query / body template | Source |
|---|---|---|---|---|---|
| API-026 | POST | `/api/v1/aureon/recommendations/seed` | Generate recommendations (legacy alias) | {"query":{},"body":null} | [handler](../../backend/src/routes/ai/recommendations.ts) |
| API-135 | GET | `/api/v1/recommendation/recommendations` | List recommendations | {"query":{"status":"active"},"body":null} | [handler](../../backend/src/routes/ai/recommendations.ts) |
| API-136 | GET | `/api/v1/recommendation/recommendations/:id` | Get recommendation | {"query":{},"body":null} | [handler](../../backend/src/routes/ai/recommendations.ts) |
| API-137 | POST | `/api/v1/recommendation/recommendations/:id/apply` | Apply recommendation | {"query":{"portfolio_id":"{{portfolioId}}"},"body":null} | [handler](../../backend/src/routes/ai/recommendations.ts) |
| API-138 | POST | `/api/v1/recommendation/recommendations/:id/dismiss` | Dismiss recommendation | {"query":{"reason":"not interested"},"body":null} | [handler](../../backend/src/routes/ai/recommendations.ts) |
| API-139 | GET | `/api/v1/recommendation/recommendations/:id/lineage` | Get saved recommendation lineage | {"query":{},"body":null} | [handler](../../backend/src/routes/ai/recommendations.ts) |
| API-140 | POST | `/api/v1/recommendation/recommendations/:id/undo` | Undo recommendation | {"query":{},"body":null} | [handler](../../backend/src/routes/ai/recommendations.ts) |
| API-141 | POST | `/api/v1/recommendation/recommendations/generate` | Generate recommendations | {"query":{},"body":null} | [handler](../../backend/src/routes/ai/recommendations.ts) |

## providers

| ID | Method | Path | Purpose | Query / body template | Source |
|---|---|---|---|---|---|
| API-027 | GET | `/api/v1/config/allocation_targets` | Get allocation targets | {"query":{},"body":null} | [handler](../../backend/src/routes/settings/providers.ts) |
| API-028 | PUT | `/api/v1/config/allocation_targets/:assetClass` | Upsert allocation target | {"query":{},"body":{"target_pct":0.2}} | [handler](../../backend/src/routes/settings/providers.ts) |
| API-034 | GET | `/api/v1/config/providers` | List providers | {"query":{},"body":null} | [handler](../../backend/src/routes/settings/providers.ts) |
| API-035 | PUT | `/api/v1/config/providers/:name` | Update provider config | {"query":{},"body":{"enabled":true}} | [handler](../../backend/src/routes/settings/providers.ts) |
| API-036 | POST | `/api/v1/config/providers/:name/health-check` | Provider health check | {"query":{},"body":null} | [handler](../../backend/src/routes/settings/providers.ts) |
| API-037 | PUT | `/api/v1/config/providers/:name/keys` | Set provider key | {"query":{},"body":{"key_name":"{{keyName}}","value":"test-value"}} | [handler](../../backend/src/routes/settings/providers.ts) |
| API-038 | DELETE | `/api/v1/config/providers/:name/keys/:keyName` | Remove provider key | {"query":{},"body":null} | [handler](../../backend/src/routes/settings/providers.ts) |
| API-039 | GET | `/api/v1/config/providers/zerodha/oauth/callback` | Zerodha OAuth callback | {"query":{},"body":null} | [handler](../../backend/src/routes/settings/providers.ts) |
| API-040 | GET | `/api/v1/config/providers/zerodha/oauth/login-url` | Zerodha OAuth login URL | {"query":{},"body":null} | [handler](../../backend/src/routes/settings/providers.ts) |

## jobs

| ID | Method | Path | Purpose | Query / body template | Source |
|---|---|---|---|---|---|
| API-029 | GET | `/api/v1/config/jobs` | List jobs | {"query":{},"body":null} | [handler](../../backend/src/routes/settings/jobs.ts) |
| API-030 | PUT | `/api/v1/config/jobs/:name` | Update job config | {"query":{},"body":{"enabled":true}} | [handler](../../backend/src/routes/settings/jobs.ts) |
| API-031 | GET | `/api/v1/config/jobs/:name/logs` | Get job logs | {"query":{"limit":"50","offset":"0"},"body":null} | [handler](../../backend/src/routes/settings/jobs.ts) |
| API-032 | POST | `/api/v1/config/jobs/:name/run` | Trigger job run | {"query":{},"body":null} | [handler](../../backend/src/routes/settings/jobs.ts) |
| API-033 | GET | `/api/v1/config/jobs/logs` | Get all job logs | {"query":{"limit":"50","offset":"0"},"body":null} | [handler](../../backend/src/routes/settings/jobs.ts) |

## evaluation

| ID | Method | Path | Purpose | Query / body template | Source |
|---|---|---|---|---|---|
| API-041 | GET | `/api/v1/evaluation/assets/:assetId/scores` | Get asset scores | {"query":{"model_version":"v1.0.0"},"body":null} | [handler](../../backend/src/routes/evaluation/evaluation.ts) |

## systemHealth

| ID | Method | Path | Purpose | Query / body template | Source |
|---|---|---|---|---|---|
| API-042 | GET | `/api/v1/health` | Get health | {"query":{},"body":null} | [handler](../../backend/src/routes/monitoring/health.ts) |
| API-043 | GET | `/api/v1/health/score` | Get health score | {"query":{},"body":null} | [handler](../../backend/src/routes/monitoring/health.ts) |

## intelligence

| ID | Method | Path | Purpose | Query / body template | Source |
|---|---|---|---|---|---|
| API-044 | GET | `/api/v1/intelligence/calibration` | Get confidence calibration | {"query":{},"body":null} | [handler](../../backend/src/routes/ai/intelligence.ts) |
| API-045 | GET | `/api/v1/intelligence/cash-opportunities` | Get cash deployment opportunities | {"query":{"portfolio_id":"{{portfolioId}}"},"body":null} | [handler](../../backend/src/routes/ai/intelligence.ts) |
| API-046 | GET | `/api/v1/intelligence/concentration` | Get concentration analysis | {"query":{"portfolio_id":"{{portfolioId}}"},"body":null} | [handler](../../backend/src/routes/ai/intelligence.ts) |
| API-047 | GET | `/api/v1/intelligence/diversification` | Get diversification score | {"query":{"portfolio_id":"{{portfolioId}}"},"body":null} | [handler](../../backend/src/routes/ai/intelligence.ts) |
| API-048 | GET | `/api/v1/intelligence/diversification/trend` | Get diversification trend | {"query":{"portfolio_id":"{{portfolioId}}","days":"30"},"body":null} | [handler](../../backend/src/routes/ai/intelligence.ts) |
| API-049 | GET | `/api/v1/intelligence/goals` | Get goal progress metrics | {"query":{"portfolio_id":"{{portfolioId}}"},"body":null} | [handler](../../backend/src/routes/ai/intelligence.ts) |
| API-050 | GET | `/api/v1/intelligence/outcomes` | Get recommendation outcomes | {"query":{},"body":null} | [handler](../../backend/src/routes/ai/intelligence.ts) |
| API-051 | GET | `/api/v1/intelligence/portfolio-health` | Get investor health score | {"query":{"portfolio_id":"{{portfolioId}}"},"body":null} | [handler](../../backend/src/routes/ai/intelligence.ts) |
| API-052 | GET | `/api/v1/intelligence/portfolio-health/trend` | Get portfolio health trend | {"query":{"portfolio_id":"{{portfolioId}}","days":"30"},"body":null} | [handler](../../backend/src/routes/ai/intelligence.ts) |

## market

| ID | Method | Path | Purpose | Query / body template | Source |
|---|---|---|---|---|---|
| API-053 | GET | `/api/v1/market/assets/:assetId/features` | Get asset features | {"query":{},"body":null} | [handler](../../backend/src/routes/market/market.ts) |
| API-054 | GET | `/api/v1/market/assets/:assetId/snapshot` | Get asset snapshot | {"query":{},"body":null} | [handler](../../backend/src/routes/market/market.ts) |
| API-055 | GET | `/api/v1/market/context` | Stored market coverage context | {"query":{},"body":null} | [handler](../../backend/src/routes/market/market.ts) |
| API-056 | GET | `/api/v1/market/crypto-context` | Get crypto context | {"query":{},"body":null} | [handler](../../backend/src/routes/market/market.ts) |
| API-057 | GET | `/api/v1/market/fx-rates` | Get FX rates | {"query":{},"body":null} | [handler](../../backend/src/routes/market/market.ts) |
| API-058 | GET | `/api/v1/market/indices` | Get indices | {"query":{},"body":null} | [handler](../../backend/src/routes/market/market.ts) |
| API-059 | GET | `/api/v1/market/movers` | Get movers | {"query":{},"body":null} | [handler](../../backend/src/routes/market/market.ts) |
| API-060 | POST | `/api/v1/market/refresh` | Refresh market data | {"query":{},"body":null} | [handler](../../backend/src/routes/market/market.ts) |
| API-061 | GET | `/api/v1/market/search` | Search market | {"query":{"q":"AAPL"},"body":null} | [handler](../../backend/src/routes/market/market.ts) |
| API-064 | GET | `/api/v1/market/status` | Market and AI service queue status | {"query":{},"body":null} | [handler](../../backend/src/routes/market/market.ts) |
| API-065 | POST | `/api/v1/market/symbols/:symbol/backfill` | Backfill symbol | {"query":{},"body":null} | [handler](../../backend/src/routes/market/market.ts) |
| API-066 | GET | `/api/v1/market/symbols/:symbol/backfill/:taskId` | Get price history job status | {"query":{},"body":null} | [handler](../../backend/src/routes/market/market.ts) |
| API-075 | GET | `/api/v1/market/themes/:themeId/recommendations` | Basket constituent recommendations | {"query":{},"body":null} | [handler](../../backend/src/routes/market/themes.ts) |
| API-076 | POST | `/api/v1/market/themes/:themeId/refresh` | Refresh basket observations | {"query":{},"body":null} | [handler](../../backend/src/routes/market/themes.ts) |
| API-078 | POST | `/api/v1/market/themes/generate` | Generate AI thematic baskets | {"query":{},"body":null} | [handler](../../backend/src/routes/market/themes.ts) |
| API-079 | GET | `/api/v1/market/universe` | Get universe | {"query":{},"body":null} | [handler](../../backend/src/routes/market/market.ts) |

## sectors

| ID | Method | Path | Purpose | Query / body template | Source |
|---|---|---|---|---|---|
| API-062 | GET | `/api/v1/market/sectors` | List sectors | {"query":{},"body":null} | [handler](../../backend/src/routes/market/sectors.ts) |
| API-063 | GET | `/api/v1/market/sectors/:name` | Get sector detail | {"query":{},"body":null} | [handler](../../backend/src/routes/market/sectors.ts) |

## themes

| ID | Method | Path | Purpose | Query / body template | Source |
|---|---|---|---|---|---|
| API-067 | GET | `/api/v1/market/themes` | List themes | {"query":{},"body":null} | [handler](../../backend/src/routes/market/themes.ts) |
| API-068 | POST | `/api/v1/market/themes` | Save reviewed research basket | {"query":{},"body":{"name":"Research basket","weights":{"AAPL":1}}} | [handler](../../backend/src/routes/market/themes.ts) |
| API-069 | GET | `/api/v1/market/themes-for/:symbol` | Get themes for symbol | {"query":{},"body":null} | [handler](../../backend/src/routes/market/themes.ts) |
| API-070 | DELETE | `/api/v1/market/themes/:themeId` | Delete theme | {"query":{},"body":null} | [handler](../../backend/src/routes/market/themes.ts) |
| API-071 | GET | `/api/v1/market/themes/:themeId` | Get theme detail | {"query":{},"body":null} | [handler](../../backend/src/routes/market/themes.ts) |
| API-072 | PUT | `/api/v1/market/themes/:themeId` | Update theme | {"query":{},"body":{"name":"Renamed Theme","weights":{"AAPL":0.5,"MSFT":0.5}}} | [handler](../../backend/src/routes/market/themes.ts) |
| API-073 | POST | `/api/v1/market/themes/:themeId/fork` | Fork theme | {"query":{},"body":{"name":"Forked Theme"}} | [handler](../../backend/src/routes/market/themes.ts) |
| API-074 | GET | `/api/v1/market/themes/:themeId/nav` | Get theme NAV | {"query":{"days":"365"},"body":null} | [handler](../../backend/src/routes/market/themes.ts) |
| API-077 | GET | `/api/v1/market/themes/:themeId/signals` | Get theme signals | {"query":{},"body":null} | [handler](../../backend/src/routes/market/themes.ts) |

## monitoring

| ID | Method | Path | Purpose | Query / body template | Source |
|---|---|---|---|---|---|
| API-080 | GET | `/api/v1/monitoring/api-activity` | Get recent API activity | {"query":{},"body":null} | [handler](../../backend/src/routes/monitoring/monitoring.ts) |
| API-081 | GET | `/api/v1/monitoring/assets/:assetId/health` | Get asset health | {"query":{},"body":null} | [handler](../../backend/src/routes/monitoring/monitoring.ts) |
| API-082 | GET | `/api/v1/monitoring/dependencies` | Get dependencies status | {"query":{},"body":null} | [handler](../../backend/src/routes/monitoring/monitoring.ts) |
| API-083 | GET | `/api/v1/monitoring/failed-ingestions` | Get failed ingestions | {"query":{"limit":"50","offset":"0"},"body":null} | [handler](../../backend/src/routes/monitoring/monitoring.ts) |
| API-084 | GET | `/api/v1/monitoring/health/aggregate` | Get aggregate health | {"query":{},"body":null} | [handler](../../backend/src/routes/monitoring/monitoring.ts) |
| API-085 | GET | `/api/v1/monitoring/observability` | Get observability data | {"query":{},"body":null} | [handler](../../backend/src/routes/monitoring/monitoring.ts) |
| API-086 | GET | `/api/v1/monitoring/positions/quote-integrity` | Check position quote integrity | {"query":{},"body":null} | [handler](../../backend/src/routes/monitoring/monitoring.ts) |
| API-087 | GET | `/api/v1/monitoring/providers` | Get provider health | {"query":{},"body":null} | [handler](../../backend/src/routes/monitoring/monitoring.ts) |
| API-088 | GET | `/api/v1/monitoring/transactions/integrity` | Check transaction integrity | {"query":{},"body":null} | [handler](../../backend/src/routes/monitoring/monitoring.ts) |

## news

| ID | Method | Path | Purpose | Query / body template | Source |
|---|---|---|---|---|---|
| API-089 | GET | `/api/v1/news` | Get recent news | {"query":{},"body":null} | [handler](../../backend/src/routes/news/news.ts) |
| API-090 | GET | `/api/v1/news/:symbol` | Get news for symbol | {"query":{},"body":null} | [handler](../../backend/src/routes/news/news.ts) |
| API-091 | POST | `/api/v1/news/:symbol/refresh` | Refresh provider news for symbol | {"query":{},"body":null} | [handler](../../backend/src/routes/news/news.ts) |
| API-092 | GET | `/api/v1/news/health` | Get news module health | {"query":{},"body":null} | [handler](../../backend/src/routes/news/news.ts) |

## notifications

| ID | Method | Path | Purpose | Query / body template | Source |
|---|---|---|---|---|---|
| API-093 | GET | `/api/v1/notifications` | List notifications | {"query":{},"body":null} | [handler](../../backend/src/routes/notifications/notifications.ts) |
| API-094 | POST | `/api/v1/notifications` | Create notification | {"query":{},"body":{"title":"Test","message":"Test notification","type":"info"}} | [handler](../../backend/src/routes/notifications/notifications.ts) |
| API-095 | PUT | `/api/v1/notifications/:id/read` | Mark notification read | {"query":{},"body":null} | [handler](../../backend/src/routes/notifications/notifications.ts) |
| API-096 | PUT | `/api/v1/notifications/mark-all-read` | Mark all notifications read | {"query":{},"body":["{{notificationId}}"]} | [handler](../../backend/src/routes/notifications/notifications.ts) |

## backup

| ID | Method | Path | Purpose | Query / body template | Source |
|---|---|---|---|---|---|
| API-097 | GET | `/api/v1/portfolio/backup` | Export backup | {"query":{},"body":null} | [handler](../../backend/src/routes/portfolio/backup.ts) |
| API-131 | POST | `/api/v1/portfolio/restore` | Restore backup | {"query":{},"body":null} | [handler](../../backend/src/routes/portfolio/backup.ts) |

## portfolios

| ID | Method | Path | Purpose | Query / body template | Source |
|---|---|---|---|---|---|
| API-098 | GET | `/api/v1/portfolio/portfolios` | List portfolios | {"query":{"include_archived":"false"},"body":null} | [handler](../../backend/src/routes/portfolio/portfolios.ts) |
| API-099 | POST | `/api/v1/portfolio/portfolios` | Create portfolio | {"query":{},"body":{"name":"{{$randomWord}} Test Portfolio","base_currency":"INR","portfolio_type":"investment"}} | [handler](../../backend/src/routes/portfolio/portfolios.ts) |
| API-100 | DELETE | `/api/v1/portfolio/portfolios/:id` | Delete portfolio | {"query":{},"body":null} | [handler](../../backend/src/routes/portfolio/portfolios.ts) |
| API-101 | GET | `/api/v1/portfolio/portfolios/:id` | Get portfolio | {"query":{},"body":null} | [handler](../../backend/src/routes/portfolio/portfolios.ts) |
| API-102 | PUT | `/api/v1/portfolio/portfolios/:id` | Rename portfolio | {"query":{},"body":{"name":"Renamed Test Portfolio"}} | [handler](../../backend/src/routes/portfolio/portfolios.ts) |
| API-103 | POST | `/api/v1/portfolio/portfolios/:id/archive` | Archive portfolio | {"query":{},"body":null} | [handler](../../backend/src/routes/portfolio/portfolios.ts) |
| API-130 | POST | `/api/v1/portfolio/portfolios/:id/unarchive` | Unarchive portfolio | {"query":{},"body":null} | [handler](../../backend/src/routes/portfolio/portfolios.ts) |

## positions

| ID | Method | Path | Purpose | Query / body template | Source |
|---|---|---|---|---|---|
| API-104 | GET | `/api/v1/portfolio/portfolios/:id/history` | Get portfolio history | {"query":{"days":"90"},"body":null} | [handler](../../backend/src/routes/portfolio/positions.ts) |
| API-119 | GET | `/api/v1/portfolio/portfolios/:id/positions` | List positions | {"query":{},"body":null} | [handler](../../backend/src/routes/portfolio/positions.ts) |
| API-120 | GET | `/api/v1/portfolio/portfolios/:id/snapshot` | Get snapshot | {"query":{},"body":null} | [handler](../../backend/src/routes/portfolio/positions.ts) |
| API-121 | POST | `/api/v1/portfolio/portfolios/:id/snapshot` | Regenerate snapshot | {"query":{},"body":null} | [handler](../../backend/src/routes/portfolio/positions.ts) |

## imports

| ID | Method | Path | Purpose | Query / body template | Source |
|---|---|---|---|---|---|
| API-105 | POST | `/api/v1/portfolio/portfolios/:id/import` | Import transactions file | {"query":{},"body":null} | [handler](../../backend/src/routes/portfolio/imports.ts) |
| API-106 | GET | `/api/v1/portfolio/portfolios/:id/import/ai-review/:runId` | Get saved CAS extraction | {"query":{},"body":null} | [handler](../../backend/src/routes/portfolio/imports.ts) |
| API-107 | POST | `/api/v1/portfolio/portfolios/:id/import/cdsl` | Import CDSL CAS | {"query":{},"body":null} | [handler](../../backend/src/routes/portfolio/imports.ts) |
| API-108 | POST | `/api/v1/portfolio/portfolios/:id/import/cdsl/ai-commit` | Commit reviewed CAS history | {"query":{},"body":null} | [handler](../../backend/src/routes/portfolio/imports.ts) |
| API-109 | POST | `/api/v1/portfolio/portfolios/:id/import/cdsl/ocr-preview` | Preview CAS extraction | {"query":{},"body":null} | [handler](../../backend/src/routes/portfolio/imports.ts) |
| API-110 | POST | `/api/v1/portfolio/portfolios/:id/import/epf` | Import EPF statement | {"query":{},"body":null} | [handler](../../backend/src/routes/portfolio/imports.ts) |
| API-111 | POST | `/api/v1/portfolio/portfolios/:id/import/groww/holdings` | Import Groww holdings | {"query":{},"body":null} | [handler](../../backend/src/routes/portfolio/imports.ts) |
| API-112 | POST | `/api/v1/portfolio/portfolios/:id/import/groww/mf-holdings` | Import Groww MF holdings | {"query":{},"body":null} | [handler](../../backend/src/routes/portfolio/imports.ts) |
| API-113 | GET | `/api/v1/portfolio/portfolios/:id/import/history` | Get import history | {"query":{},"body":null} | [handler](../../backend/src/routes/portfolio/imports.ts) |
| API-114 | GET | `/api/v1/portfolio/portfolios/:id/import/history/:runId/review` | Get source statement review | {"query":{},"body":null} | [handler](../../backend/src/routes/portfolio/imports.ts) |
| API-115 | GET | `/api/v1/portfolio/portfolios/:id/import/history/:runId/transactions` | Get import run transactions | {"query":{},"body":null} | [handler](../../backend/src/routes/portfolio/imports.ts) |
| API-116 | POST | `/api/v1/portfolio/portfolios/:id/import/nps` | Import NPS statement | {"query":{},"body":null} | [handler](../../backend/src/routes/portfolio/imports.ts) |
| API-117 | POST | `/api/v1/portfolio/portfolios/:id/manual-assets` | Add manual asset | {"query":{},"body":{"name":"My House","asset_class":"real_estate","quantity":1,"current_value":5000000}} | [handler](../../backend/src/routes/portfolio/imports.ts) |
| API-118 | PUT | `/api/v1/portfolio/portfolios/:id/manual-assets/:symbol/valuation` | Update manual asset valuation | {"query":{},"body":{"new_value":5100000}} | [handler](../../backend/src/routes/portfolio/imports.ts) |

## sync

| ID | Method | Path | Purpose | Query / body template | Source |
|---|---|---|---|---|---|
| API-122 | POST | `/api/v1/portfolio/portfolios/:id/sync/binance/backfill` | Backfill Binance spot history | {"query":{},"body":null} | [handler](../../backend/src/routes/portfolio/sync.ts) |
| API-123 | GET | `/api/v1/portfolio/portfolios/:id/sync/binance/backfill/status` | Get Binance backfill status | {"query":{},"body":null} | [handler](../../backend/src/routes/portfolio/sync.ts) |
| API-132 | POST | `/api/v1/portfolio/sync` | Trigger broker sync | {"query":{},"body":{"broker":"zerodha"}} | [handler](../../backend/src/routes/portfolio/sync.ts) |
| API-133 | POST | `/api/v1/portfolio/sync/configured` | Queue enabled configured broker syncs | {"query":{},"body":null} | [handler](../../backend/src/routes/portfolio/sync.ts) |
| API-134 | GET | `/api/v1/portfolio/sync/status` | Get sync status | {"query":{},"body":null} | [handler](../../backend/src/routes/portfolio/sync.ts) |

## transactions

| ID | Method | Path | Purpose | Query / body template | Source |
|---|---|---|---|---|---|
| API-124 | GET | `/api/v1/portfolio/portfolios/:id/transactions` | List transactions | {"query":{},"body":null} | [handler](../../backend/src/routes/portfolio/transactions.ts) |
| API-125 | POST | `/api/v1/portfolio/portfolios/:id/transactions` | Create transaction | {"query":{},"body":{"symbol":"AAPL","transaction_type":"BUY","quantity":10,"price":150.5,"transaction_date":"2026-01-01T00:00:00Z","fees":0,"taxes":0}} | [handler](../../backend/src/routes/portfolio/transactions.ts) |
| API-126 | DELETE | `/api/v1/portfolio/portfolios/:id/transactions/:txnId` | Delete transaction | {"query":{},"body":null} | [handler](../../backend/src/routes/portfolio/transactions.ts) |
| API-127 | GET | `/api/v1/portfolio/portfolios/:id/transactions/:txnId` | Get transaction | {"query":{},"body":null} | [handler](../../backend/src/routes/portfolio/transactions.ts) |
| API-128 | PUT | `/api/v1/portfolio/portfolios/:id/transactions/:txnId` | Update transaction | {"query":{},"body":{"quantity":12,"price":155}} | [handler](../../backend/src/routes/portfolio/transactions.ts) |
| API-129 | GET | `/api/v1/portfolio/portfolios/:id/transactions/broker-coverage` | Get broker transaction coverage | {"query":{},"body":null} | [handler](../../backend/src/routes/portfolio/transactions.ts) |

## reset

| ID | Method | Path | Purpose | Query / body template | Source |
|---|---|---|---|---|---|
| API-142 | POST | `/api/v1/reset` | Run data reset | {"query":{},"body":{"scopes":["notifications"],"backup_receipt":"{{backupReceipt}}"}} | [handler](../../backend/src/routes/settings/reset.ts) |
| API-143 | GET | `/api/v1/reset/preview` | Preview data reset | {"query":{"scopes":"notifications"},"body":null} | [handler](../../backend/src/routes/settings/reset.ts) |
| API-144 | GET | `/api/v1/reset/scopes` | List reset scopes | {"query":{},"body":null} | [handler](../../backend/src/routes/settings/reset.ts) |

## users

| ID | Method | Path | Purpose | Query / body template | Source |
|---|---|---|---|---|---|
| API-147 | GET | `/api/v1/users/me` | Get current user profile | {"query":{},"body":null} | [handler](../../backend/src/routes/users/users.ts) |
| API-148 | PUT | `/api/v1/users/me` | Update current user profile | {"query":{},"body":{"first_name":"Test","risk_profile":"moderate"}} | [handler](../../backend/src/routes/users/users.ts) |

## watchlist

| ID | Method | Path | Purpose | Query / body template | Source |
|---|---|---|---|---|---|
| API-149 | GET | `/api/v1/watchlist` | List watchlists | {"query":{},"body":null} | [handler](../../backend/src/routes/watchlist/watchlist.ts) |
| API-150 | POST | `/api/v1/watchlist` | Create watchlist | {"query":{},"body":{"name":"{{$randomWord}} Test Watchlist"}} | [handler](../../backend/src/routes/watchlist/watchlist.ts) |
| API-151 | DELETE | `/api/v1/watchlist/:id` | Delete watchlist | {"query":{},"body":null} | [handler](../../backend/src/routes/watchlist/watchlist.ts) |
| API-152 | PUT | `/api/v1/watchlist/:id` | Rename watchlist | {"query":{},"body":{"name":"Renamed Watchlist"}} | [handler](../../backend/src/routes/watchlist/watchlist.ts) |
| API-153 | POST | `/api/v1/watchlist/:id/symbols` | Add symbol to watchlist | {"query":{},"body":{"symbol":"AAPL"}} | [handler](../../backend/src/routes/watchlist/watchlist.ts) |
| API-154 | DELETE | `/api/v1/watchlist/:id/symbols/:symbol` | Remove symbol from watchlist | {"query":{},"body":null} | [handler](../../backend/src/routes/watchlist/watchlist.ts) |
| API-155 | DELETE | `/api/v1/watchlist/:id/symbols/:symbol/alert` | Clear symbol alert | {"query":{},"body":null} | [handler](../../backend/src/routes/watchlist/watchlist.ts) |
| API-156 | PUT | `/api/v1/watchlist/:id/symbols/:symbol/alert` | Set symbol alert | {"query":{},"body":{"price":200}} | [handler](../../backend/src/routes/watchlist/watchlist.ts) |
| API-157 | POST | `/api/v1/watchlist/evaluate` | Evaluate saved watchlist price alerts | {"query":{},"body":null} | [handler](../../backend/src/routes/watchlist/watchlist.ts) |

