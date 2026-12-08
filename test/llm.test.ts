import { test, expect } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Gate, gated, isBusy, openRouterKey, Usage, viaOpenRouter } from "../src/llm.ts";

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
