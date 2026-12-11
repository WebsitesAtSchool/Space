#!/usr/bin/env bash
# Space production update: pull → install → build → (re)start server.
# Build mode: 'server' (default) or 'static' — pass as $1.
# Optional: export SPACE_SCRUB_SEED for per-deployment token variation
# (unset is internally consistent; finalize falls back to config.buildId).
# Usage: PORT=6060 scripts/update-prod.sh [server|static]
set -euo pipefail
cd "$(dirname "$0")/.."

MODE="${1:-server}"
case "$MODE" in server | static) ;; *) echo "mode must be server or static" >&2; exit 1 ;; esac
PORT="${PORT:-6060}"
PIDFILE=".server.pid"
LOG="${SERVER_LOG:-server.log}"

echo "[update] pulling…"
git pull --ff-only origin main

echo "[update] installing…"
if command -v bun >/dev/null; then
	bun install --frozen-lockfile
else
	npm install --no-fund --no-audit
fi

echo "[update] building ($MODE)…"
if command -v bun >/dev/null; then
	bun scripts/build.mjs "$MODE"
else
	node scripts/build.mjs "$MODE"
fi

echo "[update] lightspeed audit gate…"
npx vitest run tests/build/lightspeed-evasion.test.ts --reporter=dot 2>&1 | tail -3

echo "[update] restarting server on :${PORT}…"
if [ -f "$PIDFILE" ] && kill -0 "$(cat "$PIDFILE")" 2>/dev/null; then
	kill "$(cat "$PIDFILE")" && sleep 1
fi
PORT="$PORT" nohup npx tsx index.ts > "$LOG" 2>&1 &
echo $! > "$PIDFILE"
sleep 4
kill -0 "$(cat "$PIDFILE")" && echo "[update] server up (pid $(cat "$PIDFILE"), log $LOG)"
curl -sf -o /dev/null "http://127.0.0.1:${PORT}/" && echo "[update] health check OK" || {
	echo "[update] WARNING: health check failed — see $LOG"; exit 1; }
