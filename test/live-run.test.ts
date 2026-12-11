// The run the web page watches (live-run.ts): start, progress, finish, stop, and the restart that
// keeps it. A stand-in Session plays the pipeline's events; nothing reads a board or calls a model.

import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LiveRun, type RunSession } from "../src/live-run.ts";
import { parseOptions, REPO } from "../src/options.ts";
import type { RunReport } from "../src/run.ts";
import type { RunView } from "../src/api.ts";
import type { Search } from "../src/search.ts";

const parsed = parseOptions(["--cache-only", "--max-jobs", "20"]);
if (!parsed.ok) throw new Error("options");
const o = parsed.opts;

const report: RunReport = {
  board: "A", startedAt: "", model: "m", strategy: [], jobsOnBoard: 1, seenBefore: [], skippedNote: "", creditsSpent: 2, creditCap: 61,
  usage: { calls: 0, input: 0, output: 0, dollars: 0.02 }, ms: 1000, violations: [],
  results: [{ job: { title: "Frontend Engineer", company: "Acme", url: "https://acme.example.com/1", from: "page" }, fit: "strong", bucket: "apply", reasons: [], claims: [], summary: "", pages: [], stats: { toolCalls: 0, modelCalls: 0, credits: 0, ms: 0, finished: true, challenged: false } }] as never,
};
const search: Search = { roles: ["Frontend engineer"], levels: ["mid"], workplaces: ["remote"], regions: ["india"] };
const boards = [{ name: "A", url: "https://a.example.com/jobs" }];

/** A Session that plays `events`, then finishes when `finish` is called (or fails with `fail`). */
function standIn() {
  const made: { maxCredits: number; signal?: AbortSignal; opts?: Record<string, unknown> }[] = [];
  let finish = () => {};
  let fail = (_e: Error) => {};
  const newSession = (opts: typeof o): RunSession => {
    const s = {
      budget: { max: opts.maxCredits, spent: 0 },
      usage: { dollars: 0 },
      run: ((_refs, listen, runOpts = {}) => {
        made.push({ maxCredits: opts.maxCredits, signal: runOpts.signal, opts: runOpts });
        return new Promise((done, failed) => {
          queueMicrotask(() => {
            listen({ kind: "stage", stage: "board", boards: ["A"] });
            listen({ kind: "board", board: "A", jobs: 1 });
            s.budget.spent = 2;
            s.usage.dollars = 0.02;
          });
          finish = () => done({ report, dir: "runs/2026-12-08T10-00-00-000Z" });
          fail = failed;
        });
      }) as RunSession["run"],
      resume: (() => new Promise(() => {})) as RunSession["resume"],
    };
    return s;
  };
  return { newSession, made, finish: () => finish(), fail: (e: Error) => fail(e) };
}

const settle = () => Bun.sleep(5);

describe("the run the page watches", () => {
  test("it starts on its own Session with the run's credit cap, and the page skips earlier jobs", () => {
    const s = standIn();
    const live = new LiveRun(o, s.newSession);
    expect(live.view()).toBeUndefined();
    live.start(boards, search);
    // 20 jobs on 1 board: the cap grows to 1 + 20 × 3 = 61, past the default 50.
    expect(s.made[0]!.maxCredits).toBe(61);
    expect(s.made[0]!.opts).toMatchObject({ roles: ["Frontend engineer"], levels: ["mid"], fresh: false, where: search });
    expect(live.running()).toBe(true);
    expect(live.view()).toMatchObject({ id: 1, status: "running", boards: ["A"], roles: ["Frontend engineer"], regions: ["india"], creditCap: 61, credits: 0 });
  });

  test("progress fills in from events; when it finishes the summary and report are there and idle callbacks run", async () => {
    const s = standIn();
    const live = new LiveRun(o, s.newSession);
    const heard: (RunView | undefined)[] = [];
    live.watch((v) => heard.push(v));
    let idle = 0;
    live.onIdle(() => idle++);
    live.start(boards, search);
    expect(heard.at(-1)?.status).toBe("running"); // told at once
    await settle();
    expect(live.view()!.progress.boards).toEqual([{ name: "A", status: "done", jobs: 1 }]);
    expect(live.view()!.credits).toBe(2);
    s.finish();
    await settle();
    const v = live.view()!;
    expect(v.status).toBe("done");
    expect(v.summary).toMatchObject({ apply: 1, maybe: 0, skip: 0 });
    expect(v.dir).toBe("2026-12-08T10-00-00-000Z");
    expect(live.reportFile()).toBe(join(REPO, "runs/2026-12-08T10-00-00-000Z/report.md"));
    expect(v.reportPath).toBe(live.reportFile());
    expect(heard.at(-1)?.status).toBe("done"); // told at once, not 200ms later
    expect(idle).toBe(1);
    expect(live.running()).toBe(false);
  });

  test("events while it goes reach watchers together, at most every 200ms", async () => {
    const s = standIn();
    const live = new LiveRun(o, s.newSession);
    let told = 0;
    live.start(boards, search);
    live.watch(() => told++);
    await settle(); // two events played
    expect(told).toBe(0);
    await Bun.sleep(220);
    expect(told).toBe(1);
  });

  test("a run that fails ends done, with the first line of the error", async () => {
    const s = standIn();
    const live = new LiveRun(o, s.newSession);
    live.start(boards, search);
    s.fail(new Error("no Anthropic key\nmore detail"));
    await settle();
    expect(live.view()).toMatchObject({ status: "done", error: "no Anthropic key" });
    expect(live.view()!.summary).toBeUndefined();
  });

  test("stop aborts the run's signal; with nothing running it does nothing", async () => {
    const s = standIn();
    const live = new LiveRun(o, s.newSession);
    expect(live.stop()).toBe(false);
    live.start(boards, search);
    expect(live.stop()).toBe(true);
    expect(s.made[0]!.signal!.aborted).toBe(true);
    expect(live.view()!.stopping).toBe(true);
    s.finish();
    await settle();
    expect(live.stop()).toBe(false);
  });

  test("kept across a restart: the next server shows the same run, its spend, and numbers on from it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "live-run-"));
    const file = join(dir, "kept.json");
    const s = standIn();
    const first = new LiveRun(o, s.newSession);
    first.keep(file);
    expect(existsSync(file)).toBe(false); // nothing to keep yet
    first.start(boards, search);
    await settle();
    s.finish();
    await settle();
    first.keep(file);

    const next = new LiveRun(o, standIn().newSession);
    next.restore(file);
    expect(existsSync(file)).toBe(false);
    expect(next.view()).toEqual(first.view());
    expect(next.reportFile()).toBe(first.reportFile());
    next.start(boards, search);
    expect(next.view()!.id).toBe(2);
  });

  test("a run kept before `dir` existed finds its folder from the report's path; a broken file is ignored", () => {
    const dir = mkdtempSync(join(tmpdir(), "live-run-"));
    const file = join(dir, "kept.json");
    writeFileSync(file, JSON.stringify({ id: 4, status: "done", startedAt: "", boards: [], progress: { step: "finished", boards: [], jobs: [], warnings: [] }, credits: 7, creditCap: 50, dollars: 0.1, reportPath: "/x/runs/2026-11-30T12-11-57-831Z/report.md" }));
    const live = new LiveRun(o, standIn().newSession);
    live.restore(file);
    expect(live.view()).toMatchObject({ id: 4, dir: "2026-11-30T12-11-57-831Z", credits: 7, dollars: 0.1 });
    writeFileSync(file, "{not json");
    const fresh = new LiveRun(o, standIn().newSession);
    fresh.restore(file);
    expect(fresh.view()).toBeUndefined();
    expect(existsSync(file)).toBe(false);
  });
});
