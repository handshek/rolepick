<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/mark-dark.svg">
  <img src="docs/readme/mark-light.svg" width="72" height="72" alt="RolePick">
</picture>

# RolePick

Finds jobs worth applying to. Pick job boards from a checklist (or paste one link). It finds the jobs that fit your roles, checks the best few in depth, and sorts them into **Apply / Maybe / Skip**, each backed by quotes from real pages.

<img src="docs/readme/hero.webp" width="920" alt="RolePick's results on a laptop and a phone: two jobs to apply to, four to ask about, and the drawer for one job with the quote behind each check">

</div>

## Quick start

```sh
npx rolepick        # or: bunx rolepick
```

That's all: no clone, no hosting. It needs [Node](https://nodejs.org) 22 or later, or [Bun](https://bun.sh). The package is one file for Node plus the page, under 1 MB to download, with nothing else to install.

The first run asks for two keys (see [Keys and privacy](#keys-and-privacy)). Then it asks where to run: **Run in the terminal** (the board checklist) or **Open in the browser** (the web page, on a free port from 4317, opened for you). The page asks for roles and place on every search. The terminal asks once, the first time: the roles you want and the countries you can work remotely from, from the same lists as the page (type to search, space or enter ticks). They're saved in `~/.rolepick/profile.json`, with runs, the page cache and your boards.

<p align="center">
  <img src="docs/readme/terminal.webp" width="760" alt="The first run in a terminal: npx rolepick asks for a Context.dev key and an Anthropic key, both masked and accepted, then where to run, the roles and the country, then shows the board checklist">
</p>

## How it works

1. **Pick what you want.** Roles, level, workplace and country, then the boards. The checklist offers 73 boards we tested (general remote boards, boards for each role group, boards for a region), and you can add your own link. On the page, the boards that suit your search come first, ticked.
2. **It reads every board** and pulls out the job list: from a company's own job system (Greenhouse, Lever, Ashby, Workday) through its public API for free, otherwise by reading the page and having a model call pull out the job list. All ticked boards feed one run.
3. **It shortlists from the titles.** Two model calls read every title and pick the ones that match your roles and levels. Code merges them and keeps the top 10, leaving out jobs checked in the last 14 days and postings older than 60 days.
4. **An agent checks each job.** It searches and reads pages until it can quote where you can work from and whether the job is still open. A quote must appear word for word on a page it read. Then code, not the model, sorts the job into Apply, Maybe (Ask first on the page) or Skip. A second look at the quotes can only move a job toward Maybe.

<p align="center">
  <img src="docs/readme/search.webp" width="49%" alt="The home page with the Role list open: Frontend, Product, Full-stack and AI engineer ticked under Selected, and the boards for this search ticked below">
  <img src="docs/readme/running.webp" width="49%" alt="A run in progress: five company boards read, 1,544 jobs in all, and the shortlist being picked">
</p>

Every result keeps its evidence: each check comes with the quote it rests on, the page it came from, and a note. Before a job is shown as Apply or Maybe, its link is opened once, and a dead posting becomes a Skip.

<p align="center">
  <img src="docs/readme/phone.webp" width="560" alt="The results on a phone: the jobs with their checks, and the drawer for one job with the quotes for open to India, still open and fits your roles">
</p>

## Keys and privacy

| Key | What it does | Saved at | Sent to |
|---|---|---|---|
| [Context.dev](https://context.dev/dashboard) | reads the job pages | `~/.config/context-dev/account1.key` | Context.dev only |
| [Anthropic](https://platform.claude.com/settings/keys) or [OpenRouter](https://openrouter.ai/keys) | sorts the jobs | `~/.config/job-screener/anthropic.key` or `openrouter.key` | that provider only |

- The first run asks for both, with a link to create each. Input is masked.
- Each key is checked with a free call to its own provider, saved only on your computer (file mode 600), and sent only to that provider.
- A key already set in the terminal (`CONTEXT_DEV_API_KEY`, `ANTHROPIC_API_KEY`, `OPENROUTER_API_KEY`) is never asked for. Without a terminal (a script, CI), nothing is asked: it names the variables to set.
- The page runs on this computer only: the server listens on 127.0.0.1 and refuses requests from other sites, since a run spends credits.
- Every run spends your own credits.

## Commands

| Command | What it does |
|---|---|
| `npx rolepick` | asks: the terminal or the browser |
| `npx rolepick web` | straight to the page |
| `npx rolepick screen` | straight to the board checklist in the terminal |
| `npx rolepick <board-link>` | one board you paste |
| `npx rolepick keys` | change the saved keys (enter keeps one) |
| `npx rolepick profile` | change the roles and countries the terminal looks for |
| `npx rolepick resume` | pick up a run cut off by a closed terminal or a crash |
| `npx rolepick --help` | examples, and where results and keys go |

Words after `rolepick` skip the question. `job-screener` is the same command. `ROLEPICK_HOME` puts the data somewhere other than `~/.rolepick`, and `BROWSER` names the program that opens the page (`BROWSER=none` leaves it closed).

## Details


<details>
<summary><b>Where you want to work: workplace and country</b></summary>

A search names a **Workplace** (Remote, Hybrid, On-site) and a **Country**, each with any number ticked ([`search.ts`](src/search.ts)). Country lists 35 common countries for remote work, grouped by area (North America, Latin America, Europe, Asia-Pacific, Middle East and Africa), plus **All of Europe**, **All of Latin America** and **Anywhere**. They pair up:

- **Remote + a country**: a remote job open to people living there. A job open to the country's whole area counts ("Remote, EU" fits Germany, "Remote, APAC" fits India), and so does one open worldwide.
- **Remote + All of Europe** (or Latin America): a remote job open to people in at least one of its countries, so "Remote, Poland only" fits too.
- **Hybrid or On-site + a country**: the office is there. An office "in the EU" doesn't say it's in Germany.
- **Anywhere**: a remote job open worldwide. It doesn't pair with Hybrid or On-site.
- A job fits if it matches **any** ticked pair. No workplace ticked means any arrangement; no country ticked means only the arrangement has to hold; nothing ticked turns the location check off, and only "still open" decides.

Every sentence about a job names the search: "Not remote from Germany", "Office not in India", "Ask if they hire in Canada", "Hybrid in the US". Past three countries a sentence names two and counts the rest ("Not remote from France, Germany or 3 more"); the model is still told every one. Searches and runs saved before countries used the ids us, europe, latam, india and anywhere; they keep those ids and meanings, so they load as United States, All of Europe, All of Latin America, India and Anywhere. The **Level** choice works the same way: none ticked is any level; several take the union of their levels and refuse only what none of them wants.

</details>

<details>
<summary><b>Picking boards, and the credit cap</b></summary>

`job-screener` with no link opens a checklist. The boards on it are in [`boards.json`](boards.json): 73 pages, each read live once to check it lists jobs: general remote boards (We Work Remotely, Himalayas, Remotive, Jobicy, NoDesk, Remote Rocketship, DailyRemote, Jobspresso, Remote.co, Arc, 4 Day Week, RemoteOK, Working Nomads, Wellfound, YC, Hacker News, moaijobs), boards for each role group (engineering, AI and data, design, product, marketing and sales, operations and support, people and finance, and hardware, with Open Robotics and Built In among them), and boards for a region (a board's region is an area, not a country): worldwide (Himalayas, Remote Rocketship), the US (Built In, Himalayas, Remote Rocketship), Europe (EU Remote Jobs, Berlin Startup Jobs, EuroTechJobs, Himalayas, Remote Rocketship), Latin America (Get on Board, Remote Rocketship) and India (Cutshort, Wellfound, Instahyre, Himalayas). A front page (Remotive, Jobicy, NoDesk…) follows the board's own filter for the roles you search, so it suits any role. Each line has a short note and, after a run, how it went last time ("last: 2 apply, 1 maybe · Nov 27").

- **↑↓** move, **space** ticks, **enter** starts. The bottom line shows the estimate first ("3 boards · up to 10 checks · about 36 credits (cap 50)").
- **a** adds your own board (another country's board, a niche site). The link's first page is read once to see that it lists jobs ("Found 29 jobs ✔"), then it's saved under "Your boards", ticked. A page with no jobs asks "Save it anyway? y/N"; enter means no. **x** removes one of yours.
- The next run asks "Same 3 boards as last time?": enter starts, **e** changes them, **q** quits.

All ticked boards are one run: one shortlist across them, with the same 10 checks however many boards. The credit cap is 50, plus one per board past 20 (73 boards: 103), so reading many boards never leaves the checks without credits; `--max-credits` makes it a hard cap instead. With several boards, each board's extra listing pages come out of what's left after keeping 3 credits per check, so a long list reads first pages only. A job two boards list is checked once and shows both names. A board that fails is named in the summary and the others carry on. Your own boards, the last selection and each board's last result are in `data/boards.json`. Words used here are defined in [`CONTEXT.md`](CONTEXT.md). For a walk through the whole app and why it's built this way, read [`docs/how-it-works.md`](docs/how-it-works.md).

</details>

<details>
<summary><b>The web page, screen by screen</b></summary>

`job-screener web` serves the same tool as a page at http://localhost:4317 (it takes the same options, like `--cache-only` or `--max-jobs 5`). It has one screen at a time:

1. **Find jobs:** a search bar like a flight search. **Role** opens a list of common roles to tick (gathered from the boards, grouped, with a search row; [`role-list.ts`](src/role-list.ts)). The roles you've ticked come first, under "Selected". Type one that isn't there and Add keeps it under "Yours" for next time. **Level** and **Workplace** are menus of tick rows; none ticked means any. **Country** is a list like Role's, with a search row: Anywhere, then each area's countries (All of Europe and All of Latin America head theirs), and the places you've ticked first under "Selected". It shows the one you ticked, or a count ("3 countries"; "places" when a whole area is among them), and "Any country" when none is ticked. Then Find jobs, which needs a role and a board. Under the bar, **Upload resume** (a PDF or text file: the model reads it once and ticks the roles and level it points to, shown in a teal wash until you change them; the file isn't kept). Jobs checked in the last 14 days are always left out, and so are postings a board shows as older than 60 days. Then the boards as cards to tick, with Tick all and Add board (try a link, then add it). Nothing is ticked until a role is chosen; then the boards that suit the search come first under **For your search**, ticked (your own boards, boards made for the role's group, boards for a ticked country's region, then worldwide boards and general boards that follow their own filter; with no country ticked, no board made for one region suits), and the rest under **More boards**. Each picked board in `boards.json` may name the role groups (`fits`) and regions (`regions`: us, europe, latam, india, anywhere) it is for ([`recommend.ts`](src/recommend.ts)). A country reaches its area's boards: Germany or All of Europe gets Europe's, Mexico Latin America's; the US and India have their own; Canada, Japan and the rest get the worldwide and general boards. Ticking a board by hand keeps your selection from then on. The search is remembered for next time. The page sits in one centred column over a slowly moving pattern (see `web/DESIGN.md`).
2. **Screening:** counts (jobs found, picked, checked, credits), a live table of the picked jobs with what each is doing, and a panel per board (reading, its job count, or couldn't read), each with an icon. **Stop run** keeps the jobs already checked, like Ctrl+C. Closing the tab doesn't stop the run. When the page loses the server, it says "Can't reach RolePick" and keeps trying each second. If the server dies mid-run (a crash, `kill -9`, a reboot), the next start shows the run as interrupted where it stopped, with **Resume**. Resume keeps the finished checks and checks only the shortlisted jobs that never finished. It never starts on its own, and it counts as the one run that may go at a time.
3. **Results:** a headline ("2 jobs to apply to"), tabs with counts (To act on, Apply, Ask first, Skipped), a job search and a board filter, then one table grouped under Apply, Ask first and Skipped. A row shows the job, its company and place, the board, pay, three checks (fits where you want to work, still open, fits your roles), Save and **Apply** to the company's application page. Clicking a row opens a drawer with every check, the quote and note behind each, the pay, the checker's summary under "In short" (catches like "overnight US hours" live there), Save and Apply. Notes follow, with the run's credits and model cost. On a phone each row stacks into a card.

The top bar stays at the top as you scroll. It holds two menus: the bookmark lists the jobs you saved (kept in this browser), the clock lists past runs (a run still going says Running and opens the run; an interrupted one opens with Resume), and each ends in a link to its page (/saved, /runs). Then a Light/Dark switch (it starts on the system setting and remembers your choice). On the home page, while the search bar is off screen (a phone, or scrolled down to the boards), the top bar has Find jobs too.

Board favicons are fetched once by the server from each board's own site (a plain request, no credits, no third-party icon service), kept in `data/icons`, and served only for boards in the list ([`icons.ts`](src/icons.ts)). A board with no icon shows its first letter.

It runs on this computer only: the server listens on 127.0.0.1 and refuses requests from other sites, since a run spends credits. The terminal and the page share the run (`src/session.ts`) and the summary (`src/summary.ts`), so they say the same things.

</details>

<details>
<summary><b>How the agent decides: model vs. app</b></summary>

```
board link ─▶ 1. read the board ─▶ 2. cheap filter ─▶ 3. deep check (the agent) ─▶ 4. verdict ─▶ report
              workflow, 1–7 credits   2 model calls, 0 credits  ≤6 credits per job          plain code
```

1. **Read the board** ([`board.ts`](src/board.ts)) is a fixed workflow, not an agent. A company board on Greenhouse, Lever, Ashby or Workday is read from that system's public API instead ([`ats.ts`](src/ats.ts)): the whole list with each job's place, 0 credits (Workday up to 1,000 jobs, 20 per call). Otherwise it reads the page and uses one model call to pull out the job list, the page links, and the job count the page states ("263 jobs"). From a front page it uses the board's own filtered view if there is one. When the list looks cut short (under 90% of the stated count, or page links), it goes after the rest, cheapest first: the board's RSS/Atom feed ([`feed.ts`](src/feed.ts), fetched directly, 0 credits, used only if it holds this page's jobs), then the listing pages it links to (up to `--pages`, default 5), then one sitemap "map" call for pages beyond that (titles only). With no page links, it tries `?page=2`-style links on the raw HTML for free and pays to read one only if it shows new jobs. Whatever it still can't reach, it says: "the board lists 263 jobs here; read 90", and what to paste instead. Any job link the model "found" that isn't really on the page is dropped.
2. **Cheap filter** ([`filter.ts`](src/filter.ts)): two model calls at once each read every title and lists the ones that match your roles and levels, with a fit label. It skips obvious location misses like "Remote (US)". Code merges the two lists and orders them (jobs both picked first, then strong fit, then how promising the board's location text is for your search: a place that fits (for remote from India: worldwide, APAC or India), then the right arrangement with an unclear place, then not shown, then neither), drops the same opening listed twice, and keeps the top 10. Jobs checked in the last 14 days are skipped ([`seen.ts`](src/seen.ts)), and so are a board's postings older than 60 days ([`posted.ts`](src/posted.ts)): "4 years ago" on Wellfound, "5 months ago" elsewhere. A company's own job system (Greenhouse, Lever…) lists only open jobs, so its dates don't count.
3. **Deep check** ([`agent.ts`](src/agent.ts)) is **the agent**. The model chooses between `search`, `read_page` and `finish`, and the app runs the calls. The loop is written by hand; the AI SDK is used only to call the model and define tools.
4. **Verdict** ([`verdict.ts`](src/verdict.ts)) is code, not the model. Then a **second look** ([`judge.ts`](src/judge.ts), [`quotecheck.ts`](src/quotecheck.ts)): one small model call reads the quotes the verdict rests on. It can only move a job *toward* Maybe, never to Apply or Skip.

### What the model decides vs. what the app decides

| The model decides | The app decides |
|---|---|
| what to search, which page to read, when to page further | whether the call is allowed: no repeats, paid-call limit, the run's credit cap |
| what each page says about each check, and which words to quote | **whether the quote exists**: it must appear word for word on a page that was read ([`verify.ts`](src/verify.ts)), or the claim becomes *unknown* |
| when it's done | **one push-back** if it tries to finish while "location" or "live" is still unknown and budget remains |
| | **the bucket**: Apply needs *your place* (remote from India, hybrid in the US with the office's city quoted…) by an explicit sentence, not just a badge, and *still open*, both quoted. A quoted conflict means Skip. Sources that disagree mean Maybe |
| | **who wins a disagreement**: an explicit sentence beats a badge; between badges, the company's own page (its ATS or its site) beats any other site. A badge counts only if it names a place your search accepts, so a bare "Remote" proves nothing about who may take the job ([`location.ts`](src/location.ts)) |
| whether a quote supports its claim (the second look) | **when the second look runs and what it can do**: on Apply (the location and open quotes, quote only) and on Skip (the conflicts it rests on, with the page text around them). Both are told your search. A "no" moves the job to Maybe |
| which titles fit your roles | **the shortlist order**: fit label, then the board's location text |
| | **rule checks on every run** ([`invariants.ts`](src/invariants.ts)): no Apply without quotes, never over budget, every job link was on the board |

Page text is untrusted. It's wrapped in `<<<PAGE … PAGE>>>`, and lookalike delimiters or fake `[app]` messages are removed before the model sees it.

</details>

<details>
<summary><b>Costs and measured runs (2026-11-26, Haiku 5.5)</b></summary>

| run | Context.dev credits | model cost | time | result |
|---|---|---|---|---|
| planted eval, 8 cases (after fixes) | 0 | ~$0.01 | ~11 s | 8/8, on several reruns |
| planted eval, 11 cases × 3 runs (after failures 7–10) | 0 | $0.04 | 35 s | 33/33 |
| WWR front-end, 1st run | 1 | $0.003 | 19 s | 0 picked (failure 2) |
| WWR front-end, 2nd run | 8 | $0.023 | 44 s | 2 Maybe (failure 3) |
| WWR, 3rd run (5 jobs) | 16 (hit the cap) | $0.065 | 145 s | 2 Skip, 3 Maybe (failures 4–5) |
| moaijobs (5 jobs) | 14 | $0.021 | 74 s | 5 Skip, all office or hybrid (failures 7–9) |
| WWR, cache-only replay (after 7–10) | 0 | $0.017 | 38 s | 2 Skip, each on a clear US-only sentence that passed the second look |
| WWR full-stack (5 jobs) | 8 | $0.054 | 117 s | 1 Apply (Volga Partners, India remote), 2 Maybe, 2 Skip |
| planted eval, 18 cases × 3 runs (after failures 11–20) | 0 | $0.066 | 51 s | 54/54 |
| YC remote SWE (3 jobs) | 1 | $0.004 | 21 s | 0 picked: of 28, all senior, intern, or Remote (US/CA) |
| HN Who's hiring, Nov 2026 (one 432k-char page, 3 jobs) | 12 | $0.082 | 127 s | 398 jobs read; 3 Maybe |
| Wellfound frontend (3 jobs) | 11 | $0.019 | 70 s | 3 Maybe (failures 15–17) |
| LinkedIn guest search, India, remote (3 jobs) | 12 | $0.041 | 78 s | 2 Maybe, 1 Skip (on-site) |
| a blog link, RemoteOK (cap 3), OpenAI Ashby (866 jobs) | 7 | $0.07 | | failures 18–20; the cap stopped at 3/3 |

Deep checks cost 2–4 credits and 7–8 model calls per job. Total live spend for this build: 92 credits by our ledger (balance 25,859 → 25,767) and about $1 of Haiku. Fixes were checked on saved pages with `--cache-only` for 0 credits.

</details>

<details>
<summary><b>Terminal output, resume and run files</b></summary>

While it runs, the terminal shows a live view ([`ui.ts`](src/ui.ts), colors from `picocolors`): a header naming the board, then the place it looks for ("remote from India"), the checks and credits it may use, and the model; each stage with a spinner, each job's current step ("reading jobs.ashbyhq.com/…", "searching …", "pushed back"), a credits bar, and the model cost so far. Only real warnings (a page that failed, the credit cap, a second look that moved a job to Maybe) print above it. When the output is piped or not a terminal, it prints one plain line per event instead.

When the run ends, the progress block clears and the summary is a boxed table (borders, a line between rows, long text wrapped inside its cell; columns give way on a narrow screen, Pay and Board first). The first line says what's ready ("1 to apply to · 2 to ask about · 7 skipped"). Each Apply row ends in **Apply ↗** and each Maybe row in what to find out first (**Ask if they hire in India ↗**), a link you click (OSC 8; iTerm2, Ghostty, WezTerm, Kitty, VS Code and others). It goes to the company's own application page when the posting links to one (moaijobs → jobs.ashbyhq.com/…), else to the posting. The same links are printed in full under the table for terminals that can't click. Skip rows say why instead, in your search's words ("Not remote from India", "Office not in the US", "Closed", "Dead link"). What went wrong (a board that failed, partly read boards, earlier runs' jobs) is a list of points. Every quote and reason is in report.md.

Before a job is shown as Apply or Maybe, its link is opened once (a free, direct request). A 404 or 410 makes it a Skip ("Dead link"): in one live run, 4 of 5 jobs left to act on were postings already taken down (three YC pages linked from Hacker News, and an OpenAI role still listed on moaijobs whose Ashby page was gone). A site that turns the request away (403) or times out isn't counted as dead.

Jobs checked in an earlier run (last 14 days) aren't checked again, but the summary lists the earlier Apply and Maybe ones with their date and link, so a rerun never looks empty. `--fresh` checks them again. Long lines wrap to the terminal; a reason cut to one line keeps the end of its quote, where the deciding words usually are. `job-screener --help` has examples and says where results and keys go.

Ctrl+C once stops new jobs and writes the report with the ones already finished (they also count as checked, so they're skipped next time). Ctrl+C again quits at once, and the run is left interrupted, as it is when the terminal closes: `job-screener resume` picks it up in its own mode, cap and model (`--model` names another), and so does Resume on the web page.

Runs, the page cache and `data/` live in the data folder, wherever you run the command: `~/.rolepick/` for `npx rolepick`, the repo folder for a clone. Each run writes `runs/<time>/`:
- `report.md`: the readable report.
- `shortlist.json`: the Apply and Maybe jobs, for agent 2 (people finder).
- `trace.jsonl`: every model call, tool call, push-back and credit spent.
- `record.json`: the boards and search, then the shortlist once it's drawn. Written at the start and again after the shortlist, each time to a temp file and renamed.
- `checks.jsonl`: one line per finished check, as it finishes. Each finished check also goes into `data/seen.json` right away.
- `spend.json`: credits and model use so far, rewritten after each paid call and model call, so a resume counts what checks cut off by a crash spent.
- `run.json`: everything, written at the end. A folder with `record.json` and no `run.json` is a run still going, or, when the process that ran it is gone (its pid, start time and command no longer match), an interrupted one ([`run-record.ts`](src/run-record.ts)).

Every paid Context.dev call is also logged to `data/ledger.jsonl`. Pages are cached in `.cache/web` for 24 hours. `--cache-only` replays them at any age and never calls Context.dev, so the whole agent can rerun on real pages for free (a page that isn't cached fails like a dead link).

</details>

<details>
<summary><b>Keep the page running: background service on a Mac</b></summary>

`job-screener web` lives as long as its terminal: closing the window or pressing Ctrl+C ends a run. On a Mac, install it as a background service instead. It starts at login, and launchd starts it again if it dies ([`service.ts`](src/service.ts)).

```sh
job-screener service install --model anthropic/claude-haiku-5.5   # takes web's options, plus --port (default 4317)
job-screener service status      # running, its pid and its address
job-screener service logs        # the last 200 lines of ~/Library/Logs/job-screener/dev.job-screener.web.log
job-screener service uninstall   # stop it and remove it
```

The service runs the checkout it was installed from, with that checkout's bun. It reads keys only from the files in `~/.config/job-screener/` and `~/.config/context-dev/`, never from the shell, and `install` checks they're there first. Running `install` again with the same options does nothing; with new options it restarts the service with them. It refuses a port another program holds. If the server can't start, launchd tries again every 10 seconds, and `service logs` says why.

</details>

<details>
<summary><b>Limits</b></summary>

- A grounded quote proves the text exists, not what it means. The second look helps, but read the quotes.
- The model isn't deterministic (Haiku ignores temperature), so the shortlist and some verdicts can differ between runs. `bun run eval --runs 3` measures this on the planted cases.
- Boards that need a login or JavaScript may come back thin. LinkedIn's guest search defaults to US locations, so paste your own search URL. Jobs that only load as you scroll can't be reached; the run says how many it missed. (Context.dev can scroll and click on a paid plan; not used.)
- Feeds, page-2 checks and job-system APIs are plain requests from your machine, not through Context.dev. A feed is used only if it is the page's own list (see failure 27).
- Greenhouse and Ashby filters in the link can't be sent to their APIs, so the whole board is read and the shortlist does the filtering. Lever and Workday filters are sent.
- The filter only sees titles (and location or pay, when the board shows them), so it can miss a good job with an odd title.
- Pay ranking uses rough exchange rates and the top of each range. It's for sorting only.
- The planted eval uses pages we wrote, so it tests the rules and the loop, not real-world accuracy.

</details>

<details>
<summary><b>Lessons and failures found and fixed (51)</b></summary>

### Lessons carried over from the first version

That was a single-role checker, built Oct 28–29:
- **The model is overconfident**, so the verdict comes from checked quotes, not from the model's opinion.
- **It stopped too early**, so it now gets one push-back.
- **It couldn't see the answer** below the visible part of a long page, so it now pages through long pages at no credit cost.
- **A real quote isn't always relevant**, so Apply and Skip get a second look at their quotes.

### Failures found and fixed

1. **It hid a disagreement** (planted eval, first run, 5/6). The board said "Anywhere in the World" and the posting said "You must reside in the United States". The agent quoted only the posting, so the job went to Skip without showing the conflict. The rule said "report the stricter one", which let the model quietly pick a side. Fix: the board text counts as a source, and the agent must report **both** claims (one meets, one conflicts) so the app can call it a disagreement (Maybe). Result: 6/6 on three reruns.

2. **The filter dropped every real frontend job** (first live run, We Work Remotely front-end board, 0 of 23 picked). The board lists "HQ: Remote - United States" next to "Anywhere in the World", and the filter treated the HQ as a hard no. Fix: mixed or unclear location text goes to the deep check, which exists to settle exactly that, and extraction keeps *all* location text.
3. **A meaningless tag forced real no's into Maybe.** WWR tags every job "Anywhere in the World", even "Country Manager, Germany". With "any disagreement → Maybe", US-only jobs (Upstart, Cambridge Info Group) landed in Maybe. Fix: each quote is labelled *explicit* (a sentence stating a rule) or *tag* (a badge). An explicit sentence overrules a tag, and a tag alone can't make a job Apply. Two explicit sentences that disagree still go to Maybe.
4. **It swapped the board you pasted.** You pasted the *front-end* category, and the "use the board's own filter" step jumped to *full-stack* (218 jobs). Fix: it only follows a filter link from a board's front page.
5. **The second check didn't know today's date.** It rejected "Apply before Dec 18th, 2026" as proof the job is open, which demoted a real fit: Volga Partners, AI/ML Engineer (India), fully remote, ₹15–22 LPA. Fix: the agent and the checker are told today's date. Replaying the saved claims, it now passes.
6. **Small ones:** per-job credit counts were wrong when jobs ran in parallel, and pay quotes like "$85,000–$100,000" were rejected as "too short".
7. **One job's board text leaked into the next** (moaijobs live run). The board text saved as evidence was a fixed window around the link, so Harvey's evidence held the next job's "San Francisco, CA · Remote" badge. Fix: the job's own link text, or the text around it cut at its neighbours. On the cached moaijobs and WWR pages, every job's text now holds exactly one job.
8. **A weak quote hid a job** (moaijobs). Tutor Intelligence was skipped on "Regular in-office meals and team social events". Fix: Skip quotes get a second look too, and the agent is told a perk or an HQ isn't a location rule. A bare "Remote" badge no longer counts as remote-from-India either.
9. **Credits went to office jobs** (moaijobs: 500 jobs, 470 from the sitemap with titles only). Fix: code orders the shortlist by the location the board shows. Only partly fixed: title-only jobs can't be sorted, so on boards like this paste a filtered (remote) link if the board has one.
10. **The agent loop crashed on a bad tool call** (planted eval, while checking the fixes above). When the model sent invalid arguments, the AI SDK answered the call and so did our loop, and the API rejects two answers to one call. Fix: one reply per call, with a test.

#### Break-it pass (2026-11-27)

Free attacks first (bad flags and links, missing keys, broken files, small terminals, Ctrl+C, trick pages), then 7 real boards. Each fix has a test or eval case committed before it.

11. **A typo removed the credit cap.** `--max-credits abc` made the cap `NaN`, and every "over the cap?" check is false against `NaN`. `--concurrency 0` crashed, and `--max-jobs abc` quietly checked nothing. Fix: every flag is parsed once in [`options.ts`](src/options.ts), mistakes are one line (no stack trace), and the budget refuses a cap that isn't a whole number.
12. **One half-written file broke every later run.** A cache page or `seen.json` cut short by a crash was fatal. Fix: files are written to a temp file and renamed; an unreadable cache page counts as not cached; an unreadable `seen.json` is moved aside with a warning.
13. **Two runs at once stepped on each other.** They shared one `runs/` folder (same millisecond) and the last to finish erased the other's checked jobs. Fix: one folder per run; `seen.json` is merged on save.
14. **The live view broke in a narrow or short terminal**, printing stale copies of itself. Fix: lines fit the real width, and a long job list keeps running jobs on screen with "+N more".
15. **"Anywhere in the U.S." counted as open to India**, and so did "International Falls" and "World Trade Center"; Wellfound's "Everywhere" didn't. Fix: a narrowing phrase ("anywhere in <region>", "US only", "(US/…") wins.
16. **The same label gave Apply once and Maybe once** (Wellfound, rerun on saved pages): the model called "Hires remotely in Everywhere" explicit one time and a tag the next. Fix: the app decides that a remote quote of four words or fewer, or one with a "•", is a tag, so it can't make Apply alone.
17. **"Apply Now" couldn't prove a job is open**, because every quote needed 3 words, so the agent quoted a job duty instead (Wellfound). Fix: an apply button's label grounds the "open" check only, and the agent and the second look are told what counts as open (also "reviewing applications on a rolling basis").
18. **A blog cost 3 credits for 0 jobs**: it followed "older posts". Fix: no paging when the first page has no jobs, and a warning that the link isn't a job board.
19. **OpenAI's Ashby board (866 jobs) failed the whole run.** A 60k-character part held ~290 jobs, and the answer hit the 32,000-token output limit. Fix: that part is split in half and read again.
20. **It swapped the board again** (RemoteOK): `/remote-frontend-jobs` has one path segment, so it passed as a front page and the broader "dev jobs" filter was followed. Fix: only the site root or a bare `/jobs`-style page is a front page.
21. **A two-model review (Claude Opus and GPT-6 Luna) found holes in fixes 15–17.** An "Apply" button counted as proof of open wherever it was found, including another job's button on the board's list page, and the second look approved every button. The new "button counts as open" wording also reached the Skip check and turned a filled job with a stale Apply button into Maybe; the eval accepted Maybe there and hid it. Also: board badge text of five words or more still passed as a sentence, "everywhere in the U.S." and "US citizens only" read as open, and a profile missing `levels` crashed after the board was paid for. Fixes: a button counts only on the posting or the company's page, text found on the board's list page is always a tag, the open-wording is on the Apply side only (and that eval case now expects Skip), wider narrowing phrases, the whole profile checked at startup, a lock around the `seen.json` merge, and `--cache-only` needs no Context.dev key.

#### Making Maybe useful (2026-11-27)

Live runs gave 12 Maybe out of 17 verdicts. Reading each one, most are honest: the company's own page says only "Remote" or names a city, or the only evidence is a Wellfound label. So instead of pushing the agent to guess, each Maybe now says what to check, and the closest ones come first. A rerun of HN found two more bugs:

22. **Another site's label hid a job.** Kaida was skipped because an aggregator listed it as "United States", which the agent itself called secondary. Fix: a label from a site that isn't the company's, the posting or the board can't make a Skip.
23. **A weaker extra quote sank an Apply.** Evaboot had "Where: anywhere on the planet" and "Full-time, 100% remote"; the second look rejected the second one and demoted the job. Fix: each check needs one quote that holds up.

Search results on the company's own job system (Ashby, Greenhouse, Lever…) are now marked for the agent to read first. On HN, Fly.io's Lever posting was in the results but the agent read the general jobs page.

#### Reading past the first screen (2026-11-27)

A moaijobs run picked 0 jobs, and the terminal said only "0 apply 0 maybe 0 skip". The page said 263 remote jobs but showed 90, and its `?page=2` showed the same 90. Checked on saved first pages, with feeds and page-2 guesses fetched live for free:

| board | before | after |
|---|---|---|
| moaijobs, remote | 90 | 90, and says "lists 263; read 90" (its feed is the whole site's, see 27) |
| We Work Remotely, full-stack | 216 | 216 (within 10% of the stated 218, so nothing more is tried) |
| Wellfound, frontend | 27 + 4 from the sitemap | reads pages 2–5 first (4 credits), then the sitemap |
| LinkedIn guest search | 60 | 60, and says "lists 7000; read 60" |
| YC, HN, Ashby, RemoteOK | unchanged | unchanged (all shown, a sign-in wall, or no sign of more) |

24. **It read only the first screen** and didn't say so. Fix: the steps above, and the gap is reported in the terminal and the report.
25. **A shuffling board looked like it had a page 2.** LinkedIn shows different jobs on every load, so `&offset=60` "had new jobs". Fix: each guess is checked against the same page with a meaningless setting added; if that shows new jobs too, nothing is guessed.
26. **A replay said "the posting never says where you can work from"** about postings it never opened (they weren't saved). A dead link would say the same live. Fix: if no page was opened, the Maybe says so.
27. **A filtered page's feed undid the filter.** moaijobs' remote page points to the whole site's feed: "90 → 320 jobs" was really 222 on-site jobs (Tel Aviv, Paris, …) and 8 remote ones. Fix: a feed counts only if the page's jobs sit together at one end of it, not scattered through it. When every job on the page shares a word in its place ("remote"), the feed is first cut down to its jobs with that word. moaijobs' feed writes most remote jobs as just "San Francisco", so it can't be cut down and is ignored.
28. **One live run picked 0 jobs where replays picked 3.** On the same 88 moaijobs titles, the shortlist once reasoned that "Remote · San Francisco" conflicts with India, which is the opposite of its instructions. Haiku ignores temperature, so its answer varies. Fix: two shortlist passes run at once and are merged. Jobs both passes picked go first. That costs about $0.002 more per run. Six merged runs on that list all picked the same top 2 (Writer, OpenAI).

#### Thirteen boards at once (2026-11-27)

Live, 5 at a time, 25 boards over two rounds (Greenhouse, Lever, Ashby, Workday, Wellfound, Himalayas, Indeed, Cutshort, Naukri, Working Nomads, Arc, a dead link, a non-job site, a single posting):

29. **Company boards read as a fraction of their list.** GitLab's Greenhouse page gave 200 of 243 jobs, NVIDIA's Workday page 20 of 2000. Fix: these four systems publish the whole list through a public API; it's read from there for free.
30. **A correct quote was marked made up because the page had it in bold.** "This role can be based in either **Bangalore, Mumbai or Delhi**." became "…Delhi ." once the markup was dropped, so "…Delhi." didn't match. Fix: no space is kept before . , ; : ! ?
31. **A dead link was read as if it were the board.** A missing We Work Remotely category opened the home page, and its 246 jobs came back as the category's. Fix: the summary says which page the link really opened.
32. **Smaller ones:** an empty page (Naukri, example.com) said nothing in the summary; a failed run also printed "rule checks passed"; the same quote showed twice; Indeed links were 300-character tracking links (now `indeed.com/viewjob?jk=…`); a badge reading "India only" was described as "open worldwide"; a cut-off label ("Hires remotely in") showed as a ✓ though the verdict ignored it.

#### Using it in a real terminal (2026-11-29)

Run in a pseudo-terminal at 60, 90, 100 and 110 columns, live and replayed:

33. **A rerun looked empty.** When a board's best jobs were checked the day before, the summary said "0 apply 0 maybe 0 skip" and nothing else (the earlier OpenAI run). Fix: the earlier Apply and Maybe jobs are listed again with their date; only-skips is one line; more than 8 point to report.md.
34. **A terminal that reports 0 columns drew every line as "…".** Some recorders and CI terminals do. Fix: 0 counts as unknown (100).
35. **The board step sat at "finding the jobs on the page" for 89s.** A 218-job page was read in two pieces, and the time goes into writing the jobs out. Fix: big pages are read in pieces of about 20k characters at once, each running a little into the next, and a job that comes back twice keeps the fields either copy had: 41s. Small pages stay whole: cut in two, Himalayas' India page lost the place of 7 of 20 jobs, because its rows don't say it and the model takes it from the page heading. Telling every piece the heading made it worse (13 of 20 in 4 of 4 runs), so that was dropped.
36. **Smaller ones:** a cut reason dropped the deciding words (`"Part-time, under 20 hours a …"` for a job that ends "fully remote, United States"); `--help` named `bun run screen` and had no examples; a run with nothing to check said "Checks 0 of 0"; long notes wrapped with no indent; quotes showed the page's `**` marks; the shortlist note cited jobs by a number the reader never sees ("#105"); a replay called postings it had never saved "couldn't be opened"; the top line ran past the screen edge.

#### The web page's first real runs (2026-11-30)

37. **"Product developer" returned Android, Backend and Flutter jobs.** The shortlist read the role as any developer and ranked by an India location and a plain mid-level title, so it passed over Dropbox's Full Stack Product Software Engineer on the same boards. Fix: role comes first. A specific role isn't stretched to a generic or different title (mobile, backend, data, QA), and location only breaks ties. On a replay of that run (`eval/role-replay.ts`), Dropbox comes first and the mobile and backend picks are gone; the profile's roles still pick frontend, full-stack and AI jobs. Each run now records the roles it looked for (report.md, the results page).
38. **A shortlist pass failed on 1,000 titles.** Its answer ran out of room at 4,000 tokens and the run lost that pass. Fix: 8,000, and each reason kept to one short sentence.
39. **The web page lost Quartz's lit primary button and hover shades.** Tailwind's build rewrites `color-mix()` for older browsers and dropped some of it. Fix: Quartz's tokens and the Pine palette are served as written after the built CSS; all 255 tokens were checked against design.how in light and dark.

40. **The results didn't explain themselves.** The table said "Apply" or "Ask about India + if open" while every job carried four quoted checks and a summary the page never showed (one warned of overnight US hours, "non-negotiable"). Pay read "Not listed" when the check had found it on the posting. Fix: each check comes out in plain words with its quote, as the verdict read it (a board's tag alone is never a yes) (`checksOf` in [`summary.ts`](src/summary.ts)), pay falls back to the posting's, and the page shows them (cards, then Findings). Three layouts were built and compared on a real run; the cards stayed.
41. **The sticky header floated halfway down the page.** Quartz's condensing header can only stick inside the header itself, so once you scrolled it came loose over the boards. Fix: a full-width top bar that sticks, and the start button moves into it when the header scrolls away.
42. **Cards barely stood off the page.** Pine's canvas sits 0.6 lightness points under its paper. Fix: a darker canvas in light and dark (`web/app/app.css`).

#### More boards (2026-12-04)

43. **One loose fit from every board.** The checklist had 11 boards, mostly frontend categories of US-leaning remote sites, and the Dec 1 run found 0 Apply and 1 Maybe. Fix: 30 more boards, each read live once before it was added (56 credits for 38 candidates; Welcome to the Jungle, aijobs.net, Hirist, Landing.jobs and JustRemote were left out). The same search on all 41 boards: 2 Apply and 4 Maybe, both Applys from India boards (Cutshort, Wellfound India).
44. **Half the boards failed with "concurrent requests exceeded".** Every board is read at once and each page is cut into pieces read in parallel: well over a hundred model calls at the same moment. Fix: at most 6 model calls at once across the app, and a busy answer is waited out ([`llm.ts`](src/llm.ts)). 41 boards now read in 5.6 minutes, none failed (the limit is a guess at the account's; raise `MAX_CALLS_AT_ONCE` if yours allows more).
45. **Reading many boards could spend the whole credit cap.** Up to 7 credits a board, 50 for the run. Fix: each board's extra pages come out of what's left after keeping 3 credits per check, and the default cap grows past 20 boards. The note for a board cut short this way says so, instead of "raise --pages", a flag the page doesn't have.
46. **Most boards went red with Context.dev's "429 Organization concurrency limit exceeded".** Every ticked board is read at once, and a Context.dev plan caps how many requests the organization has in flight (2 on Free, 10 on Developer; [docs](https://docs.context.dev/optimization/rate-limits)). On Dec 11, 22 of 35 boards failed, each 429 was counted as a credit though Context.dev charges none, and the notes asked to tick fewer boards. Fix: one gate for every Context.dev call in the app, sized to the cap a 429 states; a 429 waits as long as it asks and goes again, costs 0, and never reaches the page; a read still waiting when a run stops never goes out ([`web.ts`](src/web.ts), `Gate`). A wide search reads each board's newest page and no longer asks for fewer ticks.
47. **A posting from four years ago took a check, and a run-on label passed as a sentence** (Dec 11, Anywhere on 73 boards: 0 Apply, 7 Ask first, 3 Skip). Wellfound lists jobs posted 1 and 4 years ago, and the shortlist picked them. Fix: a board's postings older than 60 days are left out before the shortlist, and the notes count them. The same run quoted two Wellfound fields as one 8-word phrase ("Hires remotely in Everywhere Remote Work Policy Remote only"), which the 4-word rule from failure 16 missed. Fix: a quote that starts with a Wellfound field name is a label, however long. The 7 Ask first stayed right: each time a posting said where it hires (3 of 10), it contradicted the board's "Anywhere in the World".

#### The terminal again (2026-12-12)

Every command driven in a pseudo-terminal at 60 and 100 columns, piped, with wrong keys, the default key's empty balance, and no network:

48. **The board checklist couldn't be redrawn.** With 73 boards it was taller than the terminal, so every key left a copy of the list above it and the cursor could sit off screen. Fix: it shows the part of the list around the cursor, with how many boards are above and below.
49. **A terminal run resumed with the wrong roles.** `--role` wasn't in the run's record, so a run resumed from the page looked for the server profile's roles. Fix: the record keeps the roles the run used.
50. **A key, a balance or the network failing said only the API's words, twice** ("invalid x-api-key", "Missing Authentication header", "Connection error."). Fix: one line naming the service and the fix ([`explain.ts`](src/explain.ts)), on the page too. A read that never reached Context.dev also counted as a credit; it costs 0 now.
51. **Pay written with an em dash kept it** ("$142,000—$196,600 USD"), on the page too. Fix: it reads as a range like any other.

</details>

<details>
<summary><b>Developer setup, building the package, repo layout</b></summary>

From a clone, the same commands run from the repo, and runs, `data/` and `.cache/` stay in the repo folder:

```sh
bun install && bun link                 # once: adds `rolepick` and `job-screener`, usable from any folder
# keys, once: rolepick keys, or ~/.config/job-screener/anthropic.key and ~/.config/context-dev/account1.key
# (or ANTHROPIC_API_KEY / CONTEXT_DEV_API_KEY in the terminal)
rolepick                                # the terminal or the browser
rolepick screen                         # a checklist of boards: tick some, add your own, enter starts
rolepick --role "AI engineer"           # the same, looking only for this role this run (levels, location, pay stay)
rolepick --country de                   # the same, remote from Germany this run (repeat it; europe, latam, anywhere work too)
rolepick resume                         # pick up a run cut off by a closed terminal or a crash (or name its runs/ folder)
rolepick web                            # the same in a page on this computer: http://localhost:4317
rolepick service install                # keep that page running from login, past the terminal (above)
rolepick https://weworkremotely.com/categories/remote-front-end-programming-jobs   # or one board you paste
rolepick <board> --profile ./me.json    # a profile from the folder you're in; the default is the repo's profile.json
bun run screen https://weworkremotely.com/categories/remote-front-end-programming-jobs   # same thing, inside the repo
bun run screen <board> --max-jobs 5 --max-credits 20 --pages 5 --model claude-haiku-5-5
bun run screen <board> --model deepseek/deepseek-v4.1-flash-1017   # an id with a slash runs on OpenRouter (key: OPENROUTER_API_KEY or ~/.config/job-screener/openrouter.key)
bun run screen <board> --cache-only     # replay pages saved by earlier runs: 0 credits, model calls only
bun run screen <board> --fresh          # recheck jobs checked in the last 14 days
bun test                                # offline, no model, no credits
bun run eval                            # real model on planted pages, 0 credits, a few cents
bun run eval --runs 3                   # each case 3 times, to see flaky ones (also --only a,b and --verbose)
bun eval/role-replay.ts runs/<time> "product developer"   # a run's boards from the cache: what the shortlist picks for a role
```

A checkout is told apart from an installed package by its `.git` ([`options.ts`](src/options.ts)). The checkout runs `src/` on Bun, builds the page from `web/` and rebuilds it on change. The package is built by `scripts/build.ts` (`npm pack` runs it): `dist/cli.js`, the CLI as one file for Node with every library inside it, and `dist/web`, the page as static files. So it has no dependencies, and `bunx` runs the same file on Bun. Everything `src/` needs from its runtime goes through [`runtime.ts`](src/runtime.ts), which uses Bun's own calls on Bun and Node's (`node:http`, `node:child_process`, string-width) on Node; `test/package.test.ts` fails on a `Bun.` call anywhere else. `bin/rolepick.js` runs the bundle, or in a checkout `src/cli.ts` on Bun. The packed tarball is tried with `npm pack`, then `npx --package ./rolepick-<version>.tgz rolepick` and `bunx --package ./rolepick-<version>.tgz rolepick` in a folder outside the repo. Publishing is the owner's call.

In a clone, your needs live in [`profile.json`](profile.json) (it isn't in the package): target roles and levels, how to treat pay. The terminal looks for jobs you can do remotely from India, unless the profile has a `where` or you pass `--country`; the web page asks where (below).

**How the page is built.** It's React on the [Quartz](https://design.how/systems/quartz) design system from design.how, installed with shadcn (`npx shadcn@latest add https://design.how/r/quartz/theme.json`, then each component by name into `web/components/quartz/`). Screens are in `web/app/` and use only Quartz components and tokens; the Quartz rules for agents are in `.claude/skills/quartz/SKILL.md`. The palette is Quartz's **Pine** (from the Customize tab on design.how): `web/app/pine.css` holds its exact light and dark values, read from that page. Bun builds the page when the server starts and again whenever a file in `web/` changes; an open page reloads itself (its run and results live on the server, so nothing is lost). A change in `src/` restarts the server on the same port, but only when no run is going: a run in progress finishes first. `job-screener web` keeps the server as a child process for this (`cli.ts`, `watchSource` in `server.ts`). Quartz's tokens, Pine and `web/app/app.css` (a darker page behind the cards, the green for success marks, the sticky bar) are served as written after the built CSS, because Tailwind's build rewrites `color-mix()` and dropped some of it. `bun run lint:web` runs Quartz's own lint, and `bun run typecheck` checks both `src/` and `web/`.

#### Repo layout

- `src/`: the CLI, the server and the agent. `cli.ts` starts everything; `board.ts`, `filter.ts`, `agent.ts`, `verdict.ts` and `judge.ts` are the four stages; `session.ts` and `summary.ts` are shared by the terminal and the page.
- `web/`: the page. `web/app/` holds the screens, `web/components/quartz/` the Quartz components, `web/lint/` the project's lint rules, `web/test/` the page's tests, `web/DESIGN.md` the design rules.
- `test/`: `bun test`, offline, no model, no credits.
- `eval/`: the planted eval (`planted.ts`), its results, and `role-replay.ts`.
- `scripts/`: the package build (`build.ts`), the npm README (`package-readme.md`), the favicon and the role list.
- `bin/rolepick.js`: the command `npx` runs.
- `boards.json`: the picked boards. `profile.json`: the profile a clone uses.
- `docs/`: [`how-it-works.md`](docs/how-it-works.md), and the images in this README (`docs/readme/`). Words are defined in [`CONTEXT.md`](CONTEXT.md); rules for agents working here are in [`AGENTS.md`](AGENTS.md).

</details>

## About

Agent 1 of a series built on [Context.dev](https://context.dev). Each agent teaches one skill; this one teaches the **basic agent loop**: choosing a tool, using the result, and knowing when to stop.

MIT license.
