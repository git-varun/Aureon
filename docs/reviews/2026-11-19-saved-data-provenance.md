# Decisions and source coverage: remove misleading placeholders

Reviewed Recommendations, Briefings, Outcomes, AI Usage, Historical Accuracy, History and Transactions → Data gaps. Preserve genuine saved records, per the user's explicit choice.

## Findings and changes

- Recommendations use database records for held assets. Calibration was counting missing realized outcomes as zero and presenting 0% win rates. It now counts only applied recommendations with a finite recorded realized outcome. Unknown rates and average returns are null; the UI shows a waiting state until outcomes exist. Real reported zero returns remain observations. The AI context handles these unknown values explicitly.
- Briefings read persisted `ai_briefings`; no example fallback was found in this view. The test-only mock completion path now rejects use outside `NODE_ENV=test`, even if its environment flag is accidentally enabled.
- Outcomes use persisted recommendations and dated prices. Existing saved rows are retained; pending/missing results are not replaced with a quote or invented return.
- AI Usage reads `ai_generations` aggregates. Missing token telemetry now says “Not reported” instead of becoming 0. Real saved provider/model counts remain visible.
- Historical Accuracy hides the fixed-window zero table until a directional outcome has actually been evaluated. An empty database or immature history explains what is missing.
- History reads persisted generations and recommendation events. Removed the generic “Saved research result” placeholder; recommendation labels now include their stored asset symbol when available.
- Data gaps previously always listed CDSL CAS, NPS and EPF, even when unused, and inferred missing trades from three days without a transaction. It now lists sources with recorded use, counts only committed SUCCESS/PARTIAL imports for import freshness, and does not treat an inactive ledger as evidence of missing trades. Failed reads show an error/retry rather than an empty or healthy state.
- Settings' legacy “Seed Recommendations / DEFAULT_FIXTURES” action now invokes the normal held-asset evaluation flow and describes its real purpose.

No saved financial records, imported statements or genuine AI results were deleted. No fresh AI generation was triggered during verification. Existing global research and all-portfolio operational usage remain global, as labelled in the UI.

## Validation

Backend and frontend builds and changed-file lint passed. Backend full regression: 327 tests passed; the additional production mock guard passed in its focused 3-test suite. Browser full regression: 61 passed, followed by 4 final focused checks after the accuracy/history wording changes. Calibration tests cover missing outcomes, real zero returns and positive returns using a separate test database.

Live browser confirmed genuine Claude usage and saved briefings remain available; calibration and historical accuracy wait for measured outcomes; an unused portfolio has no artificial Data gaps rows. Screenshots: `/Users/rishav/Documents/ChatGPT/Aureon/review-evidence/real-data-only/`.

Restarted the idle app processes with the existing launcher. Live API verification retained all 24 saved events, returned asset symbols for all 21 saved recommendations, removed all 3 generic history summaries, and returned null calibration rates with zero evaluated outcomes.
