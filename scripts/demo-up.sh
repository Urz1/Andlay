#!/usr/bin/env bash
# Starts everything the phone demo needs: API (4061), voice service (4062), adb reverse.
# Usage: scripts/demo-up.sh [replay]   (add "replay" to also stream a demo bus)
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
LOGDIR=/tmp/andlay; mkdir -p "$LOGDIR"

up() { curl -fs -m 3 "http://localhost:$1/health" >/dev/null 2>&1; }

if ! up 4061; then
  [ -f apps/api/dist/server.js ] || pnpm --filter @inclusive-mobility/api build
  (set -a; . ./.env; set +a; PORT=4061 setsid nohup node apps/api/dist/server.js >"$LOGDIR/api.log" 2>&1 &)
fi
if ! up 4062; then
  (cd services/voice && setsid nohup .venv/bin/uvicorn server:app --host 0.0.0.0 --port 4062 >"$LOGDIR/voice.log" 2>&1 &)
fi
for i in $(seq 1 30); do up 4061 && up 4062 && break; sleep 1; done

if command -v adb >/dev/null && adb get-state >/dev/null 2>&1; then
  adb reverse tcp:4061 tcp:4061 >/dev/null
  adb reverse tcp:4062 tcp:4062 >/dev/null
  echo "adb reverse: ok"
else
  echo "adb: no phone connected (plug in the phone and re-run)"
fi

if [ "${1:-}" = "replay" ]; then
  (cd apps/api && API_URL=http://localhost:4061 setsid nohup node dist/demoReplay.js --city=addis-central-spine >"$LOGDIR/replay.log" 2>&1 &)
  echo "demo bus replaying (log: $LOGDIR/replay.log)"
fi

up 4061 && echo "API   4061: ok"   || echo "API   4061: FAILED (see $LOGDIR/api.log)"
up 4062 && echo "voice 4062: ok"   || echo "voice 4062: FAILED (see $LOGDIR/voice.log)"
