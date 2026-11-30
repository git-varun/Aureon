# Model-by-model schema review

All 45 Prisma models are listed below. [Live metadata comparison](live-schema.json) checked 409 scalar columns for presence, native type, bounded string length and nullability: no differences found. Migration rows were finished and not rolled back. This check does not establish logical correctness of the schema, migration checksum equality, index equivalence, check constraints or completeness of account data.

Key design findings:

- `Transaction.assetId`, `Position.assetId` and recommendations refer to `AssetSnapshot`, while market identity is in `Asset`. No foreign key connects `AssetSnapshot.assetId` to `Asset.id`. F03 fixes reuse of an existing non-derived identity; pre-existing rows need a scoped repair if any are found. Current aggregate check found none, but the active local ledger is empty.
- Decimal columns preserve source precision in PostgreSQL; many service calculations convert to JavaScript numbers. This is unsuitable for claiming audited accounting-grade reconciliation at arbitrary precision.
- Nullable snapshot totals are intentional. F08 preserves null when valuation/cost inputs are absent. The nullable schema itself was already capable of representing this.
- `PriceHistory` indexes `(assetId,timestamp)` but does not enforce a unique asset/day. Deterministic ingestion IDs and read-time daily selection are application safeguards; repeated intraday observations alone are not corruption.
- `Transaction` has no unique portfolio/broker/reference constraint. Retirement and AI imports use scoped advisory locks; ordinary CSV and some broker import deduplication rely on read-before-write checks. Concurrent import idempotency remains O08.
- `theme_weights.theme_id` is a string without an FK to `market_themes.theme_id`. F06 makes API edit/delete atomic; database-wide orphan prevention is still an optional migration requiring legacy-data inspection.
- No persisted settlement date, goal corpus or fully reconciled external cash-flow model exists. Endpoints must not fabricate those capabilities.

| Model | PostgreSQL table | Primary key | Additional uniqueness | Explicit indexes | Relation fields |
|---|---|---|---|---:|---|
| `ai_briefings` | `ai.ai_briefings` | id | — | 1 | — |
| `ai_evaluations` | `ai.ai_evaluations` | id | — | 0 | ai_generations |
| `ai_feedback` | `ai.ai_feedback` | id | — | 0 | ai_generations, user |
| `ai_generations` | `ai.ai_generations` | id | — | 1 | user |
| `allocation_targets` | `config.allocation_targets` | id | asset_class | 1 | — |
| `JobConfig` | `config.job_configs` | id | jobName | 1 | — |
| `JobLog` | `config.job_logs` | id | — | 2 | — |
| `ProviderConfig` | `config.provider_configs` | id | providerName | 1 | — |
| `AssetScore` | `evaluation.asset_scores` | @@id([assetId, modelVersion], map: "pk_asset_scores") | — | 1 | assetSnapshot |
| `feature_snapshots` | `evaluation.feature_snapshots` | id | — | 1 | assetSnapshot |
| `asset_features` | `market.asset_features` | asset_id | — | 0 | assetSnapshot |
| `AssetFundamentals` | `market.asset_fundamentals` | assetId | — | 0 | asset |
| `asset_health` | `market.asset_health` | @@id([asset_id, provider_name], map: "pk_asset_health") | — | 2 | assetSnapshot |
| `AssetSnapshot` | `market.asset_snapshot` | assetId | — | 0 | — |
| `Asset` | `market.assets` | id | symbol | 0 | — |
| `LatestQuote` | `market.latest_quotes` | symbol | assetId | 0 | — |
| `market_themes` | `market.market_themes` | id | theme_id | 1 | user |
| `PriceHistory` | `market.price_history` | id | — | 1 | asset |
| `theme_weights` | `market.theme_weights` | id | — | 2 | — |
| `asset_sentiment_snapshots` | `news.asset_sentiment_snapshots` | id | @@unique([asset_id, snapshot_date], map: "uq_sentiment_asset_date") | 0 | asset |
| `news` | `news.news` | id | url | 1 | — |
| `news_assets` | `news.news_assets` | @@id([news_id, asset_id], map: "pk_news_assets") | — | 1 | asset, news |
| `web_notifications` | `notification.web_notifications` | id | — | 1 | user |
| `binance_backfill_progress` | `portfolio.binance_backfill_progress` | id | @@unique([portfolio_id, symbol], map: "uq_binance_backfill_progress_portfolio_symbol") | 0 | portfolio |
| `fx_rate_history` | `market.fx_rate_history` | id | @@unique([currency, date], map: "uq_fx_rate_history_currency_date") | 0 | — |
| `import_runs` | `portfolio.import_runs` | id | — | 1 | portfolio |
| `Portfolio` | `portfolio.portfolios` | id | — | 0 | — |
| `Position` | `portfolio.positions` | id | @@unique([portfolioId, symbol, wallet], map: "idx_positions_portfolio_symbol") | 0 | assetSnapshot, portfolio |
| `broker_wallet_balances` | `portfolio.broker_wallet_balances` | id | @@unique([portfolio_id, broker, wallet, asset], map: "uq_broker_wallet_balances_portfolio_broker_wallet_asset") | 0 | portfolio |
| `snapshots` | `portfolio.snapshots` | portfolio_id | — | 0 | portfolio |
| `snapshot_history` | `portfolio.snapshot_history` | id | @@unique([portfolio_id, captured_on], map: "uq_snapshot_history_portfolio_captured_on") | 0 | portfolio |
| `Transaction` | `portfolio.transactions` | id | — | 3 | assetSnapshot, importRun, portfolio, recommendation |
| `alembic_version` | `public.alembic_version` | version_num | — | 0 | — |
| `recommendation_explanations` | `recommendation.recommendation_explanations` | recommendation_id | — | 0 | recommendations |
| `recommendation_outcomes` | `recommendation.recommendation_outcomes` | recommendation_id | — | 0 | ledgerTransaction, recommendations |
| `recommendations` | `recommendation.recommendations` | id | — | 2 | assetSnapshot |
| `AuditLog` | `system.audit_logs` | id | — | 1 | user |
| `FailedIngestion` | `system.failed_ingestions` | id | — | 2 | — |
| `ProviderUsage` | `system.provider_usage` | id | — | 1 | provider |
| `Provider` | `system.providers` | id | name | 0 | — |
| `task_runs` | `system.task_runs` | id | — | 3 | — |
| `user_preferences` | `system.user_preferences` | id | user_id | 0 | user |
| `User` | `system.users` | id | email | 1 | — |
| `WatchlistSymbol` | `watchlist.watchlist_symbols` | id | @@unique([watchlistId, symbol], map: "uq_watchlist_symbol") | 0 | watchlist |
| `watchlists` | `watchlist.watchlists` | id | @@unique([user_id, name], map: "uq_watchlist_user_name") | 1 | user |


30 November follow-up: `system.personal_data_epoch` adds a singleton Boolean primary key and nonnegative integer epoch for transactional reset/restore fencing. The applied migration also defines the atomic assertion function. Current read-only metadata check: 46 models, 411 scalar columns, no column-contract differences. This does not certify every index/check/trigger or financial-record completeness.
