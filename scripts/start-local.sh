#!/usr/bin/env bash
set -euo pipefail
umask 077

root="$(cd "$(dirname "$0")/.." && pwd)"
env_file="$root/backend/.env"
if [ ! -f "$env_file" ]; then
  echo "Missing backend/.env. Restore the existing local configuration before starting."
  exit 1
fi
command -v bun >/dev/null || { echo "Bun is required."; exit 1; }
cd "$root/backend"
runtime="$(bun --env-file="$env_file" -p 'process.env.AUREON_RUNTIME_DIR || ""')"
if [ -z "$runtime" ]; then
  echo "AUREON_RUNTIME_DIR is missing from backend/.env."
  exit 1
fi
mkdir -p "$runtime/logs"

# Test existing connections without printing URLs or secrets. Never initialize
# a replacement database or encryption key as a side effect of starting.
bun --env-file="$env_file" -e 'const {prisma}=require("./src/prisma"); try {await prisma.$queryRaw`SELECT 1`;} catch {console.error("Configured PostgreSQL is unavailable; start the local database service.");process.exitCode=1;} finally {await prisma.$disconnect();}'
if ! bun --env-file="$env_file" -e 'const Redis=require("ioredis"); const r=new Redis(process.env.REDIS_URL,{lazyConnect:true,retryStrategy:()=>null});r.on("error",()=>{});try{await r.connect();await r.ping();}catch{process.exitCode=1;}finally{r.disconnect();}' ; then
  if [ ! -x "$runtime/bin/redis-server" ] || [ ! -f "$runtime/redis.conf" ]; then
    echo "Redis is unavailable and the saved native Redis runtime is missing."
    exit 1
  fi
  "$runtime/bin/redis-server" "$runtime/redis.conf"
fi

api_up=false; jobs_up=false; ai_up=false; ui_up=false
if curl --silent --fail http://127.0.0.1:8010/api/v1/health >/dev/null; then
  api_up=true
  workers="$(bun -e 'const r=await fetch("http://127.0.0.1:8010/api/v1/market/status");if(!r.ok)throw new Error("Cannot inspect local workers");const s=await r.json();const online=n=>s.queues.some(q=>q.name===n&&q.workers>0);console.log([online("q_ingestion")&&online("q_watchlist_alerts")&&online("q_scheduled_jobs")&&online("q_bulk_jobs")?"jobs":"",online("q_claude_completion")&&online("q_ai_analysis")?"ai":""].join(" "))')"
  case " $workers " in *" jobs "*) jobs_up=true;; esac
  case " $workers " in *" ai "*) ai_up=true;; esac
fi
if curl --silent --fail http://127.0.0.1:3000 >/dev/null; then ui_up=true; fi
if [ "$api_up" = true ] && [ "$jobs_up" = true ] && [ "$ai_up" = true ] && [ "$ui_up" = true ]; then
  echo "Aureon and its workers are already running. UI: http://localhost:3000"
  exit 0
fi

pids=()
cleanup() {
  if [ "${#pids[@]}" -gt 0 ]; then kill "${pids[@]}" 2>/dev/null || true; fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
if [ "$api_up" != true ]; then AUREON_LOG_CONSOLE=false bun --env-file="$env_file" src/index.ts >"$runtime/logs/api-console.log" 2>&1 & pids+=("$!"); fi
if [ "$jobs_up" != true ]; then AUREON_LOG_CONSOLE=false bun --env-file="$env_file" scripts/startWorker.ts >"$runtime/logs/worker-console.log" 2>&1 & pids+=("$!"); fi
if [ "$ai_up" != true ]; then AUREON_LOG_CONSOLE=false bun --env-file="$env_file" scripts/startAiWorker.ts >"$runtime/logs/ai-worker-console.log" 2>&1 & pids+=("$!"); fi
if [ "$ui_up" != true ]; then (cd "$root/frontend" && exec bun --bun node_modules/vite/bin/vite.js --host 127.0.0.1 --port 3000) >"$runtime/logs/frontend-console.log" 2>&1 & pids+=("$!"); fi
ready=false
for attempt in {1..30}; do
  if curl --silent --fail http://127.0.0.1:8010/api/v1/health >/dev/null && curl --silent --fail http://127.0.0.1:3000 >/dev/null; then ready=true; break; fi
  sleep 1
done
if [ "$ready" != true ]; then echo "Startup failed. Check logs in $runtime/logs"; exit 1; fi
echo "Aureon: http://localhost:3000 | API: http://127.0.0.1:8010"
echo "Native PostgreSQL + Redis + Claude CLI; Ctrl-C stops app processes."
wait
