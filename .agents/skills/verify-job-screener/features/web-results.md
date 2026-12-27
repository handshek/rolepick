# Results and the job drawer

A run's results page: a title such as `1 job to apply to` and a primary `New run`, alerts, then a filter row (verdict
views `To act on`, `Apply`, `Ask first`, `Skipped` with counts; `Search jobs`; a board picker, `All boards`, when the run
read more than one board) and one table grouped under Apply, Ask first and Skipped. Each row has the job (role,
company, location), board, pay, a Yes / No / Not sure column per check, Save and Apply. A footer line holds the notes,
the credits and the model's dollars. Clicking a row (or Enter on it) opens the drawer and highlights the row: the
verdict, the question to ask, every check with its quote, `In short`, Save and `Apply at <company>`.

## Sub-features

- `res-header` the title and New run.
- `res-table` the table grouped by verdict, with the view, search and board filters.
- `res-drawer` a row opens the drawer with the job's checks and quotes; Escape closes it and focus returns to the row.
- `res-save` Save in the drawer (or the row's bookmark) stores the job in this browser's localStorage.

## How to get to it (user POV)

- At the end of a run started from home.
- From the past-runs menu or /runs, a run's link (`/runs/<time>`).
- A copied link to `/runs/<time>`, opened fresh.

## Driving it with verify-job-screener

Preconditions:

- At least one past run in runs/ with jobs (prepare.sh copies the owner's 90 or so).

- **Open a run.** `$S/web.sh` picks the newest run with an Apply (else any jobs), clicks its link on /runs, waits for
  `[aria-label="This run"]`, counts rows `tr[aria-label*=" at "]`, shoots `<w>-<theme>-results.png` (full page).
- **Drawer.** It clicks the first row, waits for `[role=dialog]`, checks a row has `aria-current`, reads the job title
  from the drawer's `h2`, shoots `<w>-<theme>-drawer.png`, checks no sideways scroll, presses Escape and waits for the
  dialog to go.
- **Save.** On the first pass it presses the drawer's `button[aria-pressed]` until it reads `true`, then checks
  `localStorage["job-screener.saved-jobs"]` holds that role.
- **Deep link.** On the first pass it loads `/runs/<time>` directly and waits for the stats.
- **Proof.** Lines `results show the run`, `job drawer opens with the job`, `Save in the drawer stores the job in
  localStorage`, `Escape closes the drawer`, `opens directly (reload or copied link)`.

## Gotchas

- If the job was already saved (imported from data/saved-jobs.json), Save is pressed twice so it ends saved.
- A run whose jobs were all skipped opens on the Skipped view, so the first row is still there to click.
- Apply opens the job's site in a new tab; it is never clicked (no outreach).
