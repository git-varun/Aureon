# Catalog, search, AI baskets and portfolio history repairs

Implemented the five requested flows in the local-first application. No schema migration or new dependency is required. Reused csv-parse, Zod, Prisma, BullMQ and the existing Claude CLI bridge.

## Changes

- Performance History now reads captured daily valuations as well as reconstructed trade history. Captured values take precedence and zero is valid. Reconstruction skips incomplete valuations and prices from later dates or more than seven days earlier. The chart uses INR, labels the series as portfolio value (including deposits/withdrawals), and offers a capture action when no valuations exist. This is not a cash-flow-adjusted investment return. Historical FX still follows the existing application conversion policy.
- Escape closes the global palette and restores focus without reopening it. The main trigger opens on click/Enter/Space or the existing keyboard shortcut.
- Global search accepts the API's symbol contract and searches all database assets by case-insensitive name or ticker. Late requests cannot overwrite newer queries. Search failures and loading are visible. Asset Explorer also searches on the server and applies its region before limiting results; missing changes display an em dash.
- Settings → Jobs → **Discover asset catalog** imports listing identities, company/coin names, exchanges, regions and asset classes from public Nasdaq, other US exchange, NSE and CoinGecko catalogs. It updates existing identities without replacing asset IDs, holding data or fundamental fields. Catalog-only assets remain untracked. Failures preserve completed sources and report source-specific errors in history.
- NSE session, quote and history requests now time out after 15 seconds. A live basket-enrichment check exposed an indefinitely blocked first NSE request that prevented Yahoo fallback and stopped every subsequent quote job.
- Manually queued jobs carry one task ID and JobLog through PENDING → RUNNING → SUCCESS/FAILED. The curated universe seeder no longer counts a rejected quote as a successful quote. Historical enrichment selects tracked, held or watchlisted assets rather than the entire newly enlarged catalog.
- Markets → **Generate AI baskets** calls the configured AI provider. The Run menu's former no-op also calls generation. Validated output supplies basket names, descriptions, thesis, risks, constituents, normalized weights and short reasons. Unknown/repeated symbols, duplicate names and invalid weights are rejected before writing. A transaction saves basket data and model/generation attribution. Earlier generations and manually created baskets are preserved.
- Saved AI constituents become tracked and enter the existing quote queue. Later fundamentals jobs cover quoted equities. Queue failures are reported as a warning while preserving saved baskets. Cards keep short descriptions; the detail page shows rationale, risk, weights, reasons and provenance.

## Validation

- Full backend regression suite: 155 tests / 41 files passed.
- Backend TypeScript and frontend production builds passed.
- Backend lint and lint on the search, chart, Markets, ThemeDetail and API files passed. The existing JobConfig state-synchronization and V4Context mixed-export lint findings are outside these fixes.
- Existing browser regression suite: 4 tests passed, covering saved AI answers, asset data refresh, failure/retry and exchange identity.
- Live catalog run in the isolated demo database completed in 10.5 seconds with the same task ID in the dispatch response and SUCCESS history entry: 5,593 new Nasdaq assets, 7,651 other US assets, 2,646 NSE assets and 21,854 crypto assets (37,744 inserted; an existing AAPL record was retained).
- Two live Claude CLI requests each generated five saved baskets (one through the UI button); the final run tracked and queued quotes for 29 constituents; inspected the generated names, thesis, risk, constituent reasons, model attribution and 100% weights in the UI.
- Main search returned Reliance assets despite an empty demo portfolio. Escape closed the palette and returned focus to the trigger. Asset Explorer returned seven matching NSE assets. The portfolio page displayed a real recorded zero valuation instead of a “not implemented” placeholder.

## Running and limits

The local demo runs at http://localhost:3000 with the API on port 8010, a normal worker and a separate Claude AI worker. It uses an isolated empty portfolio; live AI verification sends public catalog identities only, not personal holdings, quantities or costs.

Catalog coverage is limited to the supported public listing feeds; it is not a complete worldwide security master. Catalog import does not promise live prices, ratios or historical returns for every listing. Price and fundamental coverage depends on the configured providers, supported instruments and free-provider limits. Missing observations remain unavailable. One captured portfolio valuation is one point; it cannot establish historical performance. AI basket suggestions use a bounded catalog context and disclose that current valuations/performance were not supplied.

Public feed URLs:
- https://www.nasdaqtrader.com/dynamic/SymDir/nasdaqlisted.txt
- https://www.nasdaqtrader.com/dynamic/SymDir/otherlisted.txt
- https://archives.nseindia.com/content/equities/EQUITY_L.csv
- https://api.coingecko.com/api/v3/coins/list
