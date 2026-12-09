# How job-screener works

Notes for the owner. Read top to bottom once; after that, jump to the part you need. File names are links into the code.

job-screener is a **pipeline with one small agent inside it**. A pipeline is a fixed list of steps that always run in the same order. An agent is a model that chooses its own next step, in a loop, until it decides it's done. Here almost everything is pipeline: read the boards, shortlist, decide the verdict. The agent appears only in one step, checking a single job, because that is the one place where the path isn't known in advance. Sometimes the posting answers everything. Sometimes the answer is on the company's careers page, or only a search finds it.

## The run, built up one step at a time

You tick some boards and pick a search. The first step reads every board into one list of jobs.

```mermaid
flowchart LR
  B[Boards you ticked] --> R[Read each board] --> J[(One list of jobs)]
```

Reading a board is a fixed workflow ([`board.ts`](../src/board.ts)), cheapest method first. A company board on Greenhouse, Lever, Ashby or Workday has a free public API, so that costs nothing. Anything else is scraped once through Context.dev (1 credit), and a model call turns the page text into a job list. If the page says "263 jobs" but only 40 came out, it tries the board's RSS feed (free), then more listing pages (1 credit each), then one sitemap call. Any job link the model returns that isn't really on the page is thrown away, so it can't invent jobs.

A list of a thousand jobs is too many to research. So the next step is a cheap shortlist.

```mermaid
flowchart LR
  B[Boards] --> R[Read each board] --> J[(Jobs)] --> F[Shortlist: titles only] --> S[(Top 10)]
```

The shortlist ([`filter.ts`](../src/filter.ts)) is two model calls that each read every title, company and location line, and pick the ones that match your roles and level. It costs no credits, only a fraction of a cent in model tokens. Two calls run because the small model (Haiku) gives different answers on different runs. Code merges them and orders the result: jobs both calls picked first, then strong fits, then the ones whose location text looks most promising for your search. Jobs checked in the last 14 days are removed before this ([`seen.ts`](../src/seen.ts)).

Each of the 10 jobs then gets the agent.

```mermaid
flowchart LR
  S[(Top 10)] --> A[Agent per job:<br/>search, read_page, finish] --> C[(Claims with quotes)]
```

The agent ([`agent.ts`](../src/agent.ts)) has three tools: `search`, `read_page` and `finish`. It answers four checks for the job: can you work there from where you want to work (`location`), is it still open (`live`), does it fit your roles (`role_fit`), and what does it pay (`pay`). Each answer is a **claim**: meets, conflicts or unknown, with a quote copied from a page.

The loop is written by hand. The model asks for a tool; the app decides whether to allow it, runs it, counts the credit, and sends the result back. That is how the app enforces its rules between steps: no reading the same page twice, at most 6 paid calls per job, and one **push-back**. If the agent tries to finish while location or "still open" has no usable quote, the app says "Not accepted yet" once and lets it look again. The first version of this tool gave up too early, and the push-back is the fix.

Then the part that makes the results trustworthy: the model never decides Apply, Maybe or Skip.

```mermaid
flowchart LR
  C[(Claims)] --> V[Check each quote<br/>word for word] --> D[Verdict in plain code] --> L[Second look] --> O[Apply / Maybe / Skip]
```

First, every quote is searched for on the pages the agent actually read ([`verify.ts`](../src/verify.ts)). Matching ignores case, curly quotes and markdown, but the words have to be there. A claim whose quote isn't found becomes "unknown". A quote that only appears in a search result's blurb doesn't count either.

Then plain code turns the surviving claims into a bucket ([`verdict.ts`](../src/verdict.ts)):

- **Apply** needs an explicit sentence saying you can work there from your place, and a quote showing it's open.
- **Skip** means a quoted conflict: "must reside in the US", or a closed posting.
- **Maybe** is everything in between, and each one says what to ask ("Ask if they hire in India").

An explicit sentence beats a badge. We Work Remotely tags every job "Anywhere in the World", even "Country Manager, Germany", so a badge alone can never make a job Apply. When two explicit sentences disagree, the job is a Maybe.

Last comes the **second look** ([`judge.ts`](../src/judge.ts), [`quotecheck.ts`](../src/quotecheck.ts)). A quote can exist and still not mean what the agent says it means. So one more small model call reads the quotes behind every Apply and every Skip. It can only move a job to Maybe, never to Apply or Skip. A wrong Apply wastes your time, and a wrong Skip hides a job you could have had. After that, the app opens each remaining job's apply link once. A 404 means the posting is gone, and the job becomes a Skip.

The full run, in one picture:

```mermaid
flowchart LR
  B[Boards] --> R[Read] --> F[Shortlist] --> A[Agent per job] --> V[Quote check] --> D[Verdict] --> L[Second look + dead links] --> O[Results]
```

Everything lands in `runs/<time>/`: `report.md` to read, `run.json` with everything, and `trace.jsonl` with every model call, tool call and credit.

## Two costs, and how they're capped

There are two separate bills. **Credits** pay for Context.dev, the service that scrapes pages and runs web searches: 1 credit per scrape, search or sitemap call. **Dollars** pay for the Anthropic model's tokens. The last live run read 41 boards (2,589 jobs) and checked 10. It cost 28 credits and about 51 cents of model time, and took 7.6 minutes.

Credits are guarded harder, because they're the ones that can run away. One class, `Budget` in [`web.ts`](../src/web.ts), is the only code that spends them. It reserves a credit *before* each call, so three agents working in parallel can't all spend the last one. Every paid call is written to `data/ledger.jsonl`. Pages are cached on disk for 24 hours, because Context.dev charges even when it serves from its own cache. `--cache-only` replays a run entirely from that cache for 0 credits; most bug fixes in this project were checked that way.

The model has a limit of its own: the Anthropic account allows only so many requests at the same moment. Reading 41 boards at once splits each page into several model calls, and the first live run with all of them sent well over a hundred at once. Half the boards failed. Now at most 6 model calls run at a time across the whole app, the rest wait their turn, and a "too busy" answer is waited out and retried ([`llm.ts`](../src/llm.ts)).

The credit cap is 50 per run. With many boards ticked, it grows by one per board past 20, so reading all 73 boards can't leave the checks with nothing (`runCap` in [`estimate.ts`](../src/estimate.ts)). Each board's extra pages also shrink as more boards are ticked. `--max-credits` turns the cap into a hard limit.

## Where you want to work

A search names a **workplace** (remote, hybrid, on-site) and a **country** (35 common ones, All of Europe, All of Latin America, or anywhere) ([`search.ts`](../src/search.ts)). Remote plus a country means "open to people living there", and a posting open to the country's whole area ("Remote, EU" for Germany) counts. Hybrid or on-site plus a country means "the office is there". All the wording the app uses, in the agent's prompt, the verdict reasons and the page, comes from one function (`phrases`), so it always describes your search the same way.

This is also where most jobs fall away. On the boards we read, most remote jobs are open to one country. A job that says only "Remote" proves nothing about India, so it can be a Maybe at best.

## The two front ends

The terminal (`job-screener`) and the page (`job-screener web`) are thin. Both build a `Session` ([`session.ts`](../src/session.ts)) and call `session.run`, and both draw results from the same `summarize()` ([`summary.ts`](../src/summary.ts)), so they say the same things.

```mermaid
flowchart LR
  T[Terminal: picker + live view] --> S[Session.run]
  W[Page: React on Quartz] -->|POST /api/run| SV[Local server] --> S
  S --> P[The pipeline]
  SV -->|live progress| W
```

The page talks to a small server on your computer ([`server.ts`](../src/server.ts)). It listens only on 127.0.0.1 and refuses requests from any other site, because a run spends credits. Progress streams to the page over server-sent events, a one-way stream from server to browser. The run lives in the server, not the tab, so reloading the page doesn't lose it.

Results outlive the run that found them. Two menus in the top bar hold them. The briefcase lists the jobs you saved with the bookmark on a job card (or Save in its drawer). They live in this browser's localStorage ([`saved.ts`](../web/lib/saved.ts)), each with its result as it was when saved (the verdict, the quotes, pay) and the run, search and model it came from. The clock lists past runs, read from the `runs/` folders on disk ([`past-runs.ts`](../src/past-runs.ts)), so runs from the terminal are there too. Each run opens at `/runs/<time>`, its results rebuilt from `run.json` with the same `summarize()`. Both menus end in a link to a page with all of them: `/saved` and `/runs`, where Search again fills the home page with a run's search.

The server also watches its own files. Edit something in `web/` and it rebuilds the page and the open tab reloads. Edit something in `src/` and it restarts itself on the same port, but only when no run is going. A run in progress finishes first, and its results stay on screen after the restart. To make that possible, `job-screener web` runs the real server as a child process and starts it again when it asks.

## Why it's built this way

The record for these reasons is the git history, the README and code comments, all written in agent sessions you steered. Your own conversations weren't searchable.

- **Pipeline plus one agent.** Two written reasons. The project is "Agent 1 of a series", meant to teach one agent loop (README). And [`board.ts`](../src/board.ts) states the rule: "use an agent only where the path isn't known in advance." Nothing in the record says an earlier one-big-agent version failed.
- **Code decides the verdict.** The stated reason is a lesson from the first version: "The model is overconfident." Later bugs added a second one. In one replay, the same quote gave Apply once and Maybe once, because the model labelled it differently each time. That label is now decided by code.
- **Quotes word for word.** It separates "the model said so" from "the page says so". It proves the words exist, not what they mean, which is why the second look exists.
- **The second look.** It started on Apply only. It was extended to Skip after a live run skipped Tutor Intelligence on the quote "Regular in-office meals and team social events".
- **The dead-link step.** It came from a live run where 4 of the 5 jobs left to act on were postings already taken down.
- **Local only.** "Since a run spends credits." Hosting it was never discussed in the record.

Every real failure and its fix is listed in the README under "Failures found and fixed". That list is the best history of why each rule exists.

## Where to look when something seems wrong

- **A verdict looks wrong:** open `runs/<time>/run.json` and find the job's claims. Each has `modelStatus` (what the model said) and `grounding` (whether the quote was found). A "meets" that became "unknown" usually means the quote wasn't on the page word for word. The rules are in `decide()` in [`verdict.ts`](../src/verdict.ts), not in the prompt.
- **Few jobs reached the checks:** the summary's "Not picked" note says why the shortlist skipped the rest. `bun eval/role-replay.ts runs/<time> "role"` replays a run's boards from the cache and shows what the shortlist picks.
- **A board read badly:** the run's notes say "the board lists N jobs here; read M" and what to paste instead.
- **A change to the agent:** `bun run eval` runs the real model on planted pages (0 credits, a few cents). `bun test` runs everything offline.
