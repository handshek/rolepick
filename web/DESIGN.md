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
- Labels are nouns, actions are verb plus object ("Find jobs", "Upload resume"). Sentence case.
- Numbers only where a person acts on them (a count on a result, a credit total on the results page).
- No middle-dot joins, no em dashes, no arrows in links.

## Size

- Controls are Quartz heights: 28px small, 32px default, 44px large. Nothing taller. A search bar is
  44px controls inside a 4px inset, 52px in all.
- Type does the hierarchy: one display headline per page, then body. No extra weights.
- Width: the run and the results use `--container`. The home page, top bar included, is one centred 880px column.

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
`grid-dashed-3`, `x-grid-pixel` and `snow-grid-4` stacked on one 48px tile. Each is its own layer of ink, at 9% in
light and 5.5% in dark (light ink on dark reads stronger). It sits inside a soft S-curve: high at both sides, dipping
under the search bar, gone below the boards' heading. It sits behind everything and never inside a frame. This is the
project's chosen exception to Quartz's no-gradient rule. The rules are `.home-bg` in `web/app/app.css`; the design is
the Doop frame "Home · Combo, animated".

## Motion (Emil Kowalski's rules)

- Animate only transform and opacity. Custom ease-out `cubic-bezier(0.23, 1, 0.32, 1)`.
- Buttons scale to 0.97 on press, 160ms.
- Menus and popovers scale from their trigger (`transform-origin: var(--transform-origin)`), from 0.96
  and transparent, 180ms. Exit faster than enter.
- Nothing animates on keyboard actions. Hover effects only under `(hover: hover) and (pointer: fine)`.
- Respect `prefers-reduced-motion`: keep fades, drop movement.
- The home pattern moves, slowly: it drifts one 48px tile diagonally every 36s, and a light (the same tile at 30%)
  travels along the S-curve every 16s. The light's tiles move back as the light moves, so the brighter copy stays on
  the grid. On load the pattern fades in and the headline, search and sections rise 8px, 30ms apart.
