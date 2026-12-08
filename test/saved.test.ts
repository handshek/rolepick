// Saved jobs live in the browser's localStorage (web/lib/saved.ts): the one copy of what a person kept.
// A stand-in localStorage here; the module reads it when first asked.

import { beforeAll, describe, expect, test } from "bun:test";
import type { SummaryRow } from "../src/summary.ts";

const store = new Map<string, string>();
let full = false;
const KEY = "job-screener.saved-jobs";
beforeAll(() => {
  Object.assign(globalThis, {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (full) throw new Error("QuotaExceededError");
        store.set(k, v);
      },
    },
  });
});

const row = (url: string, role = "Frontend Engineer"): SummaryRow => ({ bucket: "apply", n: "1", company: "Acme", role, board: "moaijobs", boards: [], pay: "", url, step: "Apply", reasons: [], checks: [], about: "" });
const stored = () => JSON.parse(store.get(KEY) ?? "[]") as { url: string; job: SummaryRow }[];

describe("saved jobs", () => {
  test("a store left broken or edited by hand reads as what's still usable, never a crash", async () => {
    store.set(KEY, JSON.stringify([{ url: "https://a.example.com/1", job: row("https://a.example.com/1") }, { url: 5 }, null, { url: "https://b.example.com", job: {} }]));
    const { savedJobs } = await import("../web/lib/saved.ts");
    expect(savedJobs().map((j) => j.url)).toEqual(["https://a.example.com/1"]);
    expect(savedJobs()).toBe(savedJobs()); // the same array until something changes (useSyncExternalStore)
  });

  test("saving puts the job on top, once per link; saving it again replaces the old copy", async () => {
    const { savedJobs, saveJob, isSaved } = await import("../web/lib/saved.ts");
    saveJob({ ...row("https://c.example.com/2"), id: "row-2" }, { at: "2026-12-04T10:21:44.883Z", roles: ["Frontend engineer"], boards: ["moaijobs"], dir: "2026-12-04T10-21-44-883Z" });
    saveJob(row("https://a.example.com/1", "Frontend Engineer II"));
    expect(savedJobs().map((j) => [j.url, j.job.role])).toEqual([["https://a.example.com/1", "Frontend Engineer II"], ["https://c.example.com/2", "Frontend Engineer"]]);
    expect(stored().map((j) => j.url)).toEqual(savedJobs().map((j) => j.url));
    expect("id" in stored()[1]!.job).toBe(false); // the table's row id isn't part of the job
    expect(isSaved(savedJobs(), "https://c.example.com/2")).toBe(true);
  });

  test("the jobs the server kept come over once, below the ones saved here, without doubles", async () => {
    const { savedJobs, needsImport, importOld } = await import("../web/lib/saved.ts");
    expect(needsImport()).toBe(true);
    importOld([
      { savedAt: "2026-12-04T14:00:00.000Z", run: "2026-12-04T10-21-44-883Z", runAt: "2026-12-04T10:21:44.883Z", row: row("https://a.example.com/1", "old copy") },
      { savedAt: "2026-12-04T14:01:00.000Z", row: row("https://d.example.com/3") },
      { savedAt: "2026-12-04T14:02:00.000Z" },
    ]);
    expect(needsImport()).toBe(false);
    expect(savedJobs().map((j) => [j.url, j.job.role])).toEqual([
      ["https://a.example.com/1", "Frontend Engineer II"],
      ["https://c.example.com/2", "Frontend Engineer"],
      ["https://d.example.com/3", "Frontend Engineer"],
    ]);
  });

  test("unsaving removes only that link", async () => {
    const { savedJobs, unsaveJob } = await import("../web/lib/saved.ts");
    unsaveJob("https://c.example.com/2");
    expect(savedJobs().map((j) => j.url)).toEqual(["https://a.example.com/1", "https://d.example.com/3"]);
  });

  test("a full localStorage doesn't break saving in this tab", async () => {
    const { savedJobs, saveJob } = await import("../web/lib/saved.ts");
    full = true;
    try {
      expect(() => saveJob(row("https://e.example.com/4"))).not.toThrow();
      expect(savedJobs()[0]!.url).toBe("https://e.example.com/4");
    } finally {
      full = false;
    }
  });
});
