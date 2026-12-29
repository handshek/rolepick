# RolePick

Finds jobs worth applying to. Pick job boards from a checklist (or paste one link). It finds the jobs that fit your roles, checks the best few in depth, and sorts them into **Apply / Maybe / Skip**, each backed by quotes from real pages.

## Quick start

```sh
npx rolepick          # or: bunx rolepick
npx rolepick forget   # when you're done: delete your keys and runs
```

Nothing is installed. npx downloads RolePick (about 0.5 MB, no dependencies) and runs it. On the first run, enter your two API keys. Choose the job and Context credit limits for each search, then pick the terminal or browser. Your model provider bills you separately. When you're done, `npx rolepick forget` deletes the keys, profile and runs it saved, and npx's copy. It needs [Node](https://nodejs.org) 22 or later, or [Bun](https://bun.sh).

## How it works

1. **Pick what you want:** roles, country and boards, from 73 tested boards or a link of your own.
2. **It reads the boards your budget covers** and shortlists jobs whose titles fit your roles.
3. **An agent checks each one,** reading the posting until it can quote where you can work from and whether it's still open.
4. **Code sorts the jobs** into Apply, Maybe or Skip, with the quote behind each check. Dead links become Skip.

## Keys and privacy

| Key | What it does |
|---|---|
| [Context.dev](https://context.dev/dashboard) | reads the job pages |
| [Anthropic](https://platform.claude.com/settings/keys) or [OpenRouter](https://openrouter.ai/keys) | sorts the jobs |

Each key is checked with a free call to its own provider, saved only on this computer (`~/.config/context-dev/account1.key`, `~/.config/job-screener/anthropic.key` or `openrouter.key`, file mode 600), and sent only to that provider. A key already set in the terminal (`CONTEXT_DEV_API_KEY`, `ANTHROPIC_API_KEY`, `OPENROUTER_API_KEY`) is never asked for. Every run spends your own credits.

## Commands

| Command | What it does |
|---|---|
| `npx rolepick` | choose search limits, then the terminal or browser |
| `npx rolepick web` | choose search limits for the local web page |
| `npx rolepick screen` | straight to the board checklist in the terminal |
| `npx rolepick <board-link>` | one board you paste |
| `npx rolepick keys` | change the saved keys (enter keeps one) |
| `npx rolepick profile` | change the roles and countries the terminal looks for |
| `npx rolepick resume` | pick up a run cut off by a closed terminal or a crash |
| `npx rolepick forget` | delete the keys, profile and runs saved on this computer |
| `npx rolepick --help` | examples, and where results and keys go |

The page runs on this computer only.

## Where your data lives

Your profile, runs, the page cache and your boards are in `~/.rolepick`. `ROLEPICK_HOME` puts them somewhere else. Each run writes `runs/<time>/report.md`, with every quote and link. `npx rolepick forget` lists all of it, keys included, and deletes it once you say yes.

## More

Screenshots, the full guide, how it works and what it can't do are on [GitHub](https://github.com/handshek/rolepick).

MIT license.
