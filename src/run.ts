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
import { quotesSupport } from "./quotecheck.ts";
import { checkRun } from "./invariants.ts";
import type { Seen, SeenEntry } from "./seen.ts";

export type RunOptions = { maxJobs: number; maxPages: number; maxToolsPerJob: number; maxStepsPerJob: number; concurrency: number };

export type RunReport = {
  board: string;
  startedAt: string;
  model: string;
  strategy: string[];
  unreadPages?: number;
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
};

export async function screenBoard(
  board: string,
  deps: { web: Web; model: LanguageModel; modelId: string; profile: Profile; seen: Seen; trace: (e: Omit<TraceEvent, "t">) => void; usage?: Usage },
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
  try {
    // 1. Read the board (workflow).
    trace({ kind: "stage", stage: "board" });
    const b = await readBoard(board, { web, model, usage, profile, maxPages: o.maxPages, trace });
    report.strategy = b.strategy;
    report.unreadPages = b.unreadPages;
    report.jobsOnBoard = b.jobs.length;
    b.jobs.forEach((j) => boardUrls.add(j.url));
    trace({ kind: "board", jobs: b.jobs.length, strategy: b.strategy });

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

    // 3 + 4. Deep-check each pick (the agent), then the verdict (code), then the quote check for apply.
    const results = await pool(picks, o.concurrency, async (c: Candidate) => {
      trace({ job: c.job.url, kind: "job_start" });
      try {
        const out = await deepCheck(c, { web, model, usage, profile, maxTools: o.maxToolsPerJob, maxSteps: o.maxStepsPerJob, trace });
        let r = toResult(c, out);
        if (r.bucket === "apply") {
          trace({ job: c.job.url, kind: "quote_check_start" });
          const qc = await quotesSupport(r.claims, model, usage);
          trace({ job: c.job.url, kind: "quote_check", ...qc });
          if (!qc.ok) r = toResult(c, out, { bucket: "maybe", reason: qc.problems.join("; ") });
        }
        trace({ job: c.job.url, kind: "job_done", bucket: r.bucket, reasons: r.reasons, stats: r.stats });
        return { ...r, pages: out.pages };
      } catch (e) {
        trace({ job: c.job.url, kind: "job_error", error: (e as Error).message });
        return { ...toResult(c, { claims: [], summary: `Check failed: ${(e as Error).message}`, pages: [], snippets: [], stats: { toolCalls: 0, modelCalls: 0, credits: 0, ms: 0, finished: false, challenged: false } }), pages: [] };
      }
    });
    report.results = rank(results) as RunReport["results"];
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
