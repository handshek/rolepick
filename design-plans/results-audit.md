# Results screen audit

Written against: `f90f050c00f6be6a7491809eb5ed6caf97af0e1d` (branch `web`)

Rendered evidence: headless Chrome screenshots of a finished cache-only run (10 Ask first jobs, no Apply or Skipped jobs), light and dark, 1440 and 390 wide, page and open Findings drawer:
`/Users/abhi/.t3/scratch/2026-11-26-this-is-a-handoff-read-95e505e3/work/shots/results-{1440,390}-{light,dark}.png` and `results-drawer-{1440,390}-{light,dark}.png`. Apply and Skipped cards were checked from source.

## Design language
- Audited surface: the job-screener web app's results screen after a finished run (`App` → `Results`): top bar (`web/app/App.tsx`), page header with title, description, New run and stats (`web/app/Results.tsx`), alerts, the Apply / Ask first / Skipped groups of job cards and the Findings drawer (`web/app/results/CardsLayout.tsx`, `web/app/results/shared.tsx`, `web/app/marks.tsx`, `web/app/words.ts`), the Notes panel (`web/app/Results.tsx`), and the app rules in `web/app/app.css`.
- Design sources: `web/DESIGN.md` (project rules, current; added in 68219c0 after the card layout in d6944e7, and it says it governs where it adds to Quartz); `.claude/skills/quartz/SKILL.md` (Quartz rules, global and anti-slop); Quartz components and tokens under `web/components/quartz/`. `README.md` §Web 3 describes the results screen as built and records that each run shows the roles it looked for.
- Documented decisions: DESIGN.md Words: "No explainer text… If a sentence explains the interface instead of being the interface, cut it", with "12 boards, every job checked for…" as a banned example; "Numbers only where a person acts on them (a count on a result, a credit total on the results page)"; "The page does the work; it doesn't describe the work." DESIGN.md Colour: green = Apply / passed check, amber = ask first, red = failed. DESIGN.md Size: Quartz control heights; results use `--container`. Quartz: tokens only, components first, sentence case, no middle dots, no eyebrows.
- Governing owners and consumers: `PageHeader*` (Quartz page-header) owns title, description, actions and stats; `GROUPS` in `shared.tsx` owns group titles and hints, rendered by `CardsLayout`; `Card`/`CardFooter`, `Sheet*`, `Panel*`, `Button`, `Alert` from `web/components/quartz/ui/`; `ResultIcon`/`CheckIcon`/`CheckChip` in `marks.tsx`; `.mark-ok` in `app.css`.
- Explicit exceptions: None documented

## Candidates rejected
- Grid of job cards vs DESIGN.md "Lists are rows in one frame… never a grid of cards": d6944e7 records cards were chosen deliberately from three layouts built on a real run, and the correction would be a redesign that invents intent.
- "Findings" and "New run" as noun labels on actions: "Findings" was a deliberate rename (f80a55e), and the evidence supports more than one verb phrase.
- "Apply" on Ask first cards next to an "Ask first" heading: renaming it would mean inventing copy.
- Half-step spacing (`pt-3.5`, `gap-2.5`, `py-2.5`): Quartz's own components use the same half steps, and the Quartz lint (`eslint -c web/quartz.eslint.config.mjs`) passes on these files.
- Filled ghost Findings button in dark: Quartz's dark `--button-ghost` token is filled on purpose.
- Raw markdown in a check quote, "They're in the report" in a note, the cut-off why-line: these come from data or have no design contract.

## Findings
| # | Problem | Evidence | Proposed change | Scope | Confidence |
| --- | --- | --- | --- | --- | --- |
| 1 | Every result group has a grey line beside its heading that explains the interface: "Worth it if one thing checks out. Each says what to ask." (Ask first), "Ruled out. Each shows the line that ruled it out." (Skipped), "Fits where you want to work and still taking applications, both quoted." (Apply). | Contract: DESIGN.md Words, "No explainer text… If a sentence explains the interface instead of being the interface, cut it." Runtime: `GROUPS[].hint` (`web/app/results/shared.tsx:17-21`) is rendered by `CardsLayout.tsx:25` as `type-body-sm text-text-3` next to each `h2`. It appears in every screenshot (right-aligned at 1440, under the heading at 390). Consequence: each group heading carries a second line that describes the cards instead of being one. | Delete the hint line and the `hint` field, so each group shows only its heading (icon, title, count). | `CardsLayout.tsx` group header; `GROUPS` in `shared.tsx`. All three groups. | High |
| 2 | The results header shows run numbers nobody acts on: "Read 1025 jobs on 5 boards and checked 10." in the description, a "Took 2:12" stat, and a "3" count on Notes. | Contract: DESIGN.md Words, "Numbers only where a person acts on them (a count on a result, a credit total on the results page)", and the banned example "12 boards, every job checked for…", which this sentence closely matches. Runtime: `Results.tsx:39` renders the sentence in `PageHeaderDescription`; `Results.tsx:53` renders `PageHeaderStat label="Took"`; `Results.tsx:83` renders `PanelMeta` with `s.notes.length`. All three appear in the 1440 and 390 screenshots. At 390 the five stats take three rows, with Took alone on the last. | Remove these three numbers. Keep the "Looked for …" sentence, the result counts and Credits. | `Results.tsx` header and Notes header; `clock` in `web/app/words.ts`, which only the Took stat uses. | High |

## Improve first
Finding 1. Its contract is the most direct one in DESIGN.md, and the user restated it as a standing rule. It reaches every group heading on every run in both themes and at both widths. The fix is a deletion with one owner (`GROUPS` plus one span), so it costs almost nothing.

## Plans
- `design-plans/results-no-group-hints.md` (Finding 1)
- `design-plans/results-only-actionable-numbers.md` (Finding 2)
