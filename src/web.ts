// The only file that talks to Context.dev. Everything else depends on the small `Web`
// interface, so tests can swap in a fake web with planted pages (see test/fakes.ts).
//
// Three jobs live here:
//   1. Budget: refuse a call before it would go over the run's credit cap.
//   2. Cache: the same URL or query within 24h is served from disk for 0 credits.
//      Context.dev charges for its own cache hits, so this local cache is what saves credits.
//   3. Ledger: one line per paid call in data/ledger.jsonl, so spend can be audited.

import ContextDev from "context.dev";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, appendFileSync, existsSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { Page, SearchHit } from "./types.ts";
import { publicFetch } from "./public-fetch.ts";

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
}

const DAY = 24 * 60 * 60 * 1000;
const RAW_MAX = 8_000_000; // chars; We Work Remotely's category feed is 2 MB

export class ContextWeb implements Web {
  private _client?: ContextDev;
  /** Made on the first paid call, so a --cache-only replay needs no key. */
  private get client(): ContextDev {
    return (this._client ??= new ContextDev({ apiKey: this.opts.apiKey ?? loadContextKey(), timeout: 120_000, maxRetries: 1 }));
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
    const hit = readCache<Raw>(file);
    if (hit && (this.opts.cacheOnly || Date.now() - hit.at < DAY)) {
      this.opts.onCall?.({ kind: "raw", key: url, credits: 0, cached: true });
      return hit.value;
    }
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

  private async cached<T>(kind: string, key: string, meter: Meter | undefined, fetcher: () => Promise<{ credits: number; value: T }>): Promise<T> {
    const file = this.cacheFile(kind, key);
    const hit = readCache<T>(file);
    if (hit) {
      if (this.opts.cacheOnly || Date.now() - hit.at < DAY) {
        this.opts.onCall?.({ kind, key, credits: 0, cached: true });
        return hit.value;
      }
    }
    if (this.opts.cacheOnly) {
      const error = "not in the local cache (--cache-only makes no paid calls)";
      this.opts.onCall?.({ kind, key, credits: 0, cached: false, ok: false, error });
      throw new Error(error);
    }
    this.budget.reserve();
    this.opts.onStart?.({ kind, key });
    const t0 = Date.now();
    // A failed request may still be charged (a 404 page costs 1), so count 1 on failure.
    let credits = 1;
    let error: string | undefined;
    try {
      const { credits: c, value } = await fetcher();
      credits = c;
      writeAtomic(file, JSON.stringify({ at: Date.now(), value }));
      return value;
    } catch (e) {
      error = (e as Error).message;
      // A rejected key is refused before any work, so nothing was charged.
      if ((e as { status?: number }).status === 401) credits = 0;
      throw e;
    } finally {
      this.budget.settle(credits);
      if (meter) meter.credits += credits;
      const line = { ts: new Date().toISOString(), kind, key, credits, ms: Date.now() - t0, balance: this.balance, ...(error ? { error } : {}) };
      appendFileSync(this.opts.ledger ?? "data/ledger.jsonl", JSON.stringify(line) + "\n");
      this.opts.onCall?.({ ...line, cached: false, ok: !error });
    }
  }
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

/** Write to a temp file, then rename: a crash leaves the old file or the new one, never half of one. */
export function writeAtomic(file: string, text: string) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, file);
}

export function loadContextKey(): string {
  if (process.env.CONTEXT_DEV_API_KEY) return process.env.CONTEXT_DEV_API_KEY;
  const file = join(homedir(), ".config/context-dev/account1.key");
  if (existsSync(file)) return readFileSync(file, "utf8").trim();
  throw new Error("Set CONTEXT_DEV_API_KEY (or put the key in ~/.config/context-dev/account1.key)");
}
