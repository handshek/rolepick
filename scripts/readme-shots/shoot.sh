#!/usr/bin/env bash
# Rebuilds the README images in docs/readme/ from the real app.
#
# Every image is a real screen. `web` captures a past run's results, its job drawer, the phone view and the role
# picker from `rolepick web --cache-only` (pages replay from .cache/web, so no Context.dev credit is spent). `running`
# starts a run on company boards whose job-system answers are in the cache, with the model pointed at model-stub.mjs,
# a local port that never answers: the boards read from the cache, the run waits at its first model call, and nothing
# reaches a model provider. `terminal` runs the packaged CLI as a first run in a pseudo-terminal (expect) with an empty
# HOME, typing the keys in K_CTX and K_ANT (masked; each is checked with a free call to its own provider), then
# replays the output in xterm.js. `frames` puts the screens in CSS device frames (compose.mjs) and writes WebP files.
# It needs a checkout with runs/ and .cache/web (the verify-job-screener skill's prepare.sh copies them), Chrome,
# puppeteer-core and expect. Servers run on free ports from 4400 (never 4317 or 4318) and are stopped by PID.
#
# usage: scripts/readme-shots/shoot.sh web|running|terminal|frames|all
# env:   SHOTS_DIR      work folder (default $TMPDIR/rolepick-readme-shots); OUT_DIR (default docs/readme)
#        RUN            the runs/ folder shown as results (default 2026-12-04T09-46-04-674Z); ROW (drawer row, default 1)
#        RUNNING_BOARDS comma-separated company board links whose API answers are cached
#        RUNNING_FRAME  the running screenshot to frame (default: the last one taken)
#        PUPPETEER_NODE_MODULES, CHROME_PATH, XTERM_DIR (found or installed outside the repo when unset)
#        K_CTX, K_ANT   keys for `terminal` only
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
WORK="${SHOTS_DIR:-${TMPDIR:-/tmp}/rolepick-readme-shots}"
WORK="${WORK%/}"
OUT="${OUT_DIR:-$ROOT/docs/readme}"
RUN="${RUN:-2026-12-04T09-46-04-674Z}"
ROW="${ROW:-1}"
RUNNING_BOARDS="${RUNNING_BOARDS:-https://job-boards.greenhouse.io/gitlab,https://job-boards.greenhouse.io/canonical,https://jobs.lever.co/spotify,https://jobs.ashbyhq.com/openai,https://jobs.ashbyhq.com/zapier}"
CACHE="${XDG_CACHE_HOME:-$HOME/.cache}/rolepick-readme-shots"
mkdir -p "$WORK"
cd "$ROOT"

die() { echo "✖ $*" >&2; exit 1; }
[[ -d runs && -d .cache/web ]] || die "no runs/ or .cache/web here: run .claude/skills/verify-job-screener/scripts/prepare.sh first"
export PUPPETEER_NODE_MODULES="${PUPPETEER_NODE_MODULES:-$("$ROOT/.claude/skills/verify-job-screener/scripts/puppeteer.sh" --install)}"

free_port() {
  local p=$1
  while lsof -iTCP:"$p" -sTCP:LISTEN >/dev/null 2>&1; do p=$((p + 1)); done
  echo "$p"
}

# start_server <port> [env assignments...] -- [cli options...]: sets SERVER_PID, waits for a cache-only answer.
start_server() {
  local port=$1; shift
  local envs=()
  while [[ $# -gt 0 && $1 != "--" ]]; do envs+=("$1"); shift; done
  shift
  env JOB_SCREENER_PORT="$port" ${envs[@]+"${envs[@]}"} bun src/cli.ts web --cache-only "$@" >"$WORK/server-$port.log" 2>&1 &
  SERVER_PID=$!
  SERVER_PORT=$port
  for _ in $(seq 1 60); do
    curl -s "localhost:$port/api/state" | grep -q '"cacheOnly":true' && return 0
    sleep 1
  done
  stop_server
  die "the server on $port didn't answer as cache only (see $WORK/server-$port.log)"
}

# Stops the worker on our port whose parent is our PID, then our PID.
stop_server() {
  [[ -n "${SERVER_PID:-}" ]] || return 0
  local w
  w=$(lsof -tiTCP:"$SERVER_PORT" -sTCP:LISTEN 2>/dev/null || true)
  [[ -n "$w" && "$(ps -o ppid= -p "$w" | tr -d ' ')" == "$SERVER_PID" ]] && kill "$w" 2>/dev/null || true
  kill "$SERVER_PID" 2>/dev/null || true
  wait "$SERVER_PID" 2>/dev/null || true
  SERVER_PID=""
}

xterm_dir() {
  [[ -n "${XTERM_DIR:-}" ]] && { echo "$XTERM_DIR"; return; }
  if [[ ! -f "$CACHE/node_modules/@xterm/xterm/lib/xterm.js" ]]; then
    mkdir -p "$CACHE"
    [[ -f "$CACHE/package.json" ]] || echo '{"name":"rolepick-readme-shots","private":true}' >"$CACHE/package.json"
    (cd "$CACHE" && bun add --exact @xterm/xterm@5.5.0 >&2)
  fi
  echo "$CACHE/node_modules/@xterm/xterm"
}

shoot_web() {
  start_server "$(free_port 4400)" -- --max-jobs 2
  trap stop_server EXIT
  node "$HERE/capture-web.mjs" --base "http://localhost:$SERVER_PORT" --out "$WORK/web" --run "$RUN" --row "$ROW"
  stop_server
  trap - EXIT
}

shoot_running() {
  local stub_port before stub_pid
  stub_port=$(free_port 4490)
  : >"$WORK/model-stub.log"
  node "$HERE/model-stub.mjs" --port "$stub_port" --log "$WORK/model-stub.log" &
  stub_pid=$!
  cp data/boards.json "$WORK/boards.before.json"
  before=$(ls runs)
  cleanup_running() {
    stop_server
    kill "$stub_pid" 2>/dev/null || true
    cp "$WORK/boards.before.json" data/boards.json
    for d in $(ls runs); do grep -qx "$d" <<<"$before" || rm -rf "runs/$d"; done
  }
  trap cleanup_running EXIT
  start_server "$(free_port 4400)" ANTHROPIC_BASE_URL="http://127.0.0.1:$stub_port/v1" -- --model claude-haiku-5-5 --max-jobs 6 --fresh
  rm -rf "$WORK/running"
  node "$HERE/capture-running.mjs" --base "http://localhost:$SERVER_PORT" --out "$WORK/running" --boards "$RUNNING_BOARDS" --seconds "${RUNNING_SECONDS:-16}"
  echo "model calls held by the stub (none went further): $(wc -l <"$WORK/model-stub.log" | tr -d ' ')"
  cleanup_running
  trap - EXIT
}

shoot_terminal() {
  [[ -n "${K_CTX:-}" && -n "${K_ANT:-}" ]] || die "terminal needs K_CTX and K_ANT (a Context.dev key and an Anthropic key)"
  local xt pkg home
  xt=$(xterm_dir)
  bun scripts/build.ts >/dev/null
  pkg="$WORK/pkg"
  home="$WORK/home"
  rm -rf "$pkg" "$home"
  mkdir -p "$pkg" "$home"
  cp -R bin dist boards.json package.json "$pkg/"
  (cd "$home" && HOME="$home" ROLEPICK_BIN="$pkg/bin/rolepick.js" TERM_LOG="$WORK/terminal.log" COLS=116 ROWS=15 \
    env -u CONTEXT_DEV_API_KEY -u ANTHROPIC_API_KEY -u OPENROUTER_API_KEY -u ROLEPICK_HOME expect "$HERE/terminal.exp" >/dev/null)
  rm -rf "$home" # it holds the keys just typed
  node "$HERE/render-term.mjs" --log "$WORK/terminal.log" --out "$WORK/terminal" --xterm "$xt" --cols 116 --rows 15
}

shoot_frames() {
  local frame="${RUNNING_FRAME:-$(ls "$WORK"/running/running-[0-9]*.png 2>/dev/null | tail -1)}"
  [[ -f "$WORK/web/results-drawer.png" ]] || die "no web screens: run '$0 web' first"
  [[ -f "$frame" ]] || die "no running screenshot: run '$0 running' first"
  [[ -f "$WORK/terminal/checklist-ticked.png" ]] || die "no terminal frames: run '$0 terminal' first"
  node "$HERE/compose.mjs" --shots "$WORK/web" --running "$frame" --terminal "$WORK/terminal/checklist-ticked.png" --out "$OUT" ${ONLY:+--only "$ONLY"}
}

case "${1:-}" in
  web) shoot_web ;;
  running) shoot_running ;;
  terminal) shoot_terminal ;;
  frames) shoot_frames ;;
  all) shoot_web; shoot_running; shoot_terminal; shoot_frames ;;
  *) sed -n '2,24p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;;
esac
