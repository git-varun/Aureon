# Asset-page chat correction

The reported RELIANCE.NS answer exposed two independent bugs: assistant Markdown was rendered as literal text, and the AI treated omitted evidence fields as proof that page features were missing.

## Repairs

- Shared chat uses [react-markdown](https://github.com/remarkjs/react-markdown) for paragraphs, emphasis, code and lists. Raw HTML is skipped; images and arbitrary elements are not enabled. Existing session answers render correctly without regeneration.
- Asset Q&A includes a bounded implementation description of the asset page: quote/volume, 52-week range, technical signal and MACD, saved analyses, news, related themes and available actions. It explicitly states that this is not live DOM inspection or proof that every action has been tested.
- Evidence includes stored quote/history volume. History is reduced to the latest observation per UTC calendar day, at most 90 days from 900 stored rows, with the calculation window disclosed. Raw database observations are preserved. Equal prices, Sunday dates or absent calendar dates are insufficient to diagnose a storage bug without provider provenance and an exchange calendar.
- The prompt separates missing observations, expected unheld-asset states and confirmed implementation limits. A null portfolio filter does not mean that holdings were omitted; active portfolios are queried. Portfolio saving/return preferences do not imply per-asset SIP or target-tracking functionality.

## Verification

Live page inspection confirmed volume (15.9M), the 52-week range, RSI 75 and a SELL signal, MACD and page actions were already visible. The fresh Claude reply acknowledged those as present, treated the unheld asset correctly, and withdrew the unsupported calendar-error claims. Missing news and financial reporting dates remain source-data limitations; this patch does not invent those observations or retrospectively validate the historical price series.

Seven targeted backend tests and seven browser regressions passed, including daily-observation/volume context and safe Markdown rendering. Backend/frontend builds and changed-file lint passed. The full backend suite passed: 169 tests across 45 files. Browser proof: `/Users/rishav/Documents/ChatGPT/Aureon/review-evidence/full-market-review/reliance-chat-fixed.png`.
