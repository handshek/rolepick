# Results and the job drawer

A run's results page: a title such as `1 job to apply to`, `Looked for <roles>`, stats (To apply to, To ask about first,
Skipped, Credits with the model's dollars), alerts, then cards grouped under Apply, Ask first and Skip (skipped ones
behind `Show N skipped`). Each card has board, pay, role, company, checks, one line, and Findings, Save and Apply.
Findings opens a drawer with every check and its quote, `In short`, Save and `Apply at <company>`.

## Sub-features

- `res-header` the title, roles line and stats.
- `res-cards` the cards grouped by result.
- `res-drawer` Findings opens the drawer with the job's checks and quotes; Escape closes it.
- `res-save` Save in the drawer (or the card's bookmark) stores the job in this browser's localStorage.

## How to get to it (user POV)

- At the end of a run started from home.
- From the past-runs menu or /runs, a run's link (`/runs/<time>`).
- A copied link to `/runs/<time>`, opened fresh.

## Driving it with verify-job-screener

Preconditions:

- At least one past run in runs/ with jobs (prepare.sh copies the owner's 90 or so).

- **Open a run.** `$S/web.sh` picks the newest run with an Apply (else any jobs), clicks its link on /runs, waits for
  `[aria-label="This run"]`, counts cards `[aria-label*=" at "]`, shoots `<w>-<theme>-results.png` (full page).
- **Drawer.** It clicks the first Findings button, waits for `[role=dialog]`, reads the job title from the drawer's
  `h2`, shoots `<w>-<theme>-drawer.png`, checks no sideways scroll, presses Escape and waits for the dialog to go.
- **Save.** On the first pass it presses the drawer's `button[aria-pressed]` until it reads `true`, then checks
  `localStorage["job-screener.saved-jobs"]` holds that role.
- **Deep link.** On the first pass it loads `/runs/<time>` directly and waits for the stats.
- **Proof.** Lines `results show the run`, `job drawer opens with the job`, `Save in the drawer stores the job in
  localStorage`, `Escape closes the drawer`, `opens directly (reload or copied link)`.

## Gotchas

- If the job was already saved (imported from data/saved-jobs.json), Save is pressed twice so it ends saved.
- A run whose jobs were all skipped shows only `Show N skipped`; the driver opens that before Findings.
- Apply opens the job's site in a new tab; it is never clicked (no outreach).
