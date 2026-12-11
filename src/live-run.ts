// The one run the web page watches. It starts the run on its own Session (with the run's credit
// cap), folds the pipeline's events into progress, tells whoever watches each time the run changes
// (at most every 200ms while it goes), stops it, and keeps it across a server restart. After a crash
// it shows the interrupted run, and resumes it on request. The server (server.ts) only routes requests to it.

import { basename, dirname, join, resolve } from "node:path";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Options } from "./options.ts";
import { REPO } from "./options.ts";
import type { BoardRef } from "./boards.ts";
import type { RunView } from "./api.ts";
import type { RunReport } from "./run.ts";
import type { TraceEvent } from "./types.ts";
import type { Search } from "./search.ts";
import { Session } from "./session.ts";
import { newProgress, onEvent } from "./progress.ts";
import { summarize } from "./summary.ts";
import { runCap } from "./estimate.ts";
import { readRun } from "./run-record.ts";
import { lastInterrupted, unfinishedView } from "./past-runs.ts";

/** What a run needs from its Session. The real one spends credits; tests pass a stand-in. */
export type RunSession = Pick<Session, "run" | "resume"> & { budget: { max: number; spent: number }; usage: { dollars?: number } };

type Current = RunView & { abort: AbortController; session?: RunSession; reportFile?: string; kept?: { credits: number; dollars?: number } };

export class LiveRun {
  private run?: Current;
  private nextId = 1;
  private watchers = new Set<(view: RunView | undefined) => void>();
  private timer?: ReturnType<typeof setTimeout>;
  private idle = new Set<() => void>();

  constructor(
    private o: Options,
    private newSession: (o: Options) => RunSession = (o) => new Session(o),
    /** Where runs keep their folders. */
    private root = join(REPO, "runs"),
  ) {}

  running(): boolean {
    return this.run?.status === "running";
  }

  /** The run as the page sees it, or undefined before the first one. */
  view(): RunView | undefined {
    const r = this.run;
    if (!r) return undefined;
    const { abort, session, reportFile, kept, ...v } = r;
    return { ...v, credits: kept?.credits ?? session?.budget.spent ?? 0, dollars: kept?.dollars ?? session?.usage.dollars };
  }

  /** The finished run's report.md, once it has one. */
  reportFile(): string | undefined {
    return this.run?.reportFile;
  }

  /**
   * Starts screening `refs` with `search` (the caller has checked both, and that nothing is running).
   * The page always skips jobs checked in the last 14 days.
   */
  start(refs: BoardRef[], search: Search) {
    const session = this.newSession({ ...this.o, maxCredits: runCap(this.o.maxCredits, this.o.capSet, refs.length, this.o.maxJobs) });
    const run = this.begin(session, { startedAt: new Date().toISOString(), boards: refs.map((r) => r.name), ...search, model: this.o.model, progress: newProgress() });
    this.follow(run, session.run(refs, this.listen(run), { signal: run.abort.signal, roles: search.roles, levels: search.levels, where: search, fresh: false }));
  }

  /** Why the run in runs/<dir> can't be resumed here, in one line. Undefined when it can. */
  whyNot(dir: string): string | undefined {
    if (this.running()) return "A run is already going. Stop it first.";
    const disk = readRun(join(this.root, dir));
    if (disk?.status !== "interrupted") return "That run isn't interrupted.";
    // A replay resumed on a live server would spend credits, and a live run resumed on a replay would close with
    // "not in cache" for every job left. The run's mode wins: start the server the way the run was.
    if ((disk.record.cacheOnly === true) !== this.o.cacheOnly)
      return disk.record.cacheOnly ? "This run replayed saved pages. Resume it from job-screener web --cache-only." : "This run read live pages. Resume it from job-screener web without --cache-only.";
  }

  /**
   * Picks up the interrupted run in runs/<dir> with its own model and credit cap: its finished checks stay, and only
   * the rest are checked. False when `whyNot` has a reason, so a second Resume starts nothing.
   */
  resume(dir: string): boolean {
    if (this.whyNot(dir)) return false;
    const disk = readRun(join(this.root, dir));
    if (disk?.status !== "interrupted") return false;
    const session = this.newSession({ ...this.o, model: disk.record.model, maxCredits: disk.record.creditCap });
    const run = this.begin(session, unfinishedView(disk));
    this.follow(run, session.resume(join(this.root, dir), this.listen(run), { signal: run.abort.signal }));
    return true;
  }

  /** At start: the newest run, when it was interrupted, so the page offers to resume it. */
  findInterrupted() {
    const disk = lastInterrupted(this.root);
    if (!disk) return;
    const v = unfinishedView(disk);
    this.run = { ...v, id: this.nextId++, abort: new AbortController(), kept: { credits: v.credits, dollars: v.dollars } };
  }

  private begin(session: RunSession, v: Omit<RunView, "id" | "status" | "credits" | "creditCap">): Current {
    this.run = { ...v, id: this.nextId++, status: "running", credits: 0, creditCap: session.budget.max, abort: new AbortController(), session };
    return this.run;
  }

  private listen(run: Current) {
    return (e: Omit<TraceEvent, "t">) => {
      onEvent(run.progress, e as { kind: string });
      this.push();
    };
  }

  private follow(run: Current, going: Promise<{ report: RunReport; dir: string }>) {
    going
      .then(({ report, dir }) => {
        run.summary = summarize(report, this.o.cacheOnly, null);
        run.reportFile = resolve(REPO, dir, "report.md");
        run.reportPath = run.reportFile;
        run.dir = basename(dir);
      })
      .catch((e: Error) => {
        run.error = e.message.split("\n")[0];
      })
      .finally(() => {
        run.status = "done";
        this.push(true);
        for (const f of this.idle) f();
      });
    this.push(true);
  }

  /**
   * Stops a running run (the report is still written). False when nothing is running. `quit`: a second
   * Ctrl+C quits now. A second Stop from the page (another tab, a double click) only stops.
   */
  stop(quit = false): boolean {
    if (this.run?.status !== "running") return false;
    if (this.run.stopping) {
      if (quit) process.exit(130);
      return true;
    }
    this.run.stopping = true;
    this.run.abort.abort();
    this.push();
    return true;
  }

  /** Called when a run finishes (the restart after a server-code edit waits for this). */
  onIdle(f: () => void) {
    this.idle.add(f);
  }

  /** Hears the run each time it changes. Returns the way to stop hearing it. */
  watch(f: (view: RunView | undefined) => void): () => void {
    this.watchers.add(f);
    return () => this.watchers.delete(f);
  }

  /** The last run, carried across a restart so the page keeps showing its results. An interrupted one is found again on disk. */
  keep(file: string) {
    const v = this.view();
    if (v && v.status !== "interrupted") writeFileSync(file, JSON.stringify(v));
  }

  /** Takes back a run kept by `keep`, and removes the file. */
  restore(file: string) {
    try {
      const v = JSON.parse(readFileSync(file, "utf8")) as RunView;
      // Runs kept before RunView had `dir` still name their folder in the report's path.
      const dir = v.dir ?? (v.reportPath ? basename(dirname(v.reportPath)) : undefined);
      this.run = { ...v, dir, abort: new AbortController(), reportFile: v.reportPath, kept: { credits: v.credits, dollars: v.dollars } };
      this.nextId = (Number(v.id) || 0) + 1;
    } catch {}
    rmSync(file, { force: true });
  }

  private push(now = false) {
    const flush = () => {
      this.timer = undefined;
      const v = this.view();
      for (const f of this.watchers) f(v);
    };
    if (now) {
      if (this.timer) clearTimeout(this.timer);
      return flush();
    }
    this.timer ??= setTimeout(flush, 200);
  }
}
