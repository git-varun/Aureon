# Regional Market, baskets, asset news and theme relationships

## Root causes and changes

- The discovery job imported India, US, crypto and mutual fund directories but omitted the already-defined European/Japanese/Hong Kong research universes. Europe and Asia had one stored index each. Discovery and market refresh now seed the existing curated regional catalogs without inventing prices or overwriting richer existing names. Market refresh includes representative regional listings as well as tracked, held and watchlisted assets. This is curated research coverage, not a complete listing directory for every exchange.
- A separate app (Prelude) started listening on IPv6 port 3000 while Aureon was bound to IPv4 127.0.0.1:3000. `localhost:3000` could reach Prelude and return empty 404s for Aureon APIs. Verified Aureon at http://127.0.0.1:3000; the other app was left running. Use that explicit IPv4 address for this local session. Different hostnames have separate browser storage; no database holdings are changed by switching addresses.
- Basket holding links used the nonexistent `/markets/terminal/...` route. Overview symbols, Holdings symbols and Open actions now open the exact `/assets/{symbol}` page. The normalizer also retains supplied constituent fields.
- AI generation previously queued only quote ingestion, so new baskets had no automatically populated history, financial observations or evaluation. It now queues the existing full constituent refresh job for each new basket, records queue failures, and exposes an active refresh task so the detail page polls and reloads its sections when it finishes. Existing manually requested basket refresh remains available.
- The theme API returned strings, while both asset UIs expected objects. It now returns theme IDs, names, descriptions and actual constituent weights. Removed the Terminal's invented 50% relevance and the asset page's synthetic zero return. Membership links open the related basket.
- Added Pearson correlation of dated asset and basket returns over a 90-day window, requiring at least 20 matched consecutive return pairs and nonzero variance. Missing history displays unavailable. The basket includes the asset itself; these are local-currency price returns excluding FX, dividends and fees, not an independent statistical factor model.
- News reads previously depended on scheduled ingestion. Added explicit Refresh news actions on Terminal and asset pages with visible provider errors. Shared article URLs now retain each provider-confirmed ticker association instead of being discarded for later symbols. Asset/news links work for catalog assets without a latest quote. Reads and links use exact comma-separated symbol membership, avoiding substring collisions. No enabled provider is reported as an error rather than an empty success. The new POST endpoint is included in the Postman inventory.
- Market context and worker status load independently, so a failed worker-status request cannot discard available coverage. Explorer index values use points instead of currency conversion.

## Live data repair and observations

- Europe: 77 catalog entries, first page has 10 quoted entries.
- Asia: 138 catalog entries, first page has 10 quoted entries.
- All regions: 55,961 catalog entries, first page has 10 quoted entries.
- Refreshed 20 representative European, Japanese and Hong Kong assets successfully (prices, histories, financial observations, news checks and evaluation).
- Refreshed 59 unique curated/saved basket constituents. Seven crypto assets reported unavailable fundamentals from configured providers; their quote/history/evaluation steps succeeded. Available data was retained. A successful news query can still return no matching articles.
- Verified capex basket with four priced holdings, 1-month returns, signals and observed fundamentals. P/E, P/B, yield, debt/equity and beta had 100% weight coverage; ROE had 50% weight coverage.
- LT.NS has four stored news articles and a named capex relationship with 25% weight; live correlation was approximately 0.46 over 58 matched returns.
- Browser verified Europe pagination, populated basket overview, Holdings → LT.NS asset page, and visible news/correlation. Screenshots are in workspace review-evidence/regional-baskets/.

## Validation

- Backend full suite: 49 files / 189 tests passed, including regional coverage, correlation and automatic full-refresh queueing for generated baskets.
- Final strengthened news tests: 4 passed, covering shared URLs, catalog-only assets and exact association rather than substring matches.
- Browser full suite: 19 passed. Four directly affected browser tests rerun after final UI changes: all passed.
- Backend/frontend builds, backend lint and targeted frontend lint passed. Pre-existing Vite Node-version/config warnings remain; production build succeeds.
- Local API and normal background worker were restarted with the changes. No broker holdings, API keys or enabled-provider settings were replaced.
