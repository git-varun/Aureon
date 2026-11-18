# Binance sync: empty result after a false success

The live run `161` completed in about 37 seconds and reported `SUCCESS` with an empty result object, but the application logs contain `P2028` transaction errors for both destination portfolios. The broker status endpoint consequently showed `ok` with zero Binance positions. Groww positions were present, so this was not a general portfolio rendering failure.

The Binance persistence callback used Prisma's default interactive transaction limit. Each failed portfolio write consumed approximately five seconds. Binance API requests and transfer-price lookups already occur before the transaction; the remaining transaction consists of sequential ledger/database work. The shared broker apply loop swallowed each persistence error and returned normally, allowing the outer job wrapper to record SUCCESS.

## Change

- Keep Binance ledger writes atomic, with explicit 10-second transaction acquisition and a bounded 120-second execution window for larger imports.
- Continue attempting independent destination portfolios, but fail the overall job if any destination fails. No successful portfolio is rolled back by a different portfolio's failure.
- Reject an absent destination rather than recording an empty success.
- Return saved holdings, removals, imported ledger counts and destination count. Binance job results also include fetched Spot/Earn/Futures record counts. Existing holdings counts cover Spot/Earn snapshots and are summed across destinations; fetched records are counted once.
- Emit structured `broker.portfolio_saved` / `broker.portfolio_save_failed` events. Public failure summaries include error codes, not credentials or raw provider content.
- Preserve existing portfolio targeting, credential storage, broker requests and ledger calculations. No migration or dependency added. No historical JobLog entries rewritten.

## Verification and live status

Backend build and changed-file lint passed. Ten tests passed in the isolated `aureon_provider_stabilization_test` database, including a real database transaction exceeding the former five-second window, failed-write propagation to Run History, successful result counts, partial destination failure and no-destination handling.

The live rerun was rejected by automatic approval review because the current sync writes holdings/transactions/positions/snapshots across existing portfolios and the user had not explicitly authorized that rerun. Live recovery remains unverified pending explicit approval or a user-triggered run. A read-only recheck still found only the original false-success run and zero Binance positions. Tests did not use the user's credentials or mutate the live ledger.
