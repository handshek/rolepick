# Home screen audit

Written against: `f90f050` (branch `web`)

## Design language
- Audited surface: the home screen of the job-screener web app (`web/app/Home.tsx`, rendered by `web/app/App.tsx` when no run is shown, or after "New run"). That covers the search bar (`web/app/search-bar.tsx`), Upload resume, Recent searches, the Boards grid, and the shared top bar in `App.tsx`. Rendered at 1440, 1024, 430, 390, 360 and 320 wide, light and dark, with the Role and Level pickers open, typing, the Add row, keyboard focus, and the phone top bar scrolled past the search bar.
- Design sources: `web/DESIGN.md` (current, governs this app; "When the two disagree, Quartz wins, except where a rule here says so"); `.claude/skills/quartz/SKILL.md` (Quartz rules, Page shell, anti-slop list); Quartz tokens and components as installed in `web/components/quartz/` (`tokens.css`, `ui/button.tsx`, `ui/segmented-control.tsx`, `ui/item.tsx`); Pine palette in `web/app/pine.css`.
- Documented decisions:
  - Words: no explainer text ("If a sentence explains the interface instead of being the interface, cut it"); labels are nouns, actions are verb plus object ("Find jobs", "Upload resume"); sentence case; no middle dots or arrows.
  - Size: controls are Quartz heights, 28px small, 32px default, 44px large, nothing taller; the search bar is 44px controls in a 4px inset, 52px in all; home page and top bar are one centred 880px column.
  - Search bar: Role, Level, Workplace, Region, then Find jobs; pickers are bar segments that open tick-row lists; Upload resume sits under the bar.
  - Surfaces: paper on the darker canvas, one hairline, flat except overlays; lists are rows in one frame; 4/6/10px radii.
  - Colour: ink and paper; the primary button is the only ink fill; the Pine accent wash is reserved for values read from a resume.
  - Background: the bracket pattern (`.home-bg`), the one exception to "flat".
  - Motion: transform and opacity only, Emil Kowalski's curve and durations, hover only under `(hover: hover) and (pointer: fine)`.
  - Quartz tokens: `--control-xs: 24px` is "the action in a 40px header"; `--control-sm: 28px` is "the sm of every control | button sm, … segmented sm"; `--topbar: 56px`.
- Governing owners and consumers:
  - `web/app/Home.tsx` owns the headline, search form, the Find jobs label (`label`, line 115), its copy in the top bar (`BarButton`), Upload resume, Recent searches (Quartz `ItemGroup`/`Item`) and the Boards grid (`BoardCard`).
  - `web/app/search-bar.tsx` owns `RolePicker`, `PickMenu`, `pickSummary`; styles in `web/app/app.css` (`.bar-segment`, `.pick-box`, `.role-*`).
  - `web/app/App.tsx` owns the top bar (`.app-bar` header, `ThemeSwitch`) for every screen (Home, Running, Results); Home injects buttons into it through `BarContext`.
  - Quartz `Button` (`ghost`, `primary`, sizes `sm`/`lg`), `SegmentedControl` (sizes `xs`/`sm`/`default`) and `Item` reach the surface through these imports.
- Explicit exceptions: the home background pattern (DESIGN.md, "Background (the one exception to 'flat')").

## Findings
| # | Problem | Evidence | Proposed change | Scope | Confidence |
| --- | --- | --- | --- | --- | --- |
| 1 | While the search can't start, the primary button stops naming its action and reads as an instruction: "Pick a role" or "Tick a board" instead of "Find jobs", in the search bar and in the top bar copy. | Contract: `web/DESIGN.md` Words, "No explainer text… If a sentence explains the interface instead of being the interface, cut it" and "actions are verb plus object ('Find jobs', …)". Runtime: `Home.tsx:115` computes `label = !n ? "Tick a board" : search.roles.length ? "Find jobs" : "Pick a role"` and renders it in the submit `Button` (`Home.tsx:177`) and in `BarButton` (`Home.tsx:130`, `295`). Rendered: `home-1440-light.png` and `home-390-light.png` show a dimmed primary reading "Pick a role" beside a Role segment that already shows its placeholder "Role" in `text-3`, and the Boards heading shows "0 of 12" when none are ticked, so the missing input is already on screen. | Always label both buttons "Find jobs"; keep the disabled state and `pendingLabel="Starting"` as they are. | `web/app/Home.tsx` (search-bar submit button and `BarButton`) | Medium |
| 2 | The top bar mixes control heights: the Light/Dark switch is 24px while the buttons beside it (Back to results, Find jobs) are 28px, and 24px is not one of the project's control heights. | Contract: `web/DESIGN.md` Size, "Controls are Quartz heights: 28px small, 32px default, 44px large"; Quartz `tokens.css:156` gives `--control-xs: 24px` to "the action in a 40px header", and this header is `--topbar: 56px` (`tokens.css:153`). Runtime: `App.tsx:98` renders `<SegmentedControl size="xs">` in the header for every screen; `Home.tsx` `BarButton` puts `size="sm"` buttons in the same row. Measured at 390/430 wide: theme switch 24px tall, Back to results and Find jobs 28px. Rendered: `shots/audit/level-open-dark.png` and `focus-tab4-light.png`, Back to results and the switch side by side at different heights. | Set the theme switch to `size="sm"` (`--control-sm`, 28px). | `web/app/App.tsx` `ThemeSwitch`; inherited by the top bar on Home, Running and Results | Medium |

## Improve first
Finding 1. It is the view's one primary action, so it is the most-read label on the screen, and the fix is a one-line copy change confined to `Home.tsx` that brings the button back in line with two explicit DESIGN.md word rules, without touching behaviour.
