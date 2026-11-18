# Code quality, navigation, security and diagnostic logging

## Delivered

- Removed the desktop account popup, mobile account drawer, associated state/effects and their unused CSS. Settings is a direct navigation action. Mobile Settings stays visible beside scrollable navigation links.
- The main shell shows one active portfolio. Switching and existing create/rename/archive controls live together in Settings → Management, as requested. Existing portfolios and records are preserved.
- Replaced Morgan raw access logs with one structured Pino request middleware and removed Morgan plus its type package from dependencies/lockfile. Logging is centralized rather than duplicated in every route.
- Added owner-only persistent JSONL logs, request IDs using AsyncLocalStorage, correlated chat/CLI/analysis events and worker/data-refresh lifecycle events. Chat exposes request reference, duration and completion/failure while preserving a failed question for retry. Stored chat data is validated before rendering.
- Added loopback defaults, origin/Host checks, API response headers, controlled JSON body errors and constrained Claude subprocess environment. Maintained no-shell/no-tools CLI operation. News refresh resolves an existing exact asset identity before making provider calls.
- Recovered a stale analysis active for almost two hours, drained the queued analyses and verified idle AI queues. Added bounded completion-event waiting, with tests that preserve active work while removing timed-out waiting jobs.

## Verification

- Full backend suite: 51 files / 196 tests passed. Includes redaction, concurrent request-ID isolation, browser-origin/Host rejection, payload limits, CLI environment isolation, queue tracing and timeout behavior.
- Final focused security/logger suite: 6 tests passed after formatting/redaction updates.
- Full browser suite: all 22 passed, including direct Settings, switching in Management, request references/failure retry and mobile navigation. Final three affected browser tests were rerun after keeping mobile Settings visible.
- Backend/frontend builds, backend lint and targeted frontend lint passed. Existing Vite/Node-version warning remains; build succeeds.
- Live public-sector chat: HTTP 200 with a real Claude reply and shared request ID `e10a5eca-b3d7-48cf-9264-0da47ecc4500`; completed in approximately 9.5 seconds. Verified phase events across the API and AI worker JSONL files without logging prompt/answer contents.
- Live same-origin request returned 200 with request ID and nosniff header; foreign origin returned 403. A fake query-string marker was absent from all runtime JSONL files. Compose configuration validation passed.
- Runtime log files checked as 0600. API, scheduled worker and AI worker restarted with the changes. Screenshot: workspace review-evidence/code-quality/settings.png.

See [operating guide](../operations/logging-and-local-security.md) for event meanings, search commands, configuration and the limits of local security/log retention.

## Further cleanup boundaries

The large Settings and ThemeDetail files remain candidates for extraction by feature, using their existing regression tests. This change removes the obsolete navigation code and improves cross-cutting boundaries without rewriting unrelated domain calculations. No claim is made that every dependency or every line has undergone a complete security audit. Existing AI database retention is unchanged; runtime file rotation/retention remains a host deployment setting.
