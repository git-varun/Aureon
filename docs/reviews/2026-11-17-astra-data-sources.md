# Market-data source R&D — Astra-assisted review

The review distinguishes free public access from open-source software and from unrestricted data licensing. The implementation reuses the existing adapters, Prisma, BullMQ, csv-parse, Zod and yahoo-finance2; no new dependency was installed.

| Source | Verified capability / constraint | Decision |
|---|---|---|
| AMFI | Official bulk NAV file provides scheme code, ISINs, name, plan, option, NAV and publication date. [Official download page](https://www.amfiindia.com/net-asset-value/nav-download), [bulk feed](https://www.amfiindia.com/spages/NAVAll.txt). | Primary Indian mutual-fund discovery/latest-NAV source. The live import saved 17,975 ISIN records and dated NAV observations in one bulk-feed workflow. Preserve Direct/Regular, Growth/IDCW and reinvestment distinctions; do not substitute similar fund names. Some records have old NAV dates, which remain visible. |
| MFapi | Free no-key JSON scheme directory/search/history. Pagination/date filters documented; rate-limited without a published numeric quota. [Documentation](https://www.mfapi.in/docs/). | Cached, bounded, serial directory pagination and history by exact scheme code. The live directory returned HTTP 429; AMFI was verified and used as the lower-request primary fallback. Scheme history remains best-effort and errors are surfaced. |
| Yahoo | Unofficial API/library; exchange coverage and delays vary. [Yahoo exchange/data policy](https://help.yahoo.com/kb/finance/article-exchanges-data-delays-sln2310.html), [library documentation](https://jsr.io/@gadicc/yahoo-finance2/doc/modules/quote). | Bounded native chart endpoint supplies genuine OHLC and quote observations; cached US predefined gainers/losers snapshots improve coverage beyond tracked holdings. SDK fallback uses the supported query-host option and abort deadlines. Retain source dates and unavailable states. Do not describe Yahoo as unlimited or guaranteed. |
| NSE official MCP | Official page describes free/no-key informational access, near-real-time delay, EOD history and bulk snapshots; use restrictions and unadjusted-history semantics apply. [Official documentation](https://www.nse.in/nse-mcp). | R&D candidate for personal EOD/quote enrichment. Not installed or substituted blindly: validate protocol, schemas, current terms and symbol mapping before replacement. Existing NSE cookie requests now have deadlines and a short transport-failure cooldown. |
| Licensed exchange APIs | NSE offers subscription real-time/EOD/history products; BSE API portal requires registration and contractual access. [NSE products](https://www.nse.in/static/market-data/real-time-data-subscription), [BSE portal](https://marketdata.bseindia.com/). | A supported worldwide/exchange-wide real-time security master cannot be promised from free fallbacks. Current coverage is explicit in the UI. |
| SEC EDGAR | Official no-key company filings/XBRL; CIK identity, declared identifying User-Agent and access limits. No quote feed. [API documentation](https://www.sec.gov/search-filings/edgar-application-programming-interfaces), [access policy](https://www.sec.gov/about/webmaster-frequently-asked-questions). | Possible future US company-fundamental enrichment. No unauthenticated policy-value inference and no fabricated contact identity were added. |

## Insurance

Insurance-company shares are ordinary exchange-traded equities. Personal policies are not tradable quotes: value depends on the policy, premiums, units, loans, bonuses and surrender terms. Keep manual/statement-based records or use an explicitly authorized insurer/repository integration. [IRDAI repository FAQ](https://old.irdai.gov.in/ADMINCMS/cms/NormalData_Layout.aspx?mid=9.7.4&page=PageNo2061).

ULIP fund NAVs can be public but use insurer-specific fund identifiers (SFIN), not an AMFI scheme code or stock ticker. Policy fund value also requires units; it is different from surrender value. [LIC NAV](https://www.licindia.in/web/guest/plan-nav1), [HDFC Life NAV](https://www.hdfclife.com/nav-summary). No universal free insurance-policy pricing API was verified or represented as implemented. The existing manual insurance asset workflow remains the appropriate fallback.

US life policies are likewise contract-specific; term and permanent policies differ in cash-value treatment. [NAIC buyer guide](https://content.naic.org/sites/default/files/publication-lig-lp-consumer-life.pdf).

## Identifier and chart policy

- Canonical identity stays exchange-specific: Yahoo needs `.NS` / `.BO`; the NSE adapter receives the bare NSE ticker. `.BS` is accepted as an alias for `.BO`. Ambiguous bare Indian tickers require an explicit listing.
- US share-class aliases such as `BRK.B` resolve to the stored Yahoo-compatible `BRK-B`. Fund ISINs retain a fund identity and scheme code; they do not receive stock exchange suffixes.
- Display actual source/publication times. Retrieval time is not a NAV date or proof of a fresh traded price.
- Genuine OHLC uses raw close with raw open/high/low. Do not manufacture candles from close-only NAV/history samples. Line/area remain available for such sources.
- Basket performance is explicitly local-currency price performance over covered constituents; dividends, fees and FX are excluded. It is not a personal-portfolio return or an optimized allocation.
