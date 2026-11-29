// Small things the 2026-11-27 live round found (13 boards at once).

import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RunReport } from "../src/run.ts";
import { screenBoard } from "../src/run.ts";
import { terminal } from "../src/report.ts";
import { cleanUrl, ground } from "../src/verify.ts";
import { Seen } from "../src/seen.ts";
import { Budget } from "../src/web.ts";
import { FakeWeb, json, scriptedModel } from "./fakes.ts";

const profile = { about: "", roles: ["frontend engineer"], levels: ["mid-level"], notLevels: ["senior"], location: "Remote from India", pay: "show it" };
const base: RunReport = {
  board: "https://b.example.com/jobs", startedAt: "", model: "m", strategy: [], jobsOnBoard: 0, seenBefore: [], skippedNote: "",
  results: [], creditsSpent: 1, creditCap: 50, usage: { calls: 0, input: 0, output: 0, dollars: 0 }, ms: 1000, violations: [],
};

describe("the summary", () => {
  test("the summary is a table: quotes stay in the report, so a label like 'Hires remotely in' never shows (live: Wellfound)", () => {
    const c = (quote: string, kind: "tag" | "explicit") => ({ check: "remote_abroad" as const, status: "meets" as const, quote, kind, url: "u", note: "", grounding: "grounded" as const, modelStatus: "meets" as const });
    const r = { job: { title: "FE", company: "C", url: "https://c.example.com/1", from: "page" as const }, fit: "strong" as const, bucket: "apply" as const, reasons: [], claims: [c("Hires remotely in", "tag"), c("Hires remotely in Everywhere", "tag")], summary: "", pages: [], stats: { toolCalls: 0, modelCalls: 0, credits: 0, ms: 0, finished: true, challenged: false } };
    const out = terminal({ ...base, jobsOnBoard: 1, results: [r] });
    expect(out).toMatch(/│ 1 │ APPLY\s*│ C\s*│ FE\s*│ Apply ↗\s*│/);
    expect(out).not.toContain("Hires remotely in");
  });

  test("a run that failed doesn't also say the rule checks passed (live: Remotive 404)", () => {
    const out = terminal({ ...base, error: "could not read https://b.example.com/jobs: The page returned HTTP 404." });
    expect(out).toContain("✖ could not read");
    expect(out).not.toContain("rule checks passed");
  });

  test("a page with no jobs says so in the summary, not only in the log above it (live: Naukri, example.com)", () => {
    const out = terminal(base);
    expect(out).toContain("No jobs were found on this page");
  });

  test("a link that opened a different page says so (live: a dead We Work Remotely category opened its home page)", () => {
    const out = terminal({ ...base, jobsOnBoard: 3, movedTo: "https://weworkremotely.com/" });
    expect(out).toContain("opened https://weworkremotely.com/ instead");
  });

  test("a job is one row, however many quotes back it (live: Indeed)", () => {
    const claim = { check: "remote_abroad" as const, status: "meets" as const, quote: "Work from anywhere in the world.", url: "u", note: "", grounding: "grounded" as const, modelStatus: "meets" as const };
    const r = { job: { title: "FE", company: "C", url: "https://c.example.com/1", from: "page" as const }, fit: "strong" as const, bucket: "apply" as const, reasons: [], claims: [claim, { ...claim, url: "u2" }], summary: "", pages: [], stats: { toolCalls: 0, modelCalls: 0, credits: 0, ms: 0, finished: true, challenged: false } };
    const out = terminal({ ...base, jobsOnBoard: 1, results: [r] });
    expect(out.split("APPLY").length - 1).toBe(1);
    expect(out).toContain("https://c.example.com/1");
  });
});

test("Indeed's tracking links become the plain posting link (live: a 300-character /rc/clk link)", () => {
  expect(cleanUrl("https://www.indeed.com/rc/clk?jk=5d6a9950e37a38e3&bb=nQ-1u9XN3seUYr7&xkcb=SoBe&fccid=abc&vjs=3")).toBe("https://www.indeed.com/viewjob?jk=5d6a9950e37a38e3");
  expect(cleanUrl("https://in.indeed.com/viewjob?jk=abc123&from=serp")).toBe("https://in.indeed.com/viewjob?jk=abc123");
  expect(cleanUrl("https://www.indeed.com/jobs?q=frontend&l=remote")).toBe("https://www.indeed.com/jobs?q=frontend&l=remote");
});

test("a link that redirects elsewhere is reported by the run", async () => {
  const P = "https://r.example.com/categories/gone";
  const web = new FakeWeb({ [P]: "# Home\n- [Frontend Engineer](https://r.example.com/job/1)" }, {}, new Budget(5));
  const scrape = web.scrape.bind(web);
  web.scrape = async (u, m) => ({ ...(await scrape(u, m)), url: "https://r.example.com/" });
  const { model } = scriptedModel((system) =>
    system.includes("You read job-board pages")
      ? [json({ jobs: [{ title: "Frontend Engineer", company: "A", location: "Remote", pay: null, posted: null, url: "https://r.example.com/job/1" }], filterUrl: null, nextPages: [], lastPage: null, statedTotal: null })]
      : [json({ picks: [], skipped: "none" })],
  );
  const seen = new Seen(join(mkdtempSync(join(tmpdir(), "js-pol-")), "seen.json"));
  const r = await screenBoard(P, { web, model, modelId: "x", profile, seen, trace: () => {} }, { maxJobs: 2, maxPages: 2, maxToolsPerJob: 2, maxStepsPerJob: 3, concurrency: 1 });
  expect(r.movedTo).toBe("https://r.example.com/");
});

test("a quote matches text that was bold on the page (live: OpenAI's '…based in either **Bangalore, Mumbai or Delhi**.' marked made up)", () => {
  const page = { url: "https://jobs.ashbyhq.com/openai/1", title: "", markdown: "This role can be based in either **Bangalore, Mumbai or Delhi**.\n\n**In this role" };
  expect(ground("This role can be based in either Bangalore, Mumbai or Delhi.", [page], []).grounding).toBe("grounded");
});
