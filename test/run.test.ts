// End to end with planted pages: board → filter → deep check → verdict → quote check → rule checks.

import { describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { extract, readBoard } from "../src/board.ts";
import { checkRun } from "../src/invariants.ts";
import { Usage } from "../src/llm.ts";
import { Seen } from "../src/seen.ts";
import { Budget } from "../src/web.ts";
import { FakeWeb, json, promptText, screenBoard, scriptedModel, toolCall } from "./fakes.ts";
import { MockLanguageModelV4 } from "ai/test";

const profile = { about: "", roles: ["frontend engineer"], levels: ["mid-level"], notLevels: ["senior"], location: "Remote from India", pay: "show it" };
const BOARD = "https://board.example.com/jobs";
const A = "https://board.example.com/job/frontend-engineer-acme-1";
const B = "https://board.example.com/job/frontend-engineer-beta-2";
const C = "https://board.example.com/job/data-scientist-gamma-3";
const boardMd = `# Jobs\n- [**Frontend Engineer** Acme Remote, Anywhere $120K](${A})\n- [**Frontend Engineer** Beta Remote](${B})\n- [**Data Scientist** Gamma NYC](${C})`;

function world(opts: { quoteCheckSays: boolean; betaPosted?: string }) {
  const web = new FakeWeb({
    [BOARD]: boardMd,
    [A]: "Frontend Engineer at Acme. We are remote-first and hire anywhere in the world, including India. Applications are open. Salary $100K - $120K.",
    [B]: "Frontend Engineer at Beta. Remote, but you must be authorized to work in the United States. Applications are open.",
  });
  const { model, seen: prompts } = scriptedModel((system, all) => {
    if (system.includes("You read job-board pages"))
      return [
        json({
          jobs: [
            { title: "Frontend Engineer", company: "Acme", location: "Remote, Anywhere", pay: "$120K", posted: null, url: A },
            { title: "Frontend Engineer", company: "Beta", location: "Remote", pay: null, posted: opts.betaPosted ?? null, url: B },
            { title: "Data Scientist", company: "Gamma", location: "NYC", pay: null, posted: null, url: C },
            { title: "Ghost Job", company: "Nowhere", location: null, pay: null, posted: null, url: "https://board.example.com/job/invented-9" },
          ],
          filterUrl: null,
          nextPages: [],
          lastPage: null,
        }),
      ];
    if (system.includes("You shortlist jobs")) {
      const picks = [...all.matchAll(/#(\d+) \| Frontend Engineer/g)].map((m) => ({ i: Number(m[1]), fit: "strong", why: "frontend" }));
      return [json({ picks: [...picks, { i: 99, fit: "ok", why: "bad index" }], skipped: "data roles" })];
    }
    if (system.includes("You check evidence")) return [json({ answers: [{ n: 0, supports: opts.quoteCheckSays, why: "" }, { n: 1, supports: opts.quoteCheckSays, why: "" }] })];
    // The agent: read the link, then finish with what that page says.
    const url = all.includes(`link: ${A}`) ? A : B;
    if (!all.includes("tool: ")) return [toolCall("read_page", { url })];
    return url === A
      ? [toolCall("finish", { summary: "ok", claims: [
          { check: "location", status: "meets", quote: "hire anywhere in the world, including India", note: "" },
          { check: "live", status: "meets", quote: "Applications are open", note: "" },
          { check: "pay", status: "meets", quote: "Salary $100K - $120K", note: "" },
        ] })]
      : [toolCall("finish", { summary: "US only", claims: [
          { check: "location", status: "conflicts", quote: "must be authorized to work in the United States", note: "" },
          { check: "live", status: "meets", quote: "Applications are open", note: "" },
        ] })];
  });
  return { web, model, prompts };
}

const opts = { maxJobs: 5, maxPages: 3, maxToolsPerJob: 4, maxStepsPerJob: 6, concurrency: 1 };
const seenFile = "/tmp/job-screener-test-seen.json";

describe("screenBoard", () => {
  test("planted board: Acme → apply, Beta (US work authorization) → skip, no rule violations", async () => {
    rmSync(seenFile, { force: true });
    const { web, model } = world({ quoteCheckSays: true });
    const r = await screenBoard(BOARD, { web, model, modelId: "x", profile, seen: new Seen(seenFile), trace: () => {} }, opts);
    expect(r.error).toBeUndefined();
    expect(r.jobsOnBoard).toBe(3); // the invented link was dropped
    expect(r.results.map((x) => [x.job.company, x.bucket])).toEqual([["Acme", "apply"], ["Beta", "skip"]]);
    expect(r.results[0]!.payUsd).toBe(120000);
    expect(r.violations).toEqual([]);
    expect(r.creditsSpent).toBe(3); // board + 2 job pages
  });

  test("each finished job tells the page its verdict and the line behind it as soon as it's done", async () => {
    rmSync(seenFile, { force: true });
    const { web, model } = world({ quoteCheckSays: true });
    const events: Record<string, unknown>[] = [];
    await screenBoard(BOARD, { web, model, modelId: "x", profile, seen: new Seen(seenFile), trace: (e) => events.push(e) }, opts);
    expect(events.filter((e) => e.kind === "job_done").map((e) => [e.bucket, e.why])).toEqual([
      ["apply", "“hire anywhere in the world, including India”"],
      ["skip", "Not open to India: “must be authorized to work in the United States”"],
    ]);
  });

  test("second look says no → apply AND skip are both demoted to maybe", async () => {
    const { web, model } = world({ quoteCheckSays: false });
    const r = await screenBoard(BOARD, { web, model, modelId: "x", profile, seen: new Seen("/tmp/job-screener-none.json"), trace: () => {} }, opts);
    const acme = r.results.find((x) => x.job.company === "Acme")!;
    expect(acme.bucket).toBe("maybe");
    expect(acme.reasons[0]).toContain("doesn't support");
    // A weak quote can't hide a job either (moaijobs run: skipped on "Regular in-office meals").
    const beta = r.results.find((x) => x.job.company === "Beta")!;
    expect(beta.bucket).toBe("maybe");
    expect(beta.reasons[0]).toContain("quote behind Skip doesn't hold up");
  });

  test("one remote quote that holds up is enough; a weaker extra one doesn't sink it (HN live run: Evaboot)", async () => {
    const { quotesSupport } = await import("../src/quotecheck.ts");
    const claims = [
      { check: "location", status: "meets", quote: "Where: anywhere on the planet.", note: "", grounding: "grounded", modelStatus: "meets" },
      { check: "location", status: "meets", quote: "Full-time, 100% remote.", note: "", grounding: "grounded", modelStatus: "meets" },
      { check: "live", status: "meets", quote: "We are accepting applications.", note: "", grounding: "grounded", modelStatus: "meets" },
    ] as never;
    const answers = (says: boolean[]) => scriptedModel(() => [json({ answers: says.map((supports, n) => ({ n, supports, why: supports ? "yes" : "says remote, not where" })) })]).model;
    expect((await quotesSupport(claims, answers([true, false, true]), new Usage("x"))).ok).toBe(true);
    const none = await quotesSupport(claims, answers([false, false, true]), new Usage("x"));
    expect([none.ok, none.doubts]).toEqual([false, [{ check: "location", why: "says remote, not where" }]]);
  });

  test("Ctrl+C keeps the jobs already finished: no new ones start, and the report comes back at once", async () => {
    const { web, model: base } = world({ quoteCheckSays: true });
    const stop = new AbortController();
    let calls = 0;
    // Wraps the planted world's model: once Acme is done, Beta's first deep-check call hangs until stopped.
    const model = new MockLanguageModelV4({
      doGenerate: async (opts: any) => {
        const { system, all } = promptText(opts.prompt);
        if (system.includes("You check one job posting") && all.includes("Beta") && calls++ === 0) {
          stop.abort();
          return new Promise(() => {}) as never;
        }
        return (base as any).doGenerate(opts);
      },
    });
    const seenFile = `/tmp/job-screener-stop-${Date.now()}.json`;
    const seen = new Seen(seenFile);
    const r = await screenBoard(BOARD, { web, model, modelId: "x", profile, seen, trace: () => {}, signal: stop.signal }, { ...opts, concurrency: 1 });
    expect([r.stopped, r.results.map((x) => `${x.job.company} ${x.bucket}`), r.error]).toEqual([true, ["Acme apply"], undefined]);
    seen.save();
    expect(new Seen(seenFile).get(A)?.bucket).toBe("apply");
  });

  test("seen jobs are skipped on the next run (0 extra credits for them)", async () => {
    rmSync(seenFile, { force: true });
    const seen = new Seen(seenFile);
    const w1 = world({ quoteCheckSays: true });
    await screenBoard(BOARD, { ...w1, modelId: "x", profile, seen, trace: () => {} }, opts);
    const w2 = world({ quoteCheckSays: true });
    const r2 = await screenBoard(BOARD, { ...w2, modelId: "x", profile, seen, trace: () => {} }, opts);
    expect(r2.seenBefore.length).toBe(2);
    expect(w2.web.calls).toEqual([`scrape ${BOARD}`]);
  });

  test("a board's posting from years ago never reaches the shortlist, and the notes say so (live: Wellfound, 4 years old)", async () => {
    rmSync(seenFile, { force: true });
    const w = world({ quoteCheckSays: true, betaPosted: "4 years ago" });
    const r = await screenBoard(BOARD, { web: w.web, model: w.model, modelId: "x", profile, seen: new Seen(seenFile), trace: () => {} }, opts);
    expect(r.oldPosts).toBe(1);
    const shortlist = w.prompts.find((p) => p.includes("You shortlist jobs"));
    expect(shortlist).toContain("Acme");
    expect(shortlist).not.toContain("Beta");
    expect(r.results.map((x) => x.job.company)).toEqual(["Acme"]);
    const { summarize } = await import("../src/summary.ts");
    expect(summarize(r).notes.map((n) => n.text)).toContain("Left out 1 job posted more than 60 days ago.");
  });

  test("rule checks catch an apply without verified evidence", () => {
    const bad = checkRun({
      creditsSpent: 9,
      creditCap: 5,
      boardUrls: new Set([A]),
      results: [{ job: { title: "t", company: "c", url: A, from: "page" }, fit: "ok", bucket: "apply", reasons: [], summary: "", pages: [], claims: [{ check: "live", status: "meets", quote: "made up words here", note: "", grounding: "grounded", modelStatus: "meets" }], stats: {} as any }],
    });
    expect(bad.some((v) => v.includes("spent 9"))).toBe(true);
    expect(bad.some((v) => v.includes("without a quote found"))).toBe(true);
    expect(bad.some((v) => v.includes("apply without a verified location"))).toBe(true);
    // With nothing ticked under Workplace or Region there's no location to verify; still open still is.
    const off = checkRun({ ...{ creditsSpent: 1, creditCap: 5, boardUrls: new Set([A]) }, where: { workplaces: [], regions: [] }, results: [{ job: { title: "t", company: "c", url: A, from: "page" }, fit: "ok", bucket: "apply", reasons: [], summary: "", pages: [{ url: A, title: "", markdown: "We are accepting applications now." }], claims: [{ check: "live", status: "meets", quote: "We are accepting applications now.", note: "", grounding: "grounded", modelStatus: "meets" }], stats: {} as any }] });
    expect(off).toEqual([]);
  });

  test("the second look is told the person's own search, and skips location when nothing is ticked", async () => {
    const { quotesSupport } = await import("../src/quotecheck.ts");
    const claims = [
      { check: "location", status: "meets", quote: "On-site in our Austin, TX office.", note: "", grounding: "grounded", modelStatus: "meets" },
      { check: "live", status: "meets", quote: "We are accepting applications.", note: "", grounding: "grounded", modelStatus: "meets" },
    ] as never;
    const { model, seen } = scriptedModel((_s, all) => [json({ answers: [...all.matchAll(/#(\d+)/g)].map((m) => ({ n: Number(m[1]), supports: true, why: "" })) })]);
    await quotesSupport(claims, model, new Usage("x"), "meets", undefined, { workplaces: ["onsite"], regions: ["us"] });
    expect(seen[0]).toContain("an on-site job with the office in the US");
    expect(seen[0]).toContain("the quote must say where the office is");
    expect(seen[0]).not.toContain("India");
    await quotesSupport(claims, model, new Usage("x"), "meets", undefined, { workplaces: [], regions: [] });
    expect(seen[1]).not.toContain("#1");
    expect(seen[1]).toContain("still open");
  });
});

describe("board extraction", () => {
  test("the board's own filter is only followed from a front page", async () => {
    const { isFrontPage } = await import("../src/board.ts");
    expect(isFrontPage("https://www.moaijobs.com/")).toBe(true);
    expect(isFrontPage("https://weworkremotely.com/categories/remote-front-end-programming-jobs")).toBe(false);
    expect(isFrontPage("https://www.linkedin.com/jobs/search/?keywords=frontend")).toBe(false);
    // RemoteOK live run: a one-segment category is still a category (it swapped front-end for all dev jobs).
    expect(isFrontPage("https://remoteok.com/remote-frontend-jobs")).toBe(false);
    expect(isFrontPage("https://example.com/jobs")).toBe(true);
    expect(isFrontPage("https://example.com/careers/")).toBe(true);
  });

  test("relative links resolve, invented links drop, listing text is kept verbatim", async () => {
    const page = { url: "https://b.example.com/list", title: "", markdown: "- [Frontend Dev, Remote Worldwide](/job/fe-1)\n- [Other](/job/other-2)" };
    const { model } = scriptedModel(() => [json({ jobs: [{ title: "Frontend Dev", company: "X", location: "Remote Worldwide", pay: null, posted: null, url: "/job/fe-1" }, { title: "Fake", company: "Y", location: null, pay: null, posted: null, url: "/job/fake-3" }], filterUrl: null, nextPages: [], lastPage: null })]);
    const ex = await extract(page, { model, usage: new Usage("x"), profile, trace: () => {} });
    expect(ex.jobs.map((j) => j.url)).toEqual(["https://b.example.com/job/fe-1"]);
    expect(ex.jobs[0]!.listing).toContain("Remote Worldwide");
  });

  test("a job's listing text stops at its neighbours (no leaking another job's location)", async () => {
    const { listingAround } = await import("../src/board.ts");
    // moaijobs style: everything inside the link text
    const u1 = "https://m.example.com/job/research-engineer-openai-1";
    const u2 = "https://m.example.com/job/creative-ai-engineer-harvey-2";
    const md = `- [1 day ago\\\\ \\\\ **Research Engineer**\\\\ \\\\ OpenAI\\\\ \\\\ $380K - $500KSan Francisco, CA · Remote](${u1})\n- [2 days ago\\\\ \\\\ **Creative AI Engineer**\\\\ \\\\ Harvey\\\\ \\\\ $168K - $253KNew York, NY](${u2})`;
    const harvey = listingAround(md, u2, [u1, u2])!;
    expect(harvey).toContain("Harvey");
    expect(harvey).toContain("New York");
    expect(harvey).not.toContain("Remote");
    expect(harvey).not.toContain("OpenAI");

    // WWR style: a company-profile link sits before each job link
    const w1 = "https://w.example.com/remote-jobs/bybit-country-manager";
    const w2 = "https://w.example.com/remote-jobs/acme-frontend";
    const wmd = `- [View Company Profile](https://w.example.com/company/bybit)\n\n [**Country Manager**\\\\ \\\\ Bybit \\\\ \\\\ HQ: Germany\\\\ \\\\ Anywhere in the World](${w1})\n- [View Company Profile](https://w.example.com/company/acme)\n\n [**Frontend Engineer**\\\\ \\\\ Acme \\\\ \\\\ HQ: United States\\\\ \\\\ USA Only](${w2})`;
    const acme = listingAround(wmd, w2, [w1, w2])!;
    expect(acme).toContain("USA Only");
    expect(acme).not.toContain("Anywhere in the World");

    // Plain text (e.g. a Hacker News comment): a window, cut at the next job's link
    const h1 = "https://acme.example.com/jobs";
    const h2 = "https://beta.example.com/careers";
    const hmd = `Acme | Frontend Engineer | REMOTE (US only) | ${h1}\n\nBeta | Product Engineer | Remote, worldwide | ${h2}`;
    const a = listingAround(hmd, h1, [h1, h2])!;
    expect(a).toContain("US only");
    expect(a).not.toContain("worldwide");

    // A table with short link text: falls back to the job's own row, never an empty string
    const t1 = "https://t.example.com/j/1";
    const t2 = "https://t.example.com/j/2";
    const t3 = "https://t.example.com/j/3";
    const tmd = `| Role | Location | |\n|---|---|---|\n| Frontend Engineer | Remote, India | [Apply](${t1}) |\n| Designer | Berlin | [Apply](${t2}) |\n| Backend | NYC | [Apply](${t3}) |`;
    const row = listingAround(tmd, t2, [t1, t2, t3])!;
    expect(row).toContain("Designer | Berlin");
    expect(row).not.toContain("India");
  });

  test("a page with no jobs isn't paged through (live run: a blog cost 3 credits for 0 jobs)", async () => {
    const md = `# Blog\n- [Our new SDK](https://b.example.com/blog/sdk)\n[Older posts](https://b.example.com/blog/page/2)`;
    const web = new FakeWeb({ "https://b.example.com/blog": md, "https://b.example.com/blog/page/2": "# Blog\n[Older](https://b.example.com/blog/page/3)" });
    const { model } = scriptedModel((system) =>
      system.includes("You read job-board pages")
        ? [json({ jobs: [], filterUrl: null, nextPages: ["https://b.example.com/blog/page/2"], lastPage: null })]
        : [json({ picks: [], skipped: "" })],
    );
    const r = await screenBoard("https://b.example.com/blog", { web, model, modelId: "x", profile, seen: new Seen("/tmp/job-screener-none3.json"), trace: () => {} }, opts);
    expect(web.calls).toEqual(["scrape https://b.example.com/blog"]);
    expect(r.jobsOnBoard).toBe(0);
  });
});

describe("dense boards", () => {
  test("a part with too many jobs for one answer is split in half and read again (live: OpenAI's Ashby board, 866 jobs, failed the whole run)", async () => {
    const a = "https://d.example.com/job/a";
    const b = "https://d.example.com/job/b";
    const md = `- [Frontend Engineer](${a})\n${"x ".repeat(3000)}\n- [Product Engineer](${b})\n${"y ".repeat(3000)}`;
    const model = new MockLanguageModelV4({
      doGenerate: async (opts: any) => {
        const { all } = promptText(opts.prompt);
        const usage = { inputTokens: { total: 1, noCache: 1 }, outputTokens: { total: 1, text: 1 } };
        // Like the real model on a dense page: the answer runs out of room and stops mid-JSON.
        if (all.length > 9000) return { content: [{ type: "text", text: '{"jobs":[{"title":"Fron' }], finishReason: { unified: "length", raw: undefined }, usage, warnings: [] } as any;
        const jobs = [a, b].filter((u) => all.includes(u)).map((url) => ({ title: url.endsWith("a") ? "Frontend Engineer" : "Product Engineer", company: "D", location: null, pay: null, posted: null, url }));
        return { content: [{ type: "text", text: JSON.stringify({ jobs, filterUrl: null, nextPages: [], lastPage: null }) }], finishReason: { unified: "stop", raw: undefined }, usage, warnings: [] } as any;
      },
    });
    const ex = await extract({ url: "https://d.example.com/", title: "", markdown: md }, { model, usage: new Usage("x"), profile, trace: () => {} });
    expect(ex.jobs.map((j) => j.title)).toEqual(["Frontend Engineer", "Product Engineer"]);
  });
});

describe("shortlist", () => {
  test("code orders the model's picks by fit, then how promising the location is; duplicates drop", async () => {
    const { pickJobs } = await import("../src/filter.ts");
    const j = (title: string, company: string, location?: string) => ({ title, company, location, url: `https://b.example.com/${title}-${company}-${location}`.replace(/\s/g, "-"), from: "page" as const });
    const jobs = [
      j("Frontend Engineer", "OfficeCo", "San Francisco, CA"),
      j("Frontend Engineer", "MaybeCo"),
      j("Frontend Engineer", "RemoteCo", "Remote · New York"),
      j("Frontend Engineer", "WorldCo", "Anywhere in the World"),
      j("Frontend Engineer", "WorldCo", "Anywhere in the World"), // same opening, second link
      j("Product Engineer", "WeakFit", "Anywhere in the World"),
    ];
    const { model } = scriptedModel(() => [json({ picks: [0, 1, 2, 3, 4, 5].map((i) => ({ i, fit: i === 5 ? "ok" : "strong", why: "" })), skipped: "" })]);
    const { picks } = await pickJobs(jobs, profile, model, new Usage("x"), 4);
    expect(picks.map((p) => p.job.company)).toEqual(["WorldCo", "RemoteCo", "MaybeCo", "OfficeCo"]);
  });

  // Live (moaijobs): one run picked 0 of 88 jobs; eight replays of the same list picked the same 3.
  // The model's answer varies, so two passes are merged and the jobs both picked go first.
  test("two shortlist passes are merged: a job either pass picks is kept, and ones both picked go first", async () => {
    const { pickJobs } = await import("../src/filter.ts");
    const j = (company: string) => ({ title: "Frontend Engineer", company, location: "Remote", url: `https://b.example.com/${company}`, from: "page" as const });
    const jobs = [j("A"), j("B"), j("C"), j("D")];
    const { model, seen } = scriptedModel((_s, _a, i) => [json({ picks: (i === 0 ? [0, 1] : [2, 1]).map((n) => ({ i: n, fit: "strong", why: "" })), skipped: i === 0 ? "first note" : "second note" })]);
    const { picks, skipped } = await pickJobs(jobs, profile, model, new Usage("x"), 3);
    expect(seen.length).toBe(2);
    expect(picks.map((p) => p.job.company)).toEqual(["B", "A", "C"]);
    expect(skipped).toBe("first note");
  });

  test("one shortlist pass failing doesn't lose the other's picks", async () => {
    const { pickJobs } = await import("../src/filter.ts");
    const jobs = [{ title: "Frontend Engineer", company: "A", location: "Remote", url: "https://b.example.com/a", from: "page" as const }];
    const { model } = scriptedModel((_s, _a, i) => (i === 0 ? [{ type: "text" as const, text: "not json" }] : [json({ picks: [{ i: 0, fit: "ok", why: "" }], skipped: "" })]));
    const { picks } = await pickJobs(jobs, profile, model, new Usage("x"), 3);
    expect(picks.map((p) => p.job.company)).toEqual(["A"]);
  });
});

import { pagesPerBoard } from "../src/estimate.ts";
test("many boards share the pages, so reading them leaves credits for the checks", () => {
  // cap 50, 10 checks: 20 credits for the boards
  expect(pagesPerBoard(1, 5, 10, 50)).toBe(5);
  expect(pagesPerBoard(2, 5, 10, 50)).toBe(5);
  expect(pagesPerBoard(5, 5, 10, 50)).toBe(2);
  expect(pagesPerBoard(7, 5, 10, 50)).toBe(0);
  expect(pagesPerBoard(30, 5, 10, 50)).toBe(0);
  expect(pagesPerBoard(3, 5, 10, 20)).toBe(0);
});

import { runCap } from "../src/estimate.ts";
import { parseOptions } from "../src/options.ts";
test("the default cap grows with the boards; --max-credits is a hard cap", () => {
  expect(runCap(50, false, 5, 10)).toBe(50);
  expect(runCap(50, false, 38, 10)).toBe(68);
  expect(runCap(50, true, 38, 10)).toBe(50);
  const given = parseOptions(["--max-credits", "20"]);
  const dflt = parseOptions([]);
  expect(given.ok && given.opts.capSet).toBe(true);
  expect(dflt.ok && dflt.opts.capSet).toBe(false);
});

describe("the second look on an Apply", () => {
  const POST = "https://acme.example.com/jobs/1";
  const LIST = "https://board.example.com/jobs";
  const cand = { job: { title: "Frontend Engineer", company: "Acme", url: POST, listingUrl: LIST, from: "page" }, fit: "strong", why: "" } as const;
  const vc = (check: string, quote: string, url: string, kind?: "tag") => ({ check, status: "meets", quote, url, kind, note: "", grounding: "grounded", modelStatus: "meets" });
  const out = (claims: unknown[]) => ({ claims, summary: "", pages: [{ url: POST, title: "", markdown: "" }], snippets: [], stats: { toolCalls: 0, modelCalls: 0, credits: 0, ms: 0, finished: true, challenged: false } }) as never;
  // Says no to every quote that contains `bad`, yes to the rest; records what it was shown.
  const secondLook = (bad: string) => scriptedModel((_s, all) => [json({ answers: [...all.matchAll(/#(\d+)\nClaim: [^\n]*\nQuote: "([^"]*)"/g)].map((m) => ({ n: Number(m[1]), supports: !m[2]!.includes(bad), why: "doesn't say" })) })]);

  test("checks the sentence the Apply rests on, not a board tag the verdict set aside", async () => {
    const { judge } = await import("../src/judge.ts");
    const claims = [
      vc("location", "This role is open to engineers living anywhere in India.", POST),
      vc("location", "Anywhere in the World", LIST, "tag"),
      vc("live", "We are accepting applications for this role.", POST),
    ];
    const { model, seen } = secondLook("living anywhere in India");
    const r = await judge(cand, out(claims), model, new Usage("x"));
    expect(seen[0]).not.toContain("Anywhere in the World");
    expect(r.bucket).toBe("maybe");
    expect(r.reasons[0]).toContain("location: quote doesn't support it");
  });

  test("an apply button on the board's list page can't stand in for the posting's own open quote", async () => {
    const { judge } = await import("../src/judge.ts");
    const claims = [
      vc("location", "This role is open to engineers living anywhere in India.", POST),
      vc("live", "We are accepting applications for this role.", POST),
      vc("live", "Apply Now", LIST),
    ];
    const r = await judge(cand, out(claims), secondLook("accepting applications").model, new Usage("x"));
    expect(r.bucket).toBe("maybe");
    expect(r.reasons[0]).toContain("live: quote doesn't support it");
  });
});

describe("after a stop, nothing more is spent", () => {
  // The web server outlives a stopped run, so work still in flight would keep spending after the report.
  const stopAt = (when: (system: string, all: string) => boolean) => {
    const { web, model: base } = world({ quoteCheckSays: true });
    const stop = new AbortController();
    const after: string[] = [];
    const model = new MockLanguageModelV4({
      doGenerate: async (opts: any) => {
        const { system, all } = promptText(opts.prompt);
        if (stop.signal.aborted) after.push(system.slice(0, 40));
        if (!stop.signal.aborted && when(system, all)) stop.abort();
        await Bun.sleep(1);
        return (base as any).doGenerate(opts);
      },
    });
    return { web, model, stop, after };
  };

  test("a check in flight makes no more paid calls or model calls once stopped", async () => {
    const { web, model, stop, after } = stopAt((system) => system.includes("You check one job posting"));
    const r = await screenBoard(BOARD, { web, model, modelId: "x", profile, seen: new Seen("/tmp/job-screener-none.json"), trace: () => {}, signal: stop.signal }, opts);
    await Bun.sleep(30);
    expect(r.stopped).toBe(true);
    expect(web.calls).toEqual([`scrape ${BOARD}`]);
    expect(after).toEqual([]);
    expect(web.budget.spent).toBe(r.creditsSpent);
  });

  test("a stop while the boards are read draws no shortlist", async () => {
    const { web, model, stop, after } = stopAt((system) => system.includes("You read job-board pages"));
    const r = await screenBoard(BOARD, { web, model, modelId: "x", profile, seen: new Seen("/tmp/job-screener-none.json"), trace: () => {}, signal: stop.signal }, opts);
    await Bun.sleep(30);
    expect(r.stopped).toBe(true);
    expect(after).toEqual([]);
  });

  test("a stop while the boards are read reads no more of their pages (1 credit each)", async () => {
    const P2 = `${BOARD}?page=2`;
    const web = new FakeWeb({ [BOARD]: boardMd, [P2]: boardMd });
    const stop = new AbortController();
    const { model } = scriptedModel((system) => {
      stop.abort();
      return [json({ jobs: [{ title: "Frontend Engineer", company: "Acme", location: "Remote", pay: null, posted: null, url: A }], filterUrl: null, nextPages: [P2], lastPage: 2, statedTotal: null })];
    });
    const r = await screenBoard(BOARD, { web, model, modelId: "x", profile, seen: new Seen("/tmp/job-screener-none.json"), trace: () => {}, signal: stop.signal }, opts);
    await Bun.sleep(30);
    expect(r.stopped).toBe(true);
    expect(web.calls).toEqual([`scrape ${BOARD}`]);
  });
});

test("a listing must have a title and a public web link on the page", async () => {
  const urls = [A, "http://localhost/role", "https://me:secret@example.org/job", B];
  const web = new FakeWeb({ [BOARD]: urls.map((url) => `[Apply](${url})`).join("\n") });
  const jobs = [...urls, C].map((url) => ({ title: url === B ? " " : "Engineer", company: "Acme", url, location: null, pay: null, posted: null }));
  const { model } = scriptedModel(() => [json({ jobs, filterUrl: null, nextPages: [], lastPage: null })]);
  const board = await readBoard(BOARD, { web, model, usage: new Usage("x"), profile, maxPages: 1, trace: () => {} });
  expect(board.jobs.map((job) => job.url)).toEqual([A]);
});
