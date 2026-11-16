# Asset information and Claude AI implementation

Completed 16 November 2026, following the focused asset/AI plan and GPT Astra's architectural and final code reviews.

## Delivered

- One fundamentals refresh service for scheduled and on-demand requests, including the previously omitted Yahoo financial fields, pence-normalized price ranges, company-name hydration, field-level provenance, and preservation of older observations on partial refresh.
- Fundamentals now reference the asset identity, enabling non-held research assets to retain data. A Prisma migration adds provenance and refresh status and refuses to discard unidentified observations.
- Explicit asset-data refresh outcomes for quotes, fundamentals, history, and news; coverage, timestamps, errors, and unsupported metrics are visible. Refresh reloads dependent asset-page sections.
- Canonical exchange identities retained through holding navigation; unambiguous legacy display tickers resolve to stored assets, while ambiguous exchange matches require an explicit symbol.
- Shared evidence for asset analysis, portfolio briefings, and Q&A: currency, wallet/portfolio identity, sources, dates, fundamentals, history, news, and missing data; archived portfolios excluded.
- Claude CLI primary provider with standard local authentication, tools/customizations disabled, stdin transport, bounded execution/output, Draft-7 structured output, model/usage capture, and explicit failure classification. Existing Gemini/Groq mode remains available.
- All Claude completions route through the native host worker, including requests from a Docker-hosted API or scheduled worker. Queue wait time is distinct from the subprocess execution deadline.
- Durable, deduplicated asset-analysis jobs, saved result/history, retry after failure, read-only retrieval, and consistent frontend rendering through TanStack Query. Reading or polling a result never launches a model.
- Shared Zod contracts and evidence checks. Unsupported directions/citations are rejected; syntax and token matching are no longer presented as proof of factual accuracy. Generated research never automatically records an executed trade.
- Active provider/host-worker status in Settings and operational instructions in [AI_SETUP.md](../../backend/AI_SETUP.md).

## Verification

- Backend build, backend lint, and API/worker script typechecks: passed.
- Backend suite: **134 tests passed across 35 files** using disposable PostgreSQL and Redis.
- Frontend production build: passed.
- Headless browser regressions: **4 passed**: one-click rendering/read-only reload, refresh visibility, visible/retryable failure, and exchange-specific holding navigation.
- Fresh-database migration: passed; schema drift comparison with final Prisma schema: empty.
- Public Yahoo/AAPL check: returned the previously omitted EPS, 52-week range, liquidity ratios, and margins.
- Live synthetic HTTP → Redis → authenticated Claude CLI → PostgreSQL → retrieval check: passed, one generation, saved result, no trade. No real portfolio data was sent in verification.
- GPT Astra's final narrow review found the earlier must-fix findings addressed.

Full frontend lint still reports inherited issues. Comparison with the original checkout found **24 remaining errors versus 39 originally, with no introduced errors**. These are outside the focused asset/AI work; the new API/test configuration recognizes Node globals and excludes generated browser artifacts.

## Run in the user's environment

Install dependencies, deploy the new migration against the intended application database, configure matching provider/model and Redis settings, and run `bun run worker:ai` on the machine where Claude is logged in. See [AI_SETUP.md](../../backend/AI_SETUP.md). Verification used disposable services, not the user's portfolio database. No runtime secrets or personal `.env` files were created or overwritten.

The earlier general-program review's ledger, account reconciliation, and return-accounting work remains separate from this focused implementation. Market-data coverage still depends on the selected providers and asset class; unavailable observations are disclosed rather than invented.
