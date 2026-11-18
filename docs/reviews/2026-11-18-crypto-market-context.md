# Crypto market context availability

The Market crypto panel was deliberately idle until Load crypto context was clicked. Its backend also fetched trending and global metrics sequentially as an all-or-nothing operation. Both shared the application's CoinGecko request budget with quote/fundamental ingestion: if the second request could not run, the first successful result was discarded and nothing was cached.

## Changes

- Load crypto context automatically when Market opens. Label it as global crypto context, independent of the selected equity region.
- Prioritize global metrics, cache global and trending responses independently for five minutes, and coalesce concurrent page requests within the API process.
- Retain the last successful observation for up to 24 hours as fallback. It is used only when refresh fails, with stale status, preserved fetch/source dates and an explicit warning. A successful section is returned even if its companion is unavailable.
- If neither section has any data, return a provider error rather than a fabricated successful empty response. Provider budget and cooldown rules remain enforced.
- Preserve visible data while refreshing or after a refresh error. Display source/fetch dates and partial-data warnings.
- Treat CoinGecko market cap as USD before conversion to the selected display currency. Use compact formatting and responsive metric/trending grids.
- Add crypto.context_loaded and crypto.context_section_failed structured diagnostic events.

## Verification

- Backend: 52 files / 201 tests passed, including five new crypto context tests for coalescing, cache reuse, shared-budget exhaustion, cooldown fallback, all-unavailable errors and HTTP 429 handling.
- Browser: all 23 tests passed. The crypto regression was rerun after final formatting and verifies automatic loading, USD→INR conversion, partial-data warning and preservation of metrics after HTTP 502 refresh failure.
- Backend/frontend builds, backend lint and targeted frontend lint passed. Existing Node/Vite version/config warnings remain; build succeeds.
- Live endpoint returned HTTP 200 with both sections available, no warnings and 15 trending coins. Global source observation: 2026-11-18T09:09:20Z; section retrievals approximately 09:09:58Z (14:39 IST).
- Browser verified the populated panel after reload without clicking Load, including dominance, converted market cap and trending list.
- Screenshot: workspace review-evidence/crypto-context/loaded.png.

Freshness and availability still depend on CoinGecko. The fallback is a labeled previous observation, not a substitute live feed.
