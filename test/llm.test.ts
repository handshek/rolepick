import { test, expect, spyOn } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { APICallError, generateText } from "ai";
import { Gate, gated, isBusy, makeModel, openRouterKey, Usage, viaOpenRouter } from "../src/llm.ts";

test("the gate never runs more calls at once than its limit", async () => {
  const gate = new Gate(3);
  let now = 0;
  let most = 0;
  const call = () =>
    gate.run(async () => {
      most = Math.max(most, ++now);
      await Bun.sleep(5);
      now--;
      return 1;
    });
  const all = await Promise.all(Array.from({ length: 20 }, call));
  expect(all).toHaveLength(20);
  expect(most).toBe(3);
});

test("a busy API is waited out; any other error is not", async () => {
  const waits: number[] = [];
  let tries = 0;
  const busy = Object.assign(new Error("Number of concurrent requests across all models has exceeded your organization's limit"), { statusCode: 429 });
  const r = await gated(new Gate(1), async () => (++tries < 3 ? Promise.reject(busy) : "ok"), async (ms) => void waits.push(ms));
  expect(r).toBe("ok");
  expect(waits).toHaveLength(2);
  let other = 0;
  await expect(gated(new Gate(1), async () => (other++, Promise.reject(new Error("bad request"))), async () => {})).rejects.toThrow("bad request");
  expect(other).toBe(1);
  expect(isBusy({ statusCode: 529 })).toBe(true);
  expect(isBusy(new Error("invalid schema"))).toBe(false);
});

test("a busy API that says how long to wait gets that long, up to a minute", async () => {
  const waitFor = async (statusCode: number, retryAfter: string) => {
    const waits: number[] = [];
    let tries = 0;
    const busy = new APICallError({ message: "", url: "", requestBodyValues: {}, statusCode, responseHeaders: { "retry-after": retryAfter } });
    await gated(new Gate(1), async () => (++tries < 2 ? Promise.reject(busy) : "ok"), async (ms) => void waits.push(ms));
    expect(waits).toHaveLength(1);
    return Math.floor(waits[0]! / 1000);
  };
  expect(await waitFor(429, "7")).toBe(7);
  expect(await waitFor(529, "7")).toBe(7);
  expect(await waitFor(429, "3600")).toBe(60);
  expect(await waitFor(429, "0")).toBe(1);
  expect(await waitFor(429, "soon")).toBe(1);
});

test("a busy API that never clears is given up on within about two minutes, however long it asks for", async () => {
  const waitedFor = async (retryAfter: string) => {
    let waited = 0;
    const busy = new APICallError({ message: "", url: "", requestBodyValues: {}, statusCode: 429, responseHeaders: { "retry-after": retryAfter } });
    await gated(new Gate(1), () => Promise.reject(busy), async (ms) => void (waited += ms)).catch(() => {});
    return waited / 1000;
  };
  // 7 tries at a minute each was 6 minutes.
  for (const asked of ["", "20", "60", "3600"]) {
    const s = await waitedFor(asked);
    expect(s).toBeGreaterThan(60);
    expect(s).toBeLessThan(125);
  }
});

/** One generateText through the real model and SDK. The API answers its nth call with `api(n)`, else with "hi". No wait is real. */
async function callsAfter(api: (n: number) => Response | undefined) {
  const key = process.env.ANTHROPIC_API_KEY;
  let calls = 0;
  const waits: number[] = [];
  const answer = { type: "message", id: "m", model: "claude-haiku-5-5", role: "assistant", content: [{ type: "text", text: "hi" }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } };
  const realTimeout = globalThis.setTimeout;
  const wait = (ms = 0) => void (ms >= 1000 && waits.push(Math.floor(ms / 1000)));
  const spies = [
    spyOn(globalThis, "fetch").mockImplementation((async () => api(++calls) ?? Response.json(answer)) as unknown as typeof fetch),
    spyOn(Bun, "sleep").mockImplementation((async (ms: number) => wait(ms)) as typeof Bun.sleep), // gated's waits
    spyOn(globalThis, "setTimeout").mockImplementation(((f: () => void, ms?: number) => (wait(ms), realTimeout(f, 0))) as typeof setTimeout), // the AI SDK's
  ];
  process.env.ANTHROPIC_API_KEY = "test";
  try {
    const said = await generateText({ model: makeModel("claude-haiku-5-5"), prompt: "hi" }).then((r) => r.text, (e: Error) => e.message);
    return { calls, said, waits };
  } finally {
    for (const s of spies) s.mockRestore();
    if (key === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = key;
  }
}

const refusal = (status: number, error: object, headers?: Record<string, string>) => Response.json({ type: "error", error }, { status, headers });

// Both bodies: platform.claude.com/docs/en/api/rate-limits and /errors.
test("the monthly spending cap is asked once: no wait, and no retry from the AI SDK", async () => {
  const message = "You have reached your API usage limits: your organization has crossed its monthly API usage threshold, set based on your organization's API tier. You will regain access on 2026-09-01 at 00:00 UTC.";
  const cap = () => refusal(429, { type: "rate_limit_error", message, details: { error_code: "enforced_spend_limit_reached" } });
  expect(await callsAfter(cap)).toEqual({ calls: 1, said: message, waits: [] });
});

test("a spending limit you set is asked once, though its link says rate-limits", async () => {
  const message = "You have reached your specified API usage limits. See https://platform.claude.com/spending/rate-limits";
  expect(await callsAfter(() => refusal(400, { type: "invalid_request_error", message }))).toEqual({ calls: 1, said: message, waits: [] });
});

test("an ordinary 429 is still retried, a ramp limit's code included", async () => {
  const ramp = (n: number) => (n === 1 ? refusal(429, { type: "rate_limit_error", message: "Too fast.", details: { error_code: "ramp_limit_exceeded" } }, { "retry-after": "1" }) : undefined);
  expect(await callsAfter(ramp)).toEqual({ calls: 2, said: "hi", waits: [1] });
});

test("once gated gives up on a busy API, the AI SDK doesn't start its waits again", async () => {
  for (const status of [429, 529])
    expect(await callsAfter(() => refusal(status, { type: "overloaded_error", message: "Busy." }, { "retry-after": "60" }))).toEqual({ calls: 3, said: "Busy.", waits: [60, 60] });
});

test("a model id with a slash runs on OpenRouter; a bare one on Anthropic", () => {
  expect(viaOpenRouter("deepseek/deepseek-v4.1-flash")).toBe(true);
  expect(viaOpenRouter("anthropic/claude-haiku-5.5")).toBe(true);
  expect(viaOpenRouter("claude-haiku-5-5")).toBe(false);
});

test("the OpenRouter key comes from the terminal first, then the saved file, else a message that says where", () => {
  const home = mkdtempSync(join(tmpdir(), "home-"));
  expect(() => openRouterKey({}, home)).toThrow(/OPENROUTER_API_KEY.*openrouter\.key/);
  mkdirSync(join(home, ".config/job-screener"), { recursive: true });
  writeFileSync(join(home, ".config/job-screener/openrouter.key"), "from-file\n");
  expect(openRouterKey({}, home)).toBe("from-file");
  expect(openRouterKey({ OPENROUTER_API_KEY: "from-env" }, home)).toBe("from-env");
});

test("OpenRouter models report their cost too", () => {
  const u = new Usage("deepseek/deepseek-v4.1-flash");
  u.add({ inputTokens: 1_000_000, outputTokens: 1_000_000 } as never);
  expect(u.dollars).toBeCloseTo(0.53);
});
