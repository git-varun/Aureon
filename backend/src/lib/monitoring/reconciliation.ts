import { prisma } from "../../prisma";

const checks = {
  identity_conflict: ["Asset identity conflicts", "Compare the record’s exact symbol with the catalog symbol for its linked asset ID."],
  missing_identity: ["Missing catalog links", "Locate the matching catalog asset for each transaction or position before using its identity in a comparison."],
  import_scope: ["Import ownership conflicts", "Compare the transaction’s portfolio with the portfolio that owns its linked import."],
  missing_import: ["Missing import links", "Review the import history for these statement or holdings records."],
  missing_reference: ["Missing source references", "Check the original statement or broker event for a reference that identifies the recorded leg."],
  statement_evidence: ["Statement reviews with missing or mismatched evidence", "Open the saved import review and verify the linked extraction belongs to the same portfolio."],
  legacy_evidence: ["Legacy statement manifests awaiting review", "Open the saved statement review to verify its older evidence manifest."],
  duplicate_group: ["Possible duplicate groups", "Compare the matching source references and execution details against the original fills or event legs."],
  missing_valuation: ["Positions missing valuation inputs", "Review the saved price, EPF statement balance or derivative margin and P&L inputs for the position."],
  quantity_difference: ["Position quantity differences", "Compare the saved position with the applicable trade ledger or balance snapshot. A transaction ID identifies the basis when the position is missing."],
} as const;

type Check = keyof typeof checks;
interface Result { code: string; count: number; first_id: string | null; last_id: string | null }

// Quantities exclude ambiguous snapshots, splits and sell-clamped trade paths.
// Valuation tests the presence of native inputs only; it does not compute INR equity or quote freshness.
// Each duplicate group contributes one count. Only the minimum and maximum internal record IDs
// per category leave PostgreSQL, independent of the number of affected rows.
export async function checkTransactionIntegrity() {
  const rows = await prisma.$queryRaw<Result[]>`
    WITH identity_records AS (
      SELECT id, asset_id, symbol FROM portfolio.transactions
      UNION ALL SELECT id, asset_id, symbol FROM portfolio.positions
    ), duplicate_groups AS (
      SELECT min(id::text) first_id, max(id::text) last_id
      FROM portfolio.transactions
      WHERE nullif(btrim(broker_reference), '') IS NOT NULL AND nullif(btrim(broker), '') IS NOT NULL
      GROUP BY portfolio_id, broker, wallet, kind, broker_reference, symbol, transaction_type,
               transaction_date, quantity, price, fees, taxes
      HAVING count(*) > 1 AND (kind <> 'trade' OR count(DISTINCT import_run_id) > 1)
    ), statement_reviews AS (
      SELECT id, portfolio_id, review_payload->'generation_ids' AS ids,
             review_payload IS NULL AND nullif(btrim(error_summary), '') IS NOT NULL AS legacy
      FROM portfolio.import_runs
      WHERE source = 'cdsl_ai_history' AND status IN ('SUCCESS','PARTIAL')
    ), snapshot_basis AS (
      SELECT portfolio_id, symbol, wallet, min(id::text) AS basis_id,
             max(quantity) AS quantity, count(*) AS n, bool_and(broker = 'nps') AS nps,
             bool_and(transaction_type = 'BUY' AND quantity >= 0 AND quantity < 'Infinity'::numeric) AS usable
      FROM portfolio.transactions WHERE kind = 'broker_snapshot'
      GROUP BY portfolio_id, symbol, wallet
    ), trade_steps AS (
      SELECT portfolio_id, symbol, wallet, id, transaction_date, transaction_type, quantity,
             CASE transaction_type WHEN 'SELL' THEN -quantity WHEN 'VALUATION' THEN 0 ELSE quantity END AS delta
      FROM portfolio.transactions
      WHERE kind = 'trade' AND transaction_type IN ('BUY','SELL','BONUS','VALUATION','SPLIT')
    ), trade_basis AS (
      SELECT portfolio_id, symbol, wallet, min(id::text) AS basis_id, sum(delta) AS quantity,
             bool_and(transaction_type <> 'SPLIT' AND quantity >= 0 AND quantity < 'Infinity'::numeric
                      AND running_quantity >= 0) AS usable
      FROM (
        SELECT t.*, sum(delta) OVER (PARTITION BY t.portfolio_id,t.symbol,t.wallet
               ORDER BY t.transaction_date,t.id ROWS UNBOUNDED PRECEDING) AS running_quantity
        FROM trade_steps t
      ) steps GROUP BY portfolio_id, symbol, wallet
    ), projection AS (
      SELECT portfolio_id, symbol, wallet,
             CASE WHEN s.n = 1 AND s.usable AND (s.nps OR t.basis_id IS NULL)
                  THEN s.basis_id ELSE t.basis_id END AS basis_id,
             CASE WHEN s.n = 1 AND s.usable AND (s.nps OR t.basis_id IS NULL)
                  THEN s.quantity ELSE t.quantity END AS expected
      FROM trade_basis t FULL JOIN snapshot_basis s USING (portfolio_id,symbol,wallet)
      WHERE wallet NOT IN ('futures_coinm','futures_usdm')
        AND ((s.n = 1 AND s.usable AND (s.nps OR t.basis_id IS NULL))
             OR (t.usable AND (s.basis_id IS NULL OR (s.n = 1 AND NOT s.nps))))
    ), compared AS (
      SELECT b.*, p.quantity AS actual, p.id AS position_id FROM projection b
      LEFT JOIN portfolio.positions p USING (portfolio_id,symbol,wallet)
    ), valuation_inputs AS (
      SELECT p.id, CASE
        WHEN p.wallet = 'futures_coinm' THEN p.margin_usd BETWEEN 0 AND 1.7976931348623157e308
          AND abs(p.unrealized_pnl) <= 1.7976931348623157e308
        WHEN p.wallet = 'futures_usdm' THEN p.leverage > 0 AND p.leverage <= 1.7976931348623157e308
          AND abs(p.unrealized_pnl) <= 1.7976931348623157e308 AND p.avg_buy_price BETWEEN 0 AND 1.7976931348623157e308
          AND abs(p.quantity) <= 1.7976931348623157e308
        WHEN a.asset_class = 'epf' THEN e.valid
        WHEN a.metadata->>'sector' = 'Manual' THEN coalesce(q.price, p.avg_buy_price) BETWEEN 0 AND 1.7976931348623157e308
        ELSE q.price > 0 AND q.price <= 1.7976931348623157e308
      END AS usable
      FROM portfolio.positions p
      LEFT JOIN market.assets a ON a.id = p.asset_id
      LEFT JOIN market.latest_quotes q ON q.symbol = p.symbol AND (q.asset_id IS NULL OR p.asset_id IS NULL OR q.asset_id = p.asset_id)
      LEFT JOIN (
        SELECT portfolio_id, symbol, wallet, bool_or(price BETWEEN 0 AND 1.7976931348623157e308) AS valid
        FROM portfolio.transactions WHERE broker = 'epf' AND kind = 'broker_snapshot'
        GROUP BY portfolio_id, symbol, wallet
      ) e ON e.portfolio_id = p.portfolio_id AND e.symbol = p.symbol AND e.wallet = p.wallet
    ), issues(code, first_id, last_id) AS (
      SELECT CASE WHEN a.id IS NULL THEN 'missing_identity' ELSE 'identity_conflict' END, r.id::text, NULL::text
      FROM identity_records r LEFT JOIN market.assets a ON a.id = r.asset_id
      WHERE a.id IS NULL OR a.symbol <> r.symbol
      UNION ALL
      SELECT 'identity_conflict', p.id::text, NULL FROM portfolio.positions p
      JOIN market.latest_quotes q ON q.symbol = p.symbol
      WHERE p.asset_id <> q.asset_id
      UNION ALL
      SELECT 'import_scope', t.id::text, NULL FROM portfolio.transactions t
      JOIN portfolio.import_runs r ON r.id = t.import_run_id WHERE r.portfolio_id <> t.portfolio_id
      UNION ALL
      SELECT 'missing_import', id::text, NULL FROM portfolio.transactions
      WHERE import_run_id IS NULL AND (broker IN ('nps','epf','cas_cdsl','groww_holdings','groww_mf_holdings') OR kind = 'statement_trade')
      UNION ALL
      SELECT 'missing_reference', id::text, NULL FROM portfolio.transactions
      WHERE kind IN ('statement_trade','broker_income','broker_dividend','broker_dust','broker_transfer','broker_trade','epf_transfer')
        AND nullif(btrim(broker_reference), '') IS NULL
      UNION ALL
      SELECT CASE WHEN legacy THEN 'legacy_evidence' ELSE 'statement_evidence' END, r.id::text, NULL
      FROM statement_reviews r
      WHERE CASE WHEN jsonb_typeof(ids) = 'array' THEN jsonb_array_length(ids) = 0 OR EXISTS (
        SELECT 1 FROM jsonb_array_elements_text(ids) ref(value)
        LEFT JOIN ai.ai_generations g ON g.id = CASE WHEN ref.value ~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' THEN ref.value::uuid END
        WHERE g.id IS NULL OR g.feature_name <> 'statement_ocr' OR g.context_payload->>'portfolio_id' IS DISTINCT FROM r.portfolio_id::text
      ) ELSE true END
      UNION ALL SELECT 'duplicate_group', first_id, last_id FROM duplicate_groups
      UNION ALL SELECT 'missing_valuation', id::text, NULL FROM valuation_inputs WHERE usable IS NOT TRUE
      UNION ALL SELECT 'quantity_difference', coalesce(position_id::text,basis_id), NULL FROM compared
        WHERE (expected = 0 AND position_id IS NOT NULL) OR (expected > 0 AND position_id IS NULL)
           OR abs(actual - expected) > greatest(abs(expected), abs(actual)) * 1e-12
    ), findings AS (
      SELECT code, count(*)::int AS count, min(first_id) AS first_id, max(coalesce(last_id,first_id)) AS last_id
      FROM (SELECT DISTINCT code, first_id, last_id FROM issues) distinct_issues GROUP BY code
    )
    SELECT * FROM findings
    UNION ALL SELECT 'transaction_count', count(*)::int, NULL, NULL FROM portfolio.transactions
    UNION ALL SELECT 'position_count', count(*)::int, NULL, NULL FROM portfolio.positions
    UNION ALL SELECT 'import_count', count(*)::int, NULL, NULL FROM portfolio.import_runs
    UNION ALL SELECT 'quantity_groups_checked', count(*)::int, NULL, NULL FROM compared
    UNION ALL SELECT 'positions_with_quantity_basis', count(position_id)::int, NULL, NULL FROM compared`;

  const byCode = new Map(rows.map(row => [row.code, row]));
  const metrics = {
    transaction_count: byCode.get("transaction_count")!.count,
    position_count: byCode.get("position_count")!.count,
    import_count: byCode.get("import_count")!.count,
    quantity_groups_checked: byCode.get("quantity_groups_checked")!.count,
    positions_with_quantity_basis: byCode.get("positions_with_quantity_basis")!.count,
  };
  const findings = (Object.keys(checks) as Check[]).flatMap(code => {
    const row = byCode.get(code);
    if (!row) return [];
    const [label, reason] = checks[code];
    const sample_ids = [...new Set([row.first_id!, row.last_id!])];
    return [{ code, label, reason, count: row.count, sample_ids }];
  });
  const status = findings.length ? "review_needed" : metrics.transaction_count + metrics.position_count + metrics.import_count ? "no_findings" : "empty";
  const messages = {
    empty: "No saved transactions, positions or imports to check.",
    review_needed: "Review the flagged records against their source evidence.",
    no_findings: "The checks found no discrepancies in the saved records they could compare.",
  };
  return { status, message: messages[status], timestamp: new Date().toISOString(), verification_metrics: metrics, findings };
}
