# Build notes

How RolePick decides, what test runs cost, and every failure found and fixed while building it. For a walk through the app, read [how-it-works.md](how-it-works.md).

## How the agent decides: model vs. app

```
board link ─▶ 1. read the board ─▶ 2. cheap filter ─▶ 3. deep check (the agent) ─▶ 4. verdict ─▶ report
              workflow, 1–7 credits   2 model calls, 0 credits  ≤6 credits per job          plain code
```

1. **Read the board** ([`board.ts`](../src/board.ts)) is a fixed workflow, not an agent. A company board on Greenhouse, Lever, Ashby or Workday is read from that system's public API instead ([`ats.ts`](../src/ats.ts)): the whole list with each job's place, 0 credits (Workday up to 1,000 jobs, 20 per call). Otherwise it reads the page and uses one model call to pull out the job list, the page links, and the job count the page states ("263 jobs"). From a front page it uses the board's own filtered view if there is one. When the list looks cut short (under 90% of the stated count, or page links), it goes after the rest, cheapest first: the board's RSS/Atom feed ([`feed.ts`](../src/feed.ts), fetched directly, 0 credits, used only if it holds this page's jobs), then the listing pages it links to (up to `--pages`, default 5), then one sitemap "map" call for pages beyond that (titles only). With no page links, it tries `?page=2`-style links on the raw HTML for free and pays to read one only if it shows new jobs. Whatever it still can't reach, it says: "the board lists 263 jobs here; read 90", and what to paste instead. Any job link the model "found" that isn't really on the page is dropped.
2. **Cheap filter** ([`filter.ts`](../src/filter.ts)): two model calls at once each read every title and lists the ones that match your roles and levels, with a fit label. It skips obvious location misses like "Remote (US)". Code merges the two lists and orders them (jobs both picked first, then strong fit, then how promising the board's location text is for your search: a place that fits (for remote from India: worldwide, APAC or India), then the right arrangement with an unclear place, then not shown, then neither), drops the same opening listed twice, and keeps the top 10. Jobs checked in the last 14 days are skipped ([`seen.ts`](../src/seen.ts)), and so are a board's postings older than 60 days ([`posted.ts`](../src/posted.ts)): "4 years ago" on Wellfound, "5 months ago" elsewhere. A company's own job system (Greenhouse, Lever…) lists only open jobs, so its dates don't count.
3. **Deep check** ([`agent.ts`](../src/agent.ts)) is **the agent**. The model chooses between `search`, `read_page` and `finish`, and the app runs the calls. The loop is written by hand; the AI SDK is used only to call the model and define tools.
4. **Verdict** ([`verdict.ts`](../src/verdict.ts)) is code, not the model. Then a **second look** ([`judge.ts`](../src/judge.ts), [`quotecheck.ts`](../src/quotecheck.ts)): one small model call reads the quotes the verdict rests on. It can only move a job *toward* Maybe, never to Apply or Skip.

### What the model decides vs. what the app decides

| The model decides | The app decides |
|---|---|
| what to search, which page to read, when to page further | whether the call is allowed: no repeats, paid-call limit, the run's credit cap |
| what each page says about each check, and which words to quote | **whether the quote exists**: it must appear word for word on a page that was read ([`verify.ts`](../src/verify.ts)), or the claim becomes *unknown* |
| when it's done | **one push-back** if it tries to finish while "location" or "live" is still unknown and budget remains |
| | **the bucket**: Apply needs *your place* (remote from India, hybrid in the US with the office's city quoted…) by an explicit sentence, not just a badge, and *still open*, both quoted. A quoted conflict means Skip. Sources that disagree mean Maybe |
| | **who wins a disagreement**: an explicit sentence beats a badge; between badges, the company's own page (its ATS or its site) beats any other site. A badge counts only if it names a place your search accepts, so a bare "Remote" proves nothing about who may take the job ([`location.ts`](../src/location.ts)) |
| whether a quote supports its claim (the second look) | **when the second look runs and what it can do**: on Apply (the location and open quotes, quote only) and on Skip (the conflicts it rests on, with the page text around them). Both are told your search. A "no" moves the job to Maybe |
| which titles fit your roles | **the shortlist order**: fit label, then the board's location text |
| | **rule checks on every run** ([`invariants.ts`](../src/invariants.ts)): no Apply without quotes, never over budget, every job link was on the board |

Page text is untrusted. It's wrapped in `<<<PAGE … PAGE>>>`, and lookalike delimiters or fake `[app]` messages are removed before the model sees it.

## Measured runs (2026-11-26, Haiku 5.5)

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


Deep checks cost 2–4 credits and 7–8 model calls per job. Fixes were checked on saved pages with `--cache-only` for 0 credits.

## Lessons carried over from the first version

That was a single-role checker, built Oct 28–29:
- **The model is overconfident**, so the verdict comes from checked quotes, not from the model's opinion.
- **It stopped too early**, so it now gets one push-back.
- **It couldn't see the answer** below the visible part of a long page, so it now pages through long pages at no credit cost.
- **A real quote isn't always relevant**, so Apply and Skip get a second look at their quotes.

## Failures found and fixed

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

### Break-it pass (2026-11-27)

Free attacks first (bad flags and links, missing keys, broken files, small terminals, Ctrl+C, trick pages), then 7 real boards. Each fix has a test or eval case committed before it.

11. **A typo removed the credit cap.** `--max-credits abc` made the cap `NaN`, and every "over the cap?" check is false against `NaN`. `--concurrency 0` crashed, and `--max-jobs abc` quietly checked nothing. Fix: every flag is parsed once in [`options.ts`](../src/options.ts), mistakes are one line (no stack trace), and the budget refuses a cap that isn't a whole number.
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

### Making Maybe useful (2026-11-27)

Live runs gave 12 Maybe out of 17 verdicts. Reading each one, most are honest: the company's own page says only "Remote" or names a city, or the only evidence is a Wellfound label. So instead of pushing the agent to guess, each Maybe now says what to check, and the closest ones come first. A rerun of HN found two more bugs:

22. **Another site's label hid a job.** Kaida was skipped because an aggregator listed it as "United States", which the agent itself called secondary. Fix: a label from a site that isn't the company's, the posting or the board can't make a Skip.
23. **A weaker extra quote sank an Apply.** Evaboot had "Where: anywhere on the planet" and "Full-time, 100% remote"; the second look rejected the second one and demoted the job. Fix: each check needs one quote that holds up.

Search results on the company's own job system (Ashby, Greenhouse, Lever…) are now marked for the agent to read first. On HN, Fly.io's Lever posting was in the results but the agent read the general jobs page.

### Reading past the first screen (2026-11-27)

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

### Thirteen boards at once (2026-11-27)

Live, 5 at a time, 25 boards over two rounds (Greenhouse, Lever, Ashby, Workday, Wellfound, Himalayas, Indeed, Cutshort, Naukri, Working Nomads, Arc, a dead link, a non-job site, a single posting):

29. **Company boards read as a fraction of their list.** GitLab's Greenhouse page gave 200 of 243 jobs, NVIDIA's Workday page 20 of 2000. Fix: these four systems publish the whole list through a public API; it's read from there for free.
30. **A correct quote was marked made up because the page had it in bold.** "This role can be based in either **Bangalore, Mumbai or Delhi**." became "…Delhi ." once the markup was dropped, so "…Delhi." didn't match. Fix: no space is kept before . , ; : ! ?
31. **A dead link was read as if it were the board.** A missing We Work Remotely category opened the home page, and its 246 jobs came back as the category's. Fix: the summary says which page the link really opened.
32. **Smaller ones:** an empty page (Naukri, example.com) said nothing in the summary; a failed run also printed "rule checks passed"; the same quote showed twice; Indeed links were 300-character tracking links (now `indeed.com/viewjob?jk=…`); a badge reading "India only" was described as "open worldwide"; a cut-off label ("Hires remotely in") showed as a ✓ though the verdict ignored it.

### Using it in a real terminal (2026-11-29)

Run in a pseudo-terminal at 60, 90, 100 and 110 columns, live and replayed:

33. **A rerun looked empty.** When a board's best jobs were checked the day before, the summary said "0 apply 0 maybe 0 skip" and nothing else (the earlier OpenAI run). Fix: the earlier Apply and Maybe jobs are listed again with their date; only-skips is one line; more than 8 point to report.md.
34. **A terminal that reports 0 columns drew every line as "…".** Some recorders and CI terminals do. Fix: 0 counts as unknown (100).
35. **The board step sat at "finding the jobs on the page" for 89s.** A 218-job page was read in two pieces, and the time goes into writing the jobs out. Fix: big pages are read in pieces of about 20k characters at once, each running a little into the next, and a job that comes back twice keeps the fields either copy had: 41s. Small pages stay whole: cut in two, Himalayas' India page lost the place of 7 of 20 jobs, because its rows don't say it and the model takes it from the page heading. Telling every piece the heading made it worse (13 of 20 in 4 of 4 runs), so that was dropped.
36. **Smaller ones:** a cut reason dropped the deciding words (`"Part-time, under 20 hours a …"` for a job that ends "fully remote, United States"); `--help` named `bun run screen` and had no examples; a run with nothing to check said "Checks 0 of 0"; long notes wrapped with no indent; quotes showed the page's `**` marks; the shortlist note cited jobs by a number the reader never sees ("#105"); a replay called postings it had never saved "couldn't be opened"; the top line ran past the screen edge.

### The web page's first real runs (2026-11-30)

37. **"Product developer" returned Android, Backend and Flutter jobs.** The shortlist read the role as any developer and ranked by an India location and a plain mid-level title, so it passed over Dropbox's Full Stack Product Software Engineer on the same boards. Fix: role comes first. A specific role isn't stretched to a generic or different title (mobile, backend, data, QA), and location only breaks ties. On a replay of that run (`eval/role-replay.ts`), Dropbox comes first and the mobile and backend picks are gone; the profile's roles still pick frontend, full-stack and AI jobs. Each run now records the roles it looked for (report.md, the results page).
38. **A shortlist pass failed on 1,000 titles.** Its answer ran out of room at 4,000 tokens and the run lost that pass. Fix: 8,000, and each reason kept to one short sentence.
39. **The web page lost Quartz's lit primary button and hover shades.** Tailwind's build rewrites `color-mix()` for older browsers and dropped some of it. Fix: Quartz's tokens and the Pine palette are served as written after the built CSS; all 255 tokens were checked against design.how in light and dark.

40. **The results didn't explain themselves.** The table said "Apply" or "Ask about India + if open" while every job carried four quoted checks and a summary the page never showed (one warned of overnight US hours, "non-negotiable"). Pay read "Not listed" when the check had found it on the posting. Fix: each check comes out in plain words with its quote, as the verdict read it (a board's tag alone is never a yes) (`checksOf` in [`summary.ts`](../src/summary.ts)), pay falls back to the posting's, and the page shows them (cards, then Findings). Three layouts were built and compared on a real run; the cards stayed.
41. **The sticky header floated halfway down the page.** Quartz's condensing header can only stick inside the header itself, so once you scrolled it came loose over the boards. Fix: a full-width top bar that sticks, and the start button moves into it when the header scrolls away.
42. **Cards barely stood off the page.** Pine's canvas sits 0.6 lightness points under its paper. Fix: a darker canvas in light and dark (`web/app/app.css`).

### More boards (2026-12-04)

43. **One loose fit from every board.** The checklist had 11 boards, mostly frontend categories of US-leaning remote sites, and the Dec 1 run found 0 Apply and 1 Maybe. Fix: 30 more boards, each read live once before it was added (56 credits for 38 candidates; Welcome to the Jungle, aijobs.net, Hirist, Landing.jobs and JustRemote were left out). The same search on all 41 boards: 2 Apply and 4 Maybe, both Applys from India boards (Cutshort, Wellfound India).
44. **Half the boards failed with "concurrent requests exceeded".** Every board is read at once and each page is cut into pieces read in parallel: well over a hundred model calls at the same moment. Fix: at most 6 model calls at once across the app, and a busy answer is waited out ([`llm.ts`](../src/llm.ts)). 41 boards now read in 5.6 minutes, none failed (the limit is a guess at the account's; raise `MAX_CALLS_AT_ONCE` if yours allows more).
45. **Reading many boards could spend the whole credit cap.** Up to 7 credits a board, 50 for the run. Fix: each board's extra pages come out of what's left after keeping 3 credits per check, and the default cap grows past 20 boards. The note for a board cut short this way says so, instead of "raise --pages", a flag the page doesn't have.
46. **Most boards went red with Context.dev's "429 Organization concurrency limit exceeded".** Every ticked board is read at once, and a Context.dev plan caps how many requests the organization has in flight (2 on Free, 10 on Developer; [docs](https://docs.context.dev/optimization/rate-limits)). On Dec 11, 22 of 35 boards failed, each 429 was counted as a credit though Context.dev charges none, and the notes asked to tick fewer boards. Fix: one gate for every Context.dev call in the app, sized to the cap a 429 states; a 429 waits as long as it asks and goes again, costs 0, and never reaches the page; a read still waiting when a run stops never goes out ([`web.ts`](../src/web.ts), `Gate`). A wide search reads each board's newest page and no longer asks for fewer ticks.
47. **A posting from four years ago took a check, and a run-on label passed as a sentence** (Dec 11, Anywhere on 73 boards: 0 Apply, 7 Ask first, 3 Skip). Wellfound lists jobs posted 1 and 4 years ago, and the shortlist picked them. Fix: a board's postings older than 60 days are left out before the shortlist, and the notes count them. The same run quoted two Wellfound fields as one 8-word phrase ("Hires remotely in Everywhere Remote Work Policy Remote only"), which the 4-word rule from failure 16 missed. Fix: a quote that starts with a Wellfound field name is a label, however long. The 7 Ask first stayed right: each time a posting said where it hires (3 of 10), it contradicted the board's "Anywhere in the World".

### The terminal again (2026-12-12)

Every command driven in a pseudo-terminal at 60 and 100 columns, piped, with wrong keys, the default key's empty balance, and no network:

48. **The board checklist couldn't be redrawn.** With 73 boards it was taller than the terminal, so every key left a copy of the list above it and the cursor could sit off screen. Fix: it shows the part of the list around the cursor, with how many boards are above and below.
49. **A terminal run resumed with the wrong roles.** `--role` wasn't in the run's record, so a run resumed from the page looked for the server profile's roles. Fix: the record keeps the roles the run used.
50. **A key, a balance or the network failing said only the API's words, twice** ("invalid x-api-key", "Missing Authentication header", "Connection error."). Fix: one line naming the service and the fix ([`explain.ts`](../src/explain.ts)), on the page too. A read that never reached Context.dev also counted as a credit; it costs 0 now.
51. **Pay written with an em dash kept it** ("$142,000—$196,600 USD"), on the page too. Fix: it reads as a range like any other.

