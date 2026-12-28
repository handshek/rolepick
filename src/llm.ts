// Model setup and token accounting. The model is a setting: Haiku while building, then compare.
// A bare id ("claude-haiku-5-5") goes to Anthropic. An id with a slash ("deepseek/deepseek-v4.1-flash") is an
// OpenRouter model: OpenRouter takes the same Anthropic-style requests at its own address, so no other SDK.

import { createAnthropic } from "@ai-sdk/anthropic";
import { wrapLanguageModel, type APICallError, type LanguageModel, type LanguageModelUsage } from "ai";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { sleep as pause } from "./runtime.ts";

export const DEFAULT_MODEL = "claude-haiku-5-5";

/** List prices, $ per million tokens (input, output). Used only to report cost. OpenRouter's from its models list, 2026-12-08. */
const PRICES: Record<string, [number, number]> = {
  "claude-haiku-5-5": [0.1, 0.5],
  "claude-sonnet-5-5": [2, 10],
  "claude-opus-5-5": [4, 20],
  "anthropic/claude-haiku-5.5": [0.1, 0.5],
  "openai/gpt-6-luna": [0.1, 0.5],
  "deepseek/deepseek-v4.1-flash": [0.05, 0.48],
  "deepseek/deepseek-v4.1-flash-1017": [0.02, 0.2],
};

const OPENROUTER = "https://openrouter.ai/api/v1";

/** An OpenRouter model id has a slash: "deepseek/deepseek-v4.1-flash", "anthropic/claude-haiku-5.5". */
export const viaOpenRouter = (id: string) => id.includes("/");

/** Where each model key is saved, under the home folder. `rolepick keys` writes these (keys.ts). */
export const ANTHROPIC_KEY_FILE = ".config/job-screener/anthropic.key";
export const OPENROUTER_KEY_FILE = ".config/job-screener/openrouter.key";
/** The model provider chosen in `rolepick keys`, when both keys are saved: "anthropic" or "openrouter". */
export const PROVIDER_FILE = ".config/job-screener/provider";

/** A key from the terminal's variable, else from its file under the home folder. An empty file is no key. */
export function savedKey(env: Record<string, string | undefined>, name: string, home: string, file: string): string | undefined {
  if (env[name]) return env[name];
  const path = join(home, file);
  if (!existsSync(path)) return undefined;
  return readFileSync(path, "utf8").trim() || undefined;
}

/** The terminal's ANTHROPIC_API_KEY, else the key saved once in ~/.config/job-screener/anthropic.key. */
export function anthropicKey(env: Record<string, string | undefined> = process.env, home = homedir()): string {
  const key = savedKey(env, "ANTHROPIC_API_KEY", home, ANTHROPIC_KEY_FILE);
  if (key) return key;
  throw new Error(`Set ANTHROPIC_API_KEY, or save the key once in ${join(home, ANTHROPIC_KEY_FILE)} (or run rolepick keys)`);
}

/** The terminal's OPENROUTER_API_KEY, else the key saved once in ~/.config/job-screener/openrouter.key. */
export function openRouterKey(env: Record<string, string | undefined> = process.env, home = homedir()): string {
  const key = savedKey(env, "OPENROUTER_API_KEY", home, OPENROUTER_KEY_FILE);
  if (key) return key;
  throw new Error(`Set OPENROUTER_API_KEY, or save the key once in ${join(home, OPENROUTER_KEY_FILE)} (or run rolepick keys)`);
}

/** The model OpenRouter runs when only an OpenRouter key is saved. */
export const DEFAULT_OPENROUTER_MODEL = "anthropic/claude-haiku-5.5";

/**
 * The model when --model isn't given: the provider chosen in `rolepick keys` if its key is there, else Anthropic's
 * when there's an Anthropic key, else the same model on OpenRouter when there's an OpenRouter key.
 */
export function defaultModel(env: Record<string, string | undefined> = process.env, home = homedir()): string {
  const anthropic = !!savedKey(env, "ANTHROPIC_API_KEY", home, ANTHROPIC_KEY_FILE);
  const openRouter = !!savedKey(env, "OPENROUTER_API_KEY", home, OPENROUTER_KEY_FILE);
  const chosen = savedKey({}, "", home, PROVIDER_FILE);
  if (chosen === "openrouter" && openRouter) return DEFAULT_OPENROUTER_MODEL;
  if (anthropic) return DEFAULT_MODEL;
  if (openRouter) return DEFAULT_OPENROUTER_MODEL;
  return DEFAULT_MODEL;
}

/**
 * At most this many model calls in flight, across the whole process. A run reads every board at
 * once and each board's page is cut into pieces read in parallel, so 41 boards made well over a
 * hundred calls at the same moment, past the account's limit on simultaneous requests, and half the
 * boards failed. Calls past the limit wait their turn instead.
 */
export const MAX_CALLS_AT_ONCE = 6;

/** A first-come, first-served limit on how many calls run at once. */
export class Gate {
  private active = 0;
  private queue: (() => void)[] = [];
  constructor(readonly max: number) {}
  async run<T>(f: () => PromiseLike<T>): Promise<T> {
    if (this.active >= this.max) await new Promise<void>((r) => this.queue.push(r));
    else this.active++;
    try {
      return await f();
    } finally {
      const next = this.queue.shift();
      if (next) next();
      else this.active--;
    }
  }
}

/** The API's "too many requests at once", "rate limited" or "overloaded": worth waiting out. */
export function isBusy(e: unknown): boolean {
  const status = (e as { statusCode?: number })?.statusCode;
  return status === 429 || status === 529 || /concurrent requests|rate.?limit|overloaded/i.test(String((e as Error)?.message ?? e));
}

/**
 * The account's spending limit: no wait clears it. The month's cap is a 429 like any rate limit, told apart by its code
 * (platform.claude.com/docs/en/api/rate-limits#reaching-your-spend-cap). A limit you set yourself is a 400 with only words.
 */
export const isSpendLimit = (e: unknown): boolean =>
  (e as { data?: { error?: { details?: { error_code?: string } } } })?.data?.error?.details?.error_code === "enforced_spend_limit_reached" ||
  /reached your (specified (workspace )?)?API usage limits/i.test(String((e as Error)?.message ?? e)) ||
  (e instanceof Error && e.cause !== undefined && isSpendLimit(e.cause)); // as gated throws it

/** The longest one wait the API may ask for, and the waiting in all after which a call gives up. */
const MAX_WAIT_MS = 60_000;

/** The wait the API asks for in its retry-after header, in ms; 0 when it doesn't say. */
const askedWait = (e: unknown) => Math.min((Number((e as APICallError)?.responseHeaders?.["retry-after"]) || 0) * 1000, MAX_WAIT_MS);

/**
 * Runs a call through the gate; when the API says it's busy, waits (1s, 2s, 4s… or longer if it asks) and tries again,
 * until it has waited over a minute. A spending limit isn't tried again. Either way it gives up with a plain Error,
 * because generateText retries every 429 and 529 that reaches it as the AI SDK's own APICallError.
 */
export async function gated<T>(gate: Gate, f: () => PromiseLike<T>, sleep = (ms: number) => pause(ms)): Promise<T> {
  let waited = 0;
  for (let wait = 1000; ; wait *= 2) {
    try {
      return await gate.run(f);
    } catch (e) {
      if (isSpendLimit(e) || (isBusy(e) && waited > MAX_WAIT_MS)) throw new Error((e as Error).message, { cause: e });
      if (!isBusy(e)) throw e;
      const ms = Math.max(wait, askedWait(e));
      waited += ms;
      await sleep(ms + Math.random() * 500);
    }
  }
}

const gate = new Gate(MAX_CALLS_AT_ONCE);

export function makeModel(id: string = DEFAULT_MODEL): LanguageModel {
  return wrapLanguageModel({
    model: (viaOpenRouter(id) ? createAnthropic({ baseURL: OPENROUTER, authToken: openRouterKey() }) : createAnthropic({ apiKey: anthropicKey() }))(id),
    middleware: { wrapGenerate: ({ doGenerate }) => gated(gate, doGenerate), wrapStream: ({ doStream }) => gated(gate, doStream) },
  });
}

/** Counts tokens across every model call in a run. */
export class Usage {
  input = 0;
  output = 0;
  calls = 0;
  /** Called after every model call is counted. */
  onChange?: () => void;
  constructor(readonly modelId: string) {}
  add(u: LanguageModelUsage | undefined) {
    this.calls++;
    this.input += u?.inputTokens ?? 0;
    this.output += u?.outputTokens ?? 0;
    this.onChange?.();
  }
  get dollars(): number | undefined {
    const p = PRICES[this.modelId];
    return p ? (this.input * p[0] + this.output * p[1]) / 1e6 : undefined;
  }
}
