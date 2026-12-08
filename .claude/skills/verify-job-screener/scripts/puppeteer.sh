#!/usr/bin/env bash
# Prints a node_modules folder that holds puppeteer-core, installing it into a cache outside the repo if needed.
# The repo's package.json is never changed. Usage: puppeteer.sh [--install]
source "$(dirname "$0")/lib.sh"
VERSION=24.43.1
CACHE="${HOME}/.cache/job-screener-verify"
candidates=(
  "${PUPPETEER_NODE_MODULES:-}"
  "$ROOT/node_modules"
  "$CACHE/node_modules"
  # Installed by an earlier session on the owner's machine.
  "/Users/abhi/.t3/scratch/2026-11-26-this-is-a-handoff-read-95e505e3/work/node_modules"
)
for c in "${candidates[@]}"; do
  [[ -n "$c" && -f "$c/puppeteer-core/package.json" ]] && { echo "$c"; exit 0; }
done
if [[ "${1:-}" == "--install" ]]; then
  mkdir -p "$CACHE"
  [[ -f "$CACHE/package.json" ]] || echo '{"name":"job-screener-verify","private":true}' > "$CACHE/package.json"
  (cd "$CACHE" && bun add --exact "puppeteer-core@$VERSION" >&2)
  echo "$CACHE/node_modules"
  exit 0
fi
die "puppeteer-core not found. Run: $(dirname "$0")/puppeteer.sh --install  (puts it in $CACHE, not in the repo)"
