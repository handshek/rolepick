# Result groups show only their heading, with no explainer line

Written against: `f90f050c00f6be6a7491809eb5ed6caf97af0e1d` (branch `web`)

## Evidence chain

- Surface: the job-screener web app's results screen, after a finished run. Each result group (Apply, Ask first, Skipped) has a header row above its cards.
- Problem: next to each group heading sits a grey line that explains the interface: Apply "Fits where you want to work and still taking applications, both quoted.", Ask first "Worth it if one thing checks out. Each says what to ask.", Skipped "Ruled out. Each shows the line that ruled it out." At 1440 wide it sits right-aligned on the heading row. At 390 it wraps under the heading. It shows in both themes.
- Design evidence: `web/DESIGN.md` § Words: "No explainer text… If a sentence explains the interface instead of being the interface, cut it." Also "A headline says the one thing. No subtitle restating it." The user restated this as a standing rule: no small explainer or reassurance lines in the UI.
- Owner: `web/app/results/shared.tsx` (`GROUPS`, lines 17-21, field `hint`), rendered by `web/app/results/CardsLayout.tsx` lines 21-26.
- Scope and affected surfaces: only the results screen's group headers. `GROUPS`, `groupsOf` and `hint` have no other consumers in `web/`, `src/` or `test/`.
- Uncertainty: none.

## Design decision

Delete the hint. Each group header becomes just its `h2`: result icon, title and count, rendered by the existing `GroupTitle`. The heading word, the coloured result icon (DESIGN.md § Colour) and the card's own why-line already say what the group means. The hint only described those things.

## Reuse

- `GroupTitle` (`web/app/results/shared.tsx`), unchanged
- `type-heading-sm` on the group `h2`, unchanged
- Exemplar: the Notes panel title in `web/app/Results.tsx`, a heading with a count and no caption

## Changes

1. `web/app/results/CardsLayout.tsx`
   - Change: in the group `section`, replace the wrapper `div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1"` (lines 21-26) with only its `h2 className="type-heading-sm"` holding `GroupTitle`, so the hint span `<span className="type-body-sm text-text-3">{g.hint}</span>` goes. In the file comment (line 1), change "under a heading that says what the group means" to "under a heading per result".
   - Preserve: `section` with `aria-label={g.title}` and `flex flex-col gap-3`; `GroupTitle` with icon, title and count; the "Show N skipped" button; the card grid and the Findings sheet.
   - Verify: each group shows only the icon, title and count, with the cards 12px below.
2. `web/app/results/shared.tsx`
   - Change: remove `hint` from the `GROUPS` type (`{ bucket: Bucket; title: string }[]`) and from all three entries.
   - Preserve: the bucket order (apply, maybe, skip), the titles "Apply", "Ask first", "Skipped", and `groupsOf`.
   - Verify: typecheck passes, and nothing else reads `hint`.

## Scope

- Inherit: all three result groups on the results screen.
- Verify: the Skipped group folded ("Show N skipped" button directly under the heading) and unfolded; a run with all three groups; a run with only Skipped jobs (the group shows unfolded).
- Exclude: the page header description and stats (covered by `design-plans/results-only-actionable-numbers.md`); card content and the why-line; the drawer's status line and checks; the terminal summary (`src/report.ts`); the Running screen.

## Validation

- Product: after a run, a person scans the groups and reads each one's meaning from its heading and cards, with no caption.
- Interface: results screen at 1440 and 390, light and dark. Check the Ask first group, the Apply group, and Skipped both folded and unfolded. The heading row keeps the same vertical rhythm, and no empty space is left where the hint was.
- System: no new component or class. `GroupTitle` and `type-heading-sm` stay the only heading styling.
- Repository: `bun run typecheck` → no errors; `bun run lint:web` → no errors; `bun test` → all pass.

## Stop conditions

- Stop if another consumer of `GROUPS[].hint` has appeared since `f90f050`. That would widen the scope.
- Stop if the user has since asked for a caption or definition under the group headings. That would be a documented exception to DESIGN.md § Words.

## Design documentation

- After acceptance and validation: none. DESIGN.md § Words already states the rule.
