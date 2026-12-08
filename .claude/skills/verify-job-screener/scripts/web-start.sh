#!/usr/bin/env bash
# Starts `job-screener web --cache-only` from this worktree on a free port, in the background, and waits until
# it answers. Usage: web-start.sh [--port N]   (default: first free port from 4400; never 4317)
# Writes the PID, port and evidence folder to the state folder; web-stop.sh reads them.
source "$(dirname "$0")/lib.sh"
guard_worktree
PORT=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --port) PORT="$2"; shift 2 ;;
    *) die "unknown argument $1" ;;
  esac
done
[[ -n "$PORT" ]] || PORT="$(free_port)"
guard_port "$PORT"
port_busy "$PORT" && die "port $PORT is taken. Pick another with --port."
[[ -d "$ROOT/runs" && -d "$ROOT/data" && -d "$ROOT/.cache/web" ]] || die "runs/, data/ or .cache/web missing; run prepare.sh first"
if [[ -f "$STATE_DIR/server.pid" ]] && kill -0 "$(cat "$STATE_DIR/server.pid")" 2>/dev/null; then
  die "a verify server from this worktree is already up (PID $(cat "$STATE_DIR/server.pid")). Run web-stop.sh first."
fi

mkdir -p "$STATE_DIR"
OUT="$(new_evidence_dir web)"
# --max-jobs 2 keeps a run started from the page to a few model calls.
cd "$ROOT"
JOB_SCREENER_PORT="$PORT" nohup bun src/cli.ts web --cache-only --max-jobs 2 > "$OUT/server.log" 2>&1 &
echo $! > "$STATE_DIR/server.pid"
echo "$PORT" > "$STATE_DIR/server.port"
echo "$OUT" > "$STATE_DIR/evidence"
PID="$(cat "$STATE_DIR/server.pid")"

# Ready means the API answers and says cache only. The page is built before the server listens.
for _ in $(seq 1 120); do
  if ! kill -0 "$PID" 2>/dev/null; then
    cat "$OUT/server.log" >&2; rm -f "$STATE_DIR/server.pid"; die "the server exited while starting (log above)"
  fi
  STATE="$(curl -sf -H "Host: localhost:$PORT" "http://127.0.0.1:$PORT/api/state" 2>/dev/null || true)"
  if [[ -n "$STATE" ]]; then
    if [[ "$STATE" == *'"cacheOnly":true'* ]]; then
      say "ready    http://localhost:$PORT  (PID $PID, cache only)"
      say "evidence $OUT"
      exit 0
    fi
    "$(dirname "$0")/web-stop.sh"; die "the server on $PORT is not cache-only; stopped it"
  fi
  sleep 0.5
done
"$(dirname "$0")/web-stop.sh"; die "no answer on port $PORT after 60s (see $OUT/server.log)"
