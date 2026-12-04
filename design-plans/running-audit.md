# Running screen: UI audit

Written against: `f90f050` on branch `web` (the working tree has other people's uncommitted edits in `src/cli.ts`, `src/server.ts` and `web/lib/api.ts`. None of them touch this surface's markup.)

Evidence used:

- Source: `web/app/Running.tsx`, `web/app/App.tsx`, `web/app/marks.tsx`, `web/app/words.ts`, `web/app/Results.tsx` (sibling exemplar), `src/progress.ts` (where the progress copy comes from), the Quartz components in `web/components/quartz/ui/`, and `web/components/quartz/tokens.css`.
- Rendered, early run ("reading boards"): `/Users/abhi/.t3/scratch/2026-11-26-this-is-a-handoff-read-95e505e3/work/shots/running-{1440,390}-{light,dark}.png`.
- Rendered, later run (checks under way, one board failed). These use the built page with fake `RunView` data, through a throwaway harness at `/Users/abhi/.t3/scratch/2026-11-26-this-is-a-handoff-read-95e505e3/work/fake-running/run.ts`: `/Users/abhi/.t3/scratch/2026-11-26-this-is-a-handoff-read-95e505e3/work/shots/fake-checks-{1440,1024,390}-{light,dark}.png`.

## Design language
- Audited surface: the Running screen (`App` renders `Running` while `run.status === "running"`, `web/app/App.tsx:56`). It covers the top bar (`App.tsx:78-86`), the page header with the title, description, Stop run and stats (`Running.tsx:54-82`), the Stopping and warning alerts (`Running.tsx:84-101`), the Checks DataTable (`Running.tsx:104-115`), and the Boards and Shortlist panels (`Running.tsx:117-148`).
- Design sources: `web/DESIGN.md`, which is current and governs the whole web page. It sits on top of Quartz, and Quartz wins unless DESIGN.md says otherwise. Also `.claude/skills/quartz/SKILL.md` (global rules and the anti-slop list) and the doc comments on the Quartz components in the traced path (`page-header.tsx`, `table.tsx` `TableEmpty`, `panel.tsx`, `item.tsx`, `status.tsx`, `alert.tsx`).
- Documented decisions:
  - DESIGN.md "Words": "No explainer text … If a sentence explains the interface instead of being the interface, cut it". Also "No middle-dot joins, no em dashes, no arrows in links", and "A headline says the one thing".
  - Quartz `anti-slop-no-dot-separator`: never join facts with a middle dot.
  - Quartz `TableEmpty`: a title says why the table is empty, and the one muted line is optional (`children`).
  - DESIGN.md "Size": the run uses `--container`, and `App.tsx:73` follows this.
  - Colour: green only for success, amber for warn, red for fail.
- Governing owners and consumers:
  - `Running.tsx` owns all copy on this screen except the warning strings. Those are built in `src/progress.ts:52` and `:91`, and `Running.tsx:95-97` renders them.
  - `web/app/words.ts` is the shared wording owner ("Small wording helpers shared by the screens"). Its `boardParts` splits "Site · Section" into two pieces.
  - `web/app/Results.tsx:16-23` `plainBoards` turns "Himalayas · Open to India" into "Himalayas (Open to India)" inside prose. `Results.tsx:93` uses it.
  - The Quartz `PageHeader*`, `DataTable`/`TableEmpty`, `Panel*`, `Item*`, `Status` and `Alert*` components.
- Explicit exceptions: None documented. DESIGN.md's only stated exception is the home background, which is not on this surface.

## Findings
| # | Problem | Evidence | Proposed change | Scope | Confidence |
| --- | --- | --- | --- | --- | --- |
| 1 | The Running screen carries three lines that explain the interface instead of being it. The header description ends "The results show here when the checks finish." The empty Checks table says "The jobs that fit your roles show here, then each one is checked." The "Picked to check" stat is captioned "after the boards". | **Contract:** DESIGN.md "Words": "No explainer text … no caption under a field saying what it does … If a sentence explains the interface instead of being the interface, cut it." `TableEmpty` makes the muted line optional. Sibling exemplar `Results.tsx:38-40` states only facts ("Looked for …. Read N jobs on N boards and checked N."). **Runtime:** `Running.tsx:60`, `:113` and `:78` render the strings directly, and all three show in `running-1440-light.png` and `running-390-light.png`. `Running.tsx` was last changed on Dec 1 at 11:45; the rule was added in `68219c0` on Dec 1 at 13:36. **Consequence:** at 390px the description runs to three lines, and the stat strip and the empty table each carry a caption that a person doesn't act on. | Delete the three explainer strings and keep everything else. The description keeps only "Looking for {roles}." (or "Looking for the roles in your profile."). The `TableEmpty` keeps its title and gets no description. The "Picked to check" stat gets no `detail`. | `web/app/Running.tsx` lines 60, 78 and 113 only | High |
| 2 | The board-failure warning joins the board's site and section with a middle dot ("Himalayas · Open to India: couldn't read it …"). Everywhere else on the screen, the same name is two separate pieces. | **Contract:** DESIGN.md "No middle-dot joins", plus Quartz `anti-slop-no-dot-separator`. **Runtime:** `src/progress.ts:52` interpolates the raw board name, which contains " · " (see `words.ts:6`), and `Running.tsx:95-97` renders each warning as-is. Rendered in `fake-checks-1440-light.png` and `fake-checks-390-light.png`. **Exemplar:** `Results.tsx:16-23` `plainBoards(text, run.boards)` already fixes exactly this for prose on the sibling Results screen (`Results.tsx:93`). | Render each warning through the existing `plainBoards(w, run.boards)`. Move `plainBoards` from `Results.tsx` into `words.ts` so both screens import the same helper. | `web/app/Running.tsx:95-97`, `web/app/Results.tsx:16-23,93`, `web/app/words.ts` | High |

## Improve first
Finding 1. It breaks the project's own most emphatic copy rule, and the user restated that rule directly. It shows on every run from the first frame, in the page's most-read spot (under the headline) and at every width. The fix only deletes strings in one file.

## Rejected candidates (for the record)
- **Shortlist panel "Starts when the boards are read."** (`Running.tsx:141`). This is also explainer text, but deleting it leaves an empty `PanelBody`. The fix would need a product choice: hide the panel, show a `Status queued` word, or leave it blank. Rejected because the evidence supports more than one correction.
- **Stopping alert description** (`Running.tsx:87`). This is reassurance copy, but the fix could be to drop the description, or to drop the whole alert because the button already reads "Stopping". Rejected because the evidence supports more than one correction.
- **"The other boards carry on."** at the end of the board warning (`src/progress.ts:52`). It explains rather than reports, but it lives in server-side progress copy and is outside the web owner. It is listed under Exclude in plan 2.
- **The Boards panel status words don't share a type role.** "Reading" and "Waiting" use `Status` (`type-state-word`, 14px), while "38 jobs" and "Couldn't read" are hand-built at `type-body-sm` (13px), `Running.tsx:171,176`. This is a real visible difference, but the fix could be swapping the type class, `ItemStatus` (12px, no icon), or `Status` (no green mark, which is a deliberate project choice per `marks.tsx:2`). Rejected because the evidence supports more than one correction.
- **Board titles wrap on some rows and not others at 1024px** (`fake-checks-1024-dark.png`), because a custom `flex-wrap` span sits inside `ItemTitle`. Using `ItemTitle`'s own narrowing would hide the section below 384px, so the two "We Work Remotely" boards would look identical. The intent is unclear, so this is rejected.
- **The Boards meta and the "N of 5 boards read" caption count failed boards as read**, while the failed row says "Couldn't read". Fixing it changes counting logic, which is behavior, so it is rejected as a design finding.
- **The warning alert title "One thing went wrong" doesn't name the trouble** (Quartz Alert). The warnings are arbitrary strings, so any specific title would invent intent. Rejected.
- **The top bar's Light/Dark switch is 24px tall.** `design-plans/home-topbar-control-height.md` already covers this, and the Running screen inherits that fix through `App.tsx`. It isn't repeated here.
- **The stat strip doesn't span the full width, and Stop run sits bottom-aligned.** Both are deliberate `PageHeaderStats` (`@xl:w-fit`) and `PageHeaderRow` (`@3xl:items-end`) behavior, so they are not findings.
