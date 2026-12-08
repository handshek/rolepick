#!/usr/bin/env bash
# One cache-only terminal run through a real pseudo-terminal, as the owner would type it.
# Usage: terminal.sh [board-link] [--max-jobs N]     (default board: We Work Remotely Front-end, 2 jobs)
# Exit: 0 the run finished; 3 the app worked up to the model, which refused (no balance, bad key);
#       1 the cache-only contract broke or the summary is missing.
source "$(dirname "$0")/lib.sh"
guard_worktree

BOARD="$DEFAULT_BOARD"; MAX_JOBS=2
while [[ $# -gt 0 ]]; do
  case "$1" in
    --max-jobs) MAX_JOBS="$2"; shift 2 ;;
    http*) BOARD="$1"; shift ;;
    *) die "unknown argument $1" ;;
  esac
done
[[ -d "$ROOT/.cache/web" ]] || die "no .cache/web here; run prepare.sh first"

OUT="$(new_evidence_dir terminal)"
MARK="$OUT/.started"; touch "$MARK"; sleep 1
SEEN_BEFORE="$(file_sha "$ROOT/data/seen.json")"
CMD=(bun src/cli.ts "$BOARD" --cache-only --max-jobs "$MAX_JOBS")
printf '%q ' "${CMD[@]}" > "$OUT/command.txt"; echo >> "$OUT/command.txt"

# script(1) gives the app a real TTY (the live view draws as it does for the owner). The exit code is
# echoed inside, because script's own status isn't the app's.
(cd "$ROOT" && COLUMNS=120 script -q "$OUT/terminal.typescript" sh -c "$(printf '%q ' "${CMD[@]}"); echo \"EXIT=\$?\"" < /dev/null > /dev/null)
strip_ansi < "$OUT/terminal.typescript" > "$OUT/terminal.txt"

CODE="$(grep -Eo 'EXIT=[0-9]+' "$OUT/terminal.txt" | tail -1 | cut -d= -f2)"
RUN="$(newest_run_after "$MARK")"
SUMMARY="$(grep -E '[0-9]+ jobs? · [0-9]+ checked · ' "$OUT/terminal.txt" | tail -1 | sed 's/^ *//')"
SEEN_AFTER="$(file_sha "$ROOT/data/seen.json")"

fail=0; model=ok
check() { if eval "$2"; then say "ok    $1"; else say "FAIL  $1"; fail=1; fi; }
say "command  $(cat "$OUT/command.txt")"
say "exit     ${CODE:-none}"
say "summary  ${SUMMARY:-none}"
say "run      ${RUN:-none}"
record_run "$RUN"
check "summary line printed"                       '[[ -n "$SUMMARY" ]]'
check "summary says cache only, 0 credits"          '[[ "$SUMMARY" == *"cache only, 0 credits"* ]]'
check "run folder written with report.md"           '[[ -n "$RUN" && -f "$RUN/report.md" && -f "$RUN/trace.jsonl" ]]'
if [[ -n "$RUN" && -f "$RUN/trace.jsonl" ]]; then
  cp "$RUN/trace.jsonl" "$OUT/trace.jsonl"; cp "$RUN/report.md" "$OUT/report.md" 2>/dev/null || true
  READS="$(grep -c '"kind":"web"' "$RUN/trace.jsonl" | tr -d ' ')"
  UNCACHED="$(grep '"kind":"web"' "$RUN/trace.jsonl" | grep -vc '"cached":true' | tr -d ' ' || true)"
  say "pages    $READS page reads in the trace, $UNCACHED not from the cache"
  check "every page read came from .cache/web"       '[[ "$UNCACHED" == 0 ]]'
  ERR="$(run_error "$RUN")"
  if [[ -n "$ERR" ]]; then
    say "error    $ERR"
    is_model_error "$ERR" && model="unavailable"
  fi
fi
check "data/seen.json untouched (a replay records nothing)" '[[ "$SEEN_BEFORE" == "$SEEN_AFTER" ]]'
rm -f "$MARK"
say "evidence $OUT"

[[ $fail == 0 ]] || exit 1
if [[ "${CODE:-1}" == 0 ]]; then say "RESULT   pass: the run finished"; exit 0; fi
if [[ "$model" == unavailable ]]; then say "RESULT   app ok up to the model; the model refused (see error). Report this, it is not a pass of the checks."; exit 3; fi
say "RESULT   FAIL: exit ${CODE:-none}"; exit 1
