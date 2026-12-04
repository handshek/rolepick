# Cut the explainer lines from the Running screen

Written against: `f90f050` on branch `web`. The working tree has unrelated uncommitted edits in `src/cli.ts`, `src/server.ts` and `web/lib/api.ts`; leave them alone.

## Evidence chain

- Surface: the Running screen, which `web/app/App.tsx:56` renders while `run.status === "running"`. The component is `web/app/Running.tsx`.
- Problem: three strings on this screen explain the interface instead of being it.
  1. `Running.tsx:60`: the header description ends with "The results show here when the checks finish."
  2. `Running.tsx:113`: the empty Checks table shows "The jobs that fit your roles show here, then each one is checked." under its title ("Reading the boards" / "Picking the jobs to check").
  3. `Running.tsx:78`: the "Picked to check" stat has the caption "after the boards" until the shortlist picks.

  All three are visible in the early-run screenshots `/Users/abhi/.t3/scratch/2026-11-26-this-is-a-handoff-read-95e505e3/work/shots/running-1440-light.png` and `running-390-light.png`. At 390px the description runs to three lines.
- Design evidence:
  - `web/DESIGN.md` "Words": "No explainer text. No line above a headline, no caption under a field saying what it does, no 'About 32 credits, 2–3 minutes', no '12 boards, every job checked for…'. If a sentence explains the interface instead of being the interface, cut it." The project owner restated this rule directly.
  - Quartz `TableEmpty` (`web/components/quartz/ui/table.tsx:274-297`): `title` says what is empty, and the one-line `children` is optional. A title alone is a complete empty state.
  - Sibling exemplar `web/app/Results.tsx:38-40`: the Results description states only facts ("Looked for …. Read N jobs on N boards and checked N.") and nothing about the interface.
  - `Running.tsx` was last changed on Dec 1 at 11:45, before DESIGN.md's "Words" rules landed (`68219c0`, Dec 1 at 13:36). This is drift, not a deliberate exception.
- Owner: `web/app/Running.tsx`. All three strings are literals there.
- Scope and affected surfaces: only the Running screen, at every width and in both themes.
- Uncertainty: none for the three deletions.

## Design decision

Delete the three explainer strings and change nothing else. The headline already says the one thing ("Screening N boards"). The description keeps the one fact a person can check: which roles the run is looking for. The empty table's title already says why it is empty. The stat's numeral stands alone, as "Checked" already does before any jobs are picked. The screen becomes shorter and quieter, and its structure stays the same.

## Reuse

- `PageHeaderDescription`, `TableEmpty` with `title` only, and `PageHeaderStat` without `detail`. These are existing Quartz components used as they already allow; no new parts.
- Exemplar: `web/app/Results.tsx:36-41` (description as facts only) and `Running.tsx:79` ("Checked" stat with no detail before jobs exist).

## Changes

1. `web/app/Running.tsx:60` (`PageHeaderDescription`)
   - Change: remove the trailing sentence ` The results show here when the checks finish.` The content becomes just `{run.roles?.length ? `Looking for ${run.roles.join(", ")}.` : "Looking for the roles in your profile."}`.
   - Preserve: the roles sentence and its fallback, word for word. Keep the `PageHeaderDescription` element.
   - Verify: under the title, the header reads "Looking for Frontend engineer, Product engineer, Full-stack engineer, AI engineer." and nothing more. At 390px the description is two lines, not three.
2. `web/app/Running.tsx:113` (`empty` prop of the Checks `DataTable`)
   - Change: drop the children of `TableEmpty`, so it is `<TableEmpty title={p.step === "boards" ? "Reading the boards" : "Picking the jobs to check"} />`.
   - Preserve: both title strings and their condition on `p.step`.
   - Verify: while the table has no rows, its body shows only "Reading the boards" (then "Picking the jobs to check"), top-left as before.
3. `web/app/Running.tsx:78` ("Picked to check" `PageHeaderStat`)
   - Change: remove the `detail` prop, so it is `<PageHeaderStat label="Picked to check" value={p.shortlist?.picked ?? 0} />`.
   - Preserve: the label, the value expression, and the other three stats. In particular, keep the "Jobs found" detail `"{read} of {n} boards read"`, the "Checked" detail `"of {n}"` and the "Credits" detail `"of {cap}"`. Those are progress data, not explainers.
   - Verify: in the early state, the stat strip reads "Picked to check 0" with no caption.

## Scope

- Inherit: the Running screen only.
- Verify: the stat strip still forms one frame with even cells at 1440 and 390, and the description still sits beside Stop run at 1440 and above it at 390.
- Exclude:
  - The Shortlist panel line "Starts when the boards are read." (`Running.tsx:141`). Removing it leaves an empty panel body, and choosing what goes there instead is a separate product decision.
  - The Stopping alert description (`Running.tsx:87`). Whether to cut only the description or the whole alert is a separate decision.
  - "The other boards carry on." in the board warning, which is server copy in `src/progress.ts:52`.
  - Every other string, layout and component on the screen. The Home and Results screens.

## Validation

- Product: start a run. While the boards are read, the header shows the headline, the roles line, Stop run and the stats, with no sentence about when results appear. The empty Checks table shows only its title. When jobs are picked, rows replace the empty state as before.
- Interface: check the reading-boards state (empty table, "Picked to check 0"), the picking state (title "Picking the jobs to check"), and the checking state (rows, "Picked to check 8", "Checked 4 of 8"). Check 1440, 1024 and 390 widths, in light and dark. Check the no-roles fallback ("Looking for the roles in your profile.").
- System: you used no new component, class or token, and the Quartz parts are unchanged. `grep -n "show here\|after the boards" web/app/Running.tsx` returns nothing.
- Repository: `bun run typecheck` → exits 0. `bun test` → same pass count as before the change.

## Stop conditions

- Stop if `Running.tsx` no longer contains these three strings at or near the cited lines, which means someone already changed the screen. If so, re-read the current copy before you change anything.
- Stop if DESIGN.md's "No explainer text" rule has been removed or now names an exception for the Running screen.
- Stop if deleting the `TableEmpty` children changes its layout in a way the title alone doesn't handle (for example, a collapsed body). Report it rather than adding a replacement line.

## Design documentation

- After acceptance and validation: none. DESIGN.md "Words" already states the rule; this change only brings the screen into line with it.
