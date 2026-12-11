// Model setup and token accounting. The model is a setting: Haiku while building, then compare.
// A bare id ("claude-haiku-5-5") goes to Anthropic. An id with a slash ("deepseek/deepseek-v4.1-flash") is an
// OpenRouter model: OpenRouter takes the same Anthropic-style requests at its own address, so no other SDK.

import { createAnthropic } from "@ai-sdk/anthropic";
import { wrapLanguageModel, type LanguageModel, type LanguageModelUsage } from "ai";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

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

/** The terminal's ANTHROPIC_API_KEY, else the key saved once in ~/.config/job-screener/anthropic.key. */
export function anthropicKey(env: Record<string, string | undefined> = process.env, home = homedir()): string {
  if (env.ANTHROPIC_API_KEY) return env.ANTHROPIC_API_KEY;
  const file = join(home, ".config/job-screener/anthropic.key");
  if (existsSync(file)) return readFileSync(file, "utf8").trim();
  throw new Error(`Set ANTHROPIC_API_KEY, or save the key once in ${file} (create one at console.anthropic.com)`);
}

/** The terminal's OPENROUTER_API_KEY, else the key saved once in ~/.config/job-screener/openrouter.key. */
export function openRouterKey(env: Record<string, string | undefined> = process.env, home = homedir()): string {
  if (env.OPENROUTER_API_KEY) return env.OPENROUTER_API_KEY;
  const file = join(home, ".config/job-screener/openrouter.key");
  if (existsSync(file)) return readFileSync(file, "utf8").trim();
  throw new Error(`Set OPENROUTER_API_KEY, or save the key once in ${file} (create one at openrouter.ai/keys)`);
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

/** Runs a call through the gate; when the API says it's busy, waits (1s, 2s, 4s… up to ~1 minute) and tries again. */
export async function gated<T>(gate: Gate, f: () => PromiseLike<T>, sleep = (ms: number) => Bun.sleep(ms)): Promise<T> {
  for (let wait = 1000; ; wait *= 2) {
    try {
      return await gate.run(f);
    } catch (e) {
      if (!isBusy(e) || wait > 32_000) throw e;
      await sleep(wait + Math.random() * 500);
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
