# Terminal board run

For a selection larger than the initial board budget, press R during the run to show or hide
the reserve list. Arrow keys scroll it. Unused boards have no failure message or last result.

The owner pastes one board link. The terminal shows a live view (Board, Shortlist, Checks, a spend line), then the
Apply / Maybe / Skip lists and a summary line such as `3 jobs · 2 checked · cache only, 0 credits · $0.01 · 0:40`, and
writes `runs/<time>/report.md`.

## Sub-features

- `run-live` the live view draws in a real terminal and says `cache only, 0 credits`.
- `run-summary` the summary line and the report path print at the end.
- `run-files` `runs/<time>/` holds report.md, run.json, shortlist.json, trace.jsonl.
- `run-cache` every page read comes from `.cache/web`; data/seen.json is not written.

## How to get to it (user POV)

- `rolepick <board-link> --cache-only` (the installed command).
- `bun src/cli.ts <board-link> --cache-only` or `bun run screen <board-link> --cache-only` inside the repo.

## Driving it with verify-job-screener

Preconditions:

- `.cache/web` holds the board's pages (the default board's are).

- **Run.** `$S/terminal.sh` (default board, `--max-jobs 2`) or `$S/terminal.sh <board-link> --max-jobs 3`. It runs
  the command under `script` with a 120-column TTY and records the exit code inside the pty.
- **Read the result.** Lines `ok    summary line printed`, `ok    summary says cache only, 0 credits`,
  `ok    run folder written with report.md`, `ok    every page read came from .cache/web`,
  `ok    data/seen.json untouched`, then `RESULT`.
- **Proof.** `terminal.txt` shows the live view and the summary; `trace.jsonl` shows every `"kind":"web"` event with
  `"cached":true`.

## Gotchas

- With no model balance the run stops at the first model call: exit 1 from the app, `RESULT ... the model refused`,
  script exit 3. The summary line still prints with 0 jobs.
- `script` on macOS does not return the child's exit code; the script echoes `EXIT=` inside the pty instead.
- A board whose pages aren't cached ends with "not in the local cache": that is the replay working, not a bug.
- Each run adds a folder to the worktree's runs/; `cleanup.sh` removes the ones verification made.
