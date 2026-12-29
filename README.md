<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/mark-dark.svg">
  <img src="docs/readme/mark-light.svg" width="72" height="72" alt="RolePick">
</picture>

# RolePick

Finds jobs worth applying to. Pick job boards, and RolePick finds the jobs that fit your roles, checks the best few, and sorts them into **Apply / Maybe / Skip**, each backed by quotes from real pages.

<img src="docs/readme/hero.webp" width="920" alt="RolePick's results on a laptop and a phone: two jobs to apply to, four to ask about, and the drawer for one job with the quote behind each check">

</div>

## Quick start

```sh
npx rolepick          # or: bunx rolepick
npx rolepick forget   # when you're done: delete your keys and runs
```

Nothing is installed. npx downloads RolePick (about 0.5 MB, no dependencies) and runs it. When you're done, `npx rolepick forget` deletes the keys, profile and runs it saved, and npx's copy. Needs [Node](https://nodejs.org) 22+ or [Bun](https://bun.sh).

On your first run, enter your two API keys. Choose how many jobs to check and how many Context credits to spend per search. Then pick **Run in the terminal** or **Open in the browser**.

Quick checks up to 10 jobs, Standard up to 25 and Thorough up to 50. Choose Custom to set both limits yourself. The limits apply across your selected boards. Your model provider bills you separately.

<p align="center">
  <img src="docs/readme/terminal.webp" width="760" alt="The first run in a terminal: npx rolepick asks for a Context.dev key and an Anthropic key, both masked and accepted, then where to run, the roles and the country, then shows the board checklist">
</p>

## How it works

1. **Pick what you want.** Roles, level, workplace, country, and the boards to read. There are 73 tested boards, and you can add your own.
2. **It collects listings** from the boards your budget covers. If a board fails or the shortlist needs more jobs, RolePick tries boards held in reserve while credits allow. Expand the reserve list on the page or press **R** during a terminal run.
3. **It shortlists by title.** The model ranks titles that match your roles and keeps up to the number of jobs you chose.
4. **An agent checks each job.** It reads the posting until it can quote where you can work from and whether the job is still open. Code, not the model, then sorts it into Apply, Maybe or Skip.

<p align="center">
  <img src="docs/readme/search.webp" width="49%" alt="The home page with the Role list open: Frontend, Product, Full-stack and AI engineer ticked under Selected, and the boards for this search ticked below">
  <img src="docs/readme/running.webp" width="49%" alt="A run in progress: five company boards read, 1,544 jobs in all, and the shortlist being picked">
</p>

Every result shows its evidence: the quote, the page it came from, and a short note.

<p align="center">
  <img src="docs/readme/phone.webp" width="560" alt="The results on a phone: the jobs with their checks, and the drawer for one job with the quotes for open to India, still open and fits your roles">
</p>

## Keys and privacy

| Key | Used for | Get one |
|---|---|---|
| Context.dev | reading job pages | [context.dev](https://context.dev/dashboard) |
| Anthropic **or** OpenRouter | sorting the jobs | [Anthropic](https://platform.claude.com/settings/keys) · [OpenRouter](https://openrouter.ai/keys) |

- Keys are saved only on your computer and sent only to their own provider.
- Keys already set as `CONTEXT_DEV_API_KEY`, `ANTHROPIC_API_KEY` or `OPENROUTER_API_KEY` are used as-is.
- The web page only listens on your own computer.
- Runs spend your own credits.

## Commands

| Command | What it does |
|---|---|
| `npx rolepick` | choose search limits, then the terminal or browser |
| `npx rolepick web` | opens the web page |
| `npx rolepick screen` | board checklist in the terminal |
| `npx rolepick <board-link>` | checks one board you paste |
| `npx rolepick keys` | change your keys |
| `npx rolepick profile` | change your roles and country |
| `npx rolepick resume` | continue a run that was cut off |
| `npx rolepick forget` | delete everything RolePick saved on this computer |

## More

<details>
<summary><b>What a run costs</b></summary>

<br>

| | Typical |
|---|---|
| Context.dev credits | 2–4 per job checked, plus 1–7 per board |
| Model cost (Haiku) | a few cents per run |
| Credit cap for `npx rolepick` | Quick 50, Standard 200, Thorough 500, or your own limit |

- Company job systems (Greenhouse, Lever, Ashby, Workday) are read for free.
- Jobs checked in the last 14 days aren't checked again.
- Change the cap with `--max-credits`.

</details>

<details>
<summary><b>Resuming and run files</b></summary>

<br>

- **Ctrl+C once** stops and writes the report with the jobs already checked. **Twice** quits right away.
- A run cut off by a crash or a closed terminal can be picked up with `npx rolepick resume`, or with **Resume** on the page.
- Everything is saved in `~/.rolepick/`. Each run gets its own folder with a readable `report.md`.
- `npx rolepick forget` deletes it all, keys included.

</details>

<details>
<summary><b>Keep the page running on a Mac</b></summary>

<br>

From a clone, install the page as a background service. It starts at login and restarts if it crashes.

```sh
rolepick service install     # start it
rolepick service status      # is it running?
rolepick service logs        # recent logs
rolepick service uninstall   # remove it
```

</details>

<details>
<summary><b>Limits</b></summary>

<br>

- A quote proves the words are on the page, not what they mean. Read the quotes.
- Boards behind a login or heavy JavaScript may return fewer jobs.
- The shortlist only sees titles, so a good job with an odd title can be missed.
- Results can differ a little between runs.

</details>

<details>
<summary><b>Developer setup</b></summary>

<br>

```sh
bun install && bun link      # adds `rolepick` to your path
rolepick                     # runs from the repo
bun test                     # offline tests, no credits
bun run eval                 # model eval on test pages, a few cents
bun run build                # builds the npm package into dist/
```

- `src/`: the CLI, server and agent
- `web/`: the page, built on [Quartz](https://design.how/systems/quartz)
- `boards.json`: the board list
- [`docs/how-it-works.md`](docs/how-it-works.md): a walk through the app

</details>

## License

MIT
