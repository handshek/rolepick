// The run over HTTP, as the page uses it: one run at a time (a second start or a Resume gets 409), and a viewer
// that drops and comes back gets the run as it is now. A stand-in Session plays the pipeline's events.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MockLanguageModelV4 } from "ai/test";
import { App } from "../src/server.ts";
import { LiveRun, type RunSession } from "../src/live-run.ts";
import { parseOptions } from "../src/options.ts";
import { SAVED, type Session } from "../src/session.ts";
import { loadSaved } from "../src/boards.ts";
import type { RunView, State } from "../src/api.ts";

const parsed = parseOptions(["--cache-only"]);
if (!parsed.ok) throw new Error("options");
const o = parsed.opts;
const port = 4317;

/** A run that reads its one board, then waits until the test is done with it. */
const standIn = (): RunSession => ({
  budget: { max: 50, spent: 0 },
  usage: {},
  run: ((refs, listen) => {
    queueMicrotask(() => {
      listen({ kind: "stage", stage: "board", boards: refs.map((r) => r.name) });
      listen({ kind: "board", board: refs[0]!.name, jobs: 12 });
    });
    return new Promise(() => {});
  }) as RunSession["run"],
  resume: (() => new Promise(() => {})) as RunSession["resume"],
});

const here = process.cwd();
let app: App;
beforeAll(() => {
  // Starting a run saves the search in data/boards.json; that lands in a folder of the test's own.
  process.chdir(mkdtempSync(join(tmpdir(), "run-api-")));
  app = new App(o, {} as Session, "build-1", new LiveRun(o, standIn, "/nonexistent-runs"));
});
afterAll(() => process.chdir(here));

const req = (path: string, init: RequestInit = {}) =>
  app.handle(new Request(`http://localhost:${port}${path}`, { ...init, headers: { host: `localhost:${port}`, origin: `http://localhost:${port}`, "content-type": "application/json", ...(init.headers as Record<string, string>) } }), "/nonexistent-dist", port);
const post = (path: string, body: unknown) => req(path, { method: "POST", body: JSON.stringify(body) });

/** Opens the event stream, reads until the first run arrives, then drops the connection like a closed tab. */
async function view(): Promise<RunView | null> {
  const drop = new AbortController();
  const res = await req("/api/run/events", { signal: drop.signal });
  const reader = res.body!.getReader();
  let text = "";
  for (;;) {
    const { value } = await reader.read();
    text += typeof value === "string" ? value : new TextDecoder().decode(value);
    const data = text.split("\n").find((l) => l.startsWith("data: {") || l === "data: null");
    if (data) {
      drop.abort();
      await reader.cancel();
      return JSON.parse(data.slice("data: ".length));
    }
  }
}

describe("one run at a time, and a viewer that comes back", () => {
  test("a second start, and a Resume, while a run goes are refused with 409", async () => {
    const board = ((await (await req("/api/state")).json()) as State).boards[0]!.url;
    const search = { urls: [board], roles: ["Frontend engineer"], levels: ["mid"], workplaces: ["remote"], regions: ["india"] };
    const first = await post("/api/run", search);
    expect(first.status).toBe(200);
    expect(((await first.json()) as State).run).toMatchObject({ id: 1, status: "running" });
    const second = await post("/api/run", search);
    expect(second.status).toBe(409);
    expect(await second.json()).toEqual({ error: "A run is already going. Stop it first." });
    expect((await post("/api/run/resume", { dir: "2026-12-11T10-00-00-000Z" })).status).toBe(409);
  });

  test("a viewer that drops and reconnects gets the run as it is now", async () => {
    await Bun.sleep(5);
    const before = await view();
    expect(before).toMatchObject({ id: 1, status: "running", boards: [expect.any(String)] });
    expect(before!.progress.boards).toEqual([{ name: before!.boards[0]!, status: "done", jobs: 12 }]);
    const again = await view();
    expect(again).toEqual(before);
    expect(app.run.running()).toBe(true);
  });

  test("Resume of a run that isn't interrupted, or of no run folder at all, starts nothing", async () => {
    app.run.stop();
    const idle = new App(o, {} as Session, "", new LiveRun(o, standIn, "/nonexistent-runs"));
    const ask = (dir: unknown) =>
      idle.handle(new Request(`http://localhost:${port}/api/run/resume`, { method: "POST", body: JSON.stringify({ dir }), headers: { host: `localhost:${port}`, origin: `http://localhost:${port}`, "content-type": "application/json" } }), "/nonexistent-dist", port);
    expect((await ask("2026-12-11T10-00-00-000Z")).status).toBe(409);
    expect((await ask("../data")).status).toBe(400);
    expect(idle.run.view()).toBeUndefined();
  });
});

describe("a resume or a board that can't be read because of the model's account", () => {
  const cap = new Error("You have reached your API usage limits: your organization has crossed its monthly API usage threshold. You will regain access on 2027-01-01 at 00:00 UTC.");
  const session = { model: new MockLanguageModelV4({ doGenerate: async () => Promise.reject(cap) }), tryBoard: async () => Promise.reject(cap) } as unknown as Session;
  const said = "Your Anthropic account has reached its monthly spending cap. Ask for a higher tier at platform.claude.com/spending/rate-limits, or wait until 2027-01-01 at 00:00 UTC";
  const post = async (path: string, body: unknown) => {
    const page = new App(o, session, "", new LiveRun(o, standIn, "/nonexistent-runs"));
    const res = await page.handle(new Request(`http://localhost:${port}${path}`, { method: "POST", body: JSON.stringify(body), headers: { host: `localhost:${port}`, origin: `http://localhost:${port}`, "content-type": "application/json" } }), "/nonexistent-dist", port);
    return ((await res.json()) as { error: string }).error;
  };

  test("reading a resume says it in plain words", async () => {
    expect(await post("/api/resume", { name: "cv.txt", data: btoa("Frontend engineer, five years of React.") })).toBe(`Couldn't read that resume: ${said}`);
  });

  test("trying a board says it in plain words", async () => {
    expect(await post("/api/boards/try", { url: "https://board.example.com/jobs" })).toBe(`Couldn't read that page: ${said}`);
  });
});

test("adding a board needs the server's recent check of that link, with at least one listing", async () => {
  const tried: string[] = [];
  const url = "https://hiring.example.org/open?role=design";
  const empty = "https://example.org/blog";
  const session = { tryBoard: async (link: string) => (tried.push(link), link === url ? 3 : 0) } as Session;
  const page = new App(o, session, "", new LiveRun(o, standIn, "/nonexistent-runs"));
  const submit = (path: string, link: string) =>
    page.handle(new Request(`http://localhost:${port}/api/boards${path}`, {
      method: "POST", headers: { host: `localhost:${port}`, origin: `http://localhost:${port}`, "content-type": "application/json" },
      body: JSON.stringify({ url: link, jobs: 999 }),
    }), "", port);

  for (const bad of ["https://youtube.com/", "http://localhost/", "https://me:secret@example.org/"]) {
    expect((await submit("/try", bad)).status).toBe(400);
    expect((await submit("", bad)).status).toBe(400);
  }
  expect((await submit("", url)).status).toBe(409);
  expect((await submit("/try", empty)).status).toBe(422);
  expect((await submit("/try", url + "#intro")).status).toBe(200);
  expect((await submit("", empty)).status).toBe(409);
  expect((await submit("", url.replace("design", "engineering"))).status).toBe(409);
  expect((await submit("", url)).status).toBe(200);
  expect((await submit("", url)).status).toBe(409);
  expect(tried).toEqual([empty, url]);
  expect(loadSaved(SAVED).own).toMatchObject([{ url, jobsWhenAdded: 3 }]);
});
