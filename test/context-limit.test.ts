// Context.dev caps how many requests an organization has in flight at once (2 on Free, 10 on Developer, and so on;
// docs.context.dev/optimization/rate-limits). Over the cap it answers 429, charges nothing, and names the cap.
// A run never shows that as a failed board: calls wait their turn, and a 429 waits and goes again.

import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Budget, ContextWeb, Gate } from "../src/web.ts";

/** A 429 as the Context.dev SDK throws it. */
function busy(limit: number) {
  return Object.assign(new Error(`429 Organization concurrency limit exceeded: ${limit} requests can run at once.`), {
    status: 429,
    headers: new Headers({ "x-ratelimit-limit": String(limit), "x-ratelimit-mode": "concurrency", "retry-after": "0" }),
  });
}

/** A Context.dev that allows `limit` requests at once and answers each after `ms`. */
function fakeContextDev(limit: number, ms = 20) {
  let inFlight = 0;
  const seen = { most: 0, refused: 0, served: 0 };
  const scrape = async ({ url }: { url: string }) => {
    if (inFlight >= limit) {
      seen.refused++;
      throw busy(limit);
    }
    inFlight++;
    seen.most = Math.max(seen.most, inFlight);
    await Bun.sleep(ms);
    inFlight--;
    seen.served++;
    return { url, markdown: { success: true, data: `page ${url}` }, metadata: { title: "" }, key_metadata: { credits_consumed: 1, credits_remaining: 100 } };
  };
  return { client: { web: { scrape } }, seen };
}

function web(client: unknown, gate: Gate, budget = new Budget(100), busyFor?: number) {
  const dir = mkdtempSync(join(tmpdir(), "js-limit-"));
  const calls: Record<string, unknown>[] = [];
  const w = new ContextWeb(budget, { cacheDir: dir, ledger: join(dir, "ledger.jsonl"), apiKey: "unused", client: client as never, gate, busyFor, onCall: (e) => calls.push(e) });
  return { w, calls, budget, ledger: () => readFileSync(join(dir, "ledger.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) };
}

const urls = (n: number, tag: string) => Array.from({ length: n }, (_, i) => `https://board.example.com/${tag}/${i}`);

describe("Context.dev's limit on requests at once", () => {
  test("twelve reads from two boards at once never go over the limit, and every one succeeds", async () => {
    const { client, seen } = fakeContextDev(5);
    const gate = new Gate(5);
    const a = web(client, gate);
    const b = web(client, gate);
    const pages = await Promise.all([...urls(6, "a").map((u) => a.w.scrape(u)), ...urls(6, "b").map((u) => b.w.scrape(u))]);
    expect(pages).toHaveLength(12);
    expect(seen.most).toBeLessThanOrEqual(5);
    expect(seen.refused).toBe(0);
    expect([...a.calls, ...b.calls].every((c) => c.ok === true)).toBe(true);
  });

  test("a 429 waits and goes again, costs nothing, and teaches the gate the plan's limit", async () => {
    // The plan allows 2; the gate starts higher, as it would on an account it hasn't heard from yet.
    const { client, seen } = fakeContextDev(2);
    const gate = new Gate(5);
    const { w, calls, budget, ledger } = web(client, gate);
    const pages = await Promise.all(urls(8, "c").map((u) => w.scrape(u)));
    expect(pages).toHaveLength(8);
    expect(seen.served).toBe(8);
    expect(gate.size).toBe(2);
    // Only the pages read cost a credit; the refusals cost none and were never shown as failures.
    expect(budget.spent).toBe(8);
    expect(calls.filter((c) => c.ok === false)).toEqual([]);
    expect(ledger().filter((l) => l.error)).toEqual([]);
  });

  test("a 429 that never clears ends as one plain line, and costs nothing", async () => {
    const always = { web: { scrape: async () => { throw busy(5); } } };
    const { w, budget } = web(always, new Gate(5), new Budget(10), 300);
    const t0 = Date.now();
    await expect(w.scrape("https://board.example.com/x")).rejects.toThrow("Context.dev stayed busy, so this page wasn't read.");
    expect(Date.now() - t0).toBeLessThan(5000);
    expect(budget.spent).toBe(0);
  });

  test("reads still waiting for a turn when the run stops never go out, and cost nothing", async () => {
    const { client, seen } = fakeContextDev(1, 100);
    const { w, budget } = web(client, new Gate(1));
    const reads = urls(4, "d").map((u) => w.scrape(u).then(() => "read", () => "refused"));
    await Bun.sleep(30);
    budget.stop();
    expect(await Promise.all(reads)).toEqual(["read", "refused", "refused", "refused"]);
    expect(seen.served).toBe(1);
    expect(budget.spent).toBe(1);
  });
});

test("a read that never reaches Context.dev (offline) costs nothing (live: '1/50 credits' with the network down)", async () => {
  const { APIConnectionError } = await import("context.dev");
  const client = { web: { scrape: async () => { throw new APIConnectionError({ cause: new Error("ECONNREFUSED") }); } } };
  const { w, budget, ledger } = web(client, new Gate(5));
  await w.scrape("https://board.example.com/jobs").catch(() => {});
  expect(budget.spent).toBe(0);
  expect(ledger().map((l) => l.credits)).toEqual([0]);
});
