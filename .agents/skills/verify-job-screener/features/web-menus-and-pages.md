# Top-bar menus and pages

The top bar holds the mark and `RolePick` (home), two icon menus and the theme button. The bookmark menu lists the
newest saved jobs and `View all saved jobs` (/saved). The clock menu lists the newest runs (roles, result, time) and
`View all runs (N)` (/runs). /saved shows saved jobs as cards; /runs lists every run with its search, result and
Search again. The theme choice is kept in localStorage and survives a reload.

## Sub-features

- `nav-saved-menu` the bookmark menu with saved jobs and the /saved link.
- `nav-runs-menu` the clock menu with runs and the /runs link.
- `page-saved` /saved with the saved jobs.
- `page-runs` /runs with every run and a link to each.
- `nav-theme` the theme button switches light and dark, and the choice persists.

## How to get to it (user POV)

- The two icon buttons left of the theme button, on every screen.
- Typing `/saved`, `/runs` or `/runs/<time>`.

## Driving it with verify-job-screener

Preconditions:

- Server up; runs/ copied.

- **Theme.** `$S/web.sh` clicks the last button in the header, checks `html[data-theme]`, and on the first pass reloads
  and checks it held.
- **Past runs menu.** It clicks the second `header [aria-haspopup=menu]`, waits for a menu containing `Past runs` and
  no `Loading the runs`, checks `View all runs`, shoots `<w>-<theme>-menu-runs.png`, clicks `a[href="/runs"]`.
- **/runs.** It presses `Show all runs` when the list is folded, checks the count of `[aria-label="Past runs"] a[href^="/runs/"]` equals `GET /api/runs`, shoots
  `<w>-<theme>-runs.png`, checks no sideways scroll.
- **Saved jobs menu.** After the drawer step it clicks the first `header [aria-haspopup=menu]`, checks the saved role is
  listed, shoots `<w>-<theme>-menu-saved.png`, clicks `a[href="/saved"]`.
- **/saved.** It waits for the `Saved jobs` heading, checks a card `<role> at <company>` for the saved job, shoots
  `<w>-<theme>-saved.png`, checks no sideways scroll.

## Gotchas

- The icon buttons have no accessible name until hover; find them by order and confirm the menu's label.
- The clock menu refetches runs each time it opens; wait for `Loading the runs` to go.
- Search again on /runs fills home from that run. Not driven yet.
