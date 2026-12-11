// A run that outlives its process: a crash mid-run leaves it interrupted with its finished checks kept, Resume
// checks only the rest, and a second Resume, or a crash during one, changes nothing it shouldn't. The crash is a
// real SIGKILL of a child process (crash-child.ts) running the run on a fake web and a scripted model.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { appendFileSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Session } from "../src/session.ts";
import { LiveRun } from "../src/live-run.ts";
import { readRun } from "../src/run-record.ts";
import { listRuns, pastRun } from "../src/past-runs.ts";
import type { RunView } from "../src/api.ts";
import { JOBS, model, o, web } from "./resume-world.ts";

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
