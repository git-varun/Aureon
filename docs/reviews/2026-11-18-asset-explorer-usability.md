# Asset Explorer usability — 18 November 2026

The explorer was difficult to discover below indices, movers, crypto, sectors and themes. Its small, low-contrast controls and eight-column table gave space to AI ratings and charts that often had no data.

## Changes

- Moved the explorer above the market overview sections and added an “Explore assets” shortcut near the page header.
- Replaced inline explorer markup with a focused component and scoped stylesheet. The surrounding Markets sections retain their existing behavior.
- Added a larger search field, visible focus states, explicit dark select styling, higher-contrast text, clearer spacing and stronger asset identity.
- Grouped country/region, exchange and sector filters under visible labels. Asset types use toggle buttons; active filters have individual removal controls and a complete reset.
- Simplified the results table to asset, market/type, price with dated source, day change, market cap and an explicit Terminal link. Removed empty AI-rating and sparkline columns from the explorer.
- Preserved server-side full-catalog search, filters, sorting and ten-row pagination. Filter/sort changes reset to page one. Loading and failed requests have separate, recoverable states; clicking an already active filter does not leave results stuck loading.
- Search supports Escape to clear and leave the field. Table headers expose sorting state to assistive technology. Missing quotes remain explicit rather than appearing as zero prices; observation dates include the year.
- At phone widths, results become cards with visible asset actions. Filters fit two columns, and a mobile sort selector preserves sorting when table headings are hidden.

## References

Used the grouping of filters and results described in [TradingView’s screener workflow](https://www.tradingview.com/support/solutions/43000718885-tradingview-screeners-walkthrough/) and the explicit filter/reset pattern in [justETF’s screener](https://www.justetf.com/en-be/tutorial/etf-search/filter-etfs-with-the-etf-screener.html). The implementation keeps Aureon’s existing dark palette and gold accents; it does not embed either service or transmit portfolio data to them.

## Verification

- Full existing asset/Market/Terminal/Settings/chat browser suite plus five Explorer regressions: 30 passed.
- Explorer regressions cover query parameters, pagination reset, sorting, country/exchange/sector/type filtering, Escape, repeated active-tab selection, empty results, retry, missing quotes and phone-width navigation.
- Checked the running application visually on desktop and at 390px phone width, including a real RELIANCE search and quote provenance.
- Final frontend production build and changed-file ESLint checks passed.

Screenshots are stored locally in `/Users/rishav/Documents/ChatGPT/Aureon/review-evidence/asset-explorer/desktop.jpg` and `mobile.jpg`.
