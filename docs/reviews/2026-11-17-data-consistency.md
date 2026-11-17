# Cross-page data consistency repair

## Confirmed causes

- Quote details could fetch Yahoo while asset summaries and AI read an older DB quote. Existing quote rows were not updated by that read path.
- Quote writes accepted older observations; per-job Redis writes could cache the older incoming payload even after another writer had a newer observation.
- Portfolio snapshots/intelligence caches survived quote changes. The frontend used current holding values for total value but older snapshot values for invested/unrealized P&L.
- Day change was calculated using different anchors: history versus latest quote, sometimes falling back to the first-ever price as though it were a previous close.
- Asset detail displayed raw native-currency OHLC beside a converted header. Its chart request failures silently retained a previous period's series.
- Daily portfolio return was a hard-coded zero. FX was loaded once per browser session, while the server could use a newer rate set.
- Undated holdings imports overwrote existing quotes and stamped import time as if it were an observation. MF paths bypassed the canonical quote writer.
- Saved AI answers were dated at generation but did not expose the exact stored price used. Users could interpret historical research as a live recommendation.

## Implemented behavior

1. Canonical quote upsert accepts newer observations and explicit same-time corrections atomically. An older request cannot displace a newer quote. Real provider observations take precedence over undated import seeds. Nonpositive/nonfinite quotes are rejected.
2. Quote details persist provider results and return the canonical DB price/source/time. The independent Redis quote cache no longer overrides this API. Canonical quote changes invalidate the quote cache and affected portfolio snapshot/intelligence caches; raw incoming quote recaching was removed from jobs.
3. Asset header, quote panel and Terminal share a React Query quote keyed by symbol. Quote changes invalidate holding and asset-batch queries. Native OHLC is converted consistently with the display-currency header; charts retain their labeled native units.
4. Current invested value and unrealized P&L derive from the same holdings and FX rate set as current portfolio value. Missing quotes and cost/undated-import valuations are disclosed. Unrealized market P&L is unavailable when the necessary market data/costs are missing. Realized futures income remains explicitly snapshot-based.
5. Server portfolio calculations take one FX rate set per valuation. Browser FX refreshes every five minutes and on normal query refocus; the currency menu discloses fallback rates. This does not turn estimated fallback FX into verified live rates.
6. Daily portfolio return is null/unavailable until a cash-flow-aware series exists; the UI stops displaying a fabricated 0%. Historical portfolio value still includes deposits/withdrawals and is not a time-weighted investment return.
7. Shared day change uses the canonical quote and a positive prior UTC-day observation within seven days; missing comparisons stay unavailable. Catalog comparisons use the same age bound. Provider screener/crypto change fields retain their provider-specific meaning.
8. Stored daily chart fallback reduces repeated observations to the latest per UTC calendar day. Invalid stored prices are excluded from chart/technical/evidence calculations. The raw history is not destructively deleted or rewritten to manufacture agreement. Asset chart loading/error/empty states are keyed by ticker/period, without old-series fallback on failure; last chart-bar date/native currency are shown.
9. Per-asset signals prefer the same bounded daily technical calculation as AI evidence. Insufficient-history fallback is explicitly described as a saved indicator snapshot. Batch snapshot signals retain their real snapshot date rather than receiving a new read timestamp.
10. MF scheduled and directory updates reject older NAVs and invalidate portfolio caches. An undated Groww export no longer updates an existing quote. Remaining imported seed values are unverified observations with no asserted source date; a real provider can supersede them.
11. New saved asset analyses retain price value, native currency, source and observation time. Older analyses remain labeled saved research snapshots without inventing missing historical evidence. Chat replies are labeled saved replies with receipt time when available.

## UTC verification and correction

The quote table uses timestamp-without-time-zone fields with UTC values. Live verification caught a PostgreSQL-session conversion in the new raw upsert's Date bind: the demo's RELIANCE observation shifted by 5.5 hours. The writer now binds explicit UTC field strings, and holding quote timestamps are no longer reinterpreted as session-local time. A regression explicitly sets Asia/Kolkata inside a DB transaction and checks exact UTC preservation. The single verification-affected demo RELIANCE row was restored using its exact symbol, price and known old/new times; no blanket legacy timestamp shift was performed.

## Evidence

- **173 backend tests across 46 files passed.** New integration tests compare canonical quote, asset detail, holding valuation, AI evidence and portfolio arithmetic; reject older observations and stale cache values; preserve UTC with a non-UTC DB session; prioritize real data over an import; and avoid a first-ever daily-change fallback. AI worker tests verify persisted price metadata.
- **10 browser regressions passed.** The new price test deliberately returns header seed 100 versus quote 125 and verifies the header uses 125; quote OHLC uses display currency; a failed timeframe shows Retry instead of the prior chart. A portfolio test deliberately returns a stale snapshot and verifies current holdings yield value $250, cost $180 and unrealized P&L $70.
- Backend/frontend production builds passed. Backend lint and edited frontend files passed. V4Context retains its existing component-export Fast Refresh rule finding; targeted lint with only that existing rule disabled passed.
- Public live RELIANCE comparison: asset header/API **INR 1,367**, canonical quote **INR 1,367**, latest chart close **INR 1,367**. Quote timestamp **2026-11-17 09:58:11 UTC / 15:28:11 IST**, source Yahoo. Stored daily comparison **+1.65%**. Screenshot and endpoint comparison are saved under `/Users/rishav/Documents/ChatGPT/Aureon/review-evidence/data-consistency/`.

## Differences that must remain explicit

A daily chart bar uses the session/period start as its x-axis timestamp; that is different from the latest-trade timestamp. Historical closes, current quotes, reporting-period fundamentals, analyst targets, technical signals, and saved AI research measure different things and need not agree in action or date. RSI-based SELL, analyst consensus BUY and an AI HOLD can legitimately coexist; do not force different methods to one action. Existing historical observations without sufficient provenance or an exchange calendar cannot be conclusively classified as erroneous solely from a weekend date, gap, or equal prices.

This repair verifies shared calculations and selected live public-data flows. It does not certify every provider, historical tick or personal portfolio as externally reconciled, supply missing news/reporting dates, regenerate past AI answers, or replace missing FX/market observations with invented values. No personal holdings were sent externally for these checks.
