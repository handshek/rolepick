// What a Context.dev read costs and where it is written down: the local cache, the credit charge and the ledger.

import { describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Budget, ContextWeb, Gate, type Meter } from "../src/web.ts";

type Answer = { credits?: number; fail?: Error };

/** A Context.dev that answers each scrape and search with `answer()`, counting the calls it receives. */
function fakeContextDev(answer: () => Answer = () => ({ credits: 1 })) {
  const sent: string[] = [];
  const meta = (a: Answer) => (a.credits === undefined ? undefined : { credits_consumed: a.credits, credits_remaining: 900 });
  const scrape = async ({ url }: { url: string }) => {
    sent.push(`scrape ${url}`);
    const a = answer();
    if (a.fail) throw a.fail;
    return { url, markdown: { success: true, data: `page ${url}` }, metadata: { title: "T" }, key_metadata: meta(a) };
  };
  const search = async ({ query }: { query: string }) => {
    sent.push(`search ${query}`);
    const a = answer();
    if (a.fail) throw a.fail;
    return { results: [], key_metadata: meta(a) };
  };
  return { client: { web: { scrape, search } }, sent };
}

function setup(answer?: () => Answer, opts: { cacheDir?: string; cacheOnly?: boolean } = {}) {
  const dir = opts.cacheDir ?? mkdtempSync(join(tmpdir(), "js-ctx-"));
  const { client, sent } = fakeContextDev(answer);
  const calls: Record<string, unknown>[] = [];
  const budget = new Budget(10);
  const ledgerFile = join(dir, "ledger.jsonl");
  const w = new ContextWeb(budget, { cacheDir: dir, ledger: ledgerFile, apiKey: "unused", client: client as never, gate: new Gate(5), cacheOnly: opts.cacheOnly, onCall: (e) => calls.push(e) });
  const ledger = () => {
    try {
      return readFileSync(ledgerFile, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
    } catch {
      return [];
    }
  };
  return { w, sent, calls, budget, ledger, dir };
}

const URL_A = "https://board.example.com/jobs";

describe("the local cache", () => {
  test("the same page twice in a day is paid for once; the second read comes from disk for 0 credits", async () => {
    const { w, sent, calls, budget, ledger } = setup();
    const first = await w.scrape(URL_A);
    const second = await w.scrape(URL_A);
    expect(second).toEqual(first);
    expect(sent).toEqual([`scrape ${URL_A}`]);
    expect(budget.spent).toBe(1);
    expect(ledger().map((l) => [l.kind, l.key, l.credits])).toEqual([["scrape", URL_A, 1]]);
    expect(calls.at(-1)).toEqual({ kind: "scrape", key: URL_A, credits: 0, cached: true });
  });

  test("a page cached more than a day ago is read and paid for again, but a replay still uses it", async () => {
    const { w, sent, budget, dir } = setup();
    await w.scrape(URL_A);
    const file = join(dir, readdirSync(dir).find((f) => f.endsWith(".json"))!);
    const old = JSON.parse(readFileSync(file, "utf8"));
    writeFileSync(file, JSON.stringify({ ...old, at: Date.now() - 2 * 24 * 60 * 60 * 1000 }));

    const replay = setup(() => ({ fail: new Error("a replay must not call Context.dev") }), { cacheDir: dir, cacheOnly: true });
    expect((await replay.w.scrape(URL_A)).markdown).toBe(`page ${URL_A}`);
    expect(replay.sent).toEqual([]);

    await w.scrape(URL_A);
    expect(sent).toEqual([`scrape ${URL_A}`, `scrape ${URL_A}`]);
    expect(budget.spent).toBe(2);
  });

  test("a replay with nothing cached fails the read, says why, and spends nothing", async () => {
    const { w, sent, calls, budget } = setup(undefined, { cacheOnly: true });
    await expect(w.scrape(URL_A)).rejects.toThrow("not in the local cache (--cache-only makes no paid calls)");
    expect(sent).toEqual([]);
    expect(budget.spent).toBe(0);
    expect(calls).toEqual([{ kind: "scrape", key: URL_A, credits: 0, cached: false, ok: false, error: "not in the local cache (--cache-only makes no paid calls)" }]);
  });
});

describe("the charge", () => {
  test("what Context.dev says it charged is what the run, the job's meter and the ledger count", async () => {
    const { w, budget, ledger } = setup(() => ({ credits: 3 }));
    const meter: Meter = { credits: 0 };
    await w.scrape(URL_A, meter);
    expect(budget.spent).toBe(3);
    expect(meter.credits).toBe(3);
    expect(w.balance).toBe(900);
    const [line] = ledger();
    expect([line.kind, line.key, line.credits, line.balance, line.error]).toEqual(["scrape", URL_A, 3, 900, undefined]);
  });

  test("a failed read still costs 1 credit, and the ledger keeps its error", async () => {
    const fail = Object.assign(new Error("500 server error"), { status: 500 });
    const { w, budget, ledger, calls } = setup(() => ({ fail }));
    await expect(w.scrape(URL_A)).rejects.toThrow("500 server error");
    expect(budget.spent).toBe(1);
    expect(ledger().map((l) => [l.credits, l.error])).toEqual([[1, "500 server error"]]);
    expect(calls.at(-1)).toMatchObject({ kind: "scrape", key: URL_A, credits: 1, cached: false, ok: false, error: "500 server error" });
  });

  test("a rejected key costs nothing", async () => {
    const { w, budget, ledger } = setup(() => ({ fail: Object.assign(new Error("401 bad key"), { status: 401 }) }));
    await expect(w.scrape(URL_A)).rejects.toThrow("401 bad key");
    expect(budget.spent).toBe(0);
    expect(ledger().map((l) => l.credits)).toEqual([0]);
  });

  test("a search with no results and no stated charge costs nothing", async () => {
    const { w, budget, ledger } = setup(() => ({}));
    expect(await w.search("ai engineer remote")).toEqual([]);
    expect(budget.spent).toBe(0);
    expect(ledger().map((l) => [l.kind, l.key, l.credits])).toEqual([["search", "ai engineer remote", 0]]);
  });

  test("a call the cap can't cover is refused before it goes out", async () => {
    const { w, sent, budget } = setup();
    budget.spent = budget.max;
    await expect(w.scrape(URL_A)).rejects.toThrow("credit cap reached (10/10)");
    expect(sent).toEqual([]);
  });
});
