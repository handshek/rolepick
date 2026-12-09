#!/usr/bin/env bash
# Gives this worktree the owner's runs/, data/ and .cache/ as copies (never links), and installs deps.
# Folders that already exist here are left alone. Usage: prepare.sh
source "$(dirname "$0")/lib.sh"
guard_worktree

MAIN="$(git -C "$ROOT" worktree list --porcelain | awk '/^worktree /{print $2; exit}')"
[[ -n "$MAIN" && "$MAIN" != "$ROOT" ]] || die "can't find the main checkout to copy from"

for d in runs data .cache; do
  if [[ -e "$ROOT/$d" ]]; then
    say "keep   $d (already here)"
  elif [[ -d "$MAIN/$d" ]]; then
    cp -R "$MAIN/$d" "$ROOT/$d"
    say "copied $d from $MAIN"
  else
    say "skip   $d (not in $MAIN either)"
  fi
done
# A run the owner's server kept across a restart would be restored into ours; it isn't ours.
rm -f "$ROOT/data/.restart-run.json"

if [[ ! -d "$ROOT/node_modules" ]]; then
  (cd "$ROOT" && bun install --frozen-lockfile)
else
  say "keep   node_modules"
fi
say "ready: runs=$(ls "$ROOT/runs" 2>/dev/null | grep -c '^20' || true) cached-pages=$(ls "$ROOT/.cache/web" 2>/dev/null | grep -c '\.json$' || true)"
