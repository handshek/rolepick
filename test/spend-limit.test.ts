// A run that reaches the account's spending limit: it ends there with the limit as its error, starts nothing more,
// keeps the checks that finished, and can be resumed. Before, every job left was asked about and saved as a Maybe.

import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MockLanguageModelV4 } from "ai/test";
import { APICallError } from "ai";
import { LiveRun } from "../src/live-run.ts";
import { makeModel } from "../src/llm.ts";
import { listRuns, resumable } from "../src/past-runs.ts";
import { terminal } from "../src/report.ts";
import { screenBoards, type Resumed } from "../src/run.ts";
import { Seen } from "../src/seen.ts";
import { Session } from "../src/session.ts";
import type { RunView } from "../src/api.ts";
import { FakeWeb, promptText } from "./fakes.ts";
import { BOARD, JOBS, model, o, SEARCH, web } from "./resume-world.ts";

const MESSAGE = "You have reached your API usage limits: your organization has crossed its monthly API usage threshold, set based on your organization's API tier. You will regain access on 2027-01-01 at 00:00 UTC.";
const SAID = "Your Anthropic account has reached its monthly spending cap. Ask for a higher tier at platform.claude.com/spending/rate-limits, or wait until 2027-01-01 at 00:00 UTC";

const here = process.cwd();
const key = process.env.ANTHROPIC_API_KEY;
beforeAll(() => void (process.env.ANTHROPIC_API_KEY = "test"));
beforeEach(() => process.chdir(mkdtempSync(join(tmpdir(), "limit-"))));
afterAll(() => {
  process.chdir(here);
  if (key === undefined) delete process.env.ANTHROPIC_API_KEY;
  else process.env.ANTHROPIC_API_KEY = key;
});

const CAP = () => Response.json({ type: "error", error: { type: "rate_limit_error", message: MESSAGE, details: { error_code: "enforced_spend_limit_reached" } } }, { status: 429 });
const OWN = () => Response.json({ type: "error", error: { type: "invalid_request_error", message: "You have reached your specified API usage limits. See https://platform.claude.com/spending/rate-limits" } }, { status: 400 });

/** Runs `f` with an Anthropic that answers every request with `limit`, and counts the requests it gets. */
async function capped<T>(f: () => Promise<T>, limit = CAP): Promise<{ out: T; requests: number }> {
  let requests = 0;
  const api = spyOn(globalThis, "fetch").mockImplementation((async (_url: string, init: RequestInit) => {
    init.signal?.throwIfAborted();
    requests++;
    await Bun.sleep(5);
    return limit();
  }) as unknown as typeof fetch);
  try {
    const out = await f();
    await Bun.sleep(30); // whatever was still queued has gone out by now
    return { out, requests };
  } finally {
    api.mockRestore();
  }
}

const options = { maxJobs: 4, maxPages: 1, maxToolsPerJob: 3, maxStepsPerJob: 4, concurrency: 1 };
const profile = { ...o.profile, roles: SEARCH.roles, where: SEARCH.where };

describe("a run that reaches the account's spending limit", () => {
  test.each([
    ["the monthly cap", CAP, SAID],
    ["a limit you set", OWN, "You've reached the spending limit set in your Anthropic account. Raise it at platform.claude.com/spending/spend-limits, or wait until it resets"],
  ])("resuming a shortlist of three at %s: one request, no Maybes, and the terminal says why it ended", async (_, limit, said) => {
    const picks = JOBS.slice(0, 3).map((url, i) => ({ job: { title: `Frontend Engineer ${i + 1}`, company: "Acme", url, from: "page" as const }, fit: "strong" as const, why: "" }));
    const resumed: Resumed = { startedAt: "2026-12-25T10:00:00Z", drawn: { boards: [{ ...BOARD, jobs: 3, strategy: [] }], strategy: [], jobsOnBoard: 3, seenBefore: [], skippedNote: "", picks, listedOn: {} }, checks: [] };
    const saved: string[] = [];
    const keep = { drawn: () => {}, checked: (r: { job: { url: string } }) => void saved.push(r.job.url) };
    const { out: report, requests } = await capped(
      () => screenBoards([BOARD], { web: new FakeWeb({}), model: makeModel("claude-haiku-5-5"), modelId: "claude-haiku-5-5", profile, seen: new Seen("seen.json"), trace: () => {}, keep }, options, resumed),
      limit,
    );
    expect(requests).toBe(1);
    expect(report).toMatchObject({ error: said, results: [], paused: true });
    expect(saved).toEqual([]);
    const screen = terminal(report).replace(/\s+/g, " ");
    expect(screen).toContain(said);
    expect(screen).toContain("rolepick resume");
    expect(screen).toContain("0 checked");
  });

  test("with many boards, the ones still waiting are not asked about, and no board is blamed", async () => {
    const refs = Array.from({ length: 20 }, (_, i) => ({ name: `Board ${i}`, url: `https://b${i}.example.com/jobs` }));
    const pages = new FakeWeb(Object.fromEntries(refs.map((r) => [r.url, `- [Frontend Engineer](${r.url}/1)`])));
    const events: { kind: string }[] = [];
    const { out: report, requests } = await capped(() =>
      screenBoards(refs, { web: pages, model: makeModel("claude-haiku-5-5"), modelId: "claude-haiku-5-5", profile, seen: new Seen("seen.json"), trace: (e) => void events.push(e as { kind: string }) }, options),
    );
    expect(requests).toBeLessThanOrEqual(6); // the ones already going (MAX_CALLS_AT_ONCE)
    expect(report).toMatchObject({ error: SAID, results: [], paused: true });
    expect(events.filter((e) => e.kind === "board_error")).toEqual([]);
    expect(events.filter((e) => e.kind === "run_error")).toHaveLength(1);
  });

  test("half way through the checks: the finished ones are kept, and Resume in the same server checks the rest", async () => {
    let limited = true;
    const models: ReturnType<typeof model>[] = [];
    const live = new LiveRun(o, (opts) => {
      const m = model();
      models.push(m);
      const capAtThird = new MockLanguageModelV4({
        doGenerate: async (call: any) => {
          if (limited && promptText(call.prompt).all.includes(`link: ${JOBS[2]}`)) throw new APICallError({ message: MESSAGE, url: "", requestBodyValues: {}, statusCode: 429, isRetryable: false });
          return (m.model as any).doGenerate(call);
        },
      });
      return new Session(opts, { model: capAtThird, web });
    }, "runs");
    const ended = () =>
      new Promise<RunView>((done) => {
        const stop = live.watch((v) => v?.status === "done" && (stop(), done(v)));
      });

    let end = ended();
    live.start([BOARD], { roles: SEARCH.roles, levels: [], ...SEARCH.where });
    expect((await end).summary).toMatchObject({ lead: { tone: "error", text: SAID }, maybe: 2, checked: 2 });
    const dir = readdirSync("runs")[0]!;
    expect(existsSync(join("runs", dir, "run.json"))).toBe(false);
    expect(readFileSync(join("runs", dir, "report.md"), "utf8")).toContain(SAID);
    expect(listRuns("runs")).toMatchObject([{ dir, status: "interrupted", maybe: 2 }]);
    expect(resumable("runs")).toMatchObject({ status: "interrupted" });
    expect(Object.keys(JSON.parse(readFileSync("data/seen.json", "utf8")))).toHaveLength(2);

    limited = false;
    end = ended();
    expect(live.resume(dir)).toBe(true);
    expect(listRuns("runs")).toMatchObject([{ status: "running" }]);
    const v = await end;
    expect(models[1]!.checked).toEqual([JOBS[2], JOBS[3]]);
    expect(v.summary).toMatchObject({ maybe: 4, checked: 4 });
    expect(v.summary!.lead?.tone).not.toBe("error");
    expect(listRuns("runs")).toMatchObject([{ status: "done", maybe: 4, failed: false }]);
  });

  test("a limit that a board's second page hits still ends the run", async () => {
    const P2 = `${BOARD.url}?page=2`;
    const pages = new FakeWeb({ [BOARD.url]: JOBS.map((u) => `- [Frontend Engineer](${u})`).join("\n") + `\n[2](${P2})`, [P2]: "more" });
    const asked: string[] = [];
    const m = new MockLanguageModelV4({
      doGenerate: async (call: any) => {
        const { system, all } = promptText(call.prompt);
        asked.push(system.slice(0, 30));
        if (all.includes(`Board page ${P2}`)) throw new APICallError({ message: MESSAGE, url: "", requestBodyValues: {}, statusCode: 429, isRetryable: false });
        const text = JSON.stringify({ jobs: [{ title: "Frontend Engineer", company: "Acme", location: "Remote", pay: null, posted: null, url: JOBS[0] }], filterUrl: null, nextPages: [P2], lastPage: 2, statedTotal: 50 });
        return { content: [{ type: "text", text }], finishReason: { unified: "stop", raw: undefined }, usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } }, warnings: [] } as any;
      },
    });
    const report = await screenBoards([BOARD], { web: pages, model: m, modelId: "claude-haiku-5-5", profile, seen: new Seen("seen.json"), trace: () => {} }, { ...options, maxPages: 3 });
    await Bun.sleep(20);
    expect(report).toMatchObject({ error: SAID, results: [], paused: true });
    expect(asked).toHaveLength(2); // the board's two pages, and no shortlist
  });
});
