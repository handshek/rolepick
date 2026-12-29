// One run from start to files on disk, shared by the terminal (cli.ts) and the web page (server.ts):
// the keys, the credit cap, the trace file, the run's record, the seen-jobs file, the per-board "last"
// counts and the report. Whoever starts it only listens to the events.

import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { LanguageModel } from "ai";
import type { Profile, TraceEvent } from "./types.ts";
import type { Options } from "./options.ts";
import { Budget, ContextWeb, loadContextKey, type Web } from "./web.ts";
import { makeModel, Usage } from "./llm.ts";
import { Seen } from "./seen.ts";
import { screenBoards, type Resumed, type RunReport } from "./run.ts";
import { lastTally, pauseRecord, saveCheck, saveDrawn, saveSpend, startRecord, takeOver, type RunAsk, type Tally } from "./run-record.ts";
import { checkBoardAddress } from "./public-fetch.ts";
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
  readonly web: Web & { balance?: number };
  private sink: Emit = () => {};

  /**
   * Throws a one-line message when a key is missing (a replay needs no Context.dev key). `make`: a model and a web
   * of the test's own, in place of the paid ones.
   */
  constructor(
    readonly o: Options,
    make: { model?: LanguageModel; web?: (budget: Budget) => Web } = {},
  ) {
    this.budget = new Budget(o.maxCredits);
    this.usage = new Usage(o.model);
    this.model = make.model ?? makeModel(o.model);
    if (make.web) {
      this.web = make.web(this.budget);
      return;
    }
    if (!o.cacheOnly) loadContextKey();
    this.web = new ContextWeb(this.budget, {
      onStart: (e) => this.sink({ kind: "web_start", call: e.kind, key: e.key }),
      onCall: (e) => this.sink({ ...e, kind: "web", call: e.kind }),
      cacheOnly: o.cacheOnly,
    });
  }

  /** Check a pasted board on a separate budget before saving it. */
  async tryBoard(url: string): Promise<number> {
    await checkBoardAddress(url, this.o.cacheOnly);
    const web = new ContextWeb(new Budget(5), { cacheOnly: this.o.cacheOnly });
    const b = await readBoard(url, { web, model: this.model, usage: this.usage, profile: this.o.profile, maxPages: 1, trace: () => {} });
    return b.jobs.length;
  }

  /**
   * Screens the boards. Every event goes to runs/<time>/trace.jsonl and to `listen`, and the run's record
   * (run-record.ts) is kept as it goes, so another process can resume it. `roles` replaces the profile's roles
   * for this run only, and `levels` its levels ([] = any level; missing keeps the profile's, as the terminal does).
   * `where` is the Workplace × Country search; missing is remote from India.
   */
  async run(refs: BoardRef[], listen: Emit, opts: { signal?: AbortSignal; roles?: string[]; levels?: LevelId[]; where?: Where; fresh?: boolean } = {}): Promise<{ report: RunReport; dir: string }> {
    const o = this.o;
    const dir = makeRunDir();
    // The terminal's --role is in the options, not the call; either way the record keeps it, for a resume elsewhere.
    const roles = opts.roles ?? o.roles;
    const ask: RunAsk = {
      startedAt: new Date().toISOString(),
      boards: refs,
      ...(roles?.length ? { roles } : {}),
      ...(opts.levels ? { levels: opts.levels } : {}),
      where: opts.where ? cleanWhere(opts.where) : (o.profile.where ?? DEFAULT_WHERE),
      fresh: opts.fresh ?? o.fresh,
      model: o.model,
      creditCap: this.budget.max,
      limits: { maxJobs: o.maxJobs, pages: o.pages },
      cacheOnly: o.cacheOnly,
    };
    startRecord(dir, ask);
    return this.screen(dir, ask, listen, opts.signal);
  }

  /**
   * Picks up the interrupted run in `dir`: the same boards and search, its shortlist if it drew one, and only the
   * picks with no finished check. Its spend so far counts against the same cap. Throws when it isn't interrupted.
   */
  async resume(dir: string, listen: Emit, opts: { signal?: AbortSignal } = {}): Promise<{ report: RunReport; dir: string }> {
    const run = takeOver(dir);
    if (!run) throw new Error("That run isn't interrupted.");
    const tally = lastTally(run);
    if (tally) {
      this.budget.spent = tally.credits;
      Object.assign(this.usage, { calls: tally.calls, input: tally.input, output: tally.output });
    }
    return this.screen(dir, run.record, listen, opts.signal, { startedAt: run.record.startedAt, drawn: run.record.drawn, checks: run.checks });
  }

  private async screen(dir: string, ask: RunAsk, listen: Emit, signal?: AbortSignal, resumed?: Resumed): Promise<{ report: RunReport; dir: string }> {
    const o = this.o;
    mkdirSync("data", { recursive: true });
    const t0 = Date.now();
    this.sink = (e) => {
      if (e.kind !== "web_start") appendFileSync(join(dir, "trace.jsonl"), JSON.stringify({ t: Date.now() - t0, ...e }) + "\n");
      listen(e);
    };
    if (resumed) this.sink({ kind: "resumed", checks: resumed.checks.length });
    const base: Profile = { ...o.profile, ...(ask.roles ? { roles: ask.roles } : {}), where: ask.where };
    const profile = ask.levels ? withLevels(base, ask.levels) : base;
    const seen = new Seen("data/seen.json", 14, { ignorePast: ask.fresh, dryRun: o.cacheOnly });
    if (seen.warning) this.sink({ kind: "warning", message: seen.warning });
    const tally = (): Tally => ({ credits: this.budget.spent, calls: this.usage.calls, input: this.usage.input, output: this.usage.output });
    // Spend is kept as it happens, so a crash with checks in flight doesn't forget what they spent.
    this.budget.onChange = this.usage.onChange = () => saveSpend(dir, tally());
    const report = await screenBoards(
      ask.boards,
      {
        web: this.web,
        model: this.model,
        modelId: o.model,
        profile,
        seen,
        trace: this.sink,
        usage: this.usage,
        signal,
        keep: {
          drawn: (d) => saveDrawn(dir, d, tally()),
          checked: (result, error) => {
            saveCheck(dir, { result, ...(error ? { error } : {}), tally: tally() });
            // Now, not only at the end: a run that dies later has still checked this job.
            if (result.stats.finished) {
              seen.add(result);
              seen.save();
            }
          },
        },
      },
      { maxJobs: ask.limits?.maxJobs ?? o.maxJobs, maxPages: ask.limits?.pages ?? o.pages, maxToolsPerJob: o.toolsPerJob, maxStepsPerJob: o.stepsPerJob, concurrency: o.concurrency },
      resumed,
    );
    seen.save();
    // Each board's result, for the "last: …" note next to it in the list.
    if (!o.cacheOnly && !report.stopped && !report.paused) {
      const saved = loadSaved(SAVED);
      for (const b of report.boards ?? []) if (b.counts) saved.last[urlKey(b.url)] = { at: report.startedAt, ...b.counts };
      saveSaved(SAVED, saved);
    }
    report.roles = profile.roles;
    if (ask.levels) report.levels = ask.levels;
    writeOutputs(dir, report);
    if (report.paused) pauseRecord(dir);
    return { report, dir };
  }
}
