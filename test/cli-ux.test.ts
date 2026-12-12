// The terminal experience: found by running the tool in a real terminal (2026-11-29).

import { describe, expect, test } from "bun:test";
import type { RunReport } from "../src/run.ts";
import { terminal } from "../src/report.ts";
import { plainQuote, wrap } from "../src/format.ts";
import { LiveView } from "../src/ui.ts";
import { Budget } from "../src/web.ts";
import { Usage } from "../src/llm.ts";
import { parseOptions, USAGE } from "../src/options.ts";

const base: RunReport = {
  board: "https://b.example.com/jobs", startedAt: "", model: "m", strategy: [], jobsOnBoard: 0, seenBefore: [], skippedNote: "",
  results: [], creditsSpent: 1, creditCap: 50, usage: { calls: 0, input: 0, output: 0, dollars: 0 }, ms: 1000, violations: [],
};
const seen = (bucket: "apply" | "maybe" | "skip", title: string) => ({ at: "2026-11-27T10:00:00Z", bucket, title, company: "Acme", url: `https://acme.example.com/${title}`, reasons: [] });

describe("jobs checked in an earlier run", () => {
  test("a rerun with nothing new says so, and that earlier Apply and Maybe jobs exist (live: 'picked 0' on a board checked the day before)", () => {
    const out = terminal({ ...base, jobsOnBoard: 3, seenBefore: [seen("apply", "Frontend Engineer"), seen("maybe", "Product Engineer"), seen("skip", "Designer")] }).replace(/\s+/g, " ");
    expect(out).toContain("Nothing new: all 3 jobs here were checked in an earlier run. Add --fresh to check them again.");
    expect(out).toContain("From earlier runs: 1 to apply to, 1 to ask about (Nov 27). They're in the report");
    expect(out).not.toContain("Designer");
  });
  test("earlier skips aren't mentioned: nothing to act on", () => {
    const out = terminal({ ...base, jobsOnBoard: 5, seenBefore: [seen("skip", "A"), seen("skip", "B")] });
    expect(out).not.toContain("From earlier runs");
  });
});

describe("long text", () => {
  test("wraps at the width with a hanging indent, never mid-word", () => {
    const w = wrap("The posting never says where you can work from. Ask whether they hire in India before you apply.", 40, 18);
    const lines = w.split("\n");
    expect(lines.length).toBeGreaterThan(1);
    for (const l of lines.slice(1)) expect(l.startsWith(" ".repeat(18))).toBe(true);
    expect(w.replace(/\s+/g, " ")).toBe("The posting never says where you can work from. Ask whether they hire in India before you apply.");
  });
  test("a quote is shown without the page's markdown marks (live: 'Remote**ColombiaBerry VirtualFull-time')", () => {
    expect(plainQuote("Remote**Colombia**Berry Virtual")).toBe("Remote Colombia Berry Virtual");
    expect(plainQuote("based in **Bangalore, Mumbai or Delhi**.")).toBe("based in Bangalore, Mumbai or Delhi.");
  });
});

test("a terminal that reports 0 columns still gets readable lines (live: every line drawn as '…')", () => {
  let text = "";
  const out = { isTTY: true, columns: 0, rows: 0, write: (s: string) => ((text += s), true) };
  const v = new LiveView({ board: "https://b.example.com/jobs", model: "m", maxJobs: 4, budget: new Budget(5), usage: new Usage("m"), out });
  v.start();
  v.on({ kind: "stage", stage: "board" });
  v.on({ kind: "board", jobs: 12, strategy: [] });
  v.on({ kind: "stage", stage: "filter", considered: 12, seen: 0 });
  v.on({ kind: "filter", picked: [] });
  v.stop();
  const plain = text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");
  expect(plain).toContain("12 jobs");
  expect(plain).toContain("nothing to check"); // was "0 of 0"
  expect(plain).toContain("checks up to 4 jobs");
});

test("--help names the real command, gives examples, and says where results and keys go", () => {
  expect(parseOptions(["--help"])).toEqual({ ok: false, usage: true, exitCode: 0 });
  expect(USAGE).toContain("job-screener <board-link>");
  expect(USAGE).toMatch(/Usage: job-screener\s+pick boards from a checklist/);
  expect(USAGE).toContain("Examples:");
  expect(USAGE).toContain("runs/");
  expect(USAGE).toContain("ANTHROPIC_API_KEY");
});

describe("reading a big page in pieces (live: a 218-job page took 89s as two pieces)", () => {
  const { extract } = require("../src/board.ts") as typeof import("../src/board.ts");
  const { json, scriptedModel } = require("./fakes.ts") as typeof import("./fakes.ts");
  const row = (i: number) => `- [Engineer ${i}](https://b.example.com/job/${i})\n  Remote · India\n${"filler text. ".repeat(40)}\n`;
  const deps = (model: any) => ({ model, usage: new Usage("x"), profile: { about: "", roles: ["engineer"], levels: [], notLevels: [], location: "x", pay: "x" }, trace: () => {} });

  test("a small page is one call; a big one is split, and the pieces overlap", async () => {
    const asked: string[] = [];
    const { model } = scriptedModel((_s, all) => (asked.push(all), [json({ jobs: [], filterUrl: null, nextPages: [], lastPage: null, statedTotal: null })]));
    await extract({ url: "https://b.example.com/jobs", title: "", markdown: Array.from({ length: 20 }, (_, i) => row(i)).join("") }, deps(model));
    expect(asked).toHaveLength(1);
    asked.length = 0;
    const big = Array.from({ length: 150 }, (_, i) => row(i)).join(""); // about 90k characters
    await extract({ url: "https://b.example.com/jobs", title: "", markdown: big }, deps(model));
    expect(asked.length).toBeGreaterThanOrEqual(4);
    // The row at the end of one piece is also at the start of the next.
    const lastOfFirst = [...asked[0]!.matchAll(/\[Engineer (\d+)\]/g)].at(-1)![1];
    expect(asked[1]).toContain(`[Engineer ${lastOfFirst}]`);
  });

  test("a job that comes back from two pieces is kept once, with the fields either copy had", async () => {
    const big = Array.from({ length: 150 }, (_, i) => row(i)).join("");
    const { model } = scriptedModel((_s, _a, i) => [
      json({ jobs: [{ title: "Engineer 1", company: "", location: i === 0 ? null : "Remote · India", pay: i === 0 ? "$100k" : null, posted: null, url: "https://b.example.com/job/1" }], filterUrl: null, nextPages: [], lastPage: null, statedTotal: null }),
    ]);
    const r = await extract({ url: "https://b.example.com/jobs", title: "", markdown: big }, deps(model));
    expect(r.jobs).toHaveLength(1);
    expect(r.jobs[0]).toMatchObject({ location: "Remote · India", pay: "$100k" });
  });
});

test("a cut reason keeps the end of its quote, where the deciding words are (live: OpenTrain AI's '…fully remote, United States')", () => {
  const { cutReason } = require("../src/format.ts") as typeof import("../src/format.ts");
  const r = cutReason('not remote · "Part-time, under 20 hours a week, you choose when; fully remote, United States"', 60);
  expect(r.length).toBeLessThanOrEqual(60);
  expect(r.startsWith('not remote · "Part-time')).toBe(true);
  expect(r.endsWith('United States"')).toBe(true);
  expect(cutReason("closed · short", 60)).toBe("closed · short");
});

test("--role picks the role for one run; levels, location and pay stay from the profile", () => {
  const r = parseOptions(["--role", "AI engineer", "--role", "ML engineer"]);
  expect(r).toMatchObject({ ok: true, opts: { roles: ["AI engineer", "ML engineer"], profile: { roles: ["AI engineer", "ML engineer"] } } });
  const p = r.ok ? r.opts.profile : undefined;
  expect(p?.notLevels.length).toBeGreaterThan(0);
  expect(p?.location).toContain("India");
  expect(parseOptions(["--role", " "])).toEqual({ ok: false, error: '--role needs a role, like --role "AI engineer"' });
  expect(parseOptions([])).toMatchObject({ ok: true, opts: { roles: undefined } });
});

test("--country picks the place for one run: new ids, old ids and names; remote unless the profile says otherwise", () => {
  const where = (...a: string[]) => {
    const r = parseOptions(a);
    return r.ok ? r.opts.profile.where : "error" in r ? r.error : "usage";
  };
  expect(where("--country", "de")).toEqual({ workplaces: ["remote"], regions: ["de"] });
  expect(where("--country", "Germany,europe", "--country", "UK")).toEqual({ workplaces: ["remote"], regions: ["europe", "de", "gb"] });
  for (const old of ["us", "europe", "latam", "india", "anywhere"] as const) expect(where("--country", old)).toEqual({ workplaces: ["remote"], regions: [old] });
  expect(where("--country", "mars")).toContain('"mars" isn\'t a place on the list');
  expect(where("--country", " ")).toBe("--country needs a place, like --country de or --country europe");
  // No --country: the profile's place, or remote from India when it has none.
  expect(where()).toBeUndefined();
});

test("pay written with an em dash reads as a range, in the terminal and on the page (live: Upstart's '$142,000—$196,600 USD')", () => {
  const { summarize } = require("../src/summary.ts") as typeof import("../src/summary.ts");
  const stats = { toolCalls: 0, modelCalls: 0, credits: 0, ms: 0, finished: true, challenged: false };
  const pay = { check: "pay" as const, status: "meets" as const, quote: "$142,000—$196,600 USD", kind: "explicit" as const, url: "u", note: "", grounding: "grounded" as const, modelStatus: "meets" as const };
  const job = (title: string, p?: string) => ({ job: { title, company: "Upstart", url: `https://u.example.com/${title}`, from: "page" as const, pay: p }, fit: "strong" as const, bucket: "skip" as const, reasons: ['not remote from India: "US only"'], claims: [pay], summary: "", pages: [], stats });
  const s = summarize({ ...base, results: [job("Frontend"), job("Backend", "$120K — $150K")] });
  expect(s.rows.map((r) => r.pay)).toEqual(["$142,000–$196,600 USD", "$120K–$150K"]);
});
