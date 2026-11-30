# Native local startup — no Docker

Verified on 19 November 2026. Aureon runs with Bun, native PostgreSQL, a loopback Redis service and the logged-in Claude CLI.

## Start or resume

```sh
cd /Users/rishav/Documents/ChatGPT/Aureon/implementation
./scripts/start-local.sh
```

Open [Aureon](http://localhost:3000). API: `http://127.0.0.1:8010`.

The launcher checks the configured database, starts the saved native Redis runtime if needed, and starts missing API/frontend/background/AI workers. It leaves already running services alone. Keep its terminal open; Ctrl-C stops only app processes started by that invocation. PostgreSQL and Redis retain their data. It does not initialize a replacement database or generate a new encryption key on startup.

The native PostgreSQL installation is the existing Homebrew PostgreSQL 14 service on port 5432. If it is stopped, start that existing installation with `brew services start postgresql@14`; this is not performed automatically by the launcher because the installation also serves other projects.

## Private configuration and state

- Environment: [backend/.env](/Users/rishav/Documents/ChatGPT/Aureon/implementation/backend/.env), with a matching private file in the original checkout at `/Users/rishav/Documents/Aureon/backend/.env`. Both are git-ignored and mode 0600. Never paste their contents into logs, issues or chats.
- Database: `aureon_local` on native PostgreSQL port 5432, owned by a dedicated non-superuser role. Its credentials are in the environment file.
- Redis: loopback port 6378, password-protected, append-only persistence. Saved binary, configuration, data and logs are under `/Users/rishav/Documents/ChatGPT/Aureon/implementation/data/local-runtime`. The environment's `AUREON_RUNTIME_DIR` points there. No Redis system startup service was installed.
- Private backups: `/Users/rishav/Documents/ChatGPT/Aureon/implementation/data/backups/native-initial-2026-11-19.dump` and matching `.env`, both mode 0600. These are a baseline of the **new** local setup, not a backup of the previous private holdings. Keep database backups and their matching encryption key together.
- Broker/API keys remain stored encrypted in the application database when configured through Settings. The environment encryption key must remain stable. No previous encrypted credentials were rekeyed or overwritten.
- Claude CLI: `/usr/local/bin/claude`, using the existing `claude.ai` login. No subscription key or login token was copied into the environment file. Both AI queues have a native worker.

Do not run destructive tests against this database. For the disposable test services used during verification, use explicit isolated settings:

```sh
cd /Users/rishav/Documents/ChatGPT/Aureon/implementation/backend
AI_PROVIDER=gemini_groq TEST_DATABASE_URL=postgresql://aureon_test@127.0.0.1:55439/aureon_provider_stabilization_test REDIS_URL=redis://127.0.0.1:55440/3 bun run test
```

Those test services are temporary; they are separate from the native app's persistent database and Redis. Never substitute the app database for `TEST_DATABASE_URL`.

## What was recovered, and what was initialized

The prior walkthrough's README referenced `/private/tmp/aureon-flow-demo.env`, database `aureon_flow_demo` on port 55439 and Redis logical DB 2 on port 55440. That private environment and native database cluster were absent in the locations checked. No existing Aureon database was found in native PostgreSQL. Docker has existing storage but was not inspected because its daemon was stopped; it was not required to build this native setup. This does not establish that every possible older backup is gone.

The user authorized creating an environment when the previous setup could not be located. A **new** persistent `aureon_local` database and key were created without replacing any existing database/role. The app has one empty portfolio labelled **Local portfolio — imports pending**. Previous private holdings, transactions, provider credentials and saved preferences are **not restored**. They require the original database/backup, reconnecting providers or reimporting source statements. No placeholder holdings were inserted.

The public catalog job completed with 55,594 instrument identities at verification time. Public AAPL search and a real Yahoo quote worked. One public-only AAPL analysis traversed API → Redis → native Claude worker → saved analysis and remained available after restarting all four app processes. No private statement or holding was sent in this check. First-run health may still disclose refresh jobs that have not run; this is separate from database/Redis/worker connectivity.

The startup configuration, key and database are now persistent rather than located in a temporary walkthrough directory. No schema reset, Docker volume change or automatic private-account sync was performed.

## Operational log retention

Structured logs now use the standard [Pino rolling transport](https://github.com/mcollina/pino-roll): rotate daily or at 10 MB, retaining four archives plus the active file per process. Rotation is approximate at write boundaries, so a single oversized log entry can exceed the threshold. Files are mode 0600 under the existing private log directory.

On startup and hourly, inactive Aureon JSONL files older than 14 days are removed; remaining closed-process files have a 200 MiB aggregate budget, newest first. Active processes, symlinks and unrelated files are excluded. PIDs that cannot be checked are conservatively treated as active. This policy bounds normal operational history rather than all files on disk. Existing console/startup diagnostics are separate; the local launcher disables duplicate structured console output, while interactive launches keep it unless `AUREON_LOG_CONSOLE=false` is set. Old private backups, source statements and database records are never log-cleanup targets.
