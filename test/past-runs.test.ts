// Past runs read back from runs/ (src/past-runs.ts): the list behind the clock menu and the Runs page, and one
// run's results opened again.

import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RunReport } from "../src/run.ts";
import type { JobResult } from "../src/types.ts";
import { isRunDir, listRuns, pastRun } from "../src/past-runs.ts";
import { loadSaved } from "../src/boards.ts";
import { phrases, regionsLabel } from "../src/search.ts";

const DIR = "2026-12-04T10-21-44-883Z";
const job = (bucket: JobResult["bucket"], title: string) =>
  ({ job: { title, company: "Acme", url: `https://acme.example.com/${title}`, from: "page" }, fit: "strong", bucket, reasons: [], claims: [], summary: "", pagesRead: [], stats: { toolCalls: 0, modelCalls: 0, credits: 0, ms: 0, finished: true, challenged: false } }) as unknown as RunReport["results"][number];

/** A runs/ folder holding one finished run, as writeOutputs leaves it. */
function runs(results = [job("apply", "Frontend"), job("maybe", "Designer")]) {
  const root = mkdtempSync(join(tmpdir(), "js-past-"));
  mkdirSync(join(root, DIR));
  const report: RunReport = {
    board: "A", boards: [{ name: "A · x", url: "https://a.example.com/x", jobs: 2 }] as RunReport["boards"], startedAt: "2026-12-04T10:21:44.884Z", model: "m", strategy: [], jobsOnBoard: 2, seenBefore: [], skippedNote: "",
    results, creditsSpent: 29, creditCap: 71, usage: { calls: 1, input: 0, output: 0, dollars: 0.52 }, ms: 1000, violations: [], roles: ["Frontend engineer"], levels: ["mid"], workplaces: ["remote"], regions: ["india"],
  };
  writeFileSync(join(root, DIR, "run.json"), JSON.stringify(report));
  writeFileSync(join(root, DIR, "report.md"), "# report");
  return root;
}

describe("one past run", () => {
  test("a run on disk comes back as the results page shows it, with its search", () => {
    const root = runs();
    const v = pastRun(root, DIR)!;
    expect(v).toMatchObject({ status: "done", past: true, dir: DIR, roles: ["Frontend engineer"], levels: ["mid"], workplaces: ["remote"], regions: ["india"], model: "m", boards: ["A · x"], credits: 29, creditCap: 71, dollars: 0.52 });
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

describe("the list and the run agree", () => {
  test("a Skip the board listed twice counts once in the list, as on the run's results page", () => {
    const twice = { ...job("skip", "Backend"), job: { ...job("skip", "Backend").job, url: "https://acme.example.com/Backend?ref=2" } } as RunReport["results"][number];
    const root = runs([job("apply", "Frontend"), job("skip", "Backend"), twice]);
    const s = pastRun(root, DIR)!.summary!;
    const [e] = listRuns(root);
    expect([e!.apply, e!.maybe, e!.skip]).toEqual([s.apply, s.maybe, s.skip]);
    expect(e!.skip).toBe(1);
  });
});

describe("the list of runs", () => {
  const run = (root: string, dir: string, d: Record<string, unknown> | string) => {
    mkdirSync(join(root, dir), { recursive: true });
    writeFileSync(join(root, dir, "run.json"), typeof d === "string" ? d : JSON.stringify(d));
  };
  const boards = [{ name: "A · x", url: "https://a.example.com/x" }];

  test("a run that ended on an error is marked failed, so the list doesn't call it empty", () => {
    const root = mkdtempSync(join(tmpdir(), "runs-"));
    run(root, "2026-12-02T01", { startedAt: "2026-12-02T01:00:00Z", roles: ["AI engineer"], boards, results: [], error: "Your credit balance is too low" });
    run(root, "2026-12-02T02", { startedAt: "2026-12-02T02:00:00Z", roles: ["AI engineer"], boards, results: [] });
    const r = listRuns(root);
    expect(r.map((x) => [x.dir, x.failed])).toEqual([["2026-12-02T02", false], ["2026-12-02T01", true]]);
  });

  test("every run, newest first, the same search twice included; stopped runs marked; broken ones left out", () => {
    const root = mkdtempSync(join(tmpdir(), "runs-"));
    run(root, "2026-12-01T01", { startedAt: "2026-12-01T01:00:00Z", roles: ["AI engineer"], boards, results: [{ bucket: "apply" }, { bucket: "maybe" }, { bucket: "skip" }], creditsSpent: 7, usage: { dollars: 0.1 } });
    run(root, "2026-12-01T02", { startedAt: "2026-12-01T02:00:00Z", roles: ["AI engineer"], boards, results: [] });
    run(root, "2026-12-01T03", { startedAt: "2026-12-01T03:00:00Z", roles: ["Designer"], levels: ["senior"], workplaces: ["remote"], regions: ["europe"], boards, results: [], stopped: true });
    run(root, "2026-12-01T04", { startedAt: "2026-12-01T04:00:00Z", boards, results: [] });
    run(root, "2026-12-01T05", "{ not json");
    run(root, "2026-12-01T06", { roles: ["No start"], results: [] });
    run(root, "notes", { startedAt: "2026-12-01T07:00:00Z", roles: ["Not a run folder"], results: [] });

    const r = listRuns(root);
    expect(r.map((x) => x.dir)).toEqual(["2026-12-01T04", "2026-12-01T03", "2026-12-01T02", "2026-12-01T01"]);
    expect(r[0]!.roles).toEqual([]);
    expect(r[1]).toMatchObject({ roles: ["Designer"], levels: ["senior"], workplaces: ["remote"], regions: ["europe"], stopped: true });
    expect(r[3]).toMatchObject({ apply: 1, maybe: 1, skip: 1, stopped: false, credits: 7, dollars: 0.1 });
  });

  test("runs saved before Workplace and Region: one level becomes levels, the place is remote from India", () => {
    const root = mkdtempSync(join(tmpdir(), "runs-"));
    run(root, "2026-11-30T01", { startedAt: "2026-11-30T01:00:00Z", roles: ["Designer"], level: "senior", boards, results: [] });
    run(root, "2026-11-30T02", { startedAt: "2026-11-30T02:00:00Z", roles: ["AI engineer"], boards, results: [] });
    run(root, "2026-11-30T03", { startedAt: "2026-11-30T03:00:00Z", roles: ["PM"], level: "profile", boards, results: [] });
    const [pm, ai, designer] = listRuns(root);
    expect(designer).toMatchObject({ levels: ["senior"], workplaces: ["remote"], regions: ["india"] });
    expect(ai).toMatchObject({ levels: [], workplaces: ["remote"], regions: ["india"] });
    expect(pm).toMatchObject({ levels: [], workplaces: ["remote"], regions: ["india"] });
    expect("level" in designer!).toBe(false);
  });

  test("a first visit has none", () => {
    expect(listRuns(join(tmpdir(), "no-such-runs-dir"))).toEqual([]);
  });
});

describe("searches and runs saved before countries", () => {
  const run = (root: string, dir: string, d: Record<string, unknown>) => {
    mkdirSync(join(root, dir), { recursive: true });
    writeFileSync(join(root, dir, "run.json"), JSON.stringify(d));
  };
  const boards = [{ name: "A · x", url: "https://a.example.com/x" }];

  test("the old region ids load and read as before: us is the United States, india India, europe and latam whole areas", () => {
    const root = mkdtempSync(join(tmpdir(), "runs-"));
    run(root, "2026-12-02T01", { startedAt: "2026-12-02T01:00:00Z", roles: ["Designer"], workplaces: ["remote"], regions: ["us"], boards, results: [] });
    run(root, "2026-12-02T02", { startedAt: "2026-12-02T02:00:00Z", roles: ["Designer"], workplaces: ["remote", "hybrid"], regions: ["europe", "latam", "india", "anywhere"], boards, results: [] });
    const [many, us] = listRuns(root);
    expect(us!.regions).toEqual(["us"]);
    expect(regionsLabel(us!.regions)).toBe("United States");
    expect(phrases(us!).skip).toBe("Not remote from the US");
    expect(many!.regions).toEqual(["anywhere", "latam", "europe", "india"]);
    expect(regionsLabel(many!.regions)).toBe("4 places");
    expect(regionsLabel(["europe"])).toBe("All of Europe");
    expect(regionsLabel(["india"])).toBe("India");
    expect(regionsLabel(["anywhere"])).toBe("Anywhere");
    expect(regionsLabel(["de", "fr", "gb"])).toBe("3 countries");
    expect(regionsLabel([])).toBe("Any country");
    expect(phrases({ workplaces: ["remote"], regions: ["europe"] }).ask).toBe("Ask if they hire in Europe");

    const file = join(root, "boards.json");
    writeFileSync(file, JSON.stringify({ search: { roles: ["AI engineer"], levels: [], workplaces: ["remote"], regions: ["latam", "us", "europe", "india", "anywhere"] } }));
    expect(loadSaved(file).search.regions).toEqual(["anywhere", "us", "latam", "europe", "india"]);
  });
});
