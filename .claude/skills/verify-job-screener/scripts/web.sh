#!/usr/bin/env bash
# Drives the verify server (started by web-start.sh) in headless Chrome and writes proof to its evidence folder.
# Usage: web.sh [--run] [--widths 1440,390] [--themes light,dark] [--board "We Work Remotely · Front-end"]
#   --run also starts a cache-only run from home with one board (a few model calls; 0 Context.dev credits).
# Exit: 0 all checks passed; 1 a check failed; 3 all passed but the model refused the --run run.
source "$(dirname "$0")/lib.sh"
[[ -f "$STATE_DIR/server.pid" ]] || die "no verify server; run web-start.sh first"
PORT="$(cat "$STATE_DIR/server.port")"; OUT="$(cat "$STATE_DIR/evidence")"
guard_port "$PORT"
kill -0 "$(cat "$STATE_DIR/server.pid")" 2>/dev/null || die "the verify server is gone; web-stop.sh, then web-start.sh"
MODULES="$("$(dirname "$0")/puppeteer.sh")"

# A run from the page saves its ticks and search to data/boards.json; put the worktree's copy back after.
cp "$ROOT/data/boards.json" "$OUT/boards.before.json"
SEEN_BEFORE="$(file_sha "$ROOT/data/seen.json")"
ls "$ROOT/runs" > "$OUT/.runs-before"

set +e
CHROME_PATH="$CHROME_PATH" node "$(dirname "$0")/drive-web.mjs" --url "http://localhost:$PORT" --out "$OUT" --root "$ROOT" --modules "$MODULES" "$@" 2>&1 | tee "$OUT/drive.log"
CODE=${PIPESTATUS[0]}
set -e

cp "$ROOT/data/boards.json" "$OUT/boards.after.json"
cp "$OUT/boards.before.json" "$ROOT/data/boards.json"
for r in $(ls "$ROOT/runs" | comm -13 "$OUT/.runs-before" -); do
  record_run "$r"
  mkdir -p "$OUT/runs/$r"; cp "$ROOT/runs/$r/"{trace.jsonl,report.md,run.json} "$OUT/runs/$r/" 2>/dev/null || true
done
rm -f "$OUT/.runs-before"
if [[ "$SEEN_BEFORE" == "$(file_sha "$ROOT/data/seen.json")" ]]; then say "ok    data/seen.json untouched (a replay records nothing)"; else say "FAIL  data/seen.json changed during a cache-only session"; CODE=1; fi
say "ok    data/boards.json restored to its state before the drive"
exit "$CODE"
