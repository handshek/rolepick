# job-screener

Paste a job-board link. It finds the jobs that fit your roles, checks the best few in depth, and sorts them into **Apply / Maybe / Skip**, each backed by quotes from real pages.

Agent 1 of a series built on [Context.dev](https://context.dev). Each agent teaches one skill; this one teaches the **basic agent loop**: choosing a tool, using the result, and knowing when to stop.

```sh
bun install
export ANTHROPIC_API_KEY=...            # Context.dev key: CONTEXT_DEV_API_KEY or ~/.config/context-dev/account1.key
bun run screen https://weworkremotely.com/categories/remote-front-end-programming-jobs
bun run screen <board> --max-jobs 5 --max-credits 20 --pages 3 --model claude-haiku-5-5
bun test                                # offline, no model, no credits
bun run eval                            # real model on planted pages, 0 credits, a few cents
```

Your needs live in [`profile.json`](profile.json): target roles and levels, the location rule, how to treat pay.

## How it works

```
board link ─▶ 1. read the board ─▶ 2. cheap filter ─▶ 3. deep check (the agent) ─▶ 4. verdict ─▶ report
              workflow, 1–3 credits   1 model call, 0 credits   ≤6 credits per job          plain code
```

1. **Read the board** ([`board.ts`](src/board.ts)) is a fixed workflow, not an agent. It reads the page and uses one model call to pull out the job list. Then, cheapest first: it uses the board's own filtered view if there is one, makes one sitemap "map" call for boards with many pages, or reads up to 3 listing pages. Any job link the model "found" that isn't really on the page is dropped.
2. **Cheap filter** ([`filter.ts`](src/filter.ts)): one model call reads every title and picks up to 10 that match your roles and levels. It skips obvious location misses like "Remote (US)". Jobs checked in the last 14 days are skipped ([`seen.ts`](src/seen.ts)).
3. **Deep check** ([`agent.ts`](src/agent.ts)) is **the agent**. The model chooses between `search`, `read_page` and `finish`, and the app runs the calls. The loop is written by hand; the AI SDK is used only to call the model and define tools.
4. **Verdict** ([`verdict.ts`](src/verdict.ts)) is code, not the model.

### What the model decides vs. what the app decides

| The model decides | The app decides |
|---|---|
| what to search, which page to read, when to page further | whether the call is allowed: no repeats, paid-call limit, the run's credit cap |
| what each page says about each check, and which words to quote | **whether the quote exists**: it must appear word for word on a page that was read ([`verify.ts`](src/verify.ts)), or the claim becomes *unknown* |
| when it's done | **one push-back** if it tries to finish while "remote" or "live" is still unknown and budget remains |
| | **the bucket**: Apply needs *remote from India* and *still open* both quoted. A quoted conflict means Skip. Sources that disagree mean Maybe |
| | **a second check before Apply** ([`quotecheck.ts`](src/quotecheck.ts)): does the quote actually *support* the claim? |
| | **rule checks on every run** ([`invariants.ts`](src/invariants.ts)): no Apply without quotes, never over budget, every job link was on the board |

Page text is untrusted. It's wrapped in `<<<PAGE … PAGE>>>`, and lookalike delimiters or fake `[app]` messages are removed before the model sees it.

## Output

While it runs, the terminal shows a live view ([`ui.ts`](src/ui.ts), colors from `picocolors`): each stage with a spinner, each job's current step ("reading jobs.ashbyhq.com/…", "searching …", "pushed back"), a credits bar, and the model cost so far. Warnings (a page that failed, a push-back, a second check that demoted an Apply) print above it as they happen. When the output is piped or not a terminal, it prints one plain line per event instead. The view only listens to the same events that go into `trace.jsonl`.

Each run writes `runs/<time>/`:
- `report.md`: the readable report.
- `shortlist.json`: the Apply and Maybe jobs, for agent 2 (people finder).
- `trace.jsonl`: every model call, tool call, push-back and credit spent.
- `run.json`: everything.

Every paid Context.dev call is also logged to `data/ledger.jsonl`.

## Lessons carried over from the first version

That was a single-role checker, built Oct 28–29:
- **The model is overconfident**, so the verdict comes from checked quotes, not from the model's opinion.
- **It stopped too early**, so it now gets one push-back.
- **It couldn't see the answer** below the visible part of a long page, so it now pages through long pages at no credit cost.
- **A real quote isn't always relevant**, so Apply jobs get the second check.

## Failures found and fixed

1. **It hid a disagreement** (planted eval, first run, 5/6). The board said "Anywhere in the World" and the posting said "You must reside in the United States". The agent quoted only the posting, so the job went to Skip without showing the conflict. The rule said "report the stricter one", which let the model quietly pick a side. Fix: the board text counts as a source, and the agent must report **both** claims (one meets, one conflicts) so the app can call it a disagreement (Maybe). Result: 6/6 on three reruns.

2. **The filter dropped every real frontend job** (first live run, We Work Remotely front-end board, 0 of 23 picked). The board lists "HQ: Remote - United States" next to "Anywhere in the World", and the filter treated the HQ as a hard no. Fix: mixed or unclear location text goes to the deep check, which exists to settle exactly that, and extraction keeps *all* location text.
3. **A meaningless tag forced real no's into Maybe.** WWR tags every job "Anywhere in the World", even "Country Manager, Germany". With "any disagreement → Maybe", US-only jobs (Upstart, Cambridge Info Group) landed in Maybe. Fix: each quote is labelled *explicit* (a sentence stating a rule) or *tag* (a badge). An explicit sentence overrules a tag, and a tag alone can't make a job Apply. Two explicit sentences that disagree still go to Maybe.
4. **It swapped the board you pasted.** You pasted the *front-end* category, and the "use the board's own filter" step jumped to *full-stack* (218 jobs). Fix: it only follows a filter link from a board's front page.
5. **The second check didn't know today's date.** It rejected "Apply before Dec 18th, 2026" as proof the job is open, which demoted a real fit: Volga Partners, AI/ML Engineer (India), fully remote, ₹15–22 LPA. Fix: the agent and the checker are told today's date. Replaying the saved claims, it now passes.
6. **Small ones:** per-job credit counts were wrong when jobs ran in parallel, and pay quotes like "$85,000–$100,000" were rejected as "too short".

## Measured (2026-11-26, Haiku 5.5)

| run | Context.dev credits | model cost | time | result |
|---|---|---|---|---|
| planted eval, 8 cases (after fixes) | 0 | ~$0.01 | ~11 s | 8/8, on several reruns |
| WWR front-end, 1st run | 1 | $0.003 | 19 s | 0 picked (failure 2) |
| WWR front-end, 2nd run | 8 | $0.023 | 44 s | 2 Maybe (failure 3) |
| WWR, 3rd run (5 jobs) | 16 (hit the cap) | $0.065 | 145 s | 2 Skip, 3 Maybe (failures 4–5) |

Deep checks cost 2–4 credits and 7–8 model calls per job. Total live spend for this build: 25 credits by our ledger (Context.dev's balance moved 25,859 → 25,835, so 24) and about $0.15 of Haiku.

## Limits

- A grounded quote proves the text exists, not what it means. The Apply-only second check helps, but read the quotes.
- Boards that need a login or JavaScript may come back thin. LinkedIn's guest search defaults to US locations, so paste your own search URL.
- The filter only sees titles (and location or pay, when the board shows them), so it can miss a good job with an odd title.
- Pay ranking uses rough exchange rates and the top of each range. It's for sorting only.
- The planted eval uses pages we wrote, so it tests the rules and the loop, not real-world accuracy.
