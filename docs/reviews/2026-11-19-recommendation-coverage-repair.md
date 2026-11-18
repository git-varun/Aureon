# Recommendation eligibility and history repair

## Trigger and corrected behavior

The Decisions batch returned one recommendation followed by repeated missing-history/fundamentals/news errors. The pipeline applied company-factor gates to funds/derivatives and attempted trading evaluation of statement-valued retirement accounts. News absence blocked otherwise available price/quality observations. The history button recalculated features without downloading history, and every materialized asset rebuilt portfolio analytics.

The repaired flow:

- Applies a shared asset-class policy to generation and direct/batched signals. NPS/EPF/manual holdings remain in portfolio tracking; stablecoins are informational. Futures expose technical signals while side/margin-aware investment decisions remain outside the spot recommendation recorder.
- Requires real momentum and volatility. Individual rules require their actual inputs; null factors never become neutral values. Missing context produces clearly marked provisional assessments with reduced evidence coverage, not a claim of full confirmation. Missing valuation cannot satisfy a valuation-based BUY rule.
- Preserves applied decisions and prior explanations. Identical active evidence is reused; changed evidence creates a new dated assessment.
- Queues durable asset price-history jobs with task IDs, JobLogs, completion/error polling and retryable visible failures. Successful downloads report actual available daily samples; they do not promise a signal if the source remains too short or flat.
- Resolves mutual funds by exact ISIN, preferring AMFI mapping and then historical MFAPI mapping. Scheme names are not fuzzy-substituted. NAVs retain source dates/currency. MFAPI 429s establish a shared Redis cooldown across API and worker processes.
- Rebuilds portfolio-wide analytics once per generation batch instead of once per asset. Single-asset callers preserve their previous refresh behavior.
- Groups missing data, technical-only derivatives and portfolio tracking into collapsed sections. Provisional cards remain labeled after reload. Signal counts are per asset, avoiding duplicate signals across wallets. Existing Claude analysis, chat and briefings remain available.

## Live verification

The initial corrected batch completed in 6.8 seconds with 27 assessments and 34 technical signals. Eight fund histories and three crypto histories were subsequently repaired; each has at least 250 usable daily observations for the indicator calculation. Fund requests initially encountered a real provider 429; exact AMFI mapping plus cooldown-aware access allowed the retries to complete.

The final data/API/UI verification showed:

- 38 assessments: 1 fully covered under its applicable rules, 37 explicitly provisional.
- 45 asset-level technical signals, including 7 derivative signals.
- 6 assets classified for portfolio tracking rather than trading recommendations.
- One remaining history gap: BLSPOLY.NS has 11 available daily observations; RSI requires at least 15 closes with movement. The app retains this limitation rather than fabricating bars.
- The post-repair generation took about 17 seconds in the measured run, including the single portfolio-wide analytics rebuild.

These are rule-based assessments, not newly generated Claude advice. The UI states this and preserves the separate AI analysis/Briefings flows. No broker order was placed and no holdings quantities or imported financial transaction history were changed by this repair.

## Validation

34 focused backend tests passed across eligibility, partial evidence, immutable decisions, batched analytics, exact fund matching, cooldowns, job status and technical consistency. The 50-case browser suite passed; four final targeted cases (including one new wallet-deduplication case) passed, covering 51 unique browser cases overall. Backend/frontend builds and relevant changed-module lint passed.

A pre-existing `react-hooks/set-state-in-effect` lint error remains in `frontend/src/components/aureon/store.jsx` at its API-state hydration effect. This change only adds two fields to its recommendation mapper; the existing effect was left unchanged. The local Node/Vite version warning also predates this work; production builds succeeded.

## Scope

This repairs the reported recommendation-generation and per-asset history flows. The separate provider/audit review's broad-market refresh status/routing, source-ledger valuation and edit-protection findings require their own follow-up; this change does not claim those were resolved.
