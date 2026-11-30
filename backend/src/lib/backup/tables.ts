// Version 4 is a closed wire contract. Only these explicitly listed columns enter
// the backup. Financial decimals, bigint cursors and embedded PostgreSQL JSON
// are text so a JavaScript download/upload cannot round away original values.
export interface Column { name: string; type: string; nullable: boolean; limit?: number }
interface Table { section: string; sqlName: string; columns: Column[]; primary: string; unique: string[][] }
function table(sqlName: string, primary: string, fields: string, unique: string[] = []): Table {
  const columns = fields.split(" ").map(field => {
    const [name, raw] = field.split(":");
    const [,type,limit,optional] = /^([a-z]+)([0-9]*)(\??)$/.exec(raw)!;
    return {name, type, limit: limit ? Number(limit) : undefined, nullable: !!optional};
  });
  return {section:sqlName.split(".")[1],sqlName,columns,primary,unique:unique.map(k=>k.split(","))};
}
export const TABLES = [
  table("system.users", "id", "email:text first_name:text? last_name:text? phone:text? is_active:bool profile_picture:text? id:uuid created_at:utc updated_at:utc", ["email"]),
  table("system.user_preferences", "id", "user_id:uuid risk_profile:text? target_profit_pct:decimal? monthly_saving:decimal? working_area:text? swing_trading_enabled:bool bio:text? id:uuid created_at:utc updated_at:utc", ["user_id"]),
  table("config.allocation_targets", "id", "id:int asset_class:text40 target_pct:int band_low_pct:int? band_high_pct:int? notes:text? created_at:instant updated_at:instant?", ["asset_class"]),
  table("notification.web_notifications", "id", "user_id:uuid? title:text message:text type:text read:bool id:uuid created_at:utc updated_at:utc"),
  table("market.assets", "id", "id:uuid symbol:text name:text asset_class:text metadata:json? classification:json? created_at:utc updated_at:utc tier:int? last_news_fetch_at:utc? is_tracked:bool", ["symbol"]),
  table("market.asset_snapshot", "asset_id", "asset_id:uuid price:decimal? market_cap:decimal? pe_ratio:decimal? rsi:decimal? momentum_score:decimal? volatility_score:decimal? sentiment_score:decimal? payload:json? created_at:utc updated_at:utc"),
  table("market.latest_quotes", "symbol", "symbol:text asset_id:uuid? price:decimal volume:decimal? created_at:utc updated_at:utc provider:text?", ["asset_id"]),
  table("portfolio.portfolios", "id", "base_currency:text3? portfolio_type:text20? name:text id:uuid created_at:utc updated_at:utc is_archived:bool"),
  table("portfolio.import_runs", "id", "portfolio_id:uuid source:text filename:text status:text rows_committed:int rows_skipped:int error_summary:text? review_payload:json? started_at:utc duration_ms:int id:uuid created_at:utc updated_at:utc"),
  table("portfolio.positions", "id", "portfolio_id:uuid symbol:text asset_id:uuid? quantity:decimal avg_buy_price:decimal wallet:text leverage:decimal? liquidation_price:decimal? unrealized_pnl:decimal? side:text? id:uuid created_at:utc updated_at:utc margin_usd:decimal?", ["portfolio_id,symbol,wallet"]),
  table("portfolio.snapshots", "portfolio_id", "portfolio_id:uuid market_value:decimal? cash_balance:decimal? daily_return:decimal? total_return:decimal? realized_pnl:decimal? created_at:utc updated_at:utc"),
  table("portfolio.snapshot_history", "id", "id:uuid portfolio_id:uuid captured_on:day market_value:decimal? cash_balance:decimal? total_return:decimal? realized_pnl:decimal? created_at:utc", ["portfolio_id,captured_on"]),
  table("portfolio.broker_wallet_balances", "id", "id:uuid portfolio_id:uuid broker:text wallet:text asset:text balance:decimal updated_at:utc", ["portfolio_id,broker,wallet,asset"]),
  table("portfolio.binance_backfill_progress", "id", "portfolio_id:uuid symbol:text last_from_id:bigint? trades_fetched:int trades_imported:int done:bool id:uuid created_at:utc updated_at:utc", ["portfolio_id,symbol"]),
  table("watchlist.watchlists", "id", "user_id:uuid name:text120 id:uuid created_at:utc updated_at:utc", ["user_id,name"]),
  table("watchlist.watchlist_symbols", "id", "watchlist_id:uuid symbol:text60 alert_price:decimal? created_at:utc id:uuid alert_direction:text3? alert_triggered:bool", ["watchlist_id,symbol"]),
  table("ai.ai_generations", "id", "user_id:uuid? feature_name:text64 provider:text64 model:text128 prompt_version:text32? prompt_text:text context_payload:json? retrieval_metadata:json? response_text:text prompt_tokens:int? completion_tokens:int? total_tokens:int? latency_ms:int? execution_trace:json? error_message:text? generation_parameters:json prompt_sha256:text64? data_classification:text32? payload_retention_state:text32 id:uuid created_at:utc updated_at:utc"),
  table("ai.ai_evaluations", "id", "generation_id:uuid faithfulness_score:decimal? relevance_score:decimal? data_reference_validated:bool validation_details:json? id:uuid created_at:utc updated_at:utc"),
  table("ai.ai_feedback", "id", "generation_id:uuid user_id:uuid? rating:int comment:text? id:uuid created_at:utc updated_at:utc"),
  table("ai.ai_briefings", "id", "briefing_type:text30 symbol:text30? content:json model_used:text100 prompt_tokens:int? id:uuid created_at:utc updated_at:utc"),
  table("recommendation.recommendations", "id", "asset_id:uuid recommendation_state:text20 confidence_score:decimal status:text20 version:text20 id:uuid created_at:utc updated_at:utc"),
  table("recommendation.recommendation_explanations", "recommendation_id", "recommendation_id:uuid rules_matched:json reasoning:text confidence_factors:json"),
  table("portfolio.transactions", "id", "portfolio_id:uuid symbol:text asset_id:uuid? transaction_type:text quantity:decimal price:decimal transaction_date:utc fees:decimal taxes:decimal notes:text? broker:text? broker_reference:text? kind:text id:uuid created_at:utc updated_at:utc recommendation_id:uuid? wallet:text import_run_id:uuid?"),
  table("recommendation.recommendation_outcomes", "recommendation_id", "recommendation_id:uuid status:text20 action_taken_at:utc dismiss_reason:text? ledger_transaction_id:uuid? predicted_impact:decimal? realized_impact:decimal?"),
  table("market.market_themes", "id", "id:uuid theme_id:text40 name:text80 desc:text symbols:json ret1m:decimal owner_id:uuid? forked_from:text40? inception_date:text20? is_public:bool created_at:utc updated_at:utc", ["theme_id"]),
  table("market.theme_weights", "id", "id:uuid theme_id:text40 symbol:text40 weight:decimal effective_date:text20 mcap_at_set:decimal? created_at:utc"),
];
