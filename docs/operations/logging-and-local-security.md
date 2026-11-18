# Operational logs and the local API boundary

## Find a request

The API, scheduled worker and AI worker each append structured JSON lines to `backend/logs/aureon-<PID>.jsonl` when launched from `backend/`. `LOG_DIR` overrides this directory. Files are created with mode 0600, directories with 0700, and `logs/` is ignored by git. The console remains readable. `LOG_LEVEL` controls verbosity.

Each HTTP response has `X-Request-Id`. Chat generates a reference before sending, shows it under Request details, and records elapsed time and completion/failure. The same request ID travels through the Redis Claude queue to its worker. Operational logs contain phase metadata, not the conversation contents.

From the repository root:

```sh
rg 'YOUR-REQUEST-ID' backend/logs/*.jsonl
rg '"event":"job\.|"event":"asset\.' backend/logs/*.jsonl
```

| Events | What they identify |
| --- | --- |
| `http.completed` | Method, route template, status, duration, aborted connection |
| `security.request_blocked`, `request.error` | Rejected origin/Host or application failure |
| `chat.received`, `chat.context_loading`, `chat.context_loaded` | Request accepted, stored context retrieval and input sizes |
| `ai.completion_started`, `ai.provider_queued` | Feature/provider and completion job ID |
| `ai.cli_started`, `ai.cli_completed`, `ai.cli_failed` | CLI execution lifecycle and duration |
| `ai.provider_completed`, `ai.provider_failed` | Provider completion or failure |
| `ai.completion_saved`, `chat.completed` | Persisted generation ID and reply readiness |
| `ai.analysis_queued`, `ai.analysis_started`, `ai.analysis_completed`, `ai.analysis_failed` | Asset-analysis workflow |
| `job.queued`, `job.dispatched`, `job.started`, `job.completed` | Dispatch task ID, database log ID, execution and duration |
| `asset.refresh_step_completed`, `asset.refresh_step_failed` | Quote/history/fundamentals/news step and timing |
| `news.fetch_started`, `news.provider_completed`, `news.fetch_completed` | News provider attempts and article counts |

Use `request_id` across API and Claude worker files; use `job_id`, `task_id`, `log_id` and `generation_id` to connect work to Settings → History and stored results. Scheduled jobs receive a job context even without an HTTP request. Legacy queued jobs created before tracing have no request ID; their job IDs still identify them.

## Logging rules

Use the existing Pino logger and a stable event name. Log statuses, counts, durations and identifiers. Do not log complete requests, responses, prompts, evidence, credentials, headers, query strings, imported financial files or portfolio contents. Sensitive structured fields are redacted centrally. Error logs retain error type/code and source frames; raw messages are excluded because provider messages can contain credentials or user content. Do not interpolate those contents into a log message.

Operational logs are separate from existing AI-generation/audit database records. This change does not purge historical records or change their existing persistence policy. Log files are append-only and not automatically expired or size-rotated: configure host log rotation/retention for long-running deployments. Docker console logs already have bounded rotation in Compose. Avoid publishing local log files indiscriminately.

## Local-first security

- API and local Vite dev server default to IPv4 loopback. Vite fails on an occupied port and uses the explicit IPv4 API target.
- Docker listens on its internal interfaces, but published database, Redis, backend and frontend ports bind to host loopback.
- API middleware rejects untrusted Origin/Host and cross-site browser requests. `FRONTEND_BASE_URL` and comma-separated `CORS_ALLOWED_ORIGINS` explicitly configure trusted browser origins/custom ports. These are origin checks, not an authentication system or a CORS proxy. CLI requests without browser Origin remain supported.
- The broker's GET OAuth redirect callback remains reachable; Host validation still applies.
- API responses use no-store, nosniff, frame denial and a restrictive API CSP; Express version disclosure is disabled.
- JSON bodies have a 1 MB limit and malformed/oversized bodies return 400/413. Existing multipart imports retain their separate 25 MB file limit.
- Claude runs without a shell or tools, using stdin for prompts, with a bounded output and execution deadline. Its environment now includes only CLI/login, certificate, proxy and locale needs; unrelated database, Redis, broker and market-data credentials are not inherited.
- `CLAUDE_QUEUE_TIMEOUT_MS` defaults to 600000 (10 minutes, maximum one hour), bounding queue/event waiting separately from `CLAUDE_TIMEOUT_MS`. Timed-out waiting jobs are removed. Active work is left to its subprocess deadline rather than forcibly deleting its lock.

This remains a single-user local application. These controls do not turn it into an authenticated public Internet service.

References: [OWASP logging guidance](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html), [OWASP browser-origin/CSRF guidance](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html).
