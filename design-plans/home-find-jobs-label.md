# The home page's primary button always reads "Find jobs"

Written against: `f90f050c00f6be6a7491809eb5ed6caf97af0e1d` (branch `web`)

## Evidence chain

- Surface: the home screen, `web/app/Home.tsx` (rendered by `web/app/App.tsx` when no run is on screen, or after "New run" on Results). Two places show the label: the submit button at the end of the search bar, and the copy of it that `BarButton` puts in the top bar once the search bar scrolls off screen.
- Problem: the label changes with the form's state. `Home.tsx:115`:
  `const label = !n ? "Tick a board" : search.roles.length ? "Find jobs" : "Pick a role";`
  With no role picked the dimmed primary button reads "Pick a role"; with no board ticked it reads "Tick a board". Neither is what the button does; each is an instruction about the rest of the form. Rendered at 1440 and 390, light and dark: the bar shows "Role" (placeholder, `text-3`) and a dimmed button reading "Pick a role" right beside it.
- Design evidence:
  - `web/DESIGN.md`, Words: "No explainer text… If a sentence explains the interface instead of being the interface, cut it." and "Labels are nouns, actions are verb plus object ('Find jobs', 'Upload resume')."
  - `web/DESIGN.md`, Size/search bar: "The home search bar is Role, Level, Workplace, Region, then Find jobs."
  - Quartz `web/components/quartz/ui/button.tsx` header comment: the pending mode keeps the idle label "so the box never changes size… the name never changes either". The system's own stance is that a button's name is stable.
  - The missing input is already visible elsewhere: the Role segment shows its placeholder "Role" in `text-3` (`search-bar.tsx:71`), and the Boards heading shows "0 of 12" (`Home.tsx:231-234`).
- Owner: `web/app/Home.tsx` (`Home` and `BarButton`).
- Scope and affected surfaces: the search-bar submit `Button` (`Home.tsx:176-178`) and the top-bar `Button` inside `BarButton` (`Home.tsx:281-302`). No other file uses these strings (repo-wide search for "Tick a board" and "Pick a role" finds only `Home.tsx`).
- Uncertainty: the instruction labels date from before `web/DESIGN.md` existed (first "Tick a board" in commit `46f20a6`), and DESIGN.md does not exempt them. If the owner wants the button to say why it is disabled, that is a product decision this plan does not make; stop and ask (see Stop conditions).

## Design decision

The primary button names its action, "Find jobs", in every state. Disabled already says "not yet" (dimmed with `--dim-opacity`, `cursor-not-allowed`), and the empty Role segment and "0 of 12" already say what is missing, so the label no longer has to explain the form. This resolves the root problem in one place, the `label` value, and both buttons inherit it.

## Reuse

- Quartz `Button`, `variant` primary (default), `size="lg"` in the bar and `size="sm"` in the top bar, unchanged; its disabled styling (`data-disabled:not-aria-busy:opacity-(--dim-opacity)`) and `pending`/`pendingLabel="Starting"` stay as they are.
- Exemplar: the same button's `pendingLabel` pattern in `web/components/quartz/ui/button.tsx` (the label stays put; state is shown by the button's look, not by renaming it).

No new primitive.

## Changes

1. `web/app/Home.tsx`, `Home`
   - Change: delete the `label` constant (line 115). Render the literal text `Find jobs` as the child of the search-bar submit `Button` (line 177, currently `{label}`). Stop passing `label` to `BarButton` (line 130).
   - Preserve: `disabled={!ready}`, `pending={starting}`, `pendingLabel="Starting"`, `size="lg"`, `className="shrink-0 max-sm:w-full"`, the `ready` logic and `start()` exactly as they are. Do not add a tooltip, hint, caption or helper text anywhere (DESIGN.md: no explainer text).
   - Verify: with no role picked, with no board ticked, and with both, the bar's button reads "Find jobs"; it is dimmed and not pressable in the first two cases and works in the third.
2. `web/app/Home.tsx`, `BarButton`
   - Change: remove the `label` prop from its parameter list and its type, render the literal `Find jobs` in its primary `Button` (line 295), and drop `label` from the `useEffect` dependency array (line 299).
   - Preserve: `show`, `disabled`, `pending`, `pendingLabel="Starting"`, `size="sm"`, the `latest` ref, the Back to results button, and the cleanup effect.
   - Verify: on a phone width, scroll past the search bar; the top bar shows "Find jobs" in all three states, dimmed when the search can't start.
   - Also update the comment above `BarButton` only if it mentions the changing label (it currently does not).

## Scope

- Inherit: the search-bar submit button and the top-bar copy on the home screen.
- Verify: the button width no longer changes between states (it was sized by "Tick a board"/"Pick a role"/"Find jobs"); check the bar at 1440 and 1024 still fits Role, Level, Workplace, Region and the button on one row, and at 390 the stacked full-width button is unchanged.
- Exclude: the disabled logic (`ready`), Running and Results screens, the Boards grid, the top bar's own layout and its phone overflow (a separate, undecided issue), any new copy.

## Validation

- Product: open home with no role picked: the button reads "Find jobs" and is disabled; pick a role: it enables; untick every board: it reads "Find jobs" and is disabled again. Do not press it with a valid search on the scratch server (it starts a paid run).
- Interface: 1440 and 390 wide, light and dark; bar at rest, keyboard focus on the button, and the phone top-bar copy after scrolling past the search bar (`window.scrollTo(0, 900)` at 390).
- System: no new component, token, tooltip or helper line; Quartz `Button` is used as before.
- Repository: `bun run typecheck` → passes; `bun run lint:web` → no errors.

## Stop conditions

- Stop if the owner wants the button to explain why it is disabled; that is a product decision, not this plan.
- Stop if `label` turns out to be read anywhere besides the two buttons (e.g. an aria-label or a test); report where before changing it.
- Stop if the fix seems to need text added elsewhere on the page.

## Design documentation

- After acceptance and validation: in `web/DESIGN.md`, Words, append to the "Labels are nouns, actions are verb plus object" bullet: "A button keeps its label in every state; disabled says 'not yet', the label never becomes an instruction."
