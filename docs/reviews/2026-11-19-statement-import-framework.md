# Statement import framework and verification

## Procedure

1. Select the active portfolio and source. Keep source documents as data, never instructions.
2. Parse NPS CSV/Excel and readable EPF PDFs deterministically. Decrypt PDFs locally; passwords are neither persisted nor sent to the AI provider.
3. For image-based CDSL statements, render three pages at a time and send them to the configured Claude CLI. Tools remain disabled. Previously transcribed pages supply account continuity; identical valid batches resume from saved results.
4. Validate exact page coverage, identifiers, dates, amounts and source totals. A mismatch blocks trade insertion. Missing data stays explicit rather than becoming zero-price transactions.
5. Preview before importing. Deduplicate economic records, serialize per-portfolio/source writes and retain the latest dated balance when historical files arrive later.
6. Store structured source evidence, document hashes and reconciliation results in `portfolio.import_runs.review_payload`. Claude generation records retain the CAS page transcription and extracted rows. Transactions → Import history exposes these reviews.
7. Recalculate positions and invalidate portfolio caches after persistence. Statement values are labeled and excluded from fabricated day/P&L calculations.

## EPF controls

- Identity includes UAN **and member account**, keeping employer histories separate.
- Account value is employee EPF plus employer EPF. EPS pension is retained separately and excluded from EPF net worth and interest calculations.
- Opening balance + contributions + transfers − withdrawals + credited interest must match the closing balance when all source totals are present. Detailed transaction sums must also match the declared contribution/transfer/withdrawal totals.
- Transfer-in source member IDs are captured even when PDF lines split the particulars.
- Principal transfer evidence remains outside contribution/position replay. A covering transfer closes a source snapshot dated before that transfer; historical uploads cannot resurrect it. Interest-only or partial transfers do not close a larger known source balance.
- The latest printed observation date caps a future financial-year closing label. Missing published rates preserve the dated statement value rather than hiding it or inventing interest.

## NPS controls

- Scheme units × NAV must match each reported scheme value within the statement's rounding precision.
- Opening units + credits − debits must match closing units for each source scheme section, including NAV-framework conversions and mergers.
- A newer complete summary controls current quantities. A merged scheme disappears from current holdings without deleting its history. Tier I and Tier II remain separate.
- Current scheme names follow the latest statement. Statement NAVs remain explicitly dated observations rather than live quotes.

## CAS controls

All source pages and row types remain in review. Only high-confidence, explicitly priced BUY/SELL trades with a valid ISIN, account reference, date and reconciled quantity/price enter audit history. Signed redemption quantities are normalized for a declared SELL while the original extraction is preserved. Depository movements, switch classifications and unpriced rows are retained without inventing trades. CAS audit history does not overwrite newer broker-controlled positions.

## Binance follow-up

The live verification saved holdings successfully but first exposed an independent quote refresh failure. Futures had been created with the default equity class; explicit contract identities now route to Binance, and sync repairs their class. Spot refresh warms the existing CoinGecko bulk endpoint into a shared 60-second observation cache so workers retain the normal validation and indicator pipeline without spending one free-tier request per coin. CRV's missing curated identity was added using CoinGecko's documented `curve-dao-token` identity.

Completed ledger counts are saved before price refresh. A subsequent price failure remains a failure, with the saved holdings counts and stage visible in Run History instead of an empty result.

## Verification

- Audited 11 supplied retirement statements: all source reconciliations passed; repeat import added no contribution duplicates.
- Confirmed and corrected an EPF prior-employer transfer double-count; current retirement holdings comprise one EPF member balance and three NPS schemes.
- NPS database valuation agrees with the latest statement within two paise of printed NAV/value rounding.
- Three authorized CAS documents: 47 pages, 277 source rows, matching printed portfolio totals; two priced audit trades inserted and 275 other rows preserved in review.
- Approved Binance sync completed successfully across both existing portfolios: 18 Spot balances, 7 Earn positions and 7 futures positions; quote refresh completed and repeat sync imported no duplicate trades.
- Backend regression tests cover source totals, transfer upload order, partial transfers, merged NPS schemes, deduplication, Claude image transport/tool restrictions, CAS audit persistence and quote routing/cache behavior. Frontend checks cover preview/import separation, password retries, retained evidence and statement labels.

## Limits

Reconciliation establishes consistency with the supplied statements, not completeness of lifetime financial history. Missing periods, unposted employer contributions, absent broker trade prices and ambiguous classifications still require source records. Historical passbook balances and statement observations are preserved; they are not represented as fresh market prices. No investment orders are placed by this workflow.

Statement downloads: [EPFO Passbook](https://passbook.epfindia.gov.in/) and [Protean CRA guidance](https://www.npscra.proteantech.in/subscribers-corner-knowledge-centre.php). CRV identity: [CoinGecko](https://www.coingecko.com/en/coins/curve-dao-token).

Final validation: 64 focused backend tests and 47 unique browser tests passed; backend/frontend builds and changed-file lint passed. Native PDF rendering was exercised against a supplied passbook after adding explicit document/page cleanup.
