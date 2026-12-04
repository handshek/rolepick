// Past runs opened from the home page, and saved jobs kept past new runs (src/saved-jobs.ts).

import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RunReport } from "../src/run.ts";
import type { JobResult } from "../src/types.ts";
import { isRunDir, loadSavedJobs, pastRun, saveJob, unsaveJob } from "../src/saved-jobs.ts";

const DIR = "2026-12-04T10-21-44-883Z";
const job = (bucket: JobResult["bucket"], title: string) =>
  ({ job: { title, company: "Acme", url: `https://acme.example.com/${title}`, from: "page" }, fit: "strong", bucket, reasons: [], claims: [], summary: "", pagesRead: [], stats: { toolCalls: 0, modelCalls: 0, credits: 0, ms: 0, finished: true, challenged: false } }) as unknown as RunReport["results"][number];

/** A runs/ folder holding one finished run, as writeOutputs leaves it. */
function runs(results = [job("apply", "Frontend"), job("maybe", "Designer")]) {
  const root = mkdtempSync(join(tmpdir(), "js-past-"));
  mkdirSync(join(root, DIR));
  const report: RunReport = {
    board: "A", boards: [{ name: "A · x", url: "https://a.example.com/x", jobs: 2 }] as RunReport["boards"], startedAt: "2026-12-04T10:21:44.884Z", model: "m", strategy: [], jobsOnBoard: 2, seenBefore: [], skippedNote: "",
    results, creditsSpent: 29, creditCap: 71, usage: { calls: 1, input: 0, output: 0, dollars: 0.52 }, ms: 1000, violations: [], roles: ["Frontend engineer"],
  };
  writeFileSync(join(root, DIR, "run.json"), JSON.stringify(report));
  writeFileSync(join(root, DIR, "report.md"), "# report");
  return root;
}

describe("past runs", () => {
  test("a run on disk comes back as the results page shows it", () => {
    const root = runs();
    const v = pastRun(root, DIR)!;
    expect(v).toMatchObject({ status: "done", past: true, dir: DIR, roles: ["Frontend engineer"], boards: ["A · x"], credits: 29, creditCap: 71, dollars: 0.52 });
    expect(v.summary!.rows.map((r) => [r.bucket, r.role])).toEqual([["apply", "Frontend"], ["maybe", "Designer"]]);
    expect(v.reportPath).toBe(join(root, DIR, "report.md"));
  });

  test("only a run folder's name reaches the disk; missing or broken runs are nothing", () => {
    const root = runs();
    expect(isRunDir(DIR)).toBe(true);
    expect(isRunDir(`${DIR}-2`)).toBe(true);
    for (const bad of ["../data", "..", "", "2026-12-04T10/../../x", "data"]) expect(pastRun(root, bad)).toBeUndefined();
    expect(pastRun(root, "2026-12-05T00-00-00-000Z")).toBeUndefined();
    writeFileSync(join(root, DIR, "run.json"), "{ not json");
    expect(pastRun(root, DIR)).toBeUndefined();
  });
});

describe("saved jobs", () => {
  test("save a row from a run, newest first, once per job; drop it again", () => {
    const root = runs();
    const file = join(mkdtempSync(join(tmpdir(), "js-saved-")), "data", "saved-jobs.json");
    expect(loadSavedJobs(file)).toEqual([]);

    saveJob(file, root, DIR, "https://acme.example.com/Designer", new Date("2026-12-04T11:00:00Z"));
    const jobs = saveJob(file, root, DIR, "https://acme.example.com/Frontend", new Date("2026-12-04T12:00:00Z"));
    expect(Array.isArray(jobs) && jobs.map((j) => j.row.role)).toEqual(["Frontend", "Designer"]);
    expect(loadSavedJobs(file)[0]).toMatchObject({ run: DIR, runAt: "2026-12-04T10:21:44.884Z", savedAt: "2026-12-04T12:00:00.000Z", row: { bucket: "apply", company: "Acme" } });

    // Saving it again moves it to the top instead of keeping two.
    saveJob(file, root, DIR, "https://acme.example.com/Designer");
    expect(loadSavedJobs(file).map((j) => j.row.role)).toEqual(["Designer", "Frontend"]);

    expect(unsaveJob(file, "https://acme.example.com/Designer").map((j) => j.row.role)).toEqual(["Frontend"]);
    expect(loadSavedJobs(file).map((j) => j.row.role)).toEqual(["Frontend"]);
  });

  test("only real results are saved: an unknown run or link is refused, the file untouched", () => {
    const root = runs();
    const file = join(mkdtempSync(join(tmpdir(), "js-saved-")), "saved-jobs.json");
    expect(saveJob(file, root, "../x", "https://acme.example.com/Frontend")).toBe("That run's results aren't on disk.");
    expect(saveJob(file, root, DIR, "https://evil.example.com/")).toBe("That job isn't in that run.");
    expect(loadSavedJobs(file)).toEqual([]);
    writeFileSync(file, "{ broken");
    expect(loadSavedJobs(file)).toEqual([]);
  });
});
