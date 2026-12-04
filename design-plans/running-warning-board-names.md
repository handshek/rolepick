# Name boards in Running warnings without a middle dot

Written against: `f90f050` on branch `web`. The working tree has unrelated uncommitted edits in `src/cli.ts`, `src/server.ts` and `web/lib/api.ts`; leave them alone.

## Evidence chain

- Surface: the Running screen's warning alert. `web/app/Running.tsx:90-101` renders each string in `run.progress.warnings` as a list item.
- Problem: when a board can't be read, the alert says "Himalayas · Open to India: couldn't read it (HTTP 503). The other boards carry on." The board's site and section are joined by a middle dot. On the same screen, the Boards panel shows the same board as two separate pieces ("Himalayas" then "Open to India"). Rendered in `/Users/abhi/.t3/scratch/2026-11-26-this-is-a-handoff-read-95e505e3/work/shots/fake-checks-1440-light.png` and `fake-checks-390-light.png` (built page, fake run data).
- Design evidence:
  - `web/DESIGN.md` "Words": "No middle-dot joins, no em dashes, no arrows in links."
  - Quartz `.claude/skills/quartz/SKILL.md` `anti-slop-no-dot-separator`: "NEVER Join facts with a middle dot."
  - `web/app/words.ts:6-13` `boardParts`: the board name's own format is "Site · Section", and the project shows it "as two pieces rather than joined by a dot".
  - The exemplar is the same fix on the sibling Results screen. `web/app/Results.tsx:16-23` `plainBoards(text, names)` turns "Himalayas · Open to India" into "Himalayas (Open to India)" inside prose, and `Results.tsx:93` applies it to notes.
- Owner: the warning text comes from `src/progress.ts:52` (board failures) and `src/progress.ts:91` (other warnings). `Running.tsx:95-97` is where the web page presents it. The board name must stay raw in progress data, because it is the board's ID. The presentation fix belongs in the web layer, as Results already does it.
- Scope and affected surfaces: the Running warning alert, plus `Results.tsx` because the helper moves.
- Uncertainty: none. The correction reuses the Results helper unchanged. One coordination note: `design-plans/results-only-actionable-numbers.md` also edits the `./words.ts` import on `Results.tsx:12` (it removes `clock`) and `web/app/words.ts` (`clock`). Whichever plan runs second should re-read both lines rather than trust the line numbers cited here.

## Design decision

Present every Running warning through the same `plainBoards` helper the Results screen uses, so a board named in prose reads "Himalayas (Open to India)". Move `plainBoards` out of `Results.tsx` into `web/app/words.ts`, the module whose header says it holds "Small wording helpers shared by the screens", so both screens share one owner. It is an existing helper getting a second consumer, not a new primitive.

## Reuse

- `plainBoards` (now `web/app/Results.tsx:16-23`), moved as-is to `web/app/words.ts` and exported. It already imports `boardParts` from the same module.
- `run.boards` (`RunView.boards: string[]`) is the list of names to replace. Results passes the same value at `Results.tsx:93`.
- Exemplar: `web/app/Results.tsx:93`, `<span>{plainBoards(n.text, run.boards)}</span>`.

## Changes

1. `web/app/words.ts`
   - Change: add `export function plainBoards(text: string, names: string[]): string`, with the body and doc comment exactly as in `Results.tsx:16-23`. Place it after `boardParts`.
   - Preserve: `boardParts`, `lastText`, `RESULT`, `clock` and `sentence` unchanged.
   - Verify: `plainBoards("Himalayas · Open to India: couldn't read it", ["Himalayas · Open to India"])` returns `"Himalayas (Open to India): couldn't read it"`. A link-named own board (no " · ") is left as it is.
2. `web/app/Results.tsx`
   - Change: delete the local `plainBoards` (lines 16-23) and import it from `./words.ts`, alongside `boardParts` and `clock`. Drop `boardParts` from that import if nothing else in the file uses it.
   - Preserve: the call at line 93 and every rendered note.
   - Verify: Results notes that mention a board still read "Site (Section)".
3. `web/app/Running.tsx:95-97`
   - Change: render `{plainBoards(w, run.boards)}` instead of `{w}` in each warning `<li>`, and add `plainBoards` to the `./words.ts` import on line 14.
   - Preserve: the alert's `status="warn"`, its title logic ("One thing went wrong" / "N things went wrong"), the list markup, and the warning text other than the board name.
   - Verify: the alert reads "Himalayas (Open to India): couldn't read it (HTTP 503). The other boards carry on." with no "·" anywhere in it.

## Scope

- Inherit: every warning on the Running screen that names a board with a section.
- Verify: the Results notes (`Results.tsx:93`) are unchanged, and `run.progress.warnings` data and the CLI output are untouched (no `src/` edits).
- Exclude:
  - `src/progress.ts`. Its strings, including "The other boards carry on.", and the raw board names in progress data stay as they are.
  - The Boards panel rendering (`Running.tsx:154-185`), which already splits the name.
  - Any wording change to the warnings beyond the board name.

## Validation

- Product: run with a board that fails to load, or feed a fake `RunView` whose `progress.warnings` contains `"Himalayas · Open to India: couldn't read it (HTTP 503). The other boards carry on."`. The alert names the board as "Himalayas (Open to India)".
- Interface: check one warning and two or more warnings (the title switches to "N things went wrong") at 1440 and 390, light and dark. Check a warning naming an own board (link-style name, no dot), which should be unchanged. Check a warning naming no board, which should be unchanged.
- System: there is exactly one `plainBoards` definition in the repo (`grep -rn "function plainBoards" web/app` → one hit, in `words.ts`). No middle dot reaches the Running screen from a board name (`grep -n "·" web/app/Running.tsx` → no hits).
- Repository: `bun run typecheck` → exits 0. `bun test` → same pass count as before the change.

## Stop conditions

- Stop if `plainBoards` no longer exists in `Results.tsx`, or its output format has changed. Use whatever the current shared helper is, and don't create a second one.
- Stop if the board name format in `words.ts` `boardParts` no longer uses " · ".
- Stop if the fix appears to need edits in `src/` (for example, warnings arrive pre-formatted differently). That widens scope beyond the web layer.

## Design documentation

- After acceptance and validation: none required. DESIGN.md "Words" already bans middle-dot joins. Optionally, the `words.ts` header comment can note that board names in prose go through `plainBoards`.
