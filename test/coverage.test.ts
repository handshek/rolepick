// Check pagination when the next page repeats the same results. moaijobs' remote page says 263 jobs, shows 90, and its ?page=2 shows the same 90.

import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RunReport } from "../src/run.ts";
import { readBoard } from "../src/board.ts";
import { Usage } from "../src/llm.ts";
import { parseFeed } from "../src/feed.ts";
import { terminal } from "../src/report.ts";
import { Seen } from "../src/seen.ts";
import { Budget, ContextWeb } from "../src/web.ts";
import { FakeWeb, json, screenBoard, scriptedModel } from "./fakes.ts";

const profile = { about: "", roles: ["frontend engineer"], levels: ["mid-level"], notLevels: ["senior"], location: "Remote from India", pay: "show it" };
const opts = { maxJobs: 5, maxPages: 3, maxToolsPerJob: 4, maxStepsPerJob: 6, concurrency: 1 };
const seen = () => new Seen(join(mkdtempSync(join(tmpdir(), "js-cov-")), "seen.json"));

/** A board-reading model that lists the jobs whose links are in the page text it was sent. */
function boardModel(extra: (pageUrl: string) => { statedTotal?: number | null; nextPages?: string[]; lastPage?: number | null } = () => ({})) {
  return scriptedModel((system, all) => {
    if (!system.includes("You read job-board pages")) return [json({ picks: [], skipped: "nothing fit" })];
    const pageUrl = all.match(/Board page (\S+)/)![1]!;
    const urls = [...new Set([...all.matchAll(/\]\((https:\/\/[^)]+\/job\/[^)]+)\)/g)].map((m) => m[1]!))];
    const e = extra(pageUrl);
    return [json({ jobs: urls.map((url) => ({ title: "Frontend Engineer", company: url.split("-").pop(), location: "Remote", pay: null, posted: null, url })), filterUrl: null, nextPages: e.nextPages ?? [], lastPage: e.lastPage ?? null, statedTotal: e.statedTotal ?? null })];
  });
}
const md = (urls: string[]) => `# Remote jobs\n${urls.map((u) => `- [Frontend Engineer, Remote](${u})`).join("\n")}`;
const rss = (urls: string[]) => `<?xml version="1.0"?><rss><channel><title>Jobs</title>${urls.map((u, i) => `<item><title>Co${i}: Frontend Engineer</title><region>Anywhere in the World</region><link>${u}?utm_source=rss</link><description>&lt;p&gt;Remote role&lt;/p&gt;</description></item>`).join("")}</channel></rss>`;

describe("counting openings before matching them to a profile", () => {
  const root = "https://hiring.example.org/jobs";
  const category = "https://hiring.example.org/categories/web";
  const jobs = ["Designer", "Developer"].map((title, i) => ({
    title, company: "Acme", url: `https://hiring.example.org/job/${i}`, location: null, pay: null, posted: null,
  }));
  const links = jobs.map(j => `[${j.title}](${j.url})`);
  function board(landing = false) {
    const web = new FakeWeb({
      [root]: `[Openings](${category})\n${landing ? "" : links.join("\n")}`,
      [category]: links[1]!,
    });
    const { model, seen } = scriptedModel((_s, all) => [json({
      jobs: jobs.filter(j => all.includes(j.url)), filterUrl: category, nextPages: [], lastPage: null,
    })]);
    return { deps: { web, model, usage: new Usage("x"), maxPages: 1, trace: () => {} }, seen };
  }

  test("a preview keeps the full list even if the model suggests a narrower category", async () => {
    const { deps } = board();
    const result = await readBoard(root, deps);
    expect(result.jobs.map(j => j.title)).toEqual(["Designer", "Developer"]);
    expect(deps.web.calls).toEqual([`scrape ${root}`]);
  });

  test("a preview can still reach listings from an empty landing page", async () => {
    const { deps } = board(true);
    expect((await readBoard(root, deps)).jobs).toHaveLength(1);
  });

  test("only choosing a category needs the profile, even when the user pastes the category directly", async () => {
    const { deps, seen } = board();
    await readBoard(root, { ...deps, profile });
    await readBoard(category, { ...deps, profile });
    expect(seen).toHaveLength(3);
    expect(seen[0]).toContain(profile.roles[0]!);
    expect(seen[1]).not.toContain(profile.roles[0]!);
    expect(seen[2]).not.toContain(profile.roles[0]!);
  });
});

describe("a board that shows only part of its list", () => {
  const P = "https://c.example.com/remote-jobs";
  const J = (n: number) => `https://c.example.com/job/fe-${n}`;

  test("reads the board's own feed for free when the page is cut short", async () => {
    const web = new FakeWeb({ [P]: md([J(1), J(2)]) }, {}, new Budget(10), {}, {
      [P]: `<html><head><link rel="alternate" type="application/rss+xml" href="/jobs.rss"></head><body>…</body></html>`,
      "https://c.example.com/jobs.rss": rss([J(1), J(2), J(3), J(4), J(5)]),
    });
    const { model } = boardModel(() => ({ statedTotal: 5 }));
    const r = await screenBoard(P, { web, model, modelId: "x", profile, seen: seen(), trace: () => {} }, opts);
    expect(web.calls).toEqual([`scrape ${P}`]); // the feed cost no credits
    expect(r.jobsOnBoard).toBe(5);
    expect(r.strategy.join(" ")).toContain("feed https://c.example.com/jobs.rss");
    expect(r.shortfall).toBe(undefined);
  });

  test("a feed that isn't this list (a blog feed) is ignored, and the gap is reported", async () => {
    const web = new FakeWeb({ [P]: md([J(1), J(2)]) }, {}, new Budget(10), {}, {
      [P]: `<link rel="alternate" type="application/rss+xml" href="https://c.example.com/blog/feed">`,
      "https://c.example.com/blog/feed": rss(["https://c.example.com/blog/post-1", "https://c.example.com/blog/post-2"]),
    });
    const { model } = boardModel(() => ({ statedTotal: 263 }));
    const r = await screenBoard(P, { web, model, modelId: "x", profile, seen: seen(), trace: () => {} }, opts);
    expect(r.jobsOnBoard).toBe(2);
    expect(r.shortfall).toContain("263");
    expect(r.shortfall).toContain("narrower link");
  });

  test("with many boards ticked, a board cut to its first page says so, not 'raise --pages'", async () => {
    const web = new FakeWeb({ [P]: md([J(1), J(2)]) }, {}, new Budget(10));
    const { model } = boardModel(() => ({ statedTotal: 263, nextPages: [`${P}?page=2`] }));
    const r = await readBoard(P, { web, model, usage: new Usage("x"), profile, maxPages: 0, shared: true, trace: () => {} });
    expect(web.calls).toEqual([`scrape ${P}`]);
    expect(r.shortfall).toBe("the board lists 263 jobs here; read 2. With this many boards ticked, each reads its first page, where the newest jobs are.");
  });

  // Live (moaijobs): the remote page's feed was the whole site's. It added 222 on-site jobs (Tel Aviv,
  // Paris, …) and only 8 remote ones, so the page's own filter was lost.
  const placeFeed = (rows: [string, string][]) =>
    `<rss><channel>${rows.map(([u, loc], i) => `<item><title>Frontend Engineer at Co${i}</title><link>${u}</link><description>&lt;p&gt;&lt;strong&gt;Location:&lt;/strong&gt; ${loc}&lt;/p&gt;</description></item>`).join("")}</channel></rss>`;

  test("a site-wide feed under a filtered page keeps only the jobs that match the page (all remote)", async () => {
    const onPage = [1, 2, 3, 4].map(J);
    const rows: [string, string][] = [];
    // The feed mixes on-site jobs in between, the way a site-wide feed does.
    for (let n = 1; n <= 16; n++) rows.push([J(n), n <= 4 || n === 9 ? `Remote · City ${n}` : `On-site, City ${n}`]);
    const web = new FakeWeb({ [P]: md(onPage) }, {}, new Budget(10), {}, {
      [P]: `<link rel="alternate" type="application/rss+xml" href="/all.rss">`,
      "https://c.example.com/all.rss": placeFeed(rows),
    });
    const { model } = boardModel(() => ({ statedTotal: 6 }));
    const r = await screenBoard(P, { web, model, modelId: "x", profile, seen: seen(), trace: () => {} }, opts);
    expect(r.jobsOnBoard).toBe(5); // the 4 on the page + job 9, the feed's only other remote job
    expect(r.strategy.join(" ")).toContain('"remote"');
  });

  test("a site-wide feed that the page's jobs are scattered through, with nothing in common to narrow it, is ignored", async () => {
    const onPage = [1, 5, 9, 13].map(J);
    const rows: [string, string][] = Array.from({ length: 16 }, (_, i) => [J(i + 1), `City ${i + 1}`]);
    const web = new FakeWeb({ [P]: md(onPage) }, {}, new Budget(10), {}, {
      [P]: `<link rel="alternate" type="application/rss+xml" href="/all.rss">`,
      "https://c.example.com/all.rss": placeFeed(rows),
    });
    const { model } = scriptedModel((system, all) => {
      if (!system.includes("You read job-board pages")) return [json({ picks: [], skipped: "nothing fit" })];
      const urls = [...new Set([...all.matchAll(/\]\((https:\/\/[^)]+\/job\/[^)]+)\)/g)].map((m) => m[1]!))];
      return [json({ jobs: urls.map((url, i) => ({ title: "Frontend Engineer", company: "x", location: `Town ${i}`, pay: null, posted: null, url })), filterUrl: null, nextPages: [], lastPage: null, statedTotal: 8 })];
    });
    const r = await screenBoard(P, { web, model, modelId: "x", profile, seen: seen(), trace: () => {} }, opts);
    expect(r.jobsOnBoard).toBe(4);
    expect(r.strategy.join(" ")).not.toContain("feed");
  });

  test("guesses a page-2 link, checks it for free, and pays only once it shows new jobs", async () => {
    const G = "https://g.example.com/jobs";
    const html = (ns: number[]) => ns.map((n) => `<a href="/job/fe-${n}">FE</a>`).join("");
    const gJ = (n: number) => `https://g.example.com/job/fe-${n}`;
    const web = new FakeWeb({ [G]: md([gJ(1), gJ(2), gJ(3)]), [`${G}?page=2`]: md([gJ(4), gJ(5), gJ(6)]) }, {}, new Budget(10), {}, {
      [G]: html([1, 2, 3]),
      [`${G}?page=2`]: html([4, 5, 6]),
    });
    const { model } = boardModel((u) => ({ statedTotal: u === G ? 6 : null }));
    const r = await screenBoard(G, { web, model, modelId: "x", profile, seen: seen(), trace: () => {} }, opts);
    expect(web.calls).toEqual([`scrape ${G}`, `scrape ${G}?page=2`]);
    expect(r.jobsOnBoard).toBe(6);
  });

  test("a page-2 guess that shows the same jobs costs nothing (live: moaijobs ?page=2)", async () => {
    const M = "https://m2.example.com/remote-ai-jobs";
    const mJ = (n: number) => `https://m2.example.com/job/fe-${n}`;
    const same = [1, 2, 3].map((n) => `<a href="/job/fe-${n}">FE</a>`).join("");
    const web = new FakeWeb({ [M]: md([mJ(1), mJ(2), mJ(3)]) }, {}, new Budget(10), {}, { [M]: same, [`${M}?page=2`]: same, [`${M}?p=2`]: same });
    const { model } = boardModel(() => ({ statedTotal: 263 }));
    const r = await screenBoard(M, { web, model, modelId: "x", profile, seen: seen(), trace: () => {} }, opts);
    expect(web.calls).toEqual([`scrape ${M}`]);
    expect(r.shortfall).toContain("lists 263 jobs");
    expect(r.shortfall).toContain("read 3");
  });

  test("a board that shuffles on every load isn't mistaken for having a page 2 (real check: LinkedIn)", async () => {
    const L = "https://l.example.com/jobs/search?q=fe";
    const lJ = (n: number) => `https://l.example.com/job/fe-${n}`;
    const links = (ns: number[]) => ns.map((n) => `<a href="/job/fe-${n}">FE</a>`).join("");
    const web = new FakeWeb({ [L]: md([lJ(1), lJ(2), lJ(3)]) }, {}, new Budget(10), {}, {
      [L]: links([1, 2, 3]),
      "https://l.example.com/jobs/search?q=fe&page=2": links([4, 5, 6]),
      "https://l.example.com/jobs/search?q=fe&js_control=1": links([7, 8, 9]),
    });
    const { model } = boardModel(() => ({ statedTotal: 7000 }));
    const r = await screenBoard(L, { web, model, modelId: "x", profile, seen: seen(), trace: () => {} }, opts);
    expect(web.calls).toEqual([`scrape ${L}`]);
    expect(r.shortfall).toContain("lists 7000 jobs");
  });

  test("865 of a stated 866 isn't a cut list (live: OpenAI's Ashby board)", async () => {
    const A = "https://jobs.example.com/openai";
    const aJ = (n: number) => `https://jobs.example.com/job/${n}`;
    const web = new FakeWeb({ [A]: md(Array.from({ length: 19 }, (_, i) => aJ(i))) }, {}, new Budget(10), {}, {});
    const { model } = boardModel(() => ({ statedTotal: 20 }));
    const r = await screenBoard(A, { web, model, modelId: "x", profile, seen: seen(), trace: () => {} }, opts);
    expect([web.rawCalls, r.shortfall]).toEqual([[], undefined]);
  });

  test("a list that isn't cut short is read once, with no extra probes", async () => {
    const W = "https://w.example.com/categories/full-stack";
    const web = new FakeWeb({ [W]: md(["https://w.example.com/job/fe-1"]) }, {}, new Budget(10), {}, {});
    const { model } = boardModel(() => ({ statedTotal: 1 }));
    await screenBoard(W, { web, model, modelId: "x", profile, seen: seen(), trace: () => {} }, opts);
    expect(web.calls).toEqual([`scrape ${W}`]);
    expect(web.rawCalls).toEqual([]);
  });

  test("page links are read (they show location) before the sitemap (titles only) fills in the rest (live: Wellfound, 19 pages, the map added 4)", async () => {
    const H = "https://h.example.com/";
    const hJ = (n: number) => `https://h.example.com/job/fe-${n}`;
    const page = (n: number) => `https://h.example.com/page/${n}`;
    const web = new FakeWeb({ [H]: md([hJ(1)]), [page(2)]: md([hJ(2)]), [page(3)]: md([hJ(3)]) }, {}, new Budget(10), { "h.example.com": [hJ(1), hJ(2), hJ(3), hJ(4)] });
    const { model } = boardModel((u) => {
      const n = u === H ? 1 : Number(u.split("/").pop());
      return { nextPages: [page(n + 1)], lastPage: 19 };
    });
    const r = await screenBoard(H, { web, model, modelId: "x", profile, seen: seen(), trace: () => {} }, opts);
    expect(web.calls).toEqual([`scrape ${H}`, `scrape ${page(2)}`, `scrape ${page(3)}`, "map h.example.com"]);
    expect(r.jobsOnBoard).toBe(4);
  });
});

describe("feeds", () => {
  test("We Work Remotely style: 'Company: Title' and a <region> tag", () => {
    const [j] = parseFeed(rss(["https://w.example.com/remote-jobs/acme-fe"]), "https://w.example.com/x.rss");
    expect(j).toMatchObject({ title: "Frontend Engineer", company: "Co0", location: "Anywhere in the World", url: "https://w.example.com/remote-jobs/acme-fe", from: "feed", listingUrl: "https://w.example.com/x.rss" });
  });

  test("moaijobs style: company and location written inside the description", () => {
    const xml = `<rss><channel><item><title><![CDATA[Data Engineer at Oddball]]></title><link>https://www.moaijobs.com/job/data-engineer-oddball-4299?utm_source=rss&amp;utm_medium=feed</link><guid isPermaLink="false">https://www.moaijobs.com/job/data-engineer-oddball-4299</guid><description><![CDATA[<h2>Data Engineer</h2><p><strong>Company:</strong> Oddball</p><p><strong>Location:</strong> Remote</p>]]></description></item></channel></rss>`;
    const [j] = parseFeed(xml, "https://www.moaijobs.com/ai-jobs.rss");
    expect(j).toMatchObject({ title: "Data Engineer", company: "Oddball", location: "Remote", url: "https://www.moaijobs.com/job/data-engineer-oddball-4299" });
    expect(j!.listing).toContain("Location: Remote");
  });

  test("Atom entries work too, and anything that isn't a feed gives no jobs", () => {
    const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Frontend Engineer</title><link href="https://a.example.com/job/1"/><content type="html">Remote, India ok</content></entry></feed>`;
    expect(parseFeed(atom, "https://a.example.com/feed")[0]).toMatchObject({ title: "Frontend Engineer", url: "https://a.example.com/job/1" });
    expect(parseFeed("<!doctype html><html><body>hi</body></html>", "https://a.example.com/")).toEqual([]);
  });

  test("a --cache-only replay never fetches anything", async () => {
    const web = new ContextWeb(new Budget(0), { cacheDir: mkdtempSync(join(tmpdir(), "js-cov-")), cacheOnly: true, apiKey: "unused" });
    expect(await web.fetchRaw("https://example.com/jobs.rss")).toBe(null);
  });
});

test("when nothing is picked, the terminal says why instead of just '0 apply' (moaijobs run)", () => {
  const r: RunReport = {
    board: "https://www.moaijobs.com/remote-ai-jobs", startedAt: "", model: "m", strategy: [], jobsOnBoard: 90,
    seenBefore: [{ at: "", bucket: "skip", title: "", company: "", url: "", reasons: [] }, { at: "", bucket: "skip", title: "", company: "", url: "", reasons: [] }],
    skippedNote: "Most remote roles are senior, or tied to US and European cities.", results: [], creditsSpent: 1, creditCap: 10,
    usage: { calls: 2, input: 0, output: 0 }, ms: 1000, violations: [], shortfall: "the board lists 263 jobs here; read 90.",
  };
  const out = terminal(r).replace(/\s+/g, " "); // long lines wrap to the terminal
  expect(out).toContain("Nothing to apply to. None of the 88 new jobs fit your roles. Most remote roles are senior, or tied to US and European cities.");
  expect(out).toContain("Not every job was read on the board"); // the details are in report.md
});
