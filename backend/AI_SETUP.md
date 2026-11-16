# Personal Claude AI setup

Aureon uses Claude Code through a native AI worker. The API and ordinary worker may run in Docker; all Claude requests are forwarded over Redis to the authenticated host worker. `worker:ai` consumes both asset-analysis and Claude-completion queues. No model request executes a trade.

## Start

1. Install dependencies in `backend` with `bun install`. Apply migrations with `bunx prisma migrate deploy` using the database you intend to upgrade. The new migration preserves observations and refuses to proceed if fundamentals reference unknown asset identities; audit those IDs if it reports an orphan.
2. Log into the installed Claude CLI using `claude auth login`. A normal subscription login is supported. Do not copy OAuth tokens into Aureon's settings or database.
3. Configure `backend/.env`:

```dotenv
DATABASE_URL=postgresql://USER:PASSWORD@127.0.0.1:5433/aureon
REDIS_URL=redis://127.0.0.1:6378/0
SECRET_KEY=YOUR_EXISTING_MASTER_KEY
AI_PROVIDER=claude_cli
CLAUDE_CLI_PATH=claude
CLAUDE_TIMEOUT_MS=120000
# Optional: CLAUDE_MODEL=your-chosen-model
```

The host ports above are the defaults published by this repository's Docker Compose stack. For native PostgreSQL/Redis, use their actual ports. Retain the existing SECRET_KEY so saved provider credentials remain decryptable. If `claude` is absent from the worker's PATH, set CLAUDE_CLI_PATH to the absolute executable path.

4. From `backend`, run `bun run worker:ai` on the Mac with the Claude login. Run the normal API and scheduled worker as before. The API and host worker must use the same Redis database and matching provider/model settings.
5. In Settings → Providers, check the Active AI provider status. In an asset page, use **Refresh missing data**, then **Run AI analysis**. Saved results and their data gaps survive reload. GET requests never generate an analysis.

Claude executes locally and sends the prepared evidence to Anthropic. The adapter starts in safe mode with built-in and MCP tools disabled. It passes data on stdin, uses structured output, bounds runtime/output, and never uses shell interpolation. CLI subscription limits still apply.

To retain the old provider chain, set `AI_PROVIDER=gemini_groq` and configure enabled Gemini/Groq credentials through Settings. `worker:ai` is still needed for the asset-analysis queue; only the Claude-completion portion is unused in that mode.

## Data and recovery behavior

- Scheduled and on-demand fundamentals use one ingestion service. Missing fields preserve their own prior source and retrieval time; provider failure is surfaced and retained data is marked stale.
- Fundamentals belong to the asset identity and can persist for non-held research assets.
- Refresh reports separate outcomes for quotes, fundamentals, history and news. Unsupported fields are marked not applicable. Provider coverage can remain incomplete; Aureon does not invent missing data.
- Equity and crypto quote/indicator/news paths retain their established adapters. No technical-indicator library was introduced without a demonstrated need.
- AI evidence includes selected portfolio/wallet holdings, currency, dated sources, fundamentals, stored history and explicit gaps. It excludes archived portfolios.
- Identical evidence/provider/schema reuses a saved result or an in-flight job. Changing evidence produces a new analysis. A failed job can be retried explicitly.
- Advice is separate from the existing deterministic recommendation engine and execution ledger.

## Verification commands

```bash
# backend; tests require an isolated TEST_DATABASE_URL and REDIS_URL
bun run build
bun --bun node_modules/vitest/vitest.mjs run

# frontend; uses mocked API fixtures and headless Chrome/Chromium
bun run build
bun run test:asset-ai
```

The browser test configuration uses an installed macOS Chrome when present, or Playwright's Chromium. Set PLAYWRIGHT_CHROMIUM_EXECUTABLE to override the browser path. The tests verify one-click generation, read-only reload, data refresh visibility, and recoverable failure.
