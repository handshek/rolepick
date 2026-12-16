// The web version (`job-screener web`): the run's progress from events, the summary the page
// shows, and the local server's guard against other sites.

import { describe, expect, test } from "bun:test";
import type { RunReport } from "../src/run.ts";
import type { JobResult } from "../src/types.ts";
import { newProgress, onEvent } from "../src/progress.ts";
import { checksOf, summarize, whyOf } from "../src/summary.ts";
import { iconHost, iconLinks } from "../src/icons.ts";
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
    onEvent(p, { kind: "board_error", board: "B", error: "HTTP 503\nmore" });
    onEvent(p, { kind: "boards", jobs: 12 });
    // A board that couldn't be read keeps its error in its own row, not in the warnings.
    expect(p.boards).toEqual([{ name: "A", status: "done", jobs: 12 }, { name: "B", status: "failed", error: "HTTP 503" }]);
    expect(p.warnings).toEqual([]);
    expect(p.found).toBe(12);

    onEvent(p, { kind: "stage", stage: "filter", considered: 12, seen: 2 });
    expect(p.step).toBe("shortlist");
    onEvent(p, { kind: "filter", picked: [{ url: "u1", title: "Acme (YC W25) is hiring a Frontend Engineer", company: "Acme (YC W25)", board: "A" }, { url: "u2", title: "Designer", company: "Beta" }, { url: "u3", title: "Writer", company: "Gamma" }] }, 1_000);
    expect(p.shortlist).toEqual({ considered: 12, seen: 2, picked: 3 });
    expect(p.jobs[0]).toEqual({ url: "u1", company: "Acme", role: "Frontend Engineer", board: "A", status: "waiting" });
    expect(p.checksFrom).toBe(1_000);

    onEvent(p, { kind: "job_start", job: "u1" });
    onEvent(p, { kind: "tool_start", job: "u1", tool: "read_page", url: "https://jobs.ashbyhq.com/acme/1" });
    expect(p.jobs[0]).toMatchObject({ status: "checking", activity: "Reading jobs.ashbyhq.com" });
    onEvent(p, { kind: "job_done", job: "u1", bucket: "apply", why: "“Remote across India.”" }, 61_000);
    // One of three done in a minute: two more minutes to go.
    expect(p.endsAt).toBe(181_000);
    onEvent(p, { kind: "job_error", job: "u2", error: "page took too long\nstack" }, 91_000);
    expect(p.jobs.slice(0, 2)).toEqual([
      { url: "u1", company: "Acme", role: "Frontend Engineer", board: "A", status: "done", bucket: "apply", why: "“Remote across India.”", at: 61_000 },
      { url: "u2", company: "Beta", role: "Designer", board: undefined, status: "failed", error: "page took too long", at: 91_000 },
    ]);
    // A late event for a finished job leaves its verdict alone.
    onEvent(p, { kind: "thinking", job: "u1" });
    expect(p.jobs[0]!.status).toBe("done");
    // The dead-link check runs after the jobs: an Apply whose link is dead becomes a Skip.
    onEvent(p, { kind: "dead_link", job: "u1", status: 404 });
    expect(p.jobs[0]).toMatchObject({ status: "done", bucket: "skip", why: "Dead link" });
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
      results: [job("skip", "Designer", {}, ["not remote from India: \"Hybrid\""]), job("maybe", "Product Engineer", { boards: ["Hacker News · Jobs"] }), job("apply", "Frontend Engineer", { applyUrl: "https://jobs.ashbyhq.com/acme/1", pay: "$100K - $120K per year", boards: ["moaijobs · Remote AI", "Hacker News · Jobs"] })],
    });
    expect(s.rows.map((r) => [r.n, r.bucket, r.company, r.role])).toEqual([["1", "apply", "Acme", "Frontend Engineer"], ["2", "maybe", "Acme", "Product Engineer"], ["", "skip", "Acme", "Designer"]]);
    expect(s.rows[0]).toMatchObject({ url: "https://jobs.ashbyhq.com/acme/1", pay: "$100K–$120K", board: "moaijobs, Hacker News", step: "Apply" });
    expect(s.rows[2]!.step).toBe("Not remote from India");
    expect([s.apply, s.maybe, s.skip, s.many, s.checked]).toEqual([1, 1, 1, true, 3]);
  });
  test("the page can't check earlier jobs again, so it doesn't offer to; the terminal names its flag", () => {
    const seen = { at: "2026-11-27T10:00:00Z", bucket: "apply" as const, title: "T", company: "C", url: "u", reasons: [] };
    const page = summarize({ ...base, jobsOnBoard: 1, seenBefore: [seen] }, false, null);
    expect(page.lead?.text).toBe("Nothing new: all 1 jobs here were checked in an earlier run.");
    expect(page.notes.map((n) => n.text).join(" ")).toEndWith("They're in the report.");
    expect(JSON.stringify(page)).not.toContain("--fresh");
    expect(summarize({ ...base, jobsOnBoard: 1, seenBefore: [seen] }).lead?.text).toContain("--fresh");
  });
  test("rows speak in the run's search: a Skip and a Maybe for remote from the US", () => {
    const s = summarize({ ...base, workplaces: ["remote"], regions: ["us"], results: [job("skip", "A", {}, ['not remote from the US: "EMEA only"']), job("maybe", "B", {}, ["location not confirmed: remote from the US"])] });
    expect(s.rows.map((r) => r.step)).toEqual(["Ask if they hire in the US", "Not remote from the US"]);
    // A run saved before the search existed was remote from India.
    expect(summarize({ ...base, results: [job("maybe", "B", {}, ["remote-from-India not confirmed", "location not confirmed: remote from India"])] }).rows[0]!.step).toBe("Ask if they hire in India");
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
  test("the state carries the last search and your own roles; a run needs a role", async () => {
    const s = (await (await req("/api/state")).json()) as { search: Record<string, unknown[]>; ownRoles: unknown[]; level?: unknown };
    for (const k of ["roles", "levels", "workplaces", "regions"]) expect(Array.isArray(s.search[k])).toBe(true);
    expect(Array.isArray(s.ownRoles)).toBe(true);
    expect(s.level).toBeUndefined();
    // A board from the list but no role: refused before anything is saved or started.
    const board = (await (await req("/api/state")).json() as { boards: { url: string }[] }).boards[0]!.url;
    const start = await req("/api/run", { method: "POST", headers: { origin: `http://localhost:${port}`, "content-type": "application/json" }, body: JSON.stringify({ urls: [board], roles: ["  "], levels: ["mid"], workplaces: ["remote"], regions: ["us"] }) });
    expect(start.status).toBe(400);
    expect(((await start.json()) as { error: string }).error).toBe("Pick at least one role.");
  });
  test("own roles are saved only from this page", async () => {
    const res = await req("/api/own-roles", { method: "POST", headers: { origin: "http://evil.example", "content-type": "application/json" }, body: JSON.stringify({ roles: ["x"] }) });
    expect(res.status).toBe(403);
  });
  test("favicons: only for boards in the list, never an address the page picks", async () => {
    expect((await req("/api/icon?host=127.0.0.1")).status).toBe(404);
    expect((await req("/api/icon?host=evil.example")).status).toBe(404);
    expect((await req("/api/icon?host=" + encodeURIComponent("localhost:22"))).status).toBe(404);
  });
  test("a pasted link that isn't a web link is refused before anything is read", async () => {
    const res = await req("/api/boards/try", { method: "POST", headers: { origin: `http://localhost:${port}`, "content-type": "application/json" }, body: JSON.stringify({ url: "javascript:alert(1)" }) });
    expect(res.status).toBe(400);
  });
});

describe("each check in plain words", () => {
  const claim = (check: string, status: string, quote: string, extra: Record<string, unknown> = {}) => ({ check, status, quote, note: `note for ${quote}`, grounding: "grounded", modelStatus: status, kind: "explicit", ...extra }) as never;
  test("an Apply: open to India and still open, with the quotes behind them; pay from the posting", () => {
    const c = checksOf({ bucket: "apply", reasons: ["open to India and still open, both quoted"], claims: [claim("location", "meets", "This is a fully remote position based in India."), claim("live", "meets", "Apply before Dec 18th, 2026"), claim("role_fit", "meets", "Mid-Level"), claim("pay", "meets", "Salary range: $85,000 - $100,000 per year")] });
    expect(c.map((x) => [x.id, x.status, x.label])).toEqual([
      ["location", "yes", "Open to India"],
      ["live", "yes", "Still open"],
      ["role_fit", "yes", "Fits your roles"],
      ["pay", "yes", "$85,000–$100,000"],
    ]);
    expect(c[0]!.quote).toBe("This is a fully remote position based in India.");
  });
  test("a quote on the page has no markdown marks (live: the drawer showed 'As our **Frontend / Full Stack Engineer**')", () => {
    const c = checksOf({ bucket: "apply", reasons: [], claims: [claim("location", "meets", "Fully remote, open to *India*."), claim("live", "meets", "Apply now"), claim("role_fit", "meets", "As our **Frontend / Full Stack Engineer**, you’ll lead the UI")] });
    expect(c.map((x) => x.quote)).toEqual(["Fully remote, open to India.", "Apply now", "As our Frontend / Full Stack Engineer, you’ll lead the UI", undefined]);
    expect(whyOf({ bucket: "apply", reasons: [], claims: [claim("location", "meets", "Remote across **India**.")] })).toBe("“Remote across India.”");
  });
  test("a board's tag alone isn't a yes; a Skip shows the sentence that ruled it out", () => {
    const tagOnly = checksOf({ bucket: "maybe", reasons: ["only a board tag says open to India; the posting doesn't"], claims: [claim("location", "meets", "Anywhere in the World", { kind: "tag" })] });
    expect(tagOnly[0]!.status).toBe("unclear");
    expect(tagOnly[3]!.label).toBe("Pay not listed");
    const skip = checksOf({ bucket: "skip", reasons: ['not remote from India: "Fully remote within the United States."'], claims: [claim("location", "meets", "Anywhere in the World", { kind: "tag" }), claim("location", "conflicts", "Fully remote within the United States.")] });
    expect(skip[0]).toMatchObject({ status: "no", label: "Not open to India", quote: "Fully remote within the United States." });
  });
  test("the one line behind a verdict: an Apply's quote, a Skip's reason and quote, a Maybe's question", () => {
    const apply = whyOf({ bucket: "apply", reasons: [], claims: [claim("location", "meets", "Remote across India, any state."), claim("live", "meets", "Apply now")] });
    expect(apply).toBe("“Remote across India, any state.”");
    const skip = whyOf({ bucket: "skip", reasons: ['not remote from India: "Must be based in the US or Canada."'], claims: [claim("location", "conflicts", "Must be based in the US or Canada.")] });
    expect(skip).toBe("Not open to India: “Must be based in the US or Canada.”");
    const maybe = whyOf({ bucket: "maybe", toCheck: 'The posting never says whether you can work from India ("Remote"). Ask if they hire in India.', reasons: [], claims: [] });
    expect(maybe).toBe("The posting never says whether you can work from India. Ask if they hire in India.");
    expect(whyOf({ bucket: "skip", reasons: ["closed: the posting's link is dead (HTTP 404)"], claims: [] })).toBe("Dead link");
  });
  test("the location check's label names the search", () => {
    const apply = { bucket: "apply" as const, reasons: [], claims: [claim("location", "meets", "On-site in our San Francisco, CA office."), claim("live", "meets", "Apply Now")] };
    expect(checksOf(apply, { workplaces: ["onsite"], regions: ["us"] })[0]!.label).toBe("On-site in the US");
    expect(checksOf(apply, { workplaces: ["hybrid", "onsite"], regions: ["us"] })[0]!.label).toBe("Hybrid or on-site in the US");
    expect(checksOf(apply, { workplaces: ["remote"], regions: ["us", "europe"] })[0]!.label).toBe("Open to the US or Europe");
    expect(checksOf(apply, { workplaces: ["remote"], regions: ["anywhere"] })[0]!.label).toBe("Open worldwide");
    const skip = { bucket: "skip" as const, reasons: ['office not in India: "London office"'], claims: [claim("location", "conflicts", "London office")] };
    expect(checksOf(skip, { workplaces: ["hybrid", "onsite"], regions: ["india"] })[0]).toMatchObject({ status: "no", label: "Office not in India" });
    const unsure = { bucket: "maybe" as const, reasons: ["location not confirmed: remote from Latin America"], claims: [] };
    expect(checksOf(unsure, { workplaces: ["remote"], regions: ["latam"] })[0]).toMatchObject({ status: "unclear", label: "Latin America not confirmed" });
    // Nothing ticked: any place is fine.
    expect(checksOf(unsure, { workplaces: [], regions: [] })[0]).toMatchObject({ status: "yes", label: "Any place" });
  });
});

describe("board favicons", () => {
  test("a host name is a plain host name", () => {
    expect(iconHost("www.Himalayas.app")).toBe("himalayas.app");
    expect(iconHost("localhost")).toBeUndefined();
    expect(iconHost("evil.example/../x")).toBeUndefined();
  });
  test("the page's icon links, small icons before the apple touch icon", () => {
    const html = `<link rel="apple-touch-icon" href="/apple.png"><link rel='icon' type="image/png" sizes="32x32" href="/fav-32.png?v=1&amp;x=2"><link rel=stylesheet href=/a.css>`;
    expect(iconLinks(html)).toEqual(["/fav-32.png?v=1&x=2", "/apple.png"]);
  });
});

describe("stopping a run from the page", () => {
  test("a second Stop from the page never ends the server (only a second Ctrl+C quits)", async () => {
    const { mkdtempSync, writeFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const { spyOn } = await import("bun:test");
    const parsed = parseOptions(["--cache-only"]);
    if (!parsed.ok) throw new Error("options");
    const app = new App(parsed.opts, { budget: { spent: 0 }, usage: {} } as unknown as Session);
    // A run in progress (restoreRun is the one way in that doesn't start real work).
    const file = join(mkdtempSync(join(tmpdir(), "stop-")), "run.json");
    writeFileSync(file, JSON.stringify({ id: 1, status: "running", startedAt: "", boards: ["a"], progress: newProgress(), credits: 0, creditCap: 50 }));
    app.run.restore(file);
    const exit = spyOn(process, "exit").mockImplementation((() => undefined) as never);
    try {
      const port = 4317;
      const stop = () => app.handle(new Request(`http://localhost:${port}/api/run/stop`, { method: "POST", headers: { host: `localhost:${port}`, origin: `http://localhost:${port}` } }), "/nonexistent-dist", port);
      expect((await stop()).status).toBe(200);
      expect((await stop()).status).toBe(200);
      expect(exit).not.toHaveBeenCalled();
      expect(app.state().run?.stopping).toBe(true);
    } finally {
      exit.mockRestore();
    }
  });
});
