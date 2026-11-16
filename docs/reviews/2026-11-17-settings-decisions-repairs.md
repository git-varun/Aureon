# Settings, Decisions and market-data repairs

Implemented 17 November 2026 following the Astra-assisted Settings and codebase reviews.

## Changes

- Settings hides unfinished provider integrations and inactive Gemini/Groq configuration when Claude CLI is selected. Internal nonfunctional provider controls are removed; EPF rate editing is available under Retirement rates. Broker verification can read disabled-provider credentials without enabling sync, and changing a key clears the cached check result.
- Profile writes commit local state only after the server succeeds; targets retain explicit unset values. Disconnected risk/swing/sector-filter promises are removed from the form.
- Allocation presets can initialize an empty setup, optional blank bands are accepted, and portfolio rename no longer remounts its input on each keystroke. Portfolio cards refetch when the selected portfolio changes.
- Recovery backups include archived portfolios and preserve archive state on restore.
- Automation shows schedule descriptions and polls ongoing tasks. Run History filters and paginates on the server, uses query-backed pagination, reports errors and result details, and includes new asset-AI jobs. Backfill state distinguishes running tasks from interrupted checkpoints; required housekeeping is not presented as disableable. Price-refresh success waits for ingestion completion and reports an offline ingestion worker explicitly.
- Briefings use Claude's structured JSON-schema output and a shorter evidence-based prompt. Briefing responses contain their saved ID, model and timestamp; failed history reads are visible.
- AI Performance displays recorded usage, tokens, latency and model breakdown. This is operational performance, not a claim of investment accuracy or complete accounting of provider failures.
- Outcomes and Historical Accuracy evaluate stored prices at mature 30/90/180-day cutoffs. Missing/future prices are never replaced by today's quote. HOLD is excluded from directional hit rates, and old mutable decision records are excluded. New v2.1 decisions are immutable. Empty and pending states explain what data is needed.
- Decision History includes saved AI generations and recommendation records, so AI activity is visible without having to execute a trade.
- Generate Signal now refreshes the asset and evaluates stored daily history, replacing the 501/GET-only path. The stored-history signal fallback connects previously disconnected RSI calculations. Asset refresh evaluates after quote/history/fundamental/news operations finish.
- Recommendation generation evaluates prerequisites for held assets and returns per-asset reasons when inputs are unavailable. The UI has an explicit generation control and reports an empty portfolio instead of suggesting successful work.
- Canonical asset creation works for new manual symbols, and exact stored crypto identifiers are resolved before normalization. Available margin/growth/supply values are returned with coverage; the displayed sentiment uses the computed feature value.
- Market refresh fetches the configured indices plus held, watchlisted and tracked symbols. It reports per-symbol failures. All eight configured public indices were refreshed successfully in the demo.
- Terminal no longer automatically chooses an unrelated asset, keeps live-search selections, uses fetched quote prices, preserves canonical index tickers, and displays index observations as points. Missing theme values stay unavailable rather than becoming fabricated prices/RSI/zero returns.
- AI analysis defaults to a 70-word preview with full detail behind an expander. Future asset-analysis prompts request at most 120 words. Old saved reports remain available.

## Verification

- Backend regression suite: 141 passing tests across 37 files, including new tests for time-correct evaluation and immutable recommendation records.
- Backend TypeScript build and lint pass.
- Frontend production build passes. Focused lint on the repaired Settings/Decisions/Terminal components passes.
- Existing asset-AI browser regression suite: four passing tests.
- Live isolated-demo checks: eight index refreshes; actual AAPL signal generation; real concise Claude portfolio briefing; recommendation prerequisites; saved briefings/history/usage; allocation initialization; stable rename typing; index selection and point formatting; collapsed saved analysis.
- No broker sync, actual trade, personal-file import, destructive reset or restore was executed during validation. The app continues to use `aureon_flow_demo`, an empty portfolio with public research data.

## Expected data limits

Portfolio recommendations require imported/recorded holdings and sufficient observed inputs. Historical accuracy requires immutable decisions and elapsed windows; it cannot be fabricated immediately. Some quote fields are not stored by the current feeds and remain unavailable. Broker login, provider coverage and account access remain external prerequisites.

The additive migration `20261116100000_job_skipped` introduces the SKIPPED job state. It has been applied to the isolated demo and test databases; apply pending migrations when starting a separate personal database. The normal Docker migration service also applies it.
