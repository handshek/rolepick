# Design

The page is built on [Quartz](https://design.how/systems/quartz) with the Pine palette. The full rules
are in `.claude/skills/quartz/SKILL.md` and Quartz's foundations
(https://design.how/systems/quartz/foundations/anti-slop.md). This file holds what that skill leaves open
and what this project adds on top. When the two disagree, Quartz wins, except where a rule here says so.

## The idea

A person comes to find jobs worth applying to. Every screen asks for the fewest choices that get them
there, then gets out of the way. The page does the work; it doesn't describe the work.

## Words

- No explainer text. No line above a headline, no caption under a field saying what it does, no
  "About 32 credits, 2–3 minutes", no "12 boards, every job checked for…". If a sentence explains the
  interface instead of being the interface, cut it.
- A headline says the one thing. No subtitle restating it.
- Labels are nouns, actions are verb plus object ("Find jobs", "Upload resume"). Sentence case. A button keeps its label in every state; disabled says 'not yet', the label never becomes an instruction.
- Numbers only where a person acts on them (a count on a result, a credit total on the results page).
- No middle-dot joins, no em dashes, no arrows in links.

## Size

- Controls are Quartz heights: 28px small, 32px default, 44px large. Nothing taller. A search bar is
  44px controls inside a 4px inset, 52px in all.
- Type does the hierarchy: at most one display headline per page, then body. No extra weights.
- Width: each screen has one width for the top bar and the content under it, never two. The run, the results and
  the lists use `--container`, bar included. The home page, top bar included, is one centred 880px column.
- Titles: the home headline is the page's one display line. The run, the results and the lists use
  `PageHeader size="sm"`, so the title sits with the text under it.
- Top bar: the mark and the name, RolePick (a link home, `Mark` in `web/app/brand.tsx`), the screen's own actions, then one secondary button group of two icon buttons,
  28px tall and 36px wide, each named by its tooltip and opening a menu: saved jobs (bookmark) and past runs
  (clock). Each menu lists the newest eight and ends in a link to its page, /saved or /runs. Then, 12px apart, the
  theme button on its own: a secondary icon button that flips light and dark (a moon to go dark, a sun to go light). On a phone, Back to results steps aside
  while Find jobs is in the bar.
- The home search bar is Role, Level, Workplace, Country, then Find jobs. Each picker is a bar segment that opens a
  list of tick rows (the row is the control; its box is a picture of Quartz's checkbox). Role's list has a search
  row on top, then "Selected": the roles ticked when the list opened, each shown there and not again in its own
  group. Your own roles follow in "Yours", then the groups, and an Add row under a rule whenever the typed text isn't
  a role already. Selected is fixed while the list is open, so ticking never moves a row: an unticked role stays in
  Selected and a newly ticked one stays in its group until the list closes. Typing filters Selected like the rest.
  Nothing ticked, no Selected. Country is the same list without Add or Yours: a search row ("Search countries"), then
  Selected, then Anywhere on its own with no heading, a rule, and each area under its name (North America, Latin
  America, Europe, Asia-Pacific, Middle East and Africa), "All of Europe" and "All of Latin America" first in theirs.
  Typing matches the start of a word in a name or another word for it ("uk", "latam"); an area's name shows the area.
  A segment shows the one ticked name, or a count ("2 levels", "3 countries", "2 places" when a whole area is
  ticked); Role shows every ticked role, comma-separated, cut with an ellipsis. Nothing ticked means any ("Any
  country", not "Anywhere": Anywhere is a row of its own, remote worldwide), except Role, which needs one.
  The design is the Doop frames "Role picker · open" and "Role picker · typing, adding, empty"; the code is
  `web/app/search-bar.tsx`. Upload resume sits under the bar. Under 1024px the bar stacks, each field at full width:
  a row there would cut the pickers or leave Role no room.
- Boards: one grid of cards until a role is ticked. Then two grids: "For your search" (ticked, in order of fit) and,
  under a hairline rule, "More boards". Each grid has a small text-2 heading with its count in text-3. No other
  wash or colour sets the first grid apart.

## Surfaces

- Paper cards and frames on the darker canvas, with one hairline edge. Flat: only overlays (menus,
  popovers, sheets) get a shadow.
- Lists are rows in one frame with row rules, never a grid of cards for list entries.
- Rounded: 4px inside a control, 6px controls, 10px frames. No pills except people, radios, switches.

## Colour

- Ink and paper do almost everything. The primary button is the only ink fill on a view.
- Green marks success (Apply, a passed check), amber means ask first, red means failed. Never as
  decoration.
- Values read from a resume are the one place the Pine accent wash appears, so a person can tell
  what the app guessed from what they chose.

## Background (the one exception to "flat")

The home page carries one pattern, chosen on Nucleo's generator (https://nucleoapp.com/svg-patterns/):
`grid-dashed-3`, `x-grid-pixel` and `snow-grid-4` stacked on one 48px tile, one mask over one sheet of `--ink`, at 8%
in light and 6% in dark, on the page's own canvas: Pine's `--surface-canvas`, never overridden, and no other fill. It
fills two broad, soft, curvy brackets, a "<" left of the 880px column and a ">" right of it, their soft edge always
about 24px clear of it, so the middle stays clean. On a narrower screen they run off the edges instead of moving in. Their tips sit at mid-height of the hero and their arms curve back to the column's corners; drawn as one blurred
stroke each, never a sharp chevron. Nothing may cut their soft edge: the blur's region covers the whole box
(`filterUnits='userSpaceOnUse'`; the default is sized to the curve, not its stroke, and slices the inner side), and
the box leaves the blurred stroke room on every side but the top. A soft light (a radial gradient of `--ink`, 35% in light, 25% in dark) moves under
the same mask, so the pattern itself brightens where it passes. Below 1200px only a sliver would be left, and the
brackets go. It sits behind everything and never inside a frame, fixed to the window: the boards scroll over it. This is the project's chosen exception to Quartz's
no-gradient rule. The rules are `.home-bg` in `web/app/app.css`; the design is the Doop frame "BG study A2 · Brackets, further out".

## Motion (Emil Kowalski's rules)

- Animate only transform and opacity. Custom ease-out `cubic-bezier(0.23, 1, 0.32, 1)`.
- Buttons scale to 0.97 on press, 160ms.
- Menus and popovers scale from their trigger (`transform-origin: var(--transform-origin)`), from 0.96
  and transparent, 180ms. Exit faster than enter.
- Nothing animates on keyboard actions. Hover effects only under `(hover: hover) and (pointer: fine)`.
- Respect `prefers-reduced-motion`: keep fades, drop movement.
- The home pattern moves on the compositor only (transform, no paint per frame). A light runs down the left bracket
  while another runs up the right, 14s a pass, on eased stops that follow each curve out to its tip and back. The
  tiles themselves never move: a 1px line moved by a fraction of a pixel blurs for that frame and the grid shimmers.
  Never put tiles inside the moving light. On load the pattern fades in and the headline,
  search and sections rise 8px, 30ms apart.
