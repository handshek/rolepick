# Results header shows only numbers a person acts on

Written against: `f90f050c00f6be6a7491809eb5ed6caf97af0e1d` (branch `web`)

## Evidence chain

- Surface: the job-screener web app's results screen, after a finished run. It covers the page header (description and stats strip) and the Notes panel header.
- Problem: three numbers describe the run, and nobody acts on them:
  - the description's second sentence, "Read 1025 jobs on 5 boards and checked 10."
  - a "Took 2:12" stat in the stats strip
  - a "3" count beside the Notes title
  At 390 wide the five stats take three rows, with "Took" alone on the last.
- Design evidence: `web/DESIGN.md` § Words: "Numbers only where a person acts on them (a count on a result, a credit total on the results page)." The same section bans "12 boards, every job checked for…", which the description sentence closely matches. § The idea: "The page does the work; it doesn't describe the work."
- Owner: `web/app/Results.tsx`: line 39 (`PageHeaderDescription` text), line 53 (`PageHeaderStat label="Took"`), line 83 (`PanelMeta` with `s.notes.length`). `web/app/words.ts` line 30 (`clock`), whose only consumer is the Took stat.
- Scope and affected surfaces: only the results screen. `src/summary.ts`, `src/report.ts` and `src/ui.ts` keep their own `clock` and the `ms`, `jobs`, `boards` and `checked` fields for the terminal. Those fields stay on the summary.
- Uncertainty: none for the three removals. The Credits stat's "$0.12 model" detail is left alone, because DESIGN.md names "a credit total on the results page" as an allowed number.

## Design decision

Remove the three numbers and keep everything else in the header. The description stays as the "Looked for …" sentence: README records that the results page shows the roles each run looked for. The stats strip keeps the result counts (To apply to, To ask about first, Skipped) and Credits with its detail, the numbers DESIGN.md allows. The Notes panel keeps its title and rows.

## Reuse

- `PageHeaderDescription`, `PageHeaderStats`, `PageHeaderStat` (`web/components/quartz/ui/page-header.tsx`), unchanged. With four stats, the 2-column mobile grid fills two rows exactly. `[&>:last-child:nth-child(odd)]:col-span-2` no longer fires.
- `Panel`, `PanelHeader`, `PanelTitle` (`web/components/quartz/ui/panel.tsx`)
- Exemplar: the group headings in `web/app/results/CardsLayout.tsx`, where counts appear only on results

## Changes

1. `web/app/Results.tsx`
   - Change: in `PageHeaderDescription` (line 39), drop the sentence ` Read {s.jobs} jobs on {s.boards} board{s.boards === 1 ? "" : "s"} and checked {s.checked}.`. The text is then only `run.roles?.length ? \`Looked for ${run.roles.join(", ")}.\` : "Looked for the roles in your profile."`.
   - Preserve: the "Looked for …" sentence and its fallback, unchanged.
   - Verify: the header reads "Looked for Frontend engineer, Product engineer, Full-stack engineer, AI engineer." with no job, board or checked counts.
2. `web/app/Results.tsx`
   - Change: delete `<PageHeaderStat label="Took" value={clock(s.ms)} />` (line 53) and remove `clock` from the `./words.ts` import (line 12).
   - Preserve: the To apply to, To ask about first, Skipped and Credits stats, in that order, with the Credits `detail`, and `aria-label="This run"`.
   - Verify: four stats. At 1440 they sit in one strip. At 390 they form two full rows of two.
3. `web/app/Results.tsx`
   - Change: delete `<PanelMeta>{s.notes.length}</PanelMeta>` (line 83) and remove `PanelMeta` from the panel import (line 8).
   - Preserve: `Panel aria-label="Notes"`, `PanelTitle` "Notes", the rows, failed-check styling (`data-status="fail"`, `text-fail-text`, `WarningAlt`), and `plainBoards`.
   - Verify: the Notes header shows only "Notes".
4. `web/app/words.ts`
   - Change: delete the now-unused `clock` export (line 30).
   - Preserve: `boardParts`, `lastText`, `RESULT`, `sentence`.
   - Verify: `grep -rn "clock" web/app` returns nothing.

## Scope

- Inherit: the results screen header and Notes panel, for every run outcome.
- Verify: a run with roles and one without (the fallback sentence); a failed or stopped run (the alerts under the header stay); a run with no notes (no Notes panel); a run without `dollars` (Credits with no detail).
- Exclude: the Running screen (`web/app/Running.tsx`, its own stats and `PanelMeta`); the terminal summary and `report.md` (`src/report.ts`, `src/ui.ts`, `src/summary.ts`); the result-count stats and Credits; the group explainer lines (covered by `design-plans/results-no-group-hints.md`); note wording, which comes from `src/summary.ts`.

## Validation

- Product: after a run, a person sees how many jobs to apply to or ask about and what it cost, then goes straight to the cards.
- Interface: results screen at 1440 and 390, light and dark. Check the description wraps cleanly at 390, the four-stat strip fills its rows at 390, and the Notes header still lines up with its rows.
- System: no new component, token or class. No parallel stats pattern.
- Repository: `bun run typecheck` → no errors; `bun run lint:web` → no errors; `bun test` → all pass.

## Stop conditions

- Stop if `clock` in `web/app/words.ts` has another consumer by now. Keep the export and only remove the stat.
- Stop if the user has since asked to see run duration or job, board or checked counts on the results page. That would be an exception to DESIGN.md § Words.

## Design documentation

- After acceptance and validation: none. DESIGN.md § Words already states the rule.
