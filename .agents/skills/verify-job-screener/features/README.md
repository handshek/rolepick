# job-screener verification map

The maintained source for verifying what the owner sees in job-screener. Read this index, then use the matching file
as the recipe. `S=.agents/skills/verify-job-screener/scripts`, run from the worktree root.

## Baseline preconditions

- A linked worktree of job-screener (never the owner's checkout), with `$S/prepare.sh` run once.
- `$S/doctor.sh` exits 0.
- For web features: `$S/web-start.sh --port <free port>` printed `ready`, and the doctor's server checks pass.
- Never port 4317. Never a run without `--cache-only`.

## Driving conventions

- Terminal features run in a pseudo-terminal: `script` for a board run, `expect` for the checklist (it waits for
  screen text before each key).
- Web features run in headless Chrome with a fresh temporary profile via `$S/web.sh`, which calls
  `scripts/drive-web.mjs`. Prefer ARIA roles, aria-labels, hrefs and visible text over CSS classes.
- Start every recipe from the baseline. `web.sh` and `checklist.sh` restore `data/boards.json` after they run.

## Proof and skip reporting

- Paste the script output (every `ok` and `FAIL` line, the `RESULT` or the pass counts) and the evidence folder.
- UI proof is a screenshot per screen, width and theme, plus `summary.md`. Terminal proof is the transcript, the
  exit code and the run's trace.
- Exit 3 means the model refused the run. Report the app's part as verified and the run's results as not seen.
- Name every entry point you did not drive and why. Don't report one entry point as verified through another.

## Feature entry contract

Each file: an H1, one paragraph of what the owner sees, then `Sub-features`, `How to get to it (user POV)`,
`Driving it with verify-job-screener`, `Gotchas`.

## Features

- [Terminal board run](./terminal-run.md): `job-screener <board> --cache-only`, its live view and summary.
- [Board checklist](./board-checklist.md): `job-screener` with no link: reuse prompt, checklist, quit or start.
- [Search and run on the page](./web-search-and-run.md): home, the boards, Find jobs, the running and end screens.
- [Results and the job drawer](./web-results.md): a run's results, Findings, Save, Apply.
- [Top-bar menus and pages](./web-menus-and-pages.md): saved jobs and past runs menus, /saved, /runs, /runs/<time>, theme.
