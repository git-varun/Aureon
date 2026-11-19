# API, service and schema audit — 20 November 2026

> Follow-up: [Second API reliability review](2026-11-20-api-reliability-review.md) updates failure handling, observability and the status of these open findings.

## Result and scope

Reviewed the **156 registered API operations** in route order, from request validation and handler through named service calls, persistence, cache/job/provider boundaries and the API client's consumer contracts. The endpoint register links every handler and its service/table dependencies. Confirmed defects were corrected where the change was narrow and testable. The system is **not defect-free**: the open findings below require further work, especially backup completeness, durable execution and financial analytics semantics.

Evidence levels are deliberately separate:

- **Source/contract:** all 156 registered operations have an individual entry in [ENDPOINT_REVIEW.md](api-audit/ENDPOINT_REVIEW.md). [endpoints.json](api-audit/endpoints.json) includes direct named calls, transitive service file paths, schema tables and related tests. Related tests are navigation aids, not a per-route coverage percentage. The static trace excludes registry/dynamic dispatch and is supplemented by the service review.
- **Schema:** read-only comparison of **45 models and 409 scalar columns** against the configured local PostgreSQL database found no missing columns, native-type, bounded-string-length or nullability differences. Applied migration rows are recorded in [live-schema.json](api-audit/live-schema.json). This does not certify index/check-constraint equivalence or data completeness. See [model-by-model review](api-audit/SCHEMA_REVIEW.md).
- **Regression:** complete backend and browser suites, plus focused malformed-input, financial-logic and concurrency tests; details below.
- **Live:** metadata and aggregate integrity reads only. **The configured local database currently contains zero positions and zero transactions.** Therefore zero identity/duplicate counts do not validate the user's original Binance, stock, EPF or NPS history. Those original account flows were checked with isolated fixtures and source review, not reimported or claimed recovered. [Aggregate evidence](api-audit/live-integrity.json).

No broker sync, statement upload, paid AI generation, reset, restore or deletion of genuine records was performed for this audit. AI remains enabled in the application. No database migration was needed for these fixes.

## Confirmed defects corrected

| ID | Priority | Defect / trigger | Correction and evidence |
|---|---|---|---|
| F01 | P1 | First profile read manufactured a 12% objective and ₹25,000 monthly savings; separate user/preference writes could commit only half an update. | New profiles leave financial objectives null. Existing preferences are preserved. User/preferences updates use one transaction; preference/user initialization uses upsert. |
| F02 | P2 | Bad pagination, status, date or enabled values could reach Prisma as NaN, fractions, negative values or strings and return 500. | Bounded integer queries for transaction limits, job logs, monitoring, briefing history and explorer pagination; invalid job status/boolean and invalid monitoring dates return 422. Named broker-backfill portfolio IDs validate before querying. This is not a claim that every optional filter now has a schema. |
| F03 | P1 | `ensureAssetExists` returned UUID5(symbol) even when the catalog already stored another UUID, creating a second snapshot identity and mislinking holdings. | Reuse the actual existing Asset ID. Manual creation also reuses it. Regression creates a non-derived ID and checks snapshot linkage. Existing live data is not rewritten. |
| F04 | P1 | Trade replay and broker cost-basis queries did not filter wallet, mixing Spot/Earn/Futures histories. | Wallet predicates added to replay and cost-basis reads. Regression holds the same symbol in two wallets with different quantities/prices. |
| F05 | P1 | Manual valuation accepted a market symbol and wrote arbitrary values into its global LatestQuote; negative valuations also reached persistence. | Only assets explicitly marked Manual can use manual revaluation. Lump-sum manual creation cannot reuse a market instrument. Finite nonnegative values/positive quantities validated. Tests prove the market quote is not written. |
| F06 | P1 | Legacy fork/edit/delete operations wrote theme metadata and constituent weights separately; invalid edits could delete weights before failing. | Reused the research-basket validator; validate before writes, normalize catalog symbols, enforce positive weights totaling 100%, atomic fork/edit/delete. String bounds match the schema. Invalid-edit regression proves prior name/weights survive. |
| F07 | P2 | Mark-all-read reported request-array length, including duplicates, already-read and nonexistent IDs; malformed IDs/body could return 500. | Validate bounded UUID batches and perform one scoped updateMany; return actual updated count. Tests cover duplicate/missing/already-read IDs. |
| F08 | P1 | Snapshot treated missing prices as zero, or cost basis as a market quote, and calculated a false total return. Goals also turned a null valuation into zero net worth. | Incomplete total valuation/return stays null, with known-value/unpriced-symbol/cost-coverage metadata. Statement-only cost is not asserted as verified cost basis. Goal net worth preserves null. Snapshot cache version changed so old aggregate payloads are not reused. |
| F09 | P1 | Outcomes used the nearest observation in either time direction, current snapshot/quote as historical fallback, and today's price for unelapsed 30/90/180-day periods. | Reused existing immutable-window evaluation: positive dated prices on/before cutoff, maximum age seven days, only elapsed windows. Legacy mutable records and missing data remain unavailable. Strict portfolio history no longer substitutes current FX for missing historical FX. Tests cover future-only observations and a five-day-old recommendation. |
| F10 | P2 | Invalid backup JSON/collection shapes reached restore logic as 500s; upload-limit errors lacked a usable API contract. | Validate JSON envelope, collection/transaction shapes, names and dates before preview or restore; reject duplicate portfolio names in a file. Multipart size/field/file limits have 413/422 responses. Full restore portability remains O01. |
| F11 | P2 | Provider updates accepted non-boolean enabled/config shapes; non-string credentials could reach encryption. | Validate types/bounds before persistence/encryption. Existing health-enable gate and credential redaction remain. |
| F12 | P2 | Job lock release was a GET-then-DEL race and a failed asynchronous release could produce an unhandled rejection. | Atomic compare-and-delete Lua release; bounded-lock failure is logged with TTL recovery. This does not make direct jobs durable (O02). |
| F13 | P1 | Profile PUT's named Zod import failed under the Bun/Vitest module path, causing even invalid input to return 500. | Consistent Zod namespace import, matching other schema modules. Actual HTTP regression now returns 422 for invalid objectives. |
| F14 | P1 | The asset detail service equated “no quote” with “no asset”, hiding a catalog identity and real holdings. | Resolve the stored identity first and return null price while keeping metadata/holdings. Batched reads retain exact stored symbol casing with an uppercase fallback. Snapshot-based recommendation serialization falls back to catalog identity. Future history is excluded from technical/AI evidence reads. |
| F15 | P2 | US screener rows could overwrite a stored canonical mover quote for the same instrument. | Stored, dated mover observations take precedence; screener rows fill absent entries. Other day-change definition differences remain O10. |
| F16 | P1 | Two simultaneous alert evaluators could both send a notification; a failure after setting triggered could permanently lose its notification. | Serialize each symbol with a transaction-scoped advisory lock; state transition and notification insert share one transaction. Reject invalid/nonpositive quote values. Concurrency regression proves one crossing notification. |

## Open findings — not presented as completed

| ID | Priority | Evidence / affected flow | Required next change |
|---|---|---|---|
| O01 | P1 | Backup exports transactions/research/themes but omits source asset metadata/classification, import-run evidence and source-specific position state. Recommendations restore before referenced AssetSnapshot rows are established. A successful preview is not proof of a fresh-database round trip. Matching portfolios by non-unique name is ambiguous. | Introduce a versioned complete personal-data backup, explicit identity remapping and dependency order, duplicate-name handling, and a clean-database round-trip test with EPF/NPS, futures wallets, reviews and recommendations. Until then the JSON backup is not a complete disaster-recovery substitute for a PostgreSQL backup. Validation improvements do not fix this. |
| O02 | P1 | `dispatchWithRunner` fires many manual jobs as an in-process promise in the API host; stopping the API loses execution despite returning a task ID. Only selected jobs use durable BullMQ entries. Lock acquire followed by log creation also has an exception path that retains the lock until TTL. | Move remaining runners behind durable worker dispatch, preserve task/log IDs, atomic deduplication and crash/restart tests. Keep queue acceptance distinct from completion. |
| O03 | P1 | Intelligence health still uses a 10,000 fallback denominator without a snapshot, treats recommendation acceptance rate as an outcomes score and counts source/snapshot rows as activity. Other concentration/risk/diversification services may value missing quotes at cost basis or exclude unknown value without full coverage metadata. | Consolidate valuation coverage and explicit assumption semantics across all analytics. Score outcomes from observed outcomes, use qualified activity, return unavailable where evidence is absent, and test empty/partial/statement/derivative portfolios. F08/F09 repair snapshot/performance paths, not all analytic scores. |
| O04 | P2 | Sector detail loads all assets before filtering; sectors/themes have N+1 reads. Thematic generation fans out quote/fundamental/news reads across up to 180 candidates. Context also loads all quotes and has global category counts even for a region. | Query/filter/aggregate in PostgreSQL, batch reads, bound concurrency and add query-count/latency checks using a realistic catalog. Do not infer performance from an empty local ledger. |
| O05 | P2 | Symbol normalization is still distributed: some history/news/theme helpers uppercase raw provider IDs, while curated and CoinGecko catalog identities can be case-sensitive. F14 corrects the audited asset-detail/batch path only. | Carry canonical Asset ID/symbol end-to-end; keep provider-specific ticker conversion at each adapter. Add cross-route tests for raw crypto IDs, Indian aliases and ambiguous dual listings. |
| O06 | P2 | Observability applies offset independently to task_runs and audit_logs, then merges/sorts them. This is not correct global pagination across mixed event sources. | Union/query one ordered stream with a stable cursor or apply global offset after a bounded union. Test interleaved timestamps across pages. |
| O07 | P1 | Reset coordination gates workers/some operations, but ordinary mutation routes do not all join the reset lock. A concurrent write can race a destructive reset/restore. | Shared mutation coordination plus transactional reset/restore serialization and concurrent-write tests. Do not exercise a real reset to verify it. |
| O08 | P1 | Ordinary CSV/broker reference deduplication is read-before-write without a database uniqueness invariant. Two concurrent imports can both pass. Retirement/AI imports already use scoped advisory locks. | Define a source-aware idempotency key, inspect existing references for legitimate repeats, then add a compatible uniqueness/locking strategy and concurrency tests. Do not apply a naive unique constraint that discards valid fills. |
| O10 | P2 | Crypto movers compare approximately 24 hours; other cards/catalog use prior UTC-day closes. Some mover history searches have no maximum prior age. Equal asset names can therefore have different “day” returns even with the same price. | Centralize an asset-class-aware day-change contract, enforce comparison freshness and return interval/source dates. |
| O11 | P2 | Manual transaction Date.parse accepts some normalized invalid dates (for example 30 February), while statement validators check calendar round trips. Restored metadata beyond the envelope still has only partial validation. | Use an explicit calendar/timezone contract and comprehensive versioned restore schemas; test invalid calendar dates and offset boundaries. |
| O12 | P2 | Saved analysis parses each recent row as the current schema; a malformed/legacy row can fail the whole read. Generations can be saved before downstream shape/business validation rejects a briefing. | Version saved artifacts and report invalid legacy evidence without losing it; explicitly mark downstream validation failures in generation history. |

## Service review and schema

[Service-by-service register](api-audit/SERVICE_REVIEW.md) explains the main decision paths and boundaries. [Schema register](api-audit/SCHEMA_REVIEW.md) lists every model's primary key, additional uniqueness, indexes and relations. Important schema risks are the separate Asset/AssetSnapshot identities, absent source-idempotency constraint, absent theme-weight FK and JavaScript-number conversion of stored Decimal values. Column equality does not remove those risks.

The application remains single-user/local-first. Loopback binding, browser Host/Origin restrictions, bounded JSON uploads, encrypted credentials, safe SQL parameters and Claude's no-tools/stdin invocation were retained. No authentication or multi-tenant model was added. The audit did not live-test provider entitlements, paid execution, password-protected OCR or financial-account mutations.

## Validation and reproduction

- Backend full regression: **80 files, 354 tests passed**, including concurrent alert delivery, malformed API requests, wallet/identity isolation, missing quotes, basket atomicity and historical windows.
- Browser full regression: **74 tests passed**.
- Backend TypeScript build, frontend production build and changed-source ESLint checks passed.
- Route/Postman coverage: all **156** registered operations represented, no stale/missing collection entry.
- Schema and integrity reads used the existing configured local database. All write/concurrency tests used a separate PostgreSQL/Redis test environment. No original financial data was repaired or removed.

From `backend/`:

```sh
bun run audit:schema
bun run audit:apis
bun run postman:coverage
bun run build
```

`audit:schema` reads only metadata; it exits nonzero for detected scalar-column drift. `audit:apis` regenerates evidence links, not an automatic “audit passed” judgment. Tests must be run with an explicit isolated `TEST_DATABASE_URL` and `REDIS_URL`, never the application database.
