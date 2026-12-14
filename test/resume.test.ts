// A run that outlives its process: a crash mid-run leaves it interrupted with its finished checks kept, Resume
// checks only the rest, and a second Resume, or a crash during one, changes nothing it shouldn't. The crash is a
// real SIGKILL of a child process (crash-child.ts) running the run on a fake web and a scripted model.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Session } from "../src/session.ts";
import { LiveRun } from "../src/live-run.ts";
import { lastTally, readRun, startRecord } from "../src/run-record.ts";
import { listRuns, pastRun } from "../src/past-runs.ts";
import type { RunView } from "../src/api.ts";
import { BOARD, JOBS, model, o, web } from "./resume-world.ts";
import { parseOptions } from "../src/options.ts";

const here = process.cwd();
let cwd: string;
const root = () => join(cwd, "runs");
const only = () => readdirSync(root())[0]!;

beforeAll(() => {
  cwd = mkdtempSync(join(tmpdir(), "resume-"));
  process.chdir(cwd);
});
afterAll(() => process.chdir(here));

/** Runs crash-child.ts until it reaches the check of `hang`, then kills it as a crash would. */
async function crashAt(hang: string, resume?: string) {
  const child = Bun.spawn([process.execPath, join(import.meta.dir, "crash-child.ts"), cwd, hang, ...(resume ? [resume] : [])], { stdout: "pipe", stderr: "inherit" });
  let out = "";
  const reader = child.stdout.getReader();
  while (!out.includes("hanging")) {
    const { value, done } = await reader.read();
    if (done) throw new Error(`the child ended before it hung: ${out}`);
    out += new TextDecoder().decode(value);
  }
  child.kill("SIGKILL");
  await child.exited;
}

const lines = (dir: string, file: string) => readFileSync(join(root(), dir, file), "utf8").split("\n").filter(Boolean);
const jobsIn = (dir: string, kind: string) => lines(dir, "trace.jsonl").map((l) => JSON.parse(l)).filter((e) => e.kind === kind).map((e) => e.job);

/** A LiveRun whose sessions use the fake web, and the model each one was given. */
function live(hang?: string) {
  const models: ReturnType<typeof model>[] = [];
  const run = new LiveRun(o, (opts) => {
    const m = model(hang);
    models.push(m);
    return new Session(opts, { model: m.model, web });
  }, root());
  return { run, models };
}

const finished = (run: LiveRun) =>
  new Promise<RunView>((done) => {
    run.onIdle(() => done(run.view()!));
  });

describe("a run that crashes and resumes", () => {
  test("killed mid-run, it is interrupted on disk with its two finished checks, and those jobs are seen", async () => {
    await crashAt(JOBS[2]);
    const dir = only();
    const disk = readRun(join(root(), dir));
    expect(disk?.status).toBe("interrupted");
    if (disk?.status !== "interrupted") return;
    expect(disk.record.drawn?.picks.map((p) => p.job.url)).toEqual(JOBS);
    expect(disk.checks.map((c) => [c.result.job.url, c.result.bucket])).toEqual([[JOBS[0], "maybe"], [JOBS[1], "maybe"]]);
    expect(Object.keys(JSON.parse(readFileSync(join(cwd, "data/seen.json"), "utf8")))).toHaveLength(2);
  });

  test("after a restart the page shows it interrupted where it stopped, and Past runs lists it", () => {
    const { run } = live();
    run.findInterrupted();
    const v = run.view()!;
    expect(v).toMatchObject({ status: "interrupted", dir: only(), boards: ["Acme board"], roles: ["frontend engineer"], credits: 3 });
    expect(v.progress.jobs.map((j) => j.status)).toEqual(["done", "done", "waiting", "waiting"]);
    expect(run.running()).toBe(false);
    expect(listRuns(root())).toMatchObject([{ dir: only(), status: "interrupted", apply: 0, maybe: 2, credits: 3 }]);
    expect(pastRun(root(), only())).toMatchObject({ status: "interrupted", past: true });
  });

  test("a crash during a resume loses nothing: the next resume starts after the job that resume finished", async () => {
    await crashAt(JOBS[3], join(root(), only()));
    const disk = readRun(join(root(), only()));
    expect(disk?.status).toBe("interrupted");
    if (disk?.status !== "interrupted") return;
    expect(disk.checks.map((c) => c.result.job.url)).toEqual(JOBS.slice(0, 3));
  });

  test("Resume checks only the job never finished; a second Resume starts nothing", async () => {
    const { run, models } = live();
    const end = finished(run);
    expect(run.resume(only())).toBe(true);
    expect(run.resume(only())).toBe(false);
    expect(run.view()).toMatchObject({ status: "running", dir: only() });
    const v = await end;
    expect(models).toHaveLength(1);
    expect(models[0]!.checked).toEqual([JOBS[3]]);
    expect(v).toMatchObject({ status: "done", summary: { apply: 0, maybe: 4, skip: 0 } });
    expect(v.error).toBeUndefined();
    expect(run.resume(only())).toBe(false);

    // Each job finished once across the three processes: one line each, one job_done each.
    expect(lines(only(), "checks.jsonl").map((l) => JSON.parse(l).result.job.url)).toEqual(JOBS);
    expect(jobsIn(only(), "job_done")).toEqual(JOBS);
    const report = JSON.parse(readFileSync(join(root(), only(), "run.json"), "utf8"));
    expect(report.results).toHaveLength(4);
    // The board page and four postings, one credit each, over the three processes.
    expect(report.creditsSpent).toBe(5);
    expect(report.violations).toEqual([]);
    expect(readRun(join(root(), only()))?.status).toBe("finished");
    expect(listRuns(root())).toMatchObject([{ status: "done", maybe: 4 }]);
  });

  test("a line a crash cut short is dropped, and the job checked again on its own line", async () => {
    // A folder of its own: the jobs above are seen now, and wouldn't be shortlisted again.
    cwd = mkdtempSync(join(tmpdir(), "resume-"));
    process.chdir(cwd);
    await crashAt(JOBS[2]);
    const dir = only();
    appendFileSync(join(root(), dir, "checks.jsonl"), `{"result":{"job":{"url":"${JOBS[2]}"`);
    const disk = readRun(join(root(), dir));
    if (disk?.status !== "interrupted") throw new Error("not interrupted");
    expect(disk.checks).toHaveLength(2);
    const { run, models } = live();
    const end = finished(run);
    expect(run.resume(dir)).toBe(true);
    await end;
    expect(models[0]!.checked).toEqual([JOBS[2], JOBS[3]]);
    const back = readRun(join(root(), dir));
    expect(back?.status).toBe("finished");
    expect(lines(dir, "checks.jsonl").flatMap((l) => {
      try {
        return [JSON.parse(l).result.job.url];
      } catch {
        return [];
      }
    })).toEqual(JOBS);
  });
});

describe("who owns a run, and what Resume keeps", () => {
  const record = (dir: string) => JSON.parse(readFileSync(join(root(), dir, "record.json"), "utf8"));
  const setPid = (dir: string, pid: number) => writeFileSync(join(root(), dir, "record.json"), JSON.stringify({ ...record(dir), pid }));

  test("a crashed run whose pid another process now holds is interrupted, and Resume takes it", async () => {
    cwd = mkdtempSync(join(tmpdir(), "resume-"));
    process.chdir(cwd);
    await crashAt(JOBS[2]);
    const dir = only();
    // After a reboot the old pid can be a root process (kill says EPERM), any other process (even one started in
    // the same second as the run), or the new server.
    const other = Bun.spawn(["sleep", "30"]);
    for (const pid of [1, process.ppid, other.pid, process.pid]) {
      setPid(dir, pid);
      expect([pid, readRun(join(root(), dir))?.status]).toEqual([pid, "interrupted"]);
    }
    other.kill();
    const { run } = live();
    const end = finished(run);
    expect(run.resume(dir)).toBe(true);
    expect((await end).status).toBe("done");
  });

  test("a run going in this process reads running", () => {
    const dir = join(cwd, "runs", "going");
    mkdirSync(dir, { recursive: true });
    startRecord(dir, { startedAt: new Date().toISOString(), boards: [], where: { workplaces: [], regions: [] }, fresh: false, model: o.model, creditCap: 5, cacheOnly: false });
    expect(readRun(dir)?.status).toBe("running");
  });

  test("Resume keeps the run's model, and refuses a server whose cache mode differs from the run's", async () => {
    cwd = mkdtempSync(join(tmpdir(), "resume-"));
    process.chdir(cwd);
    await crashAt(JOBS[2]);
    const dir = only();
    expect(record(dir)).toMatchObject({ model: o.model, cacheOnly: false });

    const replay = new LiveRun({ ...o, cacheOnly: true }, () => {
      throw new Error("no session for a refused resume");
    }, root());
    expect(replay.whyNot(dir)).toBe("This run read live pages. Resume it from job-screener web without --cache-only.");
    expect(replay.resume(dir)).toBe(false);

    const given: string[] = [];
    const other = new LiveRun({ ...o, model: "deepseek/deepseek-v4.1-flash" }, (opts) => {
      given.push(opts.model);
      return new Session(opts, { model: model().model, web });
    }, root());
    const end = finished(other);
    expect(other.resume(dir)).toBe(true);
    const v = await end;
    expect(given).toEqual([o.model]);
    expect(v.model).toBe(o.model);
    expect(JSON.parse(readFileSync(join(root(), dir, "run.json"), "utf8")).model).toBe(o.model);
  });

  test("a terminal run with --role resumes looking for that role, not the server's profile roles", async () => {
    cwd = mkdtempSync(join(tmpdir(), "resume-"));
    process.chdir(cwd);
    const typed = parseOptions(["--max-jobs", "4", "--concurrency", "1", "--role", "AI engineer"]);
    if (!typed.ok) throw new Error("options");
    // As cli.ts starts a run: the options carry the role, the call gives no search.
    const hung = model(JOBS[1]);
    void new Session(typed.opts, { model: hung.model, web }).run([BOARD], () => {});
    while (!hung.checked.includes(JOBS[1])) await Bun.sleep(5);
    const dir = only();
    // The terminal was closed: its process is gone.
    writeFileSync(join(root(), dir, "record.json"), JSON.stringify({ ...record(dir), pid: 2 ** 22, started: undefined, id: undefined }));
    expect(listRuns(root())[0]).toMatchObject({ status: "interrupted", roles: ["AI engineer"] });

    const { report } = await new Session(o, { model: model().model, web }).resume(join(root(), dir), () => {});
    expect(report.roles).toEqual(["AI engineer"]);
    expect(readFileSync(join(root(), dir, "report.md"), "utf8")).toContain("**Roles looked for:** AI engineer");
  });

  test("credits spent by checks still going at a crash count when the run resumes", async () => {
    cwd = mkdtempSync(join(tmpdir(), "resume-"));
    process.chdir(cwd);
    const child = Bun.spawn([process.execPath, join(import.meta.dir, "crash-spend-child.ts"), cwd], { stdout: "pipe", stderr: "inherit" });
    let out = "";
    const reader = child.stdout.getReader();
    while (!/hanging \d+/.test(out)) {
      const { value, done } = await reader.read();
      if (done) throw new Error(`the child ended before it hung: ${out}`);
      out += new TextDecoder().decode(value);
    }
    child.kill("SIGKILL");
    await child.exited;
    const spent = Number(/hanging (\d+)/.exec(out)![1]);
    // The board page, then each of the four postings.
    expect(spent).toBe(5);
    const disk = readRun(join(root(), only()));
    if (disk?.status !== "interrupted") throw new Error("not interrupted");
    expect(disk.checks).toHaveLength(1);
    expect(lastTally(disk)?.credits).toBe(spent);
  });
});

describe("job-screener resume: which run it picks up", () => {
  const { resumable } = require("../src/past-runs.ts") as typeof import("../src/past-runs.ts");
  const ask = { boards: [], where: { workplaces: [], regions: [] }, fresh: false, model: o.model, creditCap: 5, cacheOnly: false };
  const make = (root: string, dir: string, state: "interrupted" | "finished") => {
    const at = join(root, dir);
    mkdirSync(at, { recursive: true });
    startRecord(at, { startedAt: "2026-12-12T10:00:00Z", ...ask });
    const rec = JSON.parse(readFileSync(join(at, "record.json"), "utf8"));
    writeFileSync(join(at, "record.json"), JSON.stringify({ ...rec, pid: 2 ** 22, started: undefined, id: undefined }));
    if (state === "finished") writeFileSync(join(at, "run.json"), "{}");
  };

  test("no folder named: the newest run, when it was interrupted; a run named by folder or path, when it is", () => {
    const root = mkdtempSync(join(tmpdir(), "resume-pick-"));
    expect(resumable(root)).toEqual({ error: "No run to resume: there are no runs yet." });
    make(root, "2026-12-12T10-00-00-000Z", "interrupted");
    expect(resumable(root)).toMatchObject({ dir: join(root, "2026-12-12T10-00-00-000Z") });
    make(root, "2026-12-12T11-00-00-000Z", "finished");
    expect(resumable(root)).toEqual({ error: "The last run (2026-12-12T11-00-00-000Z) finished, so there's nothing to resume. To pick up an older one: job-screener resume <its folder>" });
    expect(resumable(root, "runs/2026-12-12T10-00-00-000Z/")).toMatchObject({ dir: join(root, "2026-12-12T10-00-00-000Z") });
    expect(resumable(root, "2026-12-12T11-00-00-000Z")).toEqual({ error: "That run (2026-12-12T11-00-00-000Z) finished, so there's nothing to resume." });
    expect(resumable(root, "yesterday")).toEqual({ error: `"yesterday" isn't a run. Name one by its folder in runs/, like 2026-12-12T11-00-00-000Z` });
  });
});
