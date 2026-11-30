// The web version (`job-screener web`): the run's progress from events, the summary the page
// shows, and the local server's guard against other sites.

import { describe, expect, test } from "bun:test";
import type { RunReport } from "../src/run.ts";
import type { JobResult } from "../src/types.ts";
import { newProgress, onEvent } from "../src/progress.ts";
import { summarize } from "../src/summary.ts";
import { App } from "../src/server.ts";
import type { Session } from "../src/session.ts";
import { parseOptions } from "../src/options.ts";

const base: RunReport = {
  board: "a, b", startedAt: "", model: "m", strategy: [], jobsOnBoard: 0, seenBefore: [], skippedNote: "",
  results: [], creditsSpent: 3, creditCap: 50, usage: { calls: 0, input: 0, output: 0, dollars: 0.04 }, ms: 61_000, violations: [],
};
const job = (bucket: JobResult["bucket"], title: string, extra: Partial<JobResult["job"]> = {}, reasons: string[] = []) =>
  ({ job: { title, company: "Acme (YC W25)", url: `https://acme.example.com/${title}`, from: "page", ...extra }, fit: "strong", bucket, reasons, claims: [], summary: "", pages: [], stats: { toolCalls: 0, modelCalls: 0, credits: 0, ms: 0, finished: true, challenged: false } }) as RunReport["results"][number];

describe("progress from events", () => {
  test("boards, shortlist and checks fill in as the run goes", () => {
    const p = newProgress();
    onEvent(p, { kind: "stage", stage: "board", boards: ["A", "B"] });
    onEvent(p, { kind: "board_start", board: "A" });
    onEvent(p, { kind: "board", board: "A", jobs: 12 });
    onEvent(p, { kind: "board_error", board: "B", error: "404\nmore" });
    onEvent(p, { kind: "boards", jobs: 12 });
    expect(p.boards).toEqual([{ name: "A", status: "done", jobs: 12 }, { name: "B", status: "failed" }]);
    expect(p.found).toBe(12);
    expect(p.warnings[0]).toBe("B: couldn't read it (404). The other boards carry on.");

    onEvent(p, { kind: "stage", stage: "filter", considered: 12, seen: 2 });
    expect(p.step).toBe("shortlist");
    onEvent(p, { kind: "filter", picked: [{ url: "u1", title: "Acme (YC W25) is hiring a Frontend Engineer", company: "Acme (YC W25)" }, { url: "u2", title: "Designer", company: "Beta" }] });
    expect(p.shortlist).toEqual({ considered: 12, seen: 2, picked: 2 });
    expect(p.jobs[0]).toMatchObject({ company: "Acme", role: "Frontend Engineer", status: "waiting" });

    onEvent(p, { kind: "job_start", job: "u1" });
    onEvent(p, { kind: "tool_start", job: "u1", tool: "read_page", url: "https://jobs.ashbyhq.com/acme/1" });
    expect(p.jobs[0]).toMatchObject({ status: "checking", activity: "Reading jobs.ashbyhq.com" });
    onEvent(p, { kind: "job_done", job: "u1", bucket: "apply" });
    onEvent(p, { kind: "job_error", job: "u2", error: "boom" });
    expect(p.jobs.map((j) => [j.status, j.bucket])).toEqual([["done", "apply"], ["failed", undefined]]);
    // The dead-link check runs after the jobs: an Apply whose link is dead becomes a Skip.
    onEvent(p, { kind: "dead_link", job: "u1", status: 404 });
    expect(p.jobs[0]!.bucket).toBe("skip");
  });
  test("events it doesn't know change nothing", () => {
    const p = onEvent(newProgress(), { kind: "web", call: "scrape" });
    expect(p).toEqual(newProgress());
  });
});

describe("the summary the page shows", () => {
  test("rows: act first and numbered, skips after; names cleaned; the apply link preferred", () => {
    const s = summarize({
      ...base,
      jobsOnBoard: 5,
      boards: [{ name: "moaijobs · Remote AI", url: "x", jobs: 3, strategy: [] }, { name: "Hacker News · Jobs", url: "y", jobs: 2, strategy: [] }],
      results: [job("skip", "Designer", {}, ["not remote: \"Hybrid\""]), job("maybe", "Product Engineer", { boards: ["Hacker News · Jobs"] }), job("apply", "Frontend Engineer", { applyUrl: "https://jobs.ashbyhq.com/acme/1", pay: "$100K - $120K per year", boards: ["moaijobs · Remote AI", "Hacker News · Jobs"] })],
    });
    expect(s.rows.map((r) => [r.n, r.bucket, r.company, r.role])).toEqual([["1", "apply", "Acme", "Frontend Engineer"], ["2", "maybe", "Acme", "Product Engineer"], ["", "skip", "Acme", "Designer"]]);
    expect(s.rows[0]).toMatchObject({ url: "https://jobs.ashbyhq.com/acme/1", pay: "$100K–$120K", board: "moaijobs, Hacker News", step: "Apply" });
    expect(s.rows[2]!.step).toBe("Not remote from India");
    expect([s.apply, s.maybe, s.skip, s.many, s.checked]).toEqual([1, 1, 1, true, 3]);
  });
  test("the page names its own way to check earlier jobs again, not the terminal flag", () => {
    const seen = { at: "2026-11-27T10:00:00Z", bucket: "apply" as const, title: "T", company: "C", url: "u", reasons: [] };
    const page = summarize({ ...base, jobsOnBoard: 1, seenBefore: [seen] }, false, { add: "Tick it.", does: "ticking it checks them again" });
    expect(page.lead?.text).toEndWith("Tick it.");
    expect(page.notes.map((n) => n.text).join(" ")).toContain("ticking it checks them again");
    expect(JSON.stringify(page)).not.toContain("--fresh");
    expect(summarize({ ...base, jobsOnBoard: 1, seenBefore: [seen] }).lead?.text).toContain("--fresh");
  });
});

describe("the local server", () => {
  const parsed = parseOptions(["--cache-only"]);
  if (!parsed.ok) throw new Error("options");
  const app = new App(parsed.opts, {} as Session);
  const port = 4317;
  const req = (path: string, init: RequestInit & { host?: string } = {}) =>
    app.handle(new Request(`http://localhost:${port}${path}`, { ...init, headers: { host: init.host ?? `localhost:${port}`, ...(init.headers as Record<string, string>) } }), "/nonexistent-dist", port);

  test("another site can't start a run (a run spends credits)", async () => {
    const res = await req("/api/run", { method: "POST", headers: { origin: "http://evil.example", "content-type": "application/json" }, body: "{}" });
    expect(res.status).toBe(403);
    const none = await req("/api/run", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    expect(none.status).toBe(403); // no Origin at all
  });
  test("a request under another host name is refused (DNS rebinding)", async () => {
    expect((await req("/api/state", { host: "evil.example" })).status).toBe(403);
  });
  test("the page itself can read the state, and starting with no board ticked is refused", async () => {
    const res = await req("/api/state");
    expect(res.status).toBe(200);
    const s = (await res.json()) as { boards: unknown[]; settings: { cacheOnly: boolean } };
    expect(s.boards.length).toBeGreaterThan(0);
    expect(s.settings.cacheOnly).toBe(true);
    const start = await req("/api/run", { method: "POST", headers: { origin: `http://localhost:${port}`, "content-type": "application/json" }, body: JSON.stringify({ urls: [] }) });
    expect(start.status).toBe(400);
    expect(((await start.json()) as { error: string }).error).toBe("Tick at least one board.");
  });
  test("a pasted link that isn't a web link is refused before anything is read", async () => {
    const res = await req("/api/boards/try", { method: "POST", headers: { origin: `http://localhost:${port}`, "content-type": "application/json" }, body: JSON.stringify({ url: "javascript:alert(1)" }) });
    expect(res.status).toBe(400);
  });
});
