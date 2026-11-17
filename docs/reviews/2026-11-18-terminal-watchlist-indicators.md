# Terminal watchlist and technical-indicator repair

## Watchlist causes and fixes

Terminal converted UUID watchlist IDs to Number, producing an invalid identifier. Create-and-add retained the empty create response instead of the populated add-symbol response. An optimistic local membership overlay concealed request errors and never reconciled the parent list data. Errors were swallowed.

The replacement dialog uses native labeled checkboxes, a clear create-and-add form, pending/disabled controls, error feedback, Escape, focus trapping and focus restoration. UUIDs stay strings. Parent state accepts complete API responses only after confirmed saves. If list creation succeeds but adding the symbol fails, the created empty list remains available and the error tells the user to select it to retry; the UI does not claim membership.

Live isolated-demo verification on NIFTY 50 (`^NSEI`): an existing membership loaded correctly; created **Terminal check 18 Nov**, confirmed its checked membership, closed and reloaded, and saw **Saved in No, Terminal check 18 Nov**. The original existing list was not removed.

## Technical causes and implementation

The old panel read `rsi`, MACD and ATR from a signal response that exposes `rsi_14` and action metadata. It never fetched the technical endpoint and was collapsed under Secondary. ATR was a placeholder. The whole calculation endpoint also rejected shorter histories because of one shared 26-day cutoff, and a raw row limit could be exhausted by intraday repeats.

The visible Technical indicators panel now reads the actual technical endpoint, independent of AI generation. Calculations run in Aureon:

| Measure | Input / availability |
|---|---|
| RSI 14 | Existing exponentially smoothed RSI function; 15 closes. Constant-price RSI is undefined and disclosed. |
| MACD 12/26/9, signal and histogram | Existing EMA/MACD functions; at least 35 closes to cover the slow and signal warm-up. Histogram is MACD minus signal. |
| SMA 20 / 50 / 200 | Arithmetic mean over the matching daily close window. |
| EMA 20 | Existing EMA routine, requiring at least 20 observations. |
| Bollinger 20 | SMA ±2 population standard deviations over 20 closes. |
| Daily volatility | Existing sample standard deviation of daily percentage returns, displayed as a percentage; minimum 3 closes. |
| ATR 14 | True range from real high/low/previous-close observations, SMA initialization and Wilder smoothing. Needs 15 consecutive valid HLC bars. No synthetic high/low values from close-only prices. |

Stored history is selected as the latest positive, finite close per UTC date, directly in SQL, capped at 250 daily observations. It does not require a LatestQuote row to use valid stored history. The existing bounded chart adapter can enrich daily history and provides genuine OHLC; if that source is unavailable, close-based indicators can still work. Each missing indicator has its own explicit reason instead of blocking all available values.

Daily indicator cadence, sample size, observation time, native price units, ATR bar date and methodology are visible. These daily calculations do not change to intraday when selecting a chart timeframe. Signal reads follow the refreshed technical history, and Asset detail fetches technical enrichment before its signal read so both use the same stored daily input.

ATR method was checked against the primary [TA-Lib ATR implementation](https://github.com/TA-Lib/ta-lib/blob/main/src/ta_func/ta_ATR.c). Aureon reuses its existing functions; no new package dependency was added.

## Live calculated Nifty observations

With 250 daily closes, the panel displayed RSI **78.1**, MACD **634.8222**, signal **441.9432**, histogram **192.879**, SMA20 **23,869.03**, SMA50 **23,385.96**, SMA200 **23,992.91**, EMA20 **24,231.43**, Bollinger **21,688.21–26,049.85**, daily volatility **0.9%**, and ATR **316.74**. These are calculations over available observations, not independent certification of every historical provider record. The close series was dated 17 November; ATR's OHLC series was dated 16 November, both disclosed.

Earlier saved AI analysis remains an earlier snapshot. Different indicator inputs/windows can change current values; old AI text is not silently rewritten.

## Validation

- Formula tests cover known averages/bands, existing RSI/MACD equivalence, partial history, constant prices, ATR overnight gaps and absent HLC.
- An integration fixture with 2,000 intraday rows checks that all 20 daily closes remain accessible and usable without a current quote.
- Browser regressions cover create/add/remove with UUIDs, persisted membership after reload, failed-save rollback, keyboard close, populated technical fields, explicit short-history explanations and zero AI-generation requests for indicators.
- Backend and frontend builds and relevant lint passed. Final result: **179 backend tests across 47 files** and **12 browser regressions** passed. Logs are saved with the review evidence.
- Screenshots/logs: `/Users/rishav/Documents/ChatGPT/Aureon/review-evidence/terminal-watchlists-indicators/`.
