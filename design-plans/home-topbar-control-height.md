# The top bar's theme switch matches the 28px controls beside it

Written against: `f90f050c00f6be6a7491809eb5ed6caf97af0e1d` (branch `web`)

## Evidence chain

- Surface: the top bar in `web/app/App.tsx` (the `.app-bar` header), seen on the home screen with "Back to results" (after a finished run) and, once the search bar scrolls off screen, "Find jobs". The same header shows on the Running and Results screens.
- Problem: the Light/Dark switch renders at 24px while the buttons in the same row render at 28px. Measured in Chrome at 390 and 430 wide: switch height 24px, Back to results and Find jobs 28px. Rendered at 1440 (light and dark), Back to results sits beside a visibly shorter switch.
- Design evidence:
  - `web/DESIGN.md`, Size: "Controls are Quartz heights: 28px small, 32px default, 44px large. Nothing taller." 24px is not among them.
  - `web/components/quartz/tokens.css:156`: `--control-xs: 24px; /* the action in a 40px header, 8px from its edges | … segmented xs … */`. This header is `h-(--topbar)`, and `tokens.css:153` sets `--topbar: 56px`, so xs's stated use does not apply.
  - `web/components/quartz/tokens.css:157`: `--control-sm: 28px; /* small control height, the sm of every control | button sm, chip, segmented sm, … */`.
  - `web/app/Home.tsx` `BarButton` already puts `size="sm"` (28px) buttons in this row.
- Owner: `web/app/App.tsx`, `ThemeSwitch` (line 95 onward), `<SegmentedControl size="xs" …>` at line 98.
- Scope and affected surfaces: the top bar on every screen (Home, Running, Results), since `ThemeSwitch` renders in the shared header.
- Uncertainty: the sm switch is wider (12px item padding and 14px `type-label` instead of 8px and `type-label-sm`). On phones the header is already tight: after a finished run, at 390 wide and scrolled, Back to results + Find jobs + the switch overflow the viewport today (page `scrollWidth` 438 at 390). This plan does not fix that overflow and must not be blamed for it, but it must not make the unscrolled phone bar overflow either (see Stop conditions).

## Design decision

Use Quartz's small size for the switch, `size="sm"` (`--control-sm`, 28px), so every control in the 56px top bar is one height and matches DESIGN.md's control heights. One prop on the one owner; all three screens inherit it.

## Reuse

- `SegmentedControl` `size="sm"` from `web/components/quartz/ui/segmented-control.tsx` (`controlHeight.sm`, item `px-3 type-label`).
- `--control-sm` (28px).
- Exemplar: `web/app/Home.tsx` `BarButton`, whose `Button size="sm"` controls share this row.

No new primitive.

## Changes

1. `web/app/App.tsx`, `ThemeSwitch`
   - Change: `size="xs"` → `size="sm"` on `SegmentedControl`.
   - Preserve: `aria-label="Theme"`, the `value`/`onValueChange` logic, the `localStorage` write, the two items "Light" and "Dark", and the header's `gap-3` and padding.
   - Verify: in the header the switch, Back to results and Find jobs are all 28px tall and vertically centred on one line.

## Scope

- Inherit: the top bar on Home, Running and Results.
- Verify: Results and Running at 390 and 1440 (only the switch is in their bar); Home at 1440 with Back to results; Home at 390, 360 and 320 unscrolled with Back to results (compare `document.documentElement.scrollWidth` to `innerWidth` before and after).
- Exclude: the phone top-bar overflow when Find jobs and Back to results both show (a separate issue with no decided fix: which control yields is a product call); the brand label; the header's sticky/scroll behaviour.

## Validation

- Product: switch Light ↔ Dark from each screen; the theme changes and is remembered on reload.
- Interface: 1440 and 390 wide, light and dark; Home with and without Back to results (Back to results appears only after a finished run), Running, Results; keyboard focus ring on the switch.
- System: the switch uses an existing Quartz size; no custom height, class override or new token.
- Repository: `bun run typecheck` → passes; `bun run lint:web` → no errors.

## Stop conditions

- Stop if the sm switch makes the unscrolled home top bar overflow at 390 wide, or makes "Job screener" wrap at 390 when it did not before; report the measurements instead of shrinking anything else.
- Stop if a Quartz or DESIGN.md rule turns up that assigns xs to this header.

## Design documentation

- After acceptance and validation: in `web/DESIGN.md`, Size, after the control-heights bullet, add: "The top bar's controls are 28px (sm), the theme switch included."
