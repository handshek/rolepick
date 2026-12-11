---
name: verify-job-screener
description: Prove a change to job-screener works the way the owner sees it, with 0 Context.dev credits. Drives the terminal app (a cache-only board run and the board checklist, in a pseudo-terminal) and the local web page (headless Chrome through home, a run, results, the job drawer, the top-bar menus, /saved, /runs, /runs/<time>, at 1440 and 390, light and dark). Use after changing src/ or web/, before a PR, or when asked to run, screenshot or check the app.
---

# Verify job-screener

Scripts in `scripts/` launch the real app from a linked worktree, drive it as the owner would, and leave proof in
`/tmp/job-screener-<branch>/verify/`. Every path is cache-only: pages replay from `.cache/web`, so no Context.dev
credit is spent. Model calls (Claude Haiku) still happen when a run starts; they cost cents, and a run is opt-in in
the web drive.

Run every command from the worktree root. `S=.claude/skills/verify-job-screener/scripts` below.

## Rules

- Only from a linked worktree, never the owner's checkout (the scripts refuse). Never port 4317 (the owner's server).
- runs/, data/ and .cache/ are copies (`prepare.sh`), never links. Never edit the owner's originals.
- Headless Chrome only, with a fresh temporary profile: the owner's localStorage (saved jobs, theme) is never touched.
  No GUI windows, no macOS screenshots.
- Stop only what you started, by PID (`web-stop.sh`). Never `pkill` or `killall`.
- Never start a run without `--cache-only`. The scripts always pass it, and `web-start.sh` refuses a server that
  doesn't report `cacheOnly: true`.

## Launch

```sh
$S/prepare.sh                 # once per worktree: copies runs/, data/, .cache/ (81 MB), bun install
$S/web-start.sh --port 4406   # the page: JOB_SCREENER_PORT=4406 bun src/cli.ts web --cache-only --max-jobs 2
```

`web-start.sh` picks the first free port from 4400 when `--port` is missing. Ready means `GET /api/state` answers
with `"cacheOnly":true` (the page is built before the server listens, a few seconds). It prints
`ready    http://localhost:<port>  (PID <pid>, cache only)` and the evidence folder. The terminal app needs no
launch: each drive starts its own process in its own pseudo-terminal.

Teardown is `$S/cleanup.sh` (below).

## Doctor

`$S/doctor.sh` is read-only. Run it first, and again whenever anything looks off. It checks: linked worktree, bun,
node, node_modules, runs/ and .cache/web present, a model key file exists (never printed), Chrome, puppeteer-core,
expect. With a server up it also checks: our PID alive, the port held by our worker (a child of our PID),
`/api/state` says cache only, the page's build id. Exit 1 means don't drive yet; each FAIL line says the fix.

## Drive

| What | Command | Proves |
| --- | --- | --- |
| Terminal run | `$S/terminal.sh [board-link] [--max-jobs N]` | `bun src/cli.ts <board> --cache-only` in a pty (`script`): summary line, `cache only, 0 credits`, run folder, every page read cached, data/seen.json untouched |
| Checklist | `$S/checklist.sh` | `bun src/cli.ts --cache-only` with no link, in a pty (`expect`): reuse prompt, `e`, checklist, j/k/space, `q` gives `Nothing started.` and exit 0. No model calls |
| Checklist run | `$S/checklist.sh --start` | Ticks only the default board, starts from `Same board as last time?`, checks the summary |
| Web | `$S/web.sh [--widths 1440,390] [--themes light,dark]` | Each width and theme: home, past-runs menu, /runs, a run's results, job drawer, saved-jobs menu, /saved; Save in the drawer reaches localStorage; theme survives reload; /runs/<time> opens from a fresh load; no sideways scroll on any screen; no console errors or failed requests |
| Web run | `$S/web.sh --run` | Also: Clear all, tick one board, Find jobs, the running screen, the end screen, a new run folder with 0 credits and only cached reads |

Default board: We Work Remotely Front-end (its pages are in the cache; it is in every recent run). Pass another
link only if `.cache/web` holds its pages, or the run reports them as not cached.

Exit codes for `terminal.sh`, `checklist.sh --start` and `web.sh`: `0` pass; `1` a check failed; `3` every check
passed but the model refused the run (no balance, bad key). On 3 the app did its part (cache, pages, the failure
shown as the owner would see it), but the run's results were not seen. Report it as that, never as a pass.

The handles the web driver relies on, for when a screen changes: boards `ul[aria-label="Boards"]`, board checkbox
`[role=checkbox][aria-label="<board name>"]`, search `form[aria-label="Search"]` and its submit button (Find jobs),
top-bar menus `header [aria-haspopup=menu]` (first saved jobs, second past runs), menu links `a[href="/saved"]` and
`a[href="/runs"]`, run list `[aria-label="Past runs"] a[href^="/runs/"]`, results footer `[aria-label="This run"]`,
running stats `[aria-label="Progress"]`, job rows `tr[aria-label="<role> at <company>"]` (a click opens the drawer; the
open row has `aria-current`), saved job cards `[aria-label="<role> at <company>"]`, the drawer `[role=dialog]` with its Save `button[aria-pressed]`, theme radios named Light and Dark. Each feature file in
`features/` has the full recipe.

## Evidence

Everything lands in `/tmp/job-screener-<branch>/verify/<time>-<kind>/` and survives cleanup.

- terminal: `command.txt`, `terminal.typescript` (raw pty), `terminal.txt` (readable), the run's `trace.jsonl` and `report.md`.
- checklist: `checklist.typescript`, `checklist.txt`, `checks.txt`, `boards.before.json`.
- web: `server.log`, `drive.log`, `summary.md` and `summary.json` (every check, every screenshot with what it shows,
  console and network problems), `shots/<width>-<theme>-<screen>.png`, `runs/<time>/` for a run started with `--run`.

Proof standards:

- Drive the owner's path: clicks, keys, links. Not API calls, not state setters. The driver reads the API only to
  choose which past run to open, and reads localStorage and run files only to confirm a side effect.
- Capture the action and the result: the ticked home before Find jobs, the running screen, the end screen.
- Check side effects next to the screen: the run folder, its trace (every `"kind":"web"` event `cached: true`, credits
  0), data/seen.json unchanged, the saved job in localStorage.
- `--cache-only` was checked by observation, not by its name: in `src/web.ts` a cache miss throws or returns null
  before any request, and `linkStatus` makes no request. Board favicons (`/api/icon`) may still fetch from the board's
  own site when `data/icons/` lacks one; that is free and outside the run.
- In the PR, paste the scripts' output and list the screenshot paths with what each shows.

## Cleanup

`$S/cleanup.sh` stops the server (`web-stop.sh`: the worker on our port whose parent is our PID, then our PID; KILL
after 5 s), and deletes the `runs/<time>` folders this verification made in the worktree (their trace and report
are already in the evidence). It lists the evidence folders it kept. Run it after every attempt, failed ones too.
`web.sh` and `checklist.sh` put `data/boards.json` back as it was before they ran.

## Helpers

All in `scripts/`, all executable, all derive paths from the checkout they run in (`lib.sh`).

- `prepare.sh` copies runs/, data/, .cache/ from the main checkout when missing, removes `data/.restart-run.json`
  (a run the owner's server kept would be restored into ours), runs `bun install --frozen-lockfile` if needed.
- `puppeteer.sh [--install]` prints a node_modules holding puppeteer-core. It looks in `$PUPPETEER_NODE_MODULES`, the
  repo, `~/.cache/job-screener-verify`, and a scratch folder on the owner's machine. `--install` adds
  `puppeteer-core@24.43.1` to `~/.cache/job-screener-verify`. The repo's package.json is never changed.
- `drive-web.mjs` is the browser driver (Node, puppeteer-core). `web.sh` calls it with the right arguments; its
  header shows how to call it by hand.
- `checklist.exp` is the expect script behind `checklist.sh`.
- Set `CHROME_PATH` if Chrome is not in /Applications. Set `EVIDENCE_ROOT` to put evidence elsewhere.

## Gotchas

- The page keeps an event stream open (`/api/run/events`). Never wait for network idle; wait for a selector.
- `/` shows the server's last run once one ran. The driver presses New run to get back to the search.
- A fixed `JOB_SCREENER_PORT` makes the server log `Restarted with the new server code.` on its first start. Ignore
  the log for readiness; `/api/state` is the signal.
- Base UI names a board checkbox from its card label, not from `aria-label`; match the attribute, not the ARIA name.
- The top-bar menu buttons have no accessible name until hover (the tooltip names them). The driver finds them by
  `aria-haspopup` order and confirms the menu's label.
- A failed run looks like `Nothing to apply to` in the past-runs menu and list. Don't read that as an empty result.
- A fresh profile imports `data/saved-jobs.json` once (the old store), so /saved may already hold jobs.

## Keeping it honest

When a screen, route or command changes, update its file in `features/` and the handles above in the same PR. The
two copies of this skill (`.claude/skills/` and `.agents/skills/`) must stay identical:
`diff -r .claude/skills/verify-job-screener .agents/skills/verify-job-screener`.
