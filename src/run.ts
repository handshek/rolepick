// The whole pipeline for one board: read → filter → deep-check → verdict → checks.
// Each step lives in its own file; this one only wires them together.

import type { LanguageModel } from "ai";
import type { Candidate, JobResult, Page, Profile, TraceEvent } from "./types.ts";
import type { Web } from "./web.ts";
import { Usage } from "./llm.ts";
import { readBoard } from "./board.ts";
import { pickJobs } from "./filter.ts";
import { deepCheck } from "./agent.ts";
import { toResult, rank } from "./verdict.ts";
import { judge } from "./judge.ts";
import { checkRun } from "./invariants.ts";
import type { Seen, SeenEntry } from "./seen.ts";

export type RunOptions = { maxJobs: number; maxPages: number; maxToolsPerJob: number; maxStepsPerJob: number; concurrency: number };

export type RunReport = {
  board: string;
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
};

export async function screenBoard(
  board: string,
  deps: { web: Web; model: LanguageModel; modelId: string; profile: Profile; seen: Seen; trace: (e: Omit<TraceEvent, "t">) => void; usage?: Usage; signal?: AbortSignal },
  o: RunOptions,
): Promise<RunReport> {
  const t0 = Date.now();
  const usage = deps.usage ?? new Usage(deps.modelId); // passed in so a live view can show cost as it grows
  const { web, model, profile, trace } = deps;
  const report: RunReport = {
    board,
    startedAt: new Date().toISOString(),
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
  };
  const boardUrls = new Set<string>();
  // Jobs land here as they finish, so a stop (Ctrl+C) can still report them.
  const finished: RunReport["results"] = [];
  const stopped = new Promise<"stopped">((res) => {
    if (deps.signal?.aborted) res("stopped");
    deps.signal?.addEventListener("abort", () => res("stopped"), { once: true });
  });
  const work = async () => {
    // 1. Read the board (workflow).
    trace({ kind: "stage", stage: "board" });
    const b = await readBoard(board, { web, model, usage, profile, maxPages: o.maxPages, trace });
    report.strategy = b.strategy;
    report.unreadPages = b.unreadPages;
    report.shortfall = b.shortfall;
    report.movedTo = b.movedTo;
    report.jobsOnBoard = b.jobs.length;
    b.jobs.forEach((j) => boardUrls.add(j.url));
    trace({ kind: "board", jobs: b.jobs.length, strategy: b.strategy, statedTotal: b.statedTotal, shortfall: b.shortfall });

    // 2. Skip jobs checked recently, then the cheap filter on the rest.
    const fresh = b.jobs.filter((j) => {
      const s = deps.seen.get(j.url);
      if (s) report.seenBefore.push(s);
      return !s;
    });
    trace({ kind: "stage", stage: "filter", considered: fresh.length, seen: report.seenBefore.length });
    const { picks, skipped } = await pickJobs(fresh, profile, model, usage, o.maxJobs);
    report.skippedNote = skipped;
    trace({ kind: "filter", considered: fresh.length, picked: picks.map((p) => ({ url: p.job.url, title: p.job.title, company: p.job.company, fit: p.fit, why: p.why })) });

    // 3 + 4. Deep-check each pick (the agent), then the verdict (code) and a second look at its quotes.
    await pool(picks, o.concurrency, async (c: Candidate) => {
      if (deps.signal?.aborted) return; // no new jobs after a stop
      trace({ job: c.job.url, kind: "job_start" });
      try {
        const out = await deepCheck(c, { web, model, usage, profile, maxTools: o.maxToolsPerJob, maxSteps: o.maxStepsPerJob, trace });
        const r = await judge(c, out, model, usage, trace);
        if (deps.signal?.aborted) return; // finished after the stop: the report is already written
        trace({ job: c.job.url, kind: "job_done", bucket: r.bucket, reasons: r.reasons, stats: r.stats });
        finished.push({ ...r, pages: out.pages });
      } catch (e) {
        if (deps.signal?.aborted) return;
        trace({ job: c.job.url, kind: "job_error", error: (e as Error).message });
        finished.push({ ...toResult(c, { claims: [], summary: `Check failed: ${(e as Error).message}`, pages: [], snippets: [], stats: { toolCalls: 0, modelCalls: 0, credits: 0, ms: 0, finished: false, challenged: false } }), pages: [] });
      }
    });
  };
  try {
    const w = work();
    w.catch(() => {}); // after a stop, a late failure in an unfinished job has nowhere to go
    if ((await Promise.race([w, stopped])) === "stopped") report.stopped = true;
    report.results = rank(finished) as RunReport["results"];
    for (const r of report.results) if (r.stats.finished) deps.seen.add(r);
  } catch (e) {
    report.error = (e as Error).message;
    trace({ kind: "run_error", error: report.error });
  }
  report.creditsSpent = web.budget.spent;
  report.usage = { calls: usage.calls, input: usage.input, output: usage.output, dollars: usage.dollars };
  report.ms = Date.now() - t0;
  report.violations = checkRun({ results: report.results, creditsSpent: report.creditsSpent, creditCap: report.creditCap, boardUrls });
  return report;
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
