# Shared by the verify-job-screener scripts. Source it; don't run it.
# Every path here is derived from the checkout the script runs in, never from the owner's checkout.

set -euo pipefail

ROOT="$(git rev-parse --show-toplevel)"
BRANCH="$(git -C "$ROOT" rev-parse --abbrev-ref HEAD)"
SLUG="${BRANCH//\//-}"
# Proof lives here and survives cleanup. State (PIDs, ports) lives next to it and is removed by web-stop.sh.
EVIDENCE_ROOT="${EVIDENCE_ROOT:-/tmp/job-screener-$SLUG/verify}"
STATE_DIR="/tmp/job-screener-$SLUG/verify-state"
OWNER_PORT=4317
CHROME_PATH="${CHROME_PATH:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
# A board whose pages are in the owner's .cache/web (it is in every recent run), so a replay finds them.
DEFAULT_BOARD="https://weworkremotely.com/categories/remote-front-end-programming-jobs"
DEFAULT_BOARD_NAME="We Work Remotely · Front-end"

say() { printf '%s\n' "$*"; }
die() { printf 'verify: %s\n' "$*" >&2; exit 1; }

# A linked worktree has its own git dir; the main checkout (the owner's) shares the common one.
guard_worktree() {
  local gd cd
  gd="$(cd "$ROOT" && cd "$(git rev-parse --git-dir)" && pwd -P)"
  cd="$(cd "$ROOT" && cd "$(git rev-parse --git-common-dir)" && pwd -P)"
  if [[ "$gd" == "$cd" ]]; then
    die "this is the main checkout ($ROOT). Verify only from a linked worktree (git worktree add), so the owner's runs/, data/ and server are never touched."
  fi
}

guard_port() {
  local p="$1"
  [[ "$p" =~ ^[0-9]+$ ]] || die "port must be a number, got '$p'"
  [[ "$p" != "$OWNER_PORT" ]] || die "port $OWNER_PORT is the owner's server. Pick another."
}

port_busy() { lsof -nP -iTCP:"$1" -sTCP:LISTEN -t >/dev/null 2>&1; }

# First free port from 4400 up (never 4317).
free_port() {
  local p
  for p in $(seq 4400 4499); do
    port_busy "$p" || { echo "$p"; return; }
  done
  die "no free port in 4400-4499"
}

stamp() { date +%Y%m%d-%H%M%S; }

new_evidence_dir() {
  local d="$EVIDENCE_ROOT/$(stamp)-$1"
  mkdir -p "$d"
  echo "$d"
}

strip_ansi() { perl -pe 's/\e\[[0-9;?]*[ -\/]*[@-~]//g; s/\e\][^\a]*\a//g; s/\r//g'; }

# sha of a file, or "missing".
file_sha() { [[ -f "$1" ]] && shasum -a 256 "$1" | cut -c1-16 || echo missing; }

newest_run_after() {
  # Prints the newest runs/<time> folder created after the marker file, or nothing.
  local marker="$1"
  find "$ROOT/runs" -mindepth 1 -maxdepth 1 -type d -name '20*' -newer "$marker" 2>/dev/null | sort | tail -1
}

# The run's fatal error from its trace, or nothing.
run_error() { grep -o '"kind":"run_error","error":"[^"]*"' "$1/trace.jsonl" 2>/dev/null | head -1 | sed 's/.*"error":"//; s/"$//' || true; }

# True when an error is the model provider refusing (no balance, bad key, overloaded), not the app failing.
is_model_error() { [[ "$1" =~ (credit\ balance|API\ key|api_key|x-api-key|authentication|Anthropic|overloaded|rate\ limit) ]]; }

# Runs a verification created, so cleanup.sh can remove them from runs/ (their trace and report stay in the evidence).
record_run() { [[ -n "${1:-}" ]] && { mkdir -p "$STATE_DIR"; basename "$1" >> "$STATE_DIR/created-runs"; } || true; }
