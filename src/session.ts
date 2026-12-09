// One run from start to files on disk, shared by the terminal (cli.ts) and the web page (server.ts):
// the keys, the credit cap, the trace file, the seen-jobs file, the per-board "last" counts and
// the report. Whoever starts it only listens to the events.

import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { LanguageModel } from "ai";
import type { Profile, TraceEvent } from "./types.ts";
import type { Options } from "./options.ts";
import { Budget, ContextWeb, loadContextKey } from "./web.ts";
import { makeModel, Usage } from "./llm.ts";
import { Seen } from "./seen.ts";
import { screenBoards, type RunReport } from "./run.ts";
import { readBoard } from "./board.ts";
import { loadSaved, saveSaved, type BoardRef } from "./boards.ts";
import { urlKey } from "./verify.ts";
import { makeRunDir, writeOutputs } from "./report.ts";
import { withLevels, type LevelId } from "./levels.ts";
import { cleanWhere, DEFAULT_WHERE, type Where } from "./search.ts";

/** Your own boards, ticks and last results. Paths are relative to the repo (callers chdir there). */
export const SAVED = "data/boards.json";

type Emit = (e: Omit<TraceEvent, "t">) => void;

export class Session {
  readonly budget: Budget;
  readonly usage: Usage;
  readonly model: LanguageModel;
  readonly web: ContextWeb;
  private sink: Emit = () => {};

  /** Throws a one-line message when a key is missing (a replay needs no Context.dev key). */
  constructor(readonly o: Options) {
    this.budget = new Budget(o.maxCredits);
    this.usage = new Usage(o.model);
    this.model = makeModel(o.model);
    if (!o.cacheOnly) loadContextKey();
    this.web = new ContextWeb(this.budget, {
      onStart: (e) => this.sink({ kind: "web_start", call: e.kind, key: e.key }),
      onCall: (e) => this.sink({ ...e, kind: "web", call: e.kind }),
      cacheOnly: o.cacheOnly,
    });
  }

  /** Reads a pasted board's first page once (0-1 credits, on its own small cap): how many jobs it lists. */
  async tryBoard(url: string): Promise<number> {
    const web = new ContextWeb(new Budget(5), { cacheOnly: this.o.cacheOnly });
    const b = await readBoard(url, { web, model: this.model, usage: this.usage, profile: this.o.profile, maxPages: 1, trace: () => {} });
    return b.jobs.length;
  }

  /**
   * Screens the boards. Every event goes to runs/<time>/trace.jsonl and to `listen`. `roles`
   * replaces the profile's roles for this run only, and `levels` its levels ([] = any level;
   * missing keeps the profile's, as the terminal does). `where` is the Workplace × Country search;
   * missing is remote from India.
   */
  async run(refs: BoardRef[], listen: Emit, opts: { signal?: AbortSignal; roles?: string[]; levels?: LevelId[]; where?: Where; fresh?: boolean } = {}): Promise<{ report: RunReport; dir: string }> {
    const o = this.o;
    const dir = makeRunDir();
    mkdirSync("data", { recursive: true });
    const t0 = Date.now();
    this.sink = (e) => {
      if (e.kind !== "web_start") appendFileSync(join(dir, "trace.jsonl"), JSON.stringify({ t: Date.now() - t0, ...e }) + "\n");
      listen(e);
    };
    const where = opts.where ? cleanWhere(opts.where) : (o.profile.where ?? DEFAULT_WHERE);
    const base: Profile = { ...o.profile, ...(opts.roles?.length ? { roles: opts.roles } : {}), where };
    const profile = opts.levels ? withLevels(base, opts.levels) : base;
    const seen = new Seen("data/seen.json", 14, { ignorePast: opts.fresh ?? o.fresh, dryRun: o.cacheOnly });
    if (seen.warning) this.sink({ kind: "warning", message: seen.warning });
    const report = await screenBoards(
      refs,
      { web: this.web, model: this.model, modelId: o.model, profile, seen, trace: this.sink, usage: this.usage, signal: opts.signal },
      { maxJobs: o.maxJobs, maxPages: o.pages, maxToolsPerJob: o.toolsPerJob, maxStepsPerJob: o.stepsPerJob, concurrency: o.concurrency },
    );
    seen.save();
    // Each board's result, for the "last: …" note next to it in the list.
    if (!o.cacheOnly && !report.stopped) {
      const saved = loadSaved(SAVED);
      for (const b of report.boards ?? []) if (b.counts) saved.last[urlKey(b.url)] = { at: report.startedAt, ...b.counts };
      saveSaved(SAVED, saved);
    }
    report.roles = profile.roles;
    if (opts.levels) report.levels = opts.levels;
    writeOutputs(dir, report);
    return { report, dir };
  }
}
