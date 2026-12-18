// The only file that talks to Context.dev. Everything else depends on the small `Web`
// interface, so tests can swap in a fake web with planted pages (see test/fakes.ts).
//
// Four jobs live here:
//   1. Budget: refuse a call before it would go over the run's credit cap.
//   2. Cache: the same URL or query within 24h is served from disk for 0 credits.
//      Context.dev charges for its own cache hits, so this local cache is what saves credits.
//   3. Ledger: one line per paid call in data/ledger.jsonl, so spend can be audited.
//   4. Gate: no more requests at once than the plan allows, and a 429 is waited out.

import ContextDev from "context.dev";
import { createHash } from "node:crypto";
import { readFileSync, appendFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Page, SearchHit } from "./types.ts";
import { publicFetch } from "./public-fetch.ts";
import { sleep } from "./runtime.ts";
import { writeAtomic } from "./write-atomic.ts";

/** Per-job credit counter. The run's Budget is shared by jobs running in parallel, so it can't tell them apart. */
export type Meter = { credits: number };

export interface Web {
  scrape(url: string, meter?: Meter): Promise<Page>;
  search(query: string, meter?: Meter): Promise<SearchHit[]>;
  /** Job-looking URLs on a domain, from its sitemap. */
  map(domain: string, urlRegex?: string): Promise<string[]>;
  /**
   * A plain, free GET (no Context.dev, no credits): for feeds and for peeking at a page's raw HTML
   * before paying to read it. null when it fails or isn't 2xx. Pages built by JavaScript come back
   * nearly empty, so callers treat "no jobs in it" as "can't tell", never as "no jobs".
   */
  fetchRaw(url: string, opts?: RawOptions): Promise<Raw | null>;
  /**
   * Whether a link to apply still opens: a plain, free, uncached GET. "dead" only for a definite
   * 404 or 410 (or Greenhouse's redirect to `?error=true`); a block (403), a timeout or anything
   * else is "unknown", never dead. Optional: test fakes without it check nothing.
   */
  linkStatus?(url: string): Promise<{ state: "ok" | "dead" | "unknown"; status?: number }>;
  readonly budget: Budget;
}

export type Raw = { url: string; status: number; body: string };
/** body: send it as a JSON POST (Workday's job list). max: a larger size cap, in chars (Ashby's list is 15 MB). */
export type RawOptions = { body?: string; max?: number };

export class BudgetError extends Error {}

export class Budget {
  spent = 0;
  /** A stopped run's budget: nothing more goes out, even a read already waiting for its turn. */
  stopped = false;
  /** Called after every change to `spent`. */
  onChange?: () => void;
  constructor(readonly max: number) {
    // NaN would make every `spent + 1 > max` check false: no cap at all.
    if (!Number.isInteger(max) || max < 0) throw new Error(`credit cap must be a whole number of 0 or more, got ${max}`);
  }
  get left() {
    return this.max - this.spent;
  }
  /**
   * Every Context.dev call we make costs 1 credit (scrape, map, or search with 10 results).
   * Reserve it BEFORE the call, so jobs checked in parallel can't both spend the last credit.
   */
  reserve() {
    if (this.spent + 1 > this.max) throw new BudgetError(`credit cap reached (${this.spent}/${this.max})`);
    this.spent += 1;
    this.onChange?.();
  }
  /** After the call: correct the reservation to what Context.dev actually charged. */
  settle(actual: number) {
    this.spent += actual - 1;
    this.onChange?.();
  }
  stop() {
    this.stopped = true;
  }
}

/**
 * How many Context.dev requests are in flight at once. The plan caps it for the whole organization (Free 2,
 * Developer 10, Pro 100; docs.context.dev/optimization/rate-limits) and answers 429 over it. One gate for the
 * process, so the boards and the checks of a run, and a pasted board's first read, all wait their turn in it.
 * A 429 states the cap, and the gate takes that size.
 */
export class Gate {
  private running = 0;
  private waiting: (() => void)[] = [];
  constructor(public size: number) {}

  async run<T>(fn: () => Promise<T>): Promise<T> {
    while (this.running >= this.size) await new Promise<void>((go) => this.waiting.push(go));
    this.running++;
    try {
      return await fn();
    } finally {
      this.running--;
      this.waiting.shift()?.();
    }
  }

  resize(n: number) {
    if (!Number.isInteger(n) || n < 1) return;
    this.size = n;
    for (let free = n - this.running; free > 0 && this.waiting.length; free--) this.waiting.shift()!();
  }
}

/** The account's cap until a 429 says otherwise. */
export const contextDevGate = new Gate(5);

/** How long a read keeps waiting out 429s before it gives up. */
const BUSY_FOR = 5 * 60_000;

/** A 429 from Context.dev: the wait it asks for, in ms, and the cap it states. Undefined for any other error. */
function busyAnswer(e: unknown): { wait: number; limit?: number } | undefined {
  const err = e as { status?: number; headers?: { get?: (k: string) => string | null }; message?: string };
  if (err?.status !== 429) return undefined;
  const header = (k: string) => err.headers?.get?.(k) ?? undefined;
  const limit = Number(header("x-ratelimit-limit") ?? /(\d+) requests can run at once/.exec(err.message ?? "")?.[1]) || undefined;
  const after = Number(header("retry-after"));
  const reset = Number(header("x-ratelimit-reset"));
  const wait = Number.isFinite(after) && header("retry-after") !== undefined ? after * 1000 : Number.isFinite(reset) && reset > 0 ? reset * 1000 - Date.now() : 1000;
  return { wait: Math.min(Math.max(wait, 0), 30_000), limit: header("x-ratelimit-mode") === "concurrency" || /at once/.test(err.message ?? "") ? limit : undefined };
}

type ContextClient = Pick<ContextDev, "web">;

const DAY = 24 * 60 * 60 * 1000;
const RAW_MAX = 8_000_000; // chars; We Work Remotely's category feed is 2 MB

export class ContextWeb implements Web {
  private _client?: ContextClient;
  /** Made on the first paid call, so a --cache-only replay needs no key. */
  private get client(): ContextClient {
    return (this._client ??= this.opts.client ?? new ContextDev({ apiKey: this.opts.apiKey ?? loadContextKey(), timeout: 120_000, maxRetries: 1 }));
  }
  /** Remaining balance as last reported by Context.dev (free to read; comes with every response). */
  balance?: number;

  constructor(
    readonly budget: Budget,
    private opts: {
      cacheDir?: string;
      ledger?: string;
      apiKey?: string;
      /** Before a paid call goes out (cache misses only). */
      onStart?: (e: { kind: string; key: string }) => void;
      /** After every call: cached hits, paid successes and paid failures. */
      onCall?: (e: Record<string, unknown>) => void;
      /** Serve only from the local cache (any age) and never call Context.dev: free replays of real pages. */
      cacheOnly?: boolean;
      /** Tests: a Context.dev of their own, a gate of their own, and a shorter wait for a 429 to clear. */
      client?: ContextClient;
      gate?: Gate;
      busyFor?: number;
    } = {},
  ) {}

  async scrape(url: string, meter?: Meter): Promise<Page> {
    return this.cached("scrape", url, meter, async () => {
      const r = await this.client.web.scrape({ url, formats: { markdown: true } });
      this.note(r.key_metadata);
      const md = r.markdown?.data;
      if (!r.markdown?.success || typeof md !== "string") throw new Error(`could not read ${url}: ${r.markdown?.message ?? "no markdown"}`);
      return { credits: r.key_metadata?.credits_consumed ?? 1, value: { url: r.url || url, title: r.metadata?.title ?? "", markdown: md } };
    });
  }

  async search(query: string, meter?: Meter): Promise<SearchHit[]> {
    return this.cached("search", query, meter, async () => {
      const r = await this.client.web.search({ query, numResults: 10 });
      this.note(r.key_metadata);
      const hits = r.results.map((x) => ({ title: x.title, url: x.url, description: x.description ?? "" }));
      return { credits: r.key_metadata?.credits_consumed ?? (hits.length ? 1 : 0), value: hits };
    });
  }

  async map(domain: string, urlRegex?: string): Promise<string[]> {
    return this.cached("map", `${domain} ${urlRegex ?? ""}`, undefined, async () => {
      const r = await this.client.web.mapUrls({ domain, maxLinks: 500, ...(urlRegex ? { urlRegex } : {}) });
      this.note(r.key_metadata);
      return { credits: r.key_metadata?.credits_consumed ?? 1, value: r.urls.map((u) => u.url) };
    });
  }

  async fetchRaw(url: string, opts: RawOptions = {}): Promise<Raw | null> {
    const file = this.cacheFile("raw", opts.body === undefined ? url : `${url}|${opts.body}`);
    const hit = this.fromCache<Raw>(file, "raw", url);
    if (hit) return hit.value;
    if (this.opts.cacheOnly) return null; // a replay makes no calls at all, paid or free
    const t0 = Date.now();
    try {
      // A generic client name: nothing about the person running it.
      const headers: Record<string, string> = { "user-agent": "Mozilla/5.0 (compatible; job-screener)", accept: "*/*" };
      if (opts.body !== undefined) headers["content-type"] = "application/json";
      const r = await publicFetch(url, { method: opts.body === undefined ? "GET" : "POST", body: opts.body, headers, signal: AbortSignal.timeout(30_000) });
      const body = r.ok ? (await r.text()).slice(0, opts.max ?? RAW_MAX) : "";
      this.opts.onCall?.({ kind: "raw", key: url, credits: 0, cached: false, ok: r.ok, status: r.status, ms: Date.now() - t0 });
      if (!r.ok) return null;
      const value = { url: r.url || url, status: r.status, body };
      writeAtomic(file, JSON.stringify({ at: Date.now(), value }));
      return value;
    } catch (e) {
      this.opts.onCall?.({ kind: "raw", key: url, credits: 0, cached: false, ok: false, error: (e as Error).message });
      return null;
    }
  }

  async linkStatus(url: string): Promise<{ state: "ok" | "dead" | "unknown"; status?: number }> {
    if (this.opts.cacheOnly) return { state: "unknown" }; // a replay makes no calls
    try {
      // A plain browser name, like any visitor's; some job sites turn away unknown clients.
      const r = await publicFetch(url, { headers: { "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36", accept: "text/html,*/*" }, signal: AbortSignal.timeout(15_000) });
      await r.body?.cancel();
      this.opts.onCall?.({ kind: "raw", key: `link ${url}`, credits: 0, cached: false, ok: r.ok, status: r.status });
      if (r.status === 404 || r.status === 410) return { state: "dead", status: r.status };
      if (/[?&]error=true\b/.test(r.url) && /greenhouse\.io/.test(r.url)) return { state: "dead", status: r.status }; // Greenhouse's "job not found"
      return { state: r.ok ? "ok" : "unknown", status: r.status };
    } catch {
      return { state: "unknown" };
    }
  }

  private cacheFile(kind: string, key: string) {
    return join(this.opts.cacheDir ?? ".cache/web", createHash("sha1").update(`${kind}|${key}`).digest("hex") + ".json");
  }

  private note(meta?: { credits_remaining?: number }) {
    if (typeof meta?.credits_remaining === "number") this.balance = meta.credits_remaining;
  }

  /** A cached answer, if it is under a day old (any age in a replay). */
  private fromCache<T>(file: string, kind: string, key: string): { value: T } | undefined {
    const hit = readCache<T>(file);
    if (!hit || (!this.opts.cacheOnly && Date.now() - hit.at >= DAY)) return undefined;
    this.opts.onCall?.({ kind, key, credits: 0, cached: true });
    return hit;
  }

  /** From the cache, or one paid call: a credit reserved first, the charge settled after, and a line in the ledger. */
  private async cached<T>(kind: string, key: string, meter: Meter | undefined, fetcher: () => Promise<{ credits: number; value: T }>): Promise<T> {
    const file = this.cacheFile(kind, key);
    const hit = this.fromCache<T>(file, kind, key);
    if (hit) return hit.value;
    if (this.opts.cacheOnly) {
      const error = "not in the local cache (--cache-only makes no paid calls)";
      this.opts.onCall?.({ kind, key, credits: 0, cached: false, ok: false, error });
      throw new Error(error);
    }
    this.budget.reserve();
    let t0 = 0;
    // A failed request may still be charged (a 404 page costs 1), so count 1 on failure.
    let credits = 1;
    let error: string | undefined;
    try {
      const answer = await this.waitOutBusy(async () => {
        if (this.budget.stopped) throw Object.assign(new Error("the run was stopped"), { unsent: true });
        if (!t0) {
          t0 = Date.now();
          this.opts.onStart?.({ kind, key });
        }
        return fetcher();
      });
      credits = answer.credits;
      writeAtomic(file, JSON.stringify({ at: Date.now(), value: answer.value }));
      return answer.value;
    } catch (e) {
      error = (e as Error).message;
      if (isFree(e)) credits = 0;
      throw e;
    } finally {
      this.budget.settle(credits);
      if (meter) meter.credits += credits;
      if (t0) {
        const line = { ts: new Date().toISOString(), kind, key, credits, ms: Date.now() - t0, balance: this.balance, ...(error ? { error } : {}) };
        appendFileSync(this.opts.ledger ?? "data/ledger.jsonl", JSON.stringify(line) + "\n");
        this.opts.onCall?.({ ...line, cached: false, ok: !error });
      }
    }
  }

  /**
   * Sends through the gate. A 429 (another process on the same account, or a cap lower than the gate thought) costs
   * nothing: wait as long as it asks, and send again, for up to BUSY_FOR.
   */
  private async waitOutBusy<R>(send: () => Promise<R>): Promise<R> {
    const gate = this.opts.gate ?? contextDevGate;
    const giveUp = Date.now() + (this.opts.busyFor ?? BUSY_FOR);
    for (;;) {
      try {
        return await gate.run(send);
      } catch (e) {
        const busy = busyAnswer(e);
        if (!busy) throw e;
        if (busy.limit) gate.resize(busy.limit);
        if (Date.now() + busy.wait > giveUp) throw Object.assign(new Error("Context.dev stayed busy, so this page wasn't read."), { status: 429 });
        await sleep(busy.wait + Math.random() * 250);
      }
    }
  }
}

/**
 * Nothing is charged for a request never sent or never connected, a rejected key, or a 429
 * (docs.context.dev/account/credits). A timeout may have reached Context.dev, so it still counts.
 */
function isFree(e: unknown): boolean {
  const status = (e as { status?: number }).status;
  const unsent = (e as { unsent?: boolean }).unsent || (e instanceof ContextDev.APIConnectionError && !(e instanceof ContextDev.APIConnectionTimeoutError));
  return !!unsent || status === 401 || status === 429;
}

/** A cache file a crash left half-written counts as a miss (it gets rewritten on the next paid read). */
function readCache<T>(file: string): { at: number; value: T } | undefined {
  if (!existsSync(file)) return undefined;
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
}

/** Where the Context.dev key is saved, under the home folder. `rolepick keys` writes it (keys.ts). */
export const CONTEXT_KEY_FILE = ".config/context-dev/account1.key";

export function loadContextKey(env: Record<string, string | undefined> = process.env, home = homedir()): string {
  if (env.CONTEXT_DEV_API_KEY) return env.CONTEXT_DEV_API_KEY;
  const file = join(home, CONTEXT_KEY_FILE);
  const key = existsSync(file) ? readFileSync(file, "utf8").trim() : "";
  if (key) return key;
  throw new Error(`Set CONTEXT_DEV_API_KEY (or put the key in ~/${CONTEXT_KEY_FILE}, or run rolepick keys)`);
}
