# Validation — 19 November 2026

> This is the 19 November audit baseline. For the current 20 November follow-up (15 screen types, 156 endpoints and updated validation), see [Screen and interaction review](../reviews/2026-11-20-screen-flow-review.md).

- Full backend/API regression: **337 tests passed in 77 files**, against the isolated test database after applying the additive metadata migration.
- Full browser regression: **63 passed**, using controlled API fixtures. New tests verify alert/analytics Run-menu calls and saved-evidence lineage. Final focused browser checks: **4 passed**, including onboarding metadata/import retry and missing-target/statement-return handling. The full suite and focused additions cover 65 unique browser tests.
- Backend TypeScript and frontend production builds passed.
- Changed-source lint passed. The existing mixed context/hook exports use targeted Fast Refresh annotations; no runtime failure is suppressed.
- Generated catalog validates every frontend API method reference and declared client request against the registered routes. Feature references also resolve. **155 endpoints**, with no missing or stale Postman contract entries.
- Source metadata schema: new nullable `base_currency` and `portfolio_type` columns, validated currency/type values; existing portfolio metadata remains unknown. Backup/restore includes the fields and accepts older backups without them.
- Native local database was backed up privately before applying the migration. No existing research, ledger or statement records were deleted or rewritten. Real financial write flows and external AI generation were not used for smoke testing.

New API tests cover saved historical evidence, invalid/missing IDs, decision recording without a fake trade or forecast, credential-aware broker dispatch, explicit no-work/error results, actual watchlist threshold crossings, missing quotes, notification deduplication and setup metadata persistence/validation. Goals tests retain unknown balance/savings/return values.

API coverage is a source/contract guarantee, not a claim that all data is currently complete. See [remaining source and calculation limits](AUDIT_FINDINGS.md).

After restarting the native app, read-only smoke checks confirmed all 24 saved history events remain, existing portfolio metadata stays explicit/nullable, lineage resolves saved records, goal availability is disclosed, and all four queues have exactly one worker.
