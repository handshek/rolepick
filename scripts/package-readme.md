# RolePick

Pick job boards from a checklist (or paste one link). It finds the jobs that fit your roles, checks the best few in depth, and sorts them into **Apply / Maybe / Skip**, each backed by quotes from real pages.

## Try it

```sh
npx rolepick        # or: bunx rolepick
```

It needs [Node](https://nodejs.org) 22 or later, or [Bun](https://bun.sh). There's nothing else to install.

## Keys

The first run asks for two keys, with a link to create each:

- a [Context.dev](https://context.dev/dashboard) key: it reads the job pages
- a model key, [Anthropic](https://platform.claude.com/settings/keys) or [OpenRouter](https://openrouter.ai/keys): it sorts the jobs

Each key is checked with a free call to its own provider, saved only on this computer (`~/.config/context-dev/account1.key`, `~/.config/job-screener/anthropic.key` or `openrouter.key`, file mode 600), and sent only to that provider. A key already set in the terminal (`CONTEXT_DEV_API_KEY`, `ANTHROPIC_API_KEY`, `OPENROUTER_API_KEY`) is never asked for. Every run spends your own credits.

## Commands

```sh
npx rolepick                # choose the terminal or the browser
npx rolepick keys           # change the saved keys (enter keeps one)
npx rolepick profile        # change the roles and countries the terminal looks for
npx rolepick web            # straight to the page, at http://localhost:4317
npx rolepick screen         # straight to the board checklist in the terminal
npx rolepick <board-link>   # one board you paste
npx rolepick resume         # pick up a run cut off by a closed terminal or a crash
npx rolepick --help
```

The page runs on this computer only. `job-screener` is the same command.

## Where your data lives

Your profile, runs, the page cache and your boards are in `~/.rolepick`. `ROLEPICK_HOME` puts them somewhere else. Each run writes `runs/<time>/report.md`, with every quote and link.

## More

The full guide, how it works and what it can't do are on [GitHub](https://github.com/handshek/job-screener).

MIT license.
