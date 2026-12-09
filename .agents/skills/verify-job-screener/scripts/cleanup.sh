#!/usr/bin/env bash
# Ends a verification: stops the verify server (by PID) and removes the runs/<time> folders the verification made
# in this worktree. Their trace and report were copied into the evidence first. Never touches the evidence folders.
# Usage: cleanup.sh
source "$(dirname "$0")/lib.sh"
guard_worktree
"$(dirname "$0")/web-stop.sh"
if [[ -f "$STATE_DIR/created-runs" ]]; then
  while read -r r; do
    # Only a run folder name (as the app writes it), only inside this worktree's runs/.
    [[ "$r" =~ ^20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9A-Za-z-]+$ ]] || continue
    [[ -d "$ROOT/runs/$r" ]] && rm -rf "$ROOT/runs/$r" && say "removed  runs/$r"
  done < <(sort -u "$STATE_DIR/created-runs")
  rm -f "$STATE_DIR/created-runs"
fi
rmdir "$STATE_DIR" 2>/dev/null || true
say "evidence kept under $EVIDENCE_ROOT:"
ls -1 "$EVIDENCE_ROOT" 2>/dev/null | sed 's/^/  /'
