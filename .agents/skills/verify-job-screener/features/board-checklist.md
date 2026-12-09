# Board checklist

`job-screener` with no link opens a checklist of boards. With boards ticked last time it first asks
`Same N boards as last time?` (enter starts, e changes boards, q quits). The checklist moves with arrow keys or j/k,
ticks with space, starts with enter, adds a board with a, and quits with q (`Nothing started.`).

## Sub-features

- `pick-reuse` the reuse prompt lists last time's boards and an estimate.
- `pick-list` the checklist shows every board, ticks and the estimate line.
- `pick-quit` q prints `Nothing started.` and exits 0 without a run.
- `pick-start` enter starts a run with the ticked boards and ends in the summary line.

## How to get to it (user POV)

- `job-screener` or `bun src/cli.ts` in a terminal, here always with `--cache-only`.
- A script without a TTY gets the help text instead (exit 1); the checklist needs a pseudo-terminal.

## Driving it with verify-job-screener

Preconditions:

- data/boards.json exists (prepare.sh copied it). `expect` is installed (it ships with macOS).

- **Browse and quit.** `$S/checklist.sh`. Expect waits for `as last time?`, sends `e`, waits for
  `Which boards should I look at?`, sends `j j k space`, waits for `up to 2 checks`, sends `space q`, waits for
  `Nothing started.` and `EXIT=0`. Lines: `ok    reuse prompt shown`, `ok    checklist shown`, `ok    moved and ticked`,
  `ok    q quit with 'Nothing started.' and exit 0`.
- **Start a run.** `$S/checklist.sh --start`. It sets last time's ticks to the default board only (data/boards.json is
  backed up and restored), presses enter at `Same board as last time?`, and waits up to 240 s for the summary line.
  Lines: `ok    run started from the reuse prompt and printed its summary`, `ok    summary says cache only, 0 credits`.
- **Proof.** `checklist.txt` (readable transcript) and `checks.txt` in the evidence folder.

## Gotchas

- The pty is 70 rows by 140 columns so the long list fits; a smaller one redraws over itself.
- Adding a board (`a`) reads the pasted page; with `--cache-only` an uncached link fails with "Couldn't read that page".
- `--start` costs model calls (cents). The browse path makes none.
