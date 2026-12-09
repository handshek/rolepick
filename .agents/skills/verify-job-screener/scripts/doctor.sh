#!/usr/bin/env bash
# Read-only: is this checkout, and the verify server if one is up, worth driving? Changes nothing.
# Usage: doctor.sh      Exit 1 when a check that blocks driving fails.
source "$(dirname "$0")/lib.sh"
bad=0
ok()   { say "ok    $*"; }
warn() { say "warn  $*"; }
fail() { say "FAIL  $*"; bad=1; }

say "repo  $ROOT ($BRANCH @ $(git -C "$ROOT" rev-parse --short HEAD))"
gd="$(cd "$ROOT" && cd "$(git rev-parse --git-dir)" && pwd -P)"; cd_="$(cd "$ROOT" && cd "$(git rev-parse --git-common-dir)" && pwd -P)"
[[ "$gd" != "$cd_" ]] && ok "linked worktree (not the owner's checkout)" || fail "main checkout: verify only from a linked worktree"
command -v bun >/dev/null && ok "bun $(bun --version)" || fail "bun not found"
command -v node >/dev/null && ok "node $(node --version) (runs the browser driver)" || fail "node not found"
[[ -d "$ROOT/node_modules" ]] && ok "node_modules installed" || fail "node_modules missing: bun install --frozen-lockfile"
runs=$(ls "$ROOT/runs" 2>/dev/null | grep -c '^20' || true)
pages=$(ls "$ROOT/.cache/web" 2>/dev/null | grep -c '\.json$' || true)
[[ "$runs" -gt 0 ]] && ok "runs/: $runs runs" || fail "runs/ empty or missing: prepare.sh"
[[ "$pages" -gt 0 ]] && ok ".cache/web: $pages cached pages" || fail ".cache/web empty or missing: prepare.sh"
[[ -f "$ROOT/data/boards.json" ]] && ok "data/boards.json present" || fail "data/ missing: prepare.sh"
[[ -f "$ROOT/data/.restart-run.json" ]] && warn "data/.restart-run.json present: a kept run will be restored into the server (prepare.sh removes it)"
# Keys: only whether they exist. A model key's balance can't be checked without a paid call.
if [[ -n "${ANTHROPIC_API_KEY:-}" || -f "$HOME/.config/job-screener/anthropic.key" ]]; then ok "model key present (balance unknown until a run calls the model)"; else fail "no model key: the app refuses to start without one"; fi
[[ -x "$CHROME_PATH" ]] && ok "Chrome at $CHROME_PATH" || fail "Chrome not found; set CHROME_PATH"
if PM="$("$(dirname "$0")/puppeteer.sh" 2>/dev/null)"; then ok "puppeteer-core in $PM"; else fail "puppeteer-core not found: puppeteer.sh --install"; fi
command -v expect >/dev/null && ok "expect (checklist pty)" || fail "expect not found"

if [[ -f "$STATE_DIR/server.pid" ]]; then
  PID="$(cat "$STATE_DIR/server.pid")"; PORT="$(cat "$STATE_DIR/server.port")"
  if kill -0 "$PID" 2>/dev/null; then ok "verify server PID $PID alive"; else fail "verify server PID $PID is gone: web-stop.sh, then web-start.sh"; fi
  L="$(lsof -nP -iTCP:"$PORT" -sTCP:LISTEN -t 2>/dev/null | head -1 || true)"
  if [[ -n "$L" && "$(ps -o ppid= -p "$L" | tr -d ' ')" == "$PID" ]]; then ok "port $PORT held by our worker $L"; else fail "port $PORT is not held by our server"; fi
  STATE="$(curl -sf -H "Host: localhost:$PORT" "http://127.0.0.1:$PORT/api/state" || true)"
  [[ "$STATE" == *'"cacheOnly":true'* ]] && ok "/api/state answers, cache only" || fail "/api/state didn't answer cache only"
  BUILD="$(curl -sf -H "Host: localhost:$PORT" "http://127.0.0.1:$PORT/" | grep -o '<meta name="build" content="[^"]*"' | sed 's/.*content="//; s/"$//' || true)"
  [[ -n "$BUILD" ]] && ok "page build $BUILD" || fail "page has no build id"
  say "evidence $(cat "$STATE_DIR/evidence" 2>/dev/null)"
else
  say "info  no verify server recorded (web-start.sh starts one)"
fi
exit $bad
