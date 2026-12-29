// The whole pipeline for a run: read boards within budget → one shortlist across them → deep-check →
// verdict → checks. Each step lives in its own file; this one only wires them together.

import { tooOld } from "./posted.ts";
import { wrapLanguageModel, type LanguageModel } from "ai";
import type { Candidate, Job, JobResult, Page, Profile, TraceEvent } from "./types.ts";
import type { Web } from "./web.ts";
import { isSpendLimit, Usage } from "./llm.ts";
import { readBoard, type BoardResult } from "./board.ts";
import { pickJobs } from "./filter.ts";
import { deepCheck } from "./agent.ts";
import { toResult, rank } from "./verdict.ts";
import { judge } from "./judge.ts";
import { checkRun } from "./invariants.ts";
import type { Seen, SeenEntry } from "./seen.ts";
import type { BoardRef } from "./boards.ts";
import { urlKey } from "./verify.ts";
import type { LevelId } from "./levels.ts";
import { boardLimit, pagesPerBoard } from "./estimate.ts";
import { DEFAULT_WHERE, type Region, type Where, type Workplace } from "./search.ts";
import { whyOf } from "./summary.ts";
import { reasonText } from "./reasons.ts";
import { explainError } from "./explain.ts";
import type { CheckedJob, Drawn } from "./run-record.ts";

export type RunOptions = { maxJobs: number; maxPages: number; maxToolsPerJob: number; maxStepsPerJob: number; concurrency: number };

/** How one board of the run was read. */
export type BoardRun = {
  name: string;
  url: string;
  jobs: number;
  strategy: string[];
  shortfall?: string;
  movedTo?: string;
  unreadPages?: number;
  /** Selected but never requested. */
  reserved?: true;
  error?: string;
  /** How this board's jobs came out, counting ones checked in an earlier run at their earlier result. */
  counts?: { apply: number; maybe: number; skip: number };
};

export type RunReport = {
  /** The board's link, or for several boards their names joined. */
  board: string;
  /** Every board in the run, in the order given (missing in runs saved before boards could be several). */
  boards?: BoardRun[];
  startedAt: string;
  model: string;
  strategy: string[];
  unreadPages?: number;
  /** Fewer jobs read than the board states: what's missing and what to paste instead. */
  shortfall?: string;
  /** The link redirected to a different page (a dead category can land on the home page). */
  movedTo?: string;
  jobsOnBoard: number;
  seenBefore: SeenEntry[];
  /** Jobs left out because the board shows them posted more than MAX_AGE_DAYS ago (posted.ts). */
  oldPosts?: number;
  skippedNote: string;
  results: (JobResult & { pages: Page[] })[];
  creditsSpent: number;
  creditCap: number;
  usage: { calls: number; input: number; output: number; dollars?: number };
  ms: number;
  violations: string[];
  error?: string;
  /** Stopped early (Ctrl+C): `results` holds only the jobs that finished. */
  stopped?: boolean;
  /** Ended by the account's spending limit (`error` says which): `results` holds the jobs that finished, and Resume checks the rest. */
  paused?: boolean;
  /** The roles this run looked for: the profile's, or the ones given for this run. */
  roles?: string[];
  /** The levels picked on the home page ([] = any level). Missing: the profile's own (the terminal). */
  levels?: LevelId[];
  /** Where the run looked (search.ts). Runs saved before these existed were remote from India. */
  workplaces?: Workplace[];
  regions?: Region[];
  /** Runs saved before several levels could be picked: one level, or none for the profile's. */
  level?: LevelId;
};

/** `keep`: hears the shortlist once it is drawn and each check as it finishes, to write them down (run-record.ts). */
type Deps = { web: Web; model: LanguageModel; modelId: string; profile: Profile; seen: Seen; trace: (e: Omit<TraceEvent, "t">) => void; usage?: Usage; signal?: AbortSignal; keep?: Keep };
type Keep = { drawn(d: Drawn): void; checked(r: CheckedJob, error?: string): void };

/** A run picked up again (Resume): its shortlist, if it had drawn one, and the checks that finished. */
export type Resumed = { startedAt: string; drawn?: Drawn; checks: { result: CheckedJob; error?: string }[] };

/** What every step of a run shares: the run's web (stoppable), model, cost meter, search and trace. */
type Ctx = Pick<Deps, "model" | "modelId" | "profile" | "trace"> & { web: Web; usage: Usage; where: Where; signal: AbortSignal };

/**
 * Read the first group together and fill gaps from the reserve. One shortlist, one budget.
 * A job two boards list is one job. A board that fails doesn't stop the others.
 */
export async function screenBoards(refs: BoardRef[], deps: Deps, o: RunOptions, resumed?: Resumed): Promise<RunReport> {
  const t0 = Date.now();
  const single = refs.length === 1;
  const { profile, trace } = deps;
  const where = profile.where ?? DEFAULT_WHERE;
  // Two things end a run early: a stop (Ctrl+C), and the account's spending limit. Both start nothing more and keep the finished checks.
  const end = new AbortController();
  if (deps.signal?.aborted) end.abort();
  else deps.signal?.addEventListener("abort", () => end.abort(), { once: true });
  let limit: Error | undefined;
  const model = endAtLimit(deps.model, end.signal, (e) => {
    if (end.signal.aborted) return;
    limit = e;
    end.abort();
  });
  // usage is passed in so a live view can show cost as it grows.
  const ctx: Ctx = { ...deps, model, signal: end.signal, web: stoppable(deps.web, end.signal), usage: deps.usage ?? new Usage(deps.modelId), where };
  const { web, usage } = ctx;
  const report: RunReport = {
    board: single ? refs[0]!.url : refs.map((r) => r.name).join(", "),
    boards: [],
    startedAt: resumed?.startedAt ?? new Date().toISOString(),
    model: deps.modelId,
    strategy: [],
    jobsOnBoard: 0,
    seenBefore: [],
    skippedNote: "",
    results: [],
    creditsSpent: 0,
    creditCap: web.budget.max,
    usage: { calls: 0, input: 0, output: 0 },
    ms: 0,
    violations: [],
    workplaces: [...where.workplaces],
    regions: [...where.regions],
  };
  const boardUrls = new Set<string>();
  const listedOn = new Map<string, string[]>(); // job → the boards that listed it
  // Jobs land here as they finish, so a stop (Ctrl+C) can still report them.
  const finished: RunReport["results"] = [];
  const ended = new Promise<"ended">((res) => {
    if (end.signal.aborted) res("ended");
    end.signal.addEventListener("abort", () => res("ended"), { once: true });
  });
  const fail = (e: Error) => {
    report.error = explainError(e.message, deps.modelId);
    trace({ kind: "run_error", error: report.error });
  };
  // 1 + 2. Read the boards, then draw one shortlist from all of them. Undefined: ended before the shortlist.
  const draw = async (): Promise<Drawn | undefined> => {
    const initial = Math.min(refs.length, boardLimit(web.budget.left, o.maxJobs));
    const pages = pagesPerBoard(refs.length, o.maxPages, o.maxJobs, web.budget.left);
    const names = refs.map((r) => r.name);
    trace({ kind: "stage", stage: "board", boards: names.slice(0, initial), reserve: names.slice(initial) });
    const read: BoardRun[] = [];
    const jobs: Job[] = [];
    const byKey = new Map<string, Job>();
    const picks: Candidate[] = [];
    const seenBefore: SeenEntry[] = [];
    let oldPosts = 0;
    let skipped = "";
    let filterPasses = 0;
    const now = new Date();
    const batch = async (count: number) => {
      const next = refs.slice(read.length, read.length + count);
      // On stop, keep only the boards still waiting in the reserve.
      const remaining: BoardRun[] = refs.slice(read.length + next.length).map(({ name, url }) => ({ name, url, jobs: 0, strategy: [], reserved: true }));
      report.boards = [...read, ...remaining];
      const results = await Promise.all(next.map(ref => readOne(ref, ctx, o, pages, single)));
      if (end.signal.aborted) return 0;
      for (const { run, listings } of results) {
        read.push(run);
        if (single) jobs.push(...listings);
        else addJobs(run.name, listings, jobs, byKey);
      }
      report.boards = [...read, ...remaining];
      report.jobsOnBoard = jobs.length;
      return results.filter(r => r.run.error).length;
    };

    // Checks typically cost 2 to 4 credits. Start with 3 (boardLimit) and use at most
    // one of those for a replacement before we know how many checks we actually need.
    const keepForChecks = (count: number) => 2 * count;
    let failed = await batch(initial);
    while (!end.signal.aborted && failed && read.length < refs.length) {
      const spare = web.budget.left - keepForChecks(o.maxJobs);
      if (spare <= 0) break;
      failed = await batch(Math.min(failed, spare));
    }

    // Only send new titles to the model. Cross-board duplicates enrich the original job in place.
    let considered = 0;
    let from = 0;
    while (!end.signal.aborted) {
      trace({ kind: "boards", jobs: jobs.length, boards: read.length, failed: read.filter(b => b.error).length });
      const fresh = jobs.slice(from).filter(j => {
        const seen = deps.seen.get(j.url);
        if (seen) seenBefore.push(seen);
        else if (tooOld(j, now)) oldPosts++;
        else return true;
        return false;
      });
      considered += fresh.length;
      trace({ kind: "stage", stage: "filter", considered, seen: seenBefore.length });
      if (fresh.length) {
        const slots = o.maxJobs - picks.length;
        const available = web.budget.left - keepForChecks(picks.length);
        const limit = read.length > initial ? Math.min(slots, available) : slots;
        const more = await pickJobs(fresh, profile, ctx.model, usage, limit);
        picks.push(...more.picks);
        // A reason about one batch ("the only listing...") cannot describe the entire search.
        skipped = ++filterPasses === 1 ? more.skipped : "";
      }
      if (end.signal.aborted) return;
      const missing = o.maxJobs - picks.length;
      // Keep two credits for each pick and one credit for a new posting.
      const spare = web.budget.left - keepForChecks(picks.length) - 1;
      if (!missing || spare <= 0 || read.length === refs.length) break;
      from = jobs.length;
      await batch(1);
    }
    if (end.signal.aborted) return;
    if (read.every(b => b.error)) throw new Error(read.length === 1 ? read[0]!.error : `couldn't read any of the ${read.length} boards: ${read[0]!.error}`);
    const listed = new Map(jobs.map((j) => [urlKey(j.url), j.boards ?? [refs[0]!.name]]));
    const one = read[0]!;
    const boards = {
      boards: report.boards!,
      strategy: single ? one.strategy : read.map((b) => `${b.name}: ${b.error ? `failed (${b.error})` : b.strategy.join(" → ")}`),
      ...(single ? { unreadPages: one.unreadPages, shortfall: one.shortfall, movedTo: one.movedTo } : {}),
      jobsOnBoard: jobs.length,
    };
    Object.assign(report, boards);
    trace({ kind: "filter", considered, picked: picks.map((p) => ({ url: p.job.url, title: p.job.title, company: p.job.company, board: p.job.boards?.[0], fit: p.fit, why: p.why })) });
    const urls = [...picks.map((p) => p.job.url), ...seenBefore.map((s) => s.url)].map(urlKey);
    return { ...boards, seenBefore, ...(oldPosts ? { oldPosts } : {}), skippedNote: skipped, picks, listedOn: Object.fromEntries(urls.flatMap((k) => (listed.has(k) ? [[k, listed.get(k)!]] : []))) };
  };

  const work = async () => {
    const drawn = resumed?.drawn ?? (await draw());
    if (!drawn) return;
    if (!resumed?.drawn) deps.keep?.drawn(drawn);
    const { picks, listedOn: listed, ...told } = drawn;
    Object.assign(report, told);
    for (const [k, b] of Object.entries(listed)) listedOn.set(k, b);
    for (const p of picks) boardUrls.add(p.job.url);
    const kept = resumed?.checks.map((c) => c.result) ?? [];
    finished.push(...kept);
    const checked = new Set(kept.map((r) => urlKey(r.job.url)));
    const done = (r: CheckedJob, error?: string) => {
      finished.push(r);
      deps.keep?.checked(r, error);
    };
    // 3 + 4. Deep-check each pick (the agent), then the verdict (code) and a second look at its quotes.
    await pool(
      picks.filter((p) => !checked.has(urlKey(p.job.url))),
      o.concurrency,
      (c) => checkJob(c, ctx, o, done),
    );
  };
  try {
    const w = work();
    w.catch(() => {}); // after an early end, a late failure in an unfinished job has nowhere to go
    if ((await Promise.race([w, ended])) !== "ended") await closeDeadLinks(finished, web, trace);
    else if (limit) {
      report.paused = true;
      fail(limit);
    } else report.stopped = true;
    report.results = rank(finished) as RunReport["results"];
    for (const r of report.results) if (r.stats.finished) deps.seen.add(r);
    for (const b of report.boards ?? []) if (!b.error && !b.reserved) b.counts = countFor(b.name, report, listedOn);
  } catch (e) {
    fail(e as Error);
  }
  report.creditsSpent = web.budget.spent;
  report.usage = { calls: usage.calls, input: usage.input, output: usage.output, dollars: usage.dollars };
  report.ms = Date.now() - t0;
  report.violations = checkRun({ results: report.results, creditsSpent: report.creditsSpent, creditCap: report.creditCap, boardUrls, where });
  return report;
}

/** Only attempted reads can fail. A failure on a single board ends the run. */
async function readOne(ref: BoardRef, ctx: Ctx, o: RunOptions, pages: number, single: boolean): Promise<{ listings: Job[]; run: BoardRun }> {
  const { web, trace } = ctx;
  trace({ kind: "board_start", board: ref.name });
  try {
    const b = await readBoard(ref.url, { web, model: ctx.model, usage: ctx.usage, profile: ctx.profile, maxPages: pages, shared: pages < o.maxPages, trace });
    trace({ kind: "board", board: ref.name, jobs: b.jobs.length, strategy: b.strategy, statedTotal: b.statedTotal, shortfall: b.shortfall });
    return { listings: b.jobs, run: { name: ref.name, url: ref.url, jobs: b.jobs.length, strategy: b.strategy, shortfall: b.shortfall, movedTo: b.movedTo, unreadPages: b.unreadPages } };
  } catch (e) {
    if (single || ctx.signal.aborted) throw e; // the run is over: it isn't this board's failure
    const error = explainError((e as Error).message, ctx.modelId);
    trace({ kind: "board_error", board: ref.name, error });
    return { listings: [], run: { name: ref.name, url: ref.url, jobs: 0, strategy: [], error } };
  }
}

/** 3 + 4. One pick: the agent's check, then the verdict (code) and a second look at its quotes. A run that ended early hands in nothing more. */
async function checkJob(c: Candidate, ctx: Ctx, o: RunOptions, done: (r: CheckedJob, error?: string) => void): Promise<void> {
  const { signal, trace, where } = ctx;
  if (signal.aborted) return; // no new jobs after an early end
  trace({ job: c.job.url, kind: "job_start" });
  try {
    const out = await deepCheck(c, { web: ctx.web, model: ctx.model, usage: ctx.usage, profile: ctx.profile, maxTools: o.maxToolsPerJob, maxSteps: o.maxStepsPerJob, trace, signal });
    if (signal.aborted) return; // ended mid-check: no second look
    const r = await judge(c, out, ctx.model, ctx.usage, trace, where);
    if (signal.aborted) return; // finished after the end: the report is already written
    trace({ job: c.job.url, kind: "job_done", bucket: r.bucket, why: whyOf(r, where), reasons: r.reasons, stats: r.stats });
    done({ ...r, pages: out.pages });
  } catch (e) {
    if (signal.aborted) return;
    const error = explainError((e as Error).message, ctx.modelId);
    trace({ job: c.job.url, kind: "job_error", error });
    done({ ...toResult(c, { claims: [], summary: `Check failed: ${error}`, pages: [], snippets: [], stats: { toolCalls: 0, modelCalls: 0, credits: 0, ms: 0, finished: false, challenged: false } }, undefined, where), pages: [] }, error);
  }
}

/**
 * 5. A link you're told to apply to must open. A posting gone 404 is closed, whatever the check
 * concluded from other pages.
 */
async function closeDeadLinks(results: CheckedJob[], web: Web, trace: Ctx["trace"]): Promise<void> {
  await Promise.all(
    results.filter((r) => r.bucket !== "skip").map(async (r) => {
      r.job.applyUrl = applyLink(r.job.url, r.pages);
      const s = await web.linkStatus?.(r.job.applyUrl ?? r.job.url);
      if (s?.state !== "dead") return;
      r.reasons = [reasonText({ code: "dead-link", status: s.status! }), ...r.reasons];
      r.bucket = "skip";
      r.toCheck = undefined;
      trace({ job: r.job.url, kind: "dead_link", status: s.status });
    }),
  );
}

/** How one board's jobs came out, counting ones checked in an earlier run at their earlier result. */
function countFor(board: string, report: Pick<RunReport, "results" | "seenBefore">, listedOn: Map<string, string[]>): BoardRun["counts"] {
  const counts = { apply: 0, maybe: 0, skip: 0 };
  for (const x of [...report.results.map((r) => ({ url: r.job.url, bucket: r.bucket })), ...report.seenBefore])
    if (listedOn.get(urlKey(x.url))?.includes(board)) counts[x.bucket]++;
  return counts;
}

/** Company job systems: a link to one of these from a posting is where you apply. */
const ATS = /(^|\.)(ashbyhq\.com|greenhouse\.io|lever\.co|myworkdayjobs\.com|workable\.com|smartrecruiters\.com|recruitee\.com|teamtailor\.com|bamboohr\.com|personio\.(de|com)|breezy\.hr|jobvite\.com|icims\.com|rippling-ats\.com|ats\.rippling\.com)$/i;

/**
 * The company's own application page, when the posting we read links to it: a link to a job
 * system (moaijobs → jobs.ashbyhq.com/openai/…), or one labelled "Apply" that leaves the board's
 * site (not a sign-up). Board pages that only lead to their own sign-up give nothing.
 */
export function applyLink(postingUrl: string, pages: Page[]): string | undefined {
  const page = pages.find((p) => urlKey(p.url) === urlKey(postingUrl));
  if (!page) return undefined;
  let home: string;
  try {
    home = new URL(postingUrl).hostname.replace(/^www\./, "");
  } catch {
    return undefined;
  }
  const links = [...page.markdown.matchAll(/\[([^\]]{0,80})\]\((https?:\/\/[^)\s]+)\)/g)].flatMap((m) => {
    try {
      const u = new URL(m[2]!);
      return [{ text: m[1]!, url: u, host: u.hostname.replace(/^www\./, "") }];
    } catch {
      return [];
    }
  });
  const away = (l: (typeof links)[number]) => l.host !== home && !/sign-?up|log-?in|register|career-services/i.test(l.url.pathname + l.url.search);
  // A job system link deeper than its board root (a posting, not the company's whole list).
  const ats = links.find((l) => ATS.test(l.host) && l.host !== home && l.url.pathname.split("/").filter(Boolean).length >= 2);
  const labelled = links.find((l) => /\bapply\b/i.test(l.text) && away(l));
  return (ats ?? labelled)?.url.toString();
}

/**
 * All boards' jobs as one list. The same link on two boards is one job, and so is the same title
 * at the same company (boards link to their own copy of a posting). It keeps the first board's
 * copy, notes every board that listed it, and fills in a place or pay only another board showed.
 */
function addJobs(name: string, jobs: Job[], out: Job[], byKey: Map<string, Job>) {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  for (const j of jobs) {
    const keys = [`u|${urlKey(j.url)}`, ...(j.company.trim() ? [`t|${norm(j.title)}|${norm(j.company)}`] : [])];
    // Within one board the same title can be different jobs (three cities); only merge across boards.
    const had = keys.map((k) => byKey.get(k)).find((x) => x && !x.boards!.includes(name));
    if (had) {
      had.boards!.push(name);
      had.location ??= j.location;
      had.pay ??= j.pay;
      continue;
    }
    const job = { ...j, boards: [name] };
    out.push(job);
    for (const k of keys) if (!byKey.has(k)) byKey.set(k, job);
  }
}

/**
 * The run's model. Any call that hits the account's spending limit tells `onLimit`, even one whose failure the step that
 * made it would live with (a board's second page). `signal` drops the calls still waiting for their turn.
 */
function endAtLimit(model: LanguageModel, signal: AbortSignal, onLimit: (e: Error) => void): LanguageModel {
  return wrapLanguageModel({
    model: model as Exclude<LanguageModel, string>,
    middleware: {
      transformParams: async ({ params }) => ({ ...params, abortSignal: params.abortSignal ?? signal }),
      wrapGenerate: async ({ doGenerate }) => {
        try {
          return await doGenerate();
        } catch (e) {
          if (isSpendLimit(e)) onLimit(e as Error);
          throw e;
        }
      },
    },
  });
}

/**
 * The run's web, refusing paid calls once the run has ended early. The web server outlives the run,
 * so a board still being read or a check still going would otherwise keep spending credits.
 */
function stoppable(web: Web, signal: AbortSignal): Web {
  // A read already waiting for its turn at Context.dev (web.ts, Gate) checks the budget when its turn comes.
  if (signal.aborted) web.budget.stop();
  else signal.addEventListener("abort", () => web.budget.stop(), { once: true });
  const paid = <A extends unknown[], R>(f: (...a: A) => Promise<R>) => (...a: A): Promise<R> => (signal.aborted ? Promise.reject(new Error("the run was stopped")) : f(...a));
  return {
    budget: web.budget,
    scrape: paid(web.scrape.bind(web)),
    search: paid(web.search.bind(web)),
    map: paid(web.map.bind(web)),
    fetchRaw: web.fetchRaw.bind(web),
    linkStatus: web.linkStatus?.bind(web),
  };
}

async function pool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]!);
      }
    }),
  );
  return out;
}
