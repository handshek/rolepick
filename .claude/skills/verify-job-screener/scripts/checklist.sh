#!/usr/bin/env bash
# The board checklist through a pseudo-terminal (expect), as the owner sees it after typing `job-screener`.
# Usage: checklist.sh            open it, move, tick and untick, quit with q (no run, no model calls)
#        checklist.sh --start    tick only the default board, start from the "same board as last time?"
#                                prompt, and check the run's summary (cache-only; model calls cost cents)
# data/boards.json is backed up first and restored after, so the worktree's copy ends as it began.
source "$(dirname "$0")/lib.sh"
guard_worktree
MODE=browse; [[ "${1:-}" == "--start" ]] && MODE=start
command -v expect >/dev/null || die "expect not found (it ships with macOS)"
[[ -f "$ROOT/data/boards.json" ]] || die "no data/boards.json here; run prepare.sh first"

OUT="$(new_evidence_dir "checklist-$MODE")"
cp "$ROOT/data/boards.json" "$OUT/boards.before.json"
restore() { cp "$OUT/boards.before.json" "$ROOT/data/boards.json"; }
trap restore EXIT
if [[ $MODE == start ]]; then
  # The reuse prompt offers what was ticked last time; make that the one cached board.
  (cd "$ROOT" && bun -e 'const f="data/boards.json";const d=JSON.parse(await Bun.file(f).text());d.selection=[process.argv[1]];await Bun.write(f,JSON.stringify(d,null,2)+"\n")' "$DEFAULT_BOARD")
fi
MARK="$OUT/.started"; touch "$MARK"; sleep 1

set +e
(cd "$ROOT" && expect -f "$(dirname "$0")/checklist.exp" "$MODE" "$OUT/checklist.typescript") | tee "$OUT/checks.txt"
CODE=${PIPESTATUS[0]}
set -e
strip_ansi < "$OUT/checklist.typescript" > "$OUT/checklist.txt"
if [[ $MODE == start ]]; then
  SUMMARY="$(grep -E '[0-9]+ jobs? · [0-9]+ checked · ' "$OUT/checklist.txt" | tail -1 | sed 's/^ *//')"
  RUN="$(newest_run_after "$MARK")"
  say "summary  ${SUMMARY:-none}"
  say "run      ${RUN:-none}"
  record_run "$RUN"
  [[ "$SUMMARY" == *"cache only, 0 credits"* ]] && say "ok    summary says cache only, 0 credits" || { say "FAIL  summary is not cache only, 0 credits"; CODE=1; }
  if [[ -n "$RUN" ]]; then
    grep '"kind":"web"' "$RUN/trace.jsonl" | grep -qv '"cached":true' && { say "FAIL  a page read missed the cache"; CODE=1; } || say "ok    every page read came from .cache/web"
    ERR="$(run_error "$RUN")"
    [[ -n "$ERR" ]] && say "error    $ERR"
  fi
  APP="$(grep -Eo 'EXIT=[0-9]+' "$OUT/checklist.txt" | tail -1 | cut -d= -f2)"
  say "exit     ${APP:-none}"
  if [[ "$CODE" == 0 && "${APP:-1}" != 0 ]]; then
    if is_model_error "${ERR:-}"; then say "RESULT   app ok up to the model; the model refused. Report this, it is not a pass."; CODE=3; else CODE=1; fi
  fi
fi
rm -f "$MARK"
say "evidence $OUT"
exit "$CODE"
