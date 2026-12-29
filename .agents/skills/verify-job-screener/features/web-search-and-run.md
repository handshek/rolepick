# Search and run on the page

Home is the search bar (roles, Level, Workplace, Region, Find jobs, Upload resume) and the boards (a card per board
with a checkbox, `Boards N of M`, Tick all or Clear all, Add board). Find jobs starts a run: the running screen shows
the stage strip (Boards, Shortlist, Checks), the Checks stream and the Boards panel, then the results or `The run failed` with the reason.
For a selection larger than the initial board budget, expand the “boards in reserve” button with Enter.
Only attempted boards count toward progress. A promoted board moves out of the reserve list.
The results show the remaining boards under “held in reserve”, outside the trouble notes.

## Sub-features

- `home-search` the search bar with the saved search filled in.
- `home-boards` the board list with ticks, Tick all / Clear all and the count.
- `run-start` Find jobs with one board ticked starts a cache-only run.
- `run-progress` the running screen (`[aria-label="Progress"]`).
- `run-end` the results screen, or the failure alert with the reason.

## How to get to it (user POV)

- Open `http://localhost:<port>/`. After a run, New run on the results goes back to home.
- Find jobs in the search bar, or the Find jobs button in the top bar once the search bar scrolls away.

## Driving it with verify-job-screener

Preconditions:

- Server up from `web-start.sh` (it passes `--max-jobs 2`). No run going on it.

- **Home.** `$S/web.sh` checks `section[aria-labelledby="boards-title"] li` count and `form[aria-label="Search"]`, takes
  `shots/<w>-<theme>-home.png` (full page), and checks no sideways scroll.
- **Start a run.** `$S/web.sh --run --widths 1440 --themes light` (the run step always uses 1440 light). It presses
  Tick all if needed, then Clear all, clicks `[role=checkbox][aria-label="We Work Remotely · Front-end"]`, checks the
  heading reads `1 of N`, shoots `run-1-home.png`, presses the search form's submit (Find jobs).
- **Follow it.** It shoots `run-2-running.png` if the Progress stats appear, waits up to 240 s for
  `[aria-label="This run"]` or `The run failed`, shoots `run-3-results.png`.
- **Proof.** Lines `ok    run wrote a run folder`, `ok    run every page read came from .cache/web`,
  `ok    run 0 Context.dev credits`, and either `ok    run finished without an error` or the `note` that the model
  refused (exit 3). `web.sh` then restores data/boards.json and copies the run's files to `runs/<time>/` in the
  evidence.

## Gotchas

- With no model balance the run fails within a second; `run-2-running.png` may be missing because the running screen
  never painted.
- A run from the page saves its ticks and search to data/boards.json. `web.sh` puts the file back afterwards.
- `/` keeps showing the last run's results until New run is pressed.
- The search bar's pickers (Roles, Level, Workplace, Region) and Upload resume are not driven yet. Drive them by hand
  with their aria-labels (`Roles`, `Level: <summary>`, ...) if your change touches them.
