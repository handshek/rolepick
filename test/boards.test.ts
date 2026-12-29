// Picking boards and screening several in one run (2026-11-29).

import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Picker, type TryResult } from "../src/picker.ts";
import { allBoards, cleanOwnRoles, estimateCredits, lastLabel, loadSaved, nameFor, pickedBoards, saveSaved } from "../src/boards.ts";
import type { LevelId } from "../src/levels.ts";
import type { Region, Workplace } from "../src/search.ts";
import { screenBoards, type RunReport } from "../src/run.ts";
import { terminal } from "../src/report.ts";
import { LiveView } from "../src/ui.ts";
import { Usage } from "../src/llm.ts";
import { readReason } from "../src/reasons.ts";
import { Seen } from "../src/seen.ts";
import { Budget } from "../src/web.ts";
import { boardLink } from "../src/board-link.ts";
import { checkBoardAddress } from "../src/public-fetch.ts";
import { parseOptions, REPO } from "../src/options.ts";
import { FakeWeb, json, scriptedModel } from "./fakes.ts";

const A = { name: "Board A", url: "https://a.example.com/jobs", note: "remote, worldwide", own: false };
const B = { name: "Board B", url: "https://b.example.com/jobs", own: false };
const picker = (o: Partial<ConstructorParameters<typeof Picker>[0]> = {}, tryBoard: (u: string) => Promise<TryResult> = async () => ({ jobs: 12 })) =>
  new Picker({ boards: [A, B], selection: [], last: {}, maxJobs: 10, maxCredits: 50, tryBoard, ...o });
const keys = async (p: Picker, ...ks: string[]) => {
  for (const k of ks) await p.key(k);
};
const DOWN = "\x1b[B";
const UP = "\x1b[A";

describe("the board checklist", () => {
  test("first run: tick with space, start with enter", async () => {
    const p = picker();
    expect(p.mode).toBe("list");
    await keys(p, DOWN, " ", "\r");
    expect(p.done).toEqual({ boards: [{ name: "Board B", url: B.url, note: undefined }], own: [], removed: [] });
  });

  test("enter with nothing ticked says what to do instead of starting", async () => {
    const p = picker();
    await keys(p, "\r");
    expect(p.done).toBeUndefined();
    expect(p.render().join("\n")).toContain("Tick at least one board");
  });

  test("last time's boards: one enter starts them; e opens the checklist with them ticked", async () => {
    const p = picker({ selection: [A.url] });
    expect(p.mode).toBe("reuse");
    const screen = p.render().join("\n");
    expect(screen).toContain("Same board as last time?");
    expect(screen).toContain("Board A");
    expect(screen).toMatch(/about \d+ credits \(cap 50\)/);
    await keys(p, "\r");
    expect(p.done).toMatchObject({ boards: [{ url: A.url }] });

    const q = picker({ selection: [A.url, B.url] });
    await keys(q, "e");
    expect(q.mode).toBe("list");
    expect(q.ticked().map((r) => r.url)).toEqual([A.url, B.url]);
  });

  test("a last selection whose boards are gone opens the checklist", () => {
    expect(picker({ selection: ["https://gone.example.com/"] }).mode).toBe("list");
  });

  test("adding your own board: it's read once, saved, ticked, and shown under Your boards", async () => {
    const tried: string[] = [];
    const p = picker({}, async (u) => (tried.push(u), { jobs: 31 }));
    await keys(p, "a", "https://berlinstartupjobs.com/engineering/\r");
    expect(tried).toEqual(["https://berlinstartupjobs.com/engineering/"]);
    expect(p.mode).toBe("list");
    const screen = p.render().join("\n");
    expect(screen).toContain("Found 31 jobs ✔");
    expect(screen).toContain("Your boards");
    expect(screen).toContain("berlinstartupjobs.com/engineering");
    await keys(p, "\r");
    expect(p.done).toMatchObject({ boards: [{ url: "https://berlinstartupjobs.com/engineering/" }], own: [{ name: "berlinstartupjobs.com/engineering", jobsWhenAdded: 31 }] });
  });

  test("the add line at the bottom opens the link box too; esc cancels it", async () => {
    const p = picker();
    await keys(p, UP); // wraps to "Add your own board link…"
    await keys(p, "\r");
    expect(p.mode).toBe("input");
    await keys(p, "\x1b");
    expect(p.mode).toBe("list");
  });

  test("a page without listings cannot be saved, even with the old confirmation key", async () => {
    const p = picker({}, async () => ({ jobs: 0 }));
    await keys(p, "a", "https://example.com/blog\r");
    expect(p.mode).toBe("list");
    expect(p.render().join("\n")).toContain("No jobs found");
    await keys(p, "y", "q");
    expect(p.done).toMatchObject({ quit: true, own: [] });
  });

  test("misplaced links stop before reading the page, in the checklist and as a CLI argument", async () => {
    const tried: string[] = [];
    for (const link of ["https://www.youtube.com/watch?v=abc", "https://youtu.be/abc", "http://localhost/jobs", "https://192.168.1.1/", "https://[::1]/", "https://me:secret@example.org/jobs", "https://jobs.example.org/?token=secret", "https://jobs.example.org:8000/", "https://a .example.org"]) {
      const p = picker({}, async (url) => (tried.push(url), { jobs: 1 }));
      await keys(p, "a", link + "\r");
      expect(p.ticked()).toHaveLength(0);
      expect(parseOptions([link]).ok).toBe(false);
      expect(p.render().join("\n")).not.toContain("secret");
    }
    expect(tried).toEqual([]);
    for (const b of pickedBoards(REPO)) expect(boardLink(b.url)).toHaveProperty("url");
    expect(boardLink(" https://Hiring.Example.org/open?role=design#intro ")).toEqual({ url: "https://hiring.example.org/open?role=design" });
  });

  test("a pasted board needs public DNS answers before a live read, and replay stays offline", async () => {
    const link = "https://jobs.example.org";
    const mixed = async () => ["1.1.1.1", "192.168.0.1"];
    await expect(checkBoardAddress(link, false, mixed)).rejects.toThrow("public address");
    await checkBoardAddress(link, false, async () => ["1.1.1.1"]);
    let looked = false;
    await checkBoardAddress(link, true, async () => { looked = true; return []; });
    expect(looked).toBe(false);
  });

  test("a link that can't be read, or isn't a link, isn't saved", async () => {
    const p = picker({}, async () => ({ error: "The page returned HTTP 404." }));
    await keys(p, "a", "https://x.example.com/404\r");
    expect(p.rows).toHaveLength(2);
    expect(p.render().join("\n")).toContain("Couldn't read that page (The page returned HTTP 404.)");
    await keys(p, "a", "berlin jobs\r");
    expect(p.mode).toBe("input");
    expect(p.render().join("\n")).toContain("Paste a public board link");
  });

  test("a link already on the list is ticked, not added twice", async () => {
    const tried: string[] = [];
    const p = picker({}, async (u) => (tried.push(u), { jobs: 1 }));
    await keys(p, "a", "https://a.example.com/jobs/\r");
    expect(tried).toEqual([]);
    expect(p.rows).toHaveLength(2);
    expect(p.rows[0]!.ticked).toBe(true);
  });

  test("x removes your own board; a picked one is only unticked", async () => {
    const own = { name: "mine", url: "https://mine.example.com/", own: true };
    const p = picker({ boards: [A, own] });
    await keys(p, "x");
    expect(p.rows).toHaveLength(2);
    expect(p.render().join("\n")).toContain("Only your own boards can be removed");
    await keys(p, DOWN, "x", " ", "\r"); // remove "mine", then tick A (cursor is back on it) and start
    expect(p.rows).toHaveLength(1);
    expect(p.done).toMatchObject({ removed: ["https://mine.example.com/"] });
  });

  test("a board removed before quitting stays removed", async () => {
    const p = picker({ boards: [A, { name: "mine", url: "https://mine.example.com/", own: true }] });
    await keys(p, DOWN, "x", "q");
    expect(p.done).toEqual({ quit: true, own: [], removed: ["https://mine.example.com/"] });
  });

  test("q and Ctrl+C quit without starting", async () => {
    const p = picker();
    await keys(p, "q");
    expect(p.done).toMatchObject({ quit: true });
    const r = picker({ selection: [A.url] });
    await keys(r, "\x03");
    expect(r.done).toMatchObject({ quit: true });
  });

  test("each line shows its note and how it went last time", () => {
    const p = picker({ last: { "a.example.com/jobs": { at: "2026-11-27T10:00:00Z", apply: 2, maybe: 1, skip: 3 } } });
    const line = p.render().find((l) => l.includes("Board A"))!;
    expect(line).toContain("remote, worldwide");
    expect(line).toContain("last: 2 apply, 1 maybe · Nov 27");
  });

  test("a list taller than the terminal fits it and follows the cursor (live: 73 boards in 30 rows drew a copy of the list per key)", async () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ name: `Board ${i + 1}`, url: `https://b${i + 1}.example.com/jobs`, own: false }));
    const p = picker({ boards: many, selection: many.slice(0, 41).map((b) => b.url) });
    const reuse = p.render(30);
    expect(reuse.length).toBeLessThan(30);
    expect(reuse[0]).toBe(" Same 41 boards as last time?");
    expect(reuse).toContain("   … and 17 more");
    await keys(p, "e");
    expect(p.render(30).length).toBeLessThan(30);
    await keys(p, ...Array(44).fill(DOWN));
    const screen = p.render(30);
    expect(screen.length).toBeLessThan(30);
    expect(screen.find((l) => l.startsWith(" ❯"))?.trimEnd()).toBe(" ❯ ◯ Board 45");
    expect(screen.some((l) => l.includes("Board 1 "))).toBe(false);
    await keys(p, UP, UP, ...Array(18).fill(DOWN));
    expect(p.render(30).find((l) => l.startsWith(" ❯"))?.trimEnd()).toBe(" ❯ ＋ Add your own board link…");
    expect(p.render().length).toBeGreaterThan(60); // no height given: the whole list
  });
});

describe("what's saved", () => {
  test("the starter list loads, every entry a link", () => {
    const list = pickedBoards(REPO);
    expect(list.length).toBeGreaterThanOrEqual(10);
    for (const b of list) expect(b.url).toMatch(/^https:\/\//);
  });
  test("own boards, the selection and last results survive a save; a broken file starts fresh", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "js-boards-")), "boards.json");
    const empty = { own: [], selection: [], selectionByHand: false, last: {}, search: { roles: [], levels: [], workplaces: [], regions: [] }, ownRoles: [] };
    expect(loadSaved(file)).toEqual(empty);
    const search = { roles: ["AI engineer"], levels: ["mid", "senior"] as LevelId[], workplaces: ["remote"] as Workplace[], regions: ["europe"] as Region[] };
    saveSaved(file, { ...empty, own: [{ name: "x", url: "https://x.example.com/", addedAt: "", jobsWhenAdded: 3 }], selection: ["https://x.example.com/"], selectionByHand: true, search, ownRoles: ["Design engineer"] });
    expect(loadSaved(file).own).toHaveLength(1);
    expect(loadSaved(file).selectionByHand).toBe(true);
    expect(loadSaved(file).search).toEqual(search);
    expect(loadSaved(file).ownRoles).toEqual(["Design engineer"]);
    await Bun.write(file, "{ broken");
    expect(loadSaved(file)).toEqual(empty);
  });
  test("a file from before the search was saved: its one level carries over, unknown values drop", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "js-boards-")), "boards.json");
    await Bun.write(file, JSON.stringify({ own: [], selection: [], last: {}, level: "senior" }));
    expect(loadSaved(file).search).toEqual({ roles: [], levels: ["senior"], workplaces: [], regions: [] });
    await Bun.write(file, JSON.stringify({ own: [], selection: [], last: {}, level: "profile" }));
    expect(loadSaved(file).search.levels).toEqual([]);
    await Bun.write(file, JSON.stringify({ search: { roles: [" a ", "A", 3], levels: ["vp", "staff"], workplaces: ["moon", "onsite", "remote"], regions: ["mars", "india"] }, ownRoles: "x" }));
    expect(loadSaved(file).search).toEqual({ roles: ["a"], levels: ["staff"], workplaces: ["remote", "onsite"], regions: ["india"] });
    expect(loadSaved(file).ownRoles).toEqual([]);
  });
  test("own roles are cleaned: trimmed, no repeats in any case, at most 50 of at most 60 characters", () => {
    expect(cleanOwnRoles(["  Design   engineer ", "design engineer", "", 7, "DESIGN ENGINEER", "AI engineer"])).toEqual(["Design engineer", "AI engineer"]);
    expect(cleanOwnRoles(["x".repeat(80)])).toEqual(["x".repeat(60)]);
    expect(cleanOwnRoles(Array.from({ length: 70 }, (_, i) => `role ${i}`))).toHaveLength(50);
    expect(cleanOwnRoles("not a list")).toEqual([]);
  });
  test("a board both picked and added shows once", () => {
    expect(allBoards([A], { own: [{ name: "dup", url: "https://a.example.com/jobs/", addedAt: "", jobsWhenAdded: 1 }] })).toHaveLength(1);
  });
  test("names, labels and the estimate", () => {
    expect(nameFor("https://www.berlinstartupjobs.com/engineering/")).toBe("berlinstartupjobs.com/engineering");
    expect(nameFor("https://jobs.example.de/")).toBe("jobs.example.de");
    expect(lastLabel({ at: "2026-11-27T10:00:00Z", apply: 0, maybe: 0, skip: 4 })).toBe("last: nothing to apply to · Nov 27");
    expect(estimateCredits(3, 10, 50)).toBe(36);
    expect(estimateCredits(30, 10, 50)).toBe(50);
  });
});

describe("several boards in one run", () => {
  const profile = { about: "", roles: ["frontend engineer"], levels: ["mid-level"], notLevels: ["senior"], location: "Remote from India", pay: "show it" };
  const PA = "https://a.example.com/jobs";
  const PB = "https://b.example.com/jobs";
  const extracted = (jobs: any[]) => json({ jobs, filterUrl: null, nextPages: [], lastPage: null, statedTotal: null });
  const job = (title: string, company: string, url: string, extra: object = {}) => ({ title, company, location: null, pay: null, posted: null, url, ...extra });

  const run = async (pages: Record<string, string>, refs = [{ name: "Board A", url: PA }, { name: "Board B", url: PB }]) => {
    const web = new FakeWeb(pages, {}, new Budget(20));
    let shortlisted = "";
    const { model } = scriptedModel((system, all) => {
      if (system.includes("You read job-board pages")) {
        if (all.includes(PA)) return [extracted([job("Frontend Engineer", "Acme", "https://a.example.com/job/1", { location: "Remote" }), job("Designer", "Beta", "https://a.example.com/job/2")])];
        return [extracted([job("Frontend Engineer", "Acme", "https://b.example.com/acme-fe", { pay: "$100k" }), job("Product Engineer", "Gamma", "https://b.example.com/job/3")])];
      }
      shortlisted = all;
      return [json({ picks: [], skipped: "none fit" })];
    });
    const seen = new Seen(join(mkdtempSync(join(tmpdir(), "js-multi-")), "seen.json"));
    const events: any[] = [];
    const r = await screenBoards(refs, { web, model, modelId: "x", profile, seen, trace: (e) => events.push(e) }, { maxJobs: 3, maxPages: 1, maxToolsPerJob: 2, maxStepsPerJob: 3, concurrency: 1 });
    return { r, shortlisted, events };
  };
  const pages = {
    [PA]: "# A\n- [Frontend Engineer](https://a.example.com/job/1)\n- [Designer](https://a.example.com/job/2)",
    [PB]: "# B\n- [Frontend Engineer](https://b.example.com/acme-fe)\n- [Product Engineer](https://b.example.com/job/3)",
  };

  // One credit per list in FakeWeb. No agent steps, so the ledger shows exactly which boards were requested.
  async function limited(titles: (string | null)[], cap: number, maxJobs: number, stop?: AbortController) {
    const refs = titles.map((_, i) => ({ name: `Board ${i}`, url: `https://b${i}.example.com/jobs` }));
    const pages = Object.fromEntries(refs.flatMap(({ url }, i) => titles[i] === null ? [] : [[url, `[${titles[i]}](${url}/1)`]]));
    const web = new FakeWeb(pages, {}, new Budget(cap));
    const events: Record<string, unknown>[] = [];
    const { model } = scriptedModel((system, all) => {
      if (system.includes("You read job-board pages")) {
        const i = refs.findIndex(r => all.includes(r.url));
        return [extracted(titles[i] ? [job(titles[i]!, "Acme", refs[i]!.url + "/1")] : [])];
      }
      const picks = [...all.matchAll(/#(\d+) \| Engineer/g)].map(m => ({ i: Number(m[1]), fit: "strong", why: "fits" }));
      return [json({ picks, skipped: "other roles" })];
    });
    const seen = new Seen(join(mkdtempSync(join(tmpdir(), "js-reserve-")), "seen.json"));
    const r = await screenBoards(refs, { web, model, modelId: "x", profile, seen, signal: stop?.signal, trace: e => {
      events.push(e);
      if (e.kind === "board") stop?.abort();
    } }, { maxJobs, maxPages: 5, maxToolsPerJob: 0, maxStepsPerJob: 0, concurrency: 1 });
    return { r, events, web };
  }

  test("R toggles the reserve without overflowing a small terminal", () => {
    const frame = (...keys: string[]) => {
      const out = { isTTY: true, columns: 62, rows: 12, write: (s: string) => { text += s; } };
      let text = "";
      const term = process.env.TERM;
      process.env.TERM = "xterm-256color";
      const view = new LiveView({ board: "37 boards", model: "test", maxJobs: 10, budget: new Budget(50), usage: new Usage("x"), out });
      if (term === undefined) delete process.env.TERM;
      else process.env.TERM = term;
      view.start();
      view.on({ kind: "stage", stage: "board", boards: Array.from({ length: 20 }, (_, i) => `Active ${i}`), reserve: Array.from({ length: 17 }, (_, i) => `Backup ${i}`) });
      for (const key of keys) view.key(key);
      view.stop();
      return text.split("\x1b[J").at(-2)!;
    };
    expect(frame()).toContain("17 in reserve");
    expect(frame()).not.toContain("Backup");
    expect(frame("r")).toContain("Active 0");
    expect(frame("r")).toContain("Backup 0");
    expect(frame("\x1b[B")).toContain("Active 5");
    expect(frame("R", "\x1b[B")).not.toContain("Backup 0");
    expect(frame("r", "r")).not.toContain("Backup");
    for (const shown of [frame(), frame("r")]) expect(shown.split("\n").length).toBeLessThanOrEqual(12);
  });

  test("Quick keeps 17 of 37 boards in reserve when ten matches are ready", async () => {
    const { r, events, web } = await limited(Array.from({ length: 37 }, (_, i) => `Engineer ${i}`), 50, 10);
    expect(r.results).toHaveLength(10);
    expect(web.calls).toHaveLength(20);
    expect(events.filter(e => e.kind === "board_error")).toHaveLength(0);
    expect(r.boards!.slice(20).every(b => b.reserved && !b.counts && !b.error)).toBe(true);
    expect(terminal(r)).toContain("17 boards held in reserve");
    expect(terminal(r)).not.toContain("had trouble");
  });

  test("a genuine failure promotes the next board even when the other board has a match", async () => {
    const { r, events } = await limited([null, "Engineer A", "Engineer B", "Engineer C"], 5, 1);
    expect(events.filter(e => e.kind === "board_start").map(e => e.board)).toEqual(["Board 0", "Board 1", "Board 2"]);
    expect(events.filter(e => e.kind === "board_error").map(e => e.board)).toEqual(["Board 0"]);
    expect(r.boards![3]!.reserved).toBe(true);
    expect(r.creditsSpent).toBe(3);
    expect(r.results).toHaveLength(1);
  });

  test("a short list draws more boards in order, keeps duplicates together and stops once full", async () => {
    const { r, web } = await limited(["Engineer A", "Designer", "Engineer A", "Engineer B", "Engineer C"], 7, 2);
    expect(web.calls).toHaveLength(4);
    expect(r.results.map(j => j.job.title).sort()).toEqual(["Engineer A", "Engineer B"]);
    expect(r.results.find(j => j.job.title === "Engineer A")?.job.boards).toEqual(["Board 0", "Board 2"]);
    expect(r.boards![4]!.reserved).toBe(true);
    expect(r.jobsOnBoard).toBe(3);
  });

  test("an empty board can be replaced, without spending the last posting credit", async () => {
    const { r, web } = await limited(["", "Designer", "Engineer A"], 3, 1);
    expect(web.calls).toHaveLength(2);
    expect(r.creditsSpent).toBe(2);
    expect(r.boards![2]!.reserved).toBe(true);
    expect(r.error).toBeUndefined();
  });

  test("stop never starts another board", async () => {
    const { r, web } = await limited(["", "Engineer B"], 4, 1, new AbortController());
    expect(r.stopped).toBe(true);
    expect(web.calls).toHaveLength(1);
    expect(r.boards?.filter(b => b.reserved).map(b => b.name)).toEqual(["Board 1"]);
  });

  test("one shortlist from every board; the same job on two boards is one job with both names", async () => {
    const { r, shortlisted } = await run(pages);
    expect(r.boards!.map((b) => [b.name, b.jobs])).toEqual([["Board A", 2], ["Board B", 2]]);
    expect(r.jobsOnBoard).toBe(3);
    expect(shortlisted.match(/Frontend Engineer/g)).toHaveLength(1);
    expect(shortlisted).toContain("Product Engineer");
    expect(shortlisted).toContain("Designer");
    // The merged job keeps A's link and place, and takes B's pay.
    expect(shortlisted).toMatch(/Frontend Engineer \| Acme \| Remote \| \$100k/);
  });

  test("a board that fails doesn't stop the run; the summary says which", async () => {
    const { r, events } = await run({ [PA]: pages[PA] });
    expect(r.error).toBeUndefined();
    expect(r.boards![1]!.error).toBeTruthy();
    expect(r.jobsOnBoard).toBe(2);
    expect(events.some((e) => e.kind === "board_error" && e.board === "Board B")).toBe(true);
    expect(terminal(r).replace(/\s+/g, " ")).toContain("1 board had trouble: Board B (couldn't read it).");
  });

  test("every board failing is the run failing", async () => {
    const { r } = await run({});
    expect(r.error).toContain("couldn't read any of the 2 boards");
  });

  test("each board's counts are kept for the checklist's 'last:' note", async () => {
    const { r } = await run(pages);
    expect(r.boards![0]!.counts).toEqual({ apply: 0, maybe: 0, skip: 0 });
  });
});

describe("the results: what to do, first (live: 'an extremely overwhelming amount of text')", () => {
  const base: RunReport = {
    board: "Board A, Board B", startedAt: "", model: "m", strategy: [], jobsOnBoard: 40, seenBefore: [], skippedNote: "",
    results: [], creditsSpent: 12, creditCap: 50, usage: { calls: 0, input: 0, output: 0, dollars: 0 }, ms: 1000, violations: [],
    boards: [
      { name: "Board A", url: "https://a.example.com/", jobs: 25, strategy: [] },
      { name: "Board B", url: "https://b.example.com/", jobs: 15, strategy: [] },
    ],
  };
  const stats = { toolCalls: 0, modelCalls: 0, credits: 0, ms: 0, finished: true, challenged: false };
  const claim = (quote: string) => ({ check: "location" as const, status: "meets" as const, quote, kind: "explicit" as const, url: "u", note: "", grounding: "grounded" as const, modelStatus: "meets" as const });
  const result = (bucket: "apply" | "maybe" | "skip", title: string, extra: object = {}) => ({
    job: { title, company: "Acme", url: `https://a.example.com/${title}`, from: "page" as const, boards: ["Board A", "Board B"], pay: "$100K" },
    fit: "strong" as const, bucket, reasons: [bucket === "skip" ? 'not remote from India: "US only"' : "ok"], claims: [], summary: "", pages: [], stats, ...extra,
  });

  // One table row, cells in order, whatever the column widths.
  const cellsRe = (...cells: string[]) => new RegExp("│\\s*" + cells.map((x) => x.replace(/[.*+?^${}()|[\]\\$]/g, "\\$&")).join("\\s*│\\s*") + "\\s*│");

  test("one line of what's ready, then a boxed table: numbered rows to act on, dim skips, links by number", () => {
    const out = terminal({ ...base, results: [result("apply", "FE", { claims: [claim("Open to candidates from all countries.")] }), result("maybe", "PE", { reasons: ["location not confirmed: remote from India"], toCheck: "The posting never says where you can work from. Ask whether they hire in India." }), result("skip", "BE"), result("skip", "BE"), result("skip", "QA", { reasons: ['closed: "no longer accepting"'] })] });
    const lines = out.split("\n").filter(Boolean);
    expect(lines[0]).toMatch(/1 to apply to\s+·\s+1 to ask about\s+·\s+2 skipped/); // the BE listed twice counts once
    expect(lines[1]).toMatch(/^ ┌─+┬/);
    expect(out).toMatch(cellsRe("#", "Result", "Company", "Role", "Board", "Pay", "Link"));
    expect(out).toMatch(/╞═+╪/);
    // The link to the posting sits in the row; a Maybe's says what to find out first.
    expect(out).toMatch(cellsRe("1", "APPLY", "Acme", "FE", "Board A, Board B", "$100K", "Apply ↗"));
    expect(out).toMatch(cellsRe("2", "MAYBE", "Acme", "PE", "Board A, Board B", "$100K", "Ask if they hire in India ↗"));
    expect(out).toMatch(cellsRe("", "skip", "Acme", "BE", "Board A, Board B", "$100K", "Not remote from India"));
    expect(out).toMatch(cellsRe("", "skip", "Acme", "QA", "Board A, Board B", "$100K", "Closed"));
    expect(out.match(/│ BE /g)).toHaveLength(1);
    expect(out).toMatch(/├─+┼/); // a line between rows
    expect(out).toMatch(/└─+┴/);
    expect(out).toMatch(/ 1 {2}https:\/\/a\.example\.com\/FE/);
    expect(out).not.toContain("Open to candidates"); // quotes are in report.md
    expect(out).toContain("40 jobs on 2 boards · 5 checked · 12/50 credits");
  });

  test("what went wrong is a list of points, not a paragraph", () => {
    const out = terminal({ ...base, boards: [{ ...base.boards![0]!, shortfall: "x" }, { ...base.boards![1]!, error: "404" }], seenBefore: [{ at: "2026-11-27T10:00:00Z", bucket: "maybe", title: "T", company: "C", url: "https://c.example.com/", reasons: [] }], jobsOnBoard: 40, results: [result("skip", "BE")] });
    expect(out).toMatch(/^ • 1 board had trouble: Board B \(couldn't read it\)\.$/m);
    expect(out).toMatch(/^ • Not every job was read on Board A/m);
    expect(out).toMatch(/^ • From earlier runs: 1 to ask about \(Nov 27\)/m);
  });

  test("boards cut to their newest page because many are ticked get no note asking for fewer ticks", () => {
    const shared = "the board lists 263 jobs here; read 20. With this many boards ticked, each reads its first page, where the newest jobs are.";
    const out = terminal({ ...base, boards: [{ ...base.boards![0]!, shortfall: shared }, { ...base.boards![1]!, shortfall: shared }], jobsOnBoard: 40, results: [result("skip", "BE")] });
    // Reading each board's newest page is how a wide search works, not something to fix: no note asks for fewer ticks.
    expect(out).not.toMatch(/[Tt]ick fewer|Not every job was read/);
    expect(out).not.toMatch(/Not every job was read on Board/);
  });

  test("next steps are a few words", () => {
    const { nextStep } = require("../src/report.ts") as typeof import("../src/report.ts");
    const maybe = (toCheck: string) => nextStep({ bucket: "maybe", toCheck, reasons: [] });
    expect(maybe("Another site says \"New York\", but the company's own pages don't. Ask if they hire in India.")).toBe("Ask if they hire in India");
    expect(maybe("Two sources disagree on whether it's still open. Open the link to check.")).toBe("Check it's still open");
    expect(maybe("The posting never says whether you can work from India. Ask if they hire in India. Also check it's still open.")).toBe("Ask about India + if open");
    expect(maybe("It looked like a Skip, but this quote doesn't clearly rule you out: \"x\". Read it and decide.")).toBe("Read its location, decide");
  });

  test("next steps name the search: the place, the arrangement, or neither", () => {
    const { nextStep } = require("../src/summary.ts") as typeof import("../src/summary.ts");
    expect(nextStep({ bucket: "skip", reasons: ['not remote from the US: "Remote, EMEA only"'] }, false, { workplaces: ["remote"], regions: ["us"] })).toBe("Not remote from the US");
    expect(nextStep({ bucket: "skip", reasons: ['office not in India: "On-site in London"'] }, false, { workplaces: ["hybrid", "onsite"], regions: ["india"] })).toBe("Office not in India");
    expect(nextStep({ bucket: "skip", reasons: ['not hybrid in the US: "Fully remote"'] }, false, { workplaces: ["hybrid"], regions: ["us"] })).toBe("Not hybrid in the US");
    expect(nextStep({ bucket: "skip", reasons: ['closed: "Filled"'] }, false, { workplaces: ["remote"], regions: ["us"] })).toBe("Closed");
    const unsure = ["location not confirmed: remote from Europe"];
    expect(nextStep({ bucket: "maybe", reasons: unsure }, false, { workplaces: ["remote"], regions: ["europe"] })).toBe("Ask if they hire in Europe");
    expect(nextStep({ bucket: "maybe", reasons: [...unsure, "still-open not confirmed"] }, false, { workplaces: ["remote"], regions: ["europe"] })).toBe("Ask about Europe + if open");
    expect(nextStep({ bucket: "maybe", reasons: ["location not confirmed: hybrid in the US"] }, false, { workplaces: ["hybrid"], regions: ["us"] })).toBe("Ask if the office is in the US");
    // Nothing ticked: no place to ask about.
    expect(nextStep({ bucket: "maybe", reasons: ["still-open not confirmed"] }, false, { workplaces: [], regions: [] })).toBe("Check it's still open");
  });

  test("a narrow terminal drops the Pay column, and no line overflows", () => {
    const cols = process.stdout.columns;
    (process.stdout as any).columns = 61;
    try {
      const out = terminal({ ...base, results: [result("apply", "A very long role title that goes on and on and on")] });
      expect(out).not.toMatch(/│ Pay /);
      expect(out).toMatch(/│ Role /);
      for (const l of out.split("\n").filter((l) => !l.includes("https://"))) expect(Bun.stringWidth(l)).toBeLessThanOrEqual(60);
    } finally {
      (process.stdout as any).columns = cols;
    }
  });

  test("a run of one board doesn't repeat the board under every job", () => {
    const out = terminal({ ...base, boards: [base.boards![0]!], results: [result("apply", "FE")] });
    expect(out).not.toContain("Board A, Board B");
    expect(out).not.toContain("on 2 boards");
  });

  test("Hacker News titles lose the 'Company (YC W25) is hiring' in front", () => {
    const { cleanTitle } = require("../src/format.ts") as typeof import("../src/format.ts");
    expect(cleanTitle("Mbodi AI (YC P25) Is Hiring Founding Machine Learning Engineer (Robotics)", "Mbodi AI")).toBe("Founding Machine Learning Engineer (Robotics)");
    expect(cleanTitle("is hiring an applied ML engineer", "Wildcard")).toBe("Applied ML engineer");
    expect(cleanTitle("Machine Learning Engineer", "Faculty")).toBe("Machine Learning Engineer");
  });

  test("more earlier jobs than the board lists doesn't make a negative count", () => {
    const seen = Array.from({ length: 5 }, (_, i) => ({ at: "2026-11-27T10:00:00Z", bucket: "skip" as const, title: `J${i}`, company: "C", url: `https://c.example.com/${i}`, reasons: [] }));
    expect(terminal({ ...base, boards: [], jobsOnBoard: 3, seenBefore: seen })).not.toContain("-2");
  });
});

test("a company name loses its YC batch on screen", () => {
  const { jobName } = require("../src/format.ts") as typeof import("../src/format.ts");
  expect(jobName({ title: "Mbodi AI (YC P25) Is Hiring Founding ML Engineer", company: "Mbodi AI (YC P25)" })).toBe("Mbodi AI · Founding ML Engineer");
});

test("a posting whose link is dead (404) is a Skip, never an Apply or Maybe (live: a YC posting 404'd and came back Maybe)", async () => {
  const { FakeWeb, json, scriptedModel } = await import("./fakes.ts");
  const P = "https://h.example.com/jobs";
  const J = "https://h.example.com/job/gone";
  const web = new FakeWeb({ [P]: `# Jobs\n- [AI Engineer](${J})`, [J]: "Remote, anywhere in the world. Apply now." }, {}, new Budget(20));
  web.dead[J] = 404;
  const { model } = scriptedModel((system) => {
    if (system.includes("You read job-board pages")) return [json({ jobs: [{ title: "AI Engineer", company: "Acme", location: "Remote", pay: null, posted: null, url: J }], filterUrl: null, nextPages: [], lastPage: null, statedTotal: null })];
    if (system.includes("You shortlist jobs")) return [json({ picks: [{ i: 0, fit: "strong", why: "fits" }], skipped: "" })];
    return [json({ claims: [], summary: "s", done: true })];
  });
  const seen = new Seen(join(mkdtempSync(join(tmpdir(), "js-dead-")), "seen.json"));
  const events: any[] = [];
  const r = await screenBoards([{ name: P, url: P }], { web, model, modelId: "x", profile: { about: "", roles: ["ai engineer"], levels: [], notLevels: [], location: "x", pay: "x" }, seen, trace: (e) => events.push(e) }, { maxJobs: 1, maxPages: 1, maxToolsPerJob: 1, maxStepsPerJob: 2, concurrency: 1 });
  expect(r.results).toHaveLength(1);
  expect(r.results[0]!.bucket).toBe("skip");
  expect(r.results[0]!.reasons[0]).toBe("closed: the posting's link is dead (HTTP 404)");
  // run.ts writes this text itself; it must stay the named reason the page reads (src/reasons.ts).
  expect(readReason(r.results[0]!.reasons[0]!)).toEqual({ code: "dead-link", status: 404 });
  expect(events.some((e) => e.kind === "dead_link")).toBe(true);
  expect(terminal(r)).toMatch(/skip\s*│.*│\s*Dead link\s*│/);
});

describe("the link you click goes where you apply", () => {
  const { applyLink } = require("../src/run.ts") as typeof import("../src/run.ts");
  const page = (url: string, markdown: string) => [{ url, title: "", markdown }];
  test("a board posting that links to the company's job system: that link (live: moaijobs → jobs.ashbyhq.com/openai/…)", () => {
    const u = "https://www.moaijobs.com/job/applied-ai-engineer-openai-4552";
    expect(applyLink(u, page(u, "[Apply for this position](https://jobs.ashbyhq.com/openai/6fc25168-bc4c)\n[OpenAI jobs](https://jobs.ashbyhq.com/openai)"))).toBe("https://jobs.ashbyhq.com/openai/6fc25168-bc4c");
  });
  test("an 'Apply' link that leaves the board counts; one to the board's own sign-up or its AI tool doesn't (live: Himalayas, We Work Remotely)", () => {
    const h = "https://himalayas.app/companies/adfolks/jobs/azure-ai-engineer";
    expect(applyLink(h, page(h, "[Apply now](https://himalayas.app/signup/talent?redirect=x)"))).toBeUndefined();
    const w = "https://weworkremotely.com/remote-jobs/dropbox-fe";
    expect(applyLink(w, page(w, "[Auto-Apply with AI](https://weworkremotely.com/career-services/job-copilot)\n[Apply for this position](https://jobs.dropbox.com/listing/123)"))).toBe("https://jobs.dropbox.com/listing/123");
  });
  test("nothing read, nothing guessed", () => {
    expect(applyLink("https://x.example.com/job/1", [])).toBeUndefined();
  });
});
