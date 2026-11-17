# Massive connector and Connections save fix

## Changes

Polygon's adapter now calls https://api.massive.com with Bearer authentication. Connections and onboarding display Massive. Existing encrypted credentials, enabled settings, routing IDs and scheduled jobs retain the internal `polygon` identity. Settings endpoints also accept `massive` as an alias. `MASSIVE_API_KEY` is supported, with legacy `POLYGON_API_KEY` fallback; stored credentials retain precedence.

The connection probe uses the ticker reference endpoint included in Basic, rather than the paid last-trade endpoint. A successful check establishes reference access, not real-time quote entitlement. Quotes use last trade where available and the genuine previous-session raw close after HTTP 403. Quotes retain provider observation timestamps rather than recording retrieval time as observation time; US share-class ticker spelling is converted for requests.

Saving or removing a key previously cleared the health result to null, then the row dereferenced `health.healthy`, causing the page-level retry screen. The row now handles null safely. Successful saves update the row in place, clear the password draft and display confirmation. Failed saves retain the draft and display an inline error. Save and Remove are separate actions; empty saves are disabled. Failed connection-list loads offer an inline retry.

## Verification

- Backend: 48 files / 185 tests passed, including six Massive adapter tests.
- Browser: all 13 regression tests passed, including check → save → check, no additional provider-list fetch on save, failed-save draft retention and successful retry.
- Backend and frontend builds passed; backend lint and targeted frontend lint passed.
- Live local API `POST /api/v1/config/providers/massive/health-check`: healthy true using the previously stored credential, without replacing it.
- Live adapter AAPL request: USD 352.78, observation 2026-11-16T09:00:00Z. This is an observed previous-session value, not a claim of a current trade price.
- Browser verified Massive label, saved-key presence and Check passed. Existing provider enabled=false was preserved.
- Screenshot: review-evidence/massive-connections/connection-passed.png in the workspace root.

Frontend build still reports the pre-existing Node 20.13 versus Vite supported-version warning; the production build succeeds.

## Official references

- [Polygon is now Massive; existing keys remain compatible](https://massive.com/blog/polygon-is-now-massive)
- [REST authentication](https://massive.com/docs/rest/quickstart)
- [Stock plan and reference coverage](https://massive.com/docs/rest/stocks/overview)
- [Last trade access and nanosecond timestamps](https://massive.com/docs/rest/stocks/trades-quotes/last-trade)
- [Previous-day bars and millisecond timestamps](https://massive.com/docs/rest/stocks/aggregates/previous-day-bar)
