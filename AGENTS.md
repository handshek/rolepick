# Agents working here

Read `README.md`, `CONTEXT.md` and, for any UI work, `web/DESIGN.md` and `.agents/skills/quartz/SKILL.md`.
Before you finish: `bun run typecheck`, `bun run lint:web`, `bun test`.

## Rules and what enforces them

Each rule is a mistake agents made here more than once. When the owner corrects a mistake, fix it, add the rule
here, and make a check fail on it: architecture first, then types, then a lint rule (`web/lint/job-screener.mjs`)
or a test whose message names the fix. A rule with nothing in the second column is a repeat waiting to happen.

| Rule | Enforced by | Fixed before in |
|---|---|---|
| No explainer text on the page: no caption, subtitle, eyebrow or helper line | `job-screener/no-explainer` in `bun run lint:web`: fixed sentences in Quartz caption slots (`AlertDescription` and the other `*Description`s), text under a `TableEmpty` title, fixed words in `PageHeaderDescription` or a `PageHeaderStat` detail, fields named `hint`, `caption`, `subtitle`, `eyebrow` | a1d994a, 4cfbc6c, 0d12ddc, fdef717 |
| Controls are 28, 32 or 44px | `job-screener/control-height`: `size="xs"`, `size="icon-xs"`, `--control-xs` | d6944e7 |
| No middle dot or em dash on the page, board names included | `web/test/server-text.test.tsx` renders Running and Results from what `src/progress.ts` and `src/summary.ts` produce. Quartz's `no-dot-separator` and `no-emoji-or-em-dash` warn on literals in JSX | b2b3072 |
| Notes written for the terminal don't point to the report on the page | `web/test/server-text.test.tsx` | 9a9f33a |
| The built page links everything from the root, so `/runs/<time>` loads | `test/page-links.test.ts` builds the page | ff3f66a |
| Keep Quartz's focus ring | Quartz's `no-outline-none` for class names; `test/focus-ring.test.ts` for web/app's CSS | 85fc257 (kept, dated) |
| The model never decides the verdict; the second look only moves a job to Maybe | `decide()` in `src/verdict.ts` is the one place a bucket is chosen; `toResult`'s override type is `"maybe"`; the repro tests from each fix in `test/verify.test.ts` and `test/agent.test.ts` | `test/verify.test.ts`, `test/agent.test.ts` |
| Only untouched boards belong in reserve. Keep every attempted board in progress, including failures | `test/boards.test.ts` and `web/test/server-text.test.tsx` check the reserve, fallback order and real errors | this change |
| The results table never scrolls sideways, and switching its views doesn't move the page | `web/test/results-table.test.tsx`: fixed layout with a width on every column but Job, columns folded at no width (not hidden) below xl and md, and hidden copies of the tallest views holding the height | this change |
| Terminal role and country prompts start with search. Show at most five matches and put browsing behind Down | `test/profile.test.ts` checks both empty prompts, suggestions and group navigation | this change |
| An exception has a reason and an end date | `test/lint-rules.test.ts` fails on an `eslint-disable` for a `job-screener/` rule, or an `allow-focus-off`, without a reason and a future `until YYYY-MM-DD` | |

Not enforced, so judgment: a new kind of explainer line the lint doesn't know, writing style in comments and docs
(short sentences, no em dashes or middle dots), motion (`web/DESIGN.md`, Motion), and the owner's product decisions
listed in `README.md`.
