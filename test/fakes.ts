// Test doubles: a fake web with planted pages, and a scripted model. No network, no credits.

import { MockLanguageModelV4 } from "ai/test";
import type { Page, SearchHit } from "../src/types.ts";
import { Budget, type Web } from "../src/web.ts";
import { screenBoards } from "../src/run.ts";

export class FakeWeb implements Web {
  calls: string[] = [];
  rawCalls: string[] = [];
  constructor(
    private pages: Record<string, string>,
    private searches: Record<string, SearchHit[]> = {},
    readonly budget = new Budget(100),
    private maps: Record<string, string[]> = {},
    /** Free plain fetches (feeds, raw HTML, job APIs): url -> body, or a function of the POST body. Missing = the fetch failed. */
    private raws: Record<string, string | ((postBody?: string) => string | undefined)> = {},
  ) {}
  /** Links to apply that are dead: url -> HTTP status. Every other link opens. */
  dead: Record<string, number> = {};
  async linkStatus(url: string) {
    const status = this.dead[url];
    return status ? { state: "dead" as const, status } : { state: "ok" as const, status: 200 };
  }
  async fetchRaw(url: string, opts: { body?: string } = {}): Promise<{ url: string; status: number; body: string } | null> {
    this.rawCalls.push(opts.body === undefined ? url : `POST ${url}`);
    const r = this.raws[url];
    const body = typeof r === "function" ? r(opts.body) : r;
    return body === undefined ? null : { url, status: 200, body };
  }
  async scrape(url: string, meter?: { credits: number }): Promise<Page> {
    this.budget.reserve();
    if (meter) meter.credits++;
    this.calls.push(`scrape ${url}`);
    const md = this.pages[url];
    if (md === undefined) throw new Error(`404 ${url}`);
    return { url, title: `title of ${url}`, markdown: md };
  }
  async search(q: string, meter?: { credits: number }): Promise<SearchHit[]> {
    this.budget.reserve();
    if (meter) meter.credits++;
    this.calls.push(`search ${q}`);
    return this.searches[q] ?? [];
  }
  async map(domain: string): Promise<string[]> {
    this.budget.reserve();
    this.calls.push(`map ${domain}`);
    return this.maps[domain] ?? [];
  }
}

const usage = {
  inputTokens: { total: 100, noCache: 100, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 20, text: 20, reasoning: undefined },
};

type Content = Array<{ type: "text"; text: string } | { type: "tool-call"; toolCallId: string; toolName: string; input: string }>;
let n = 0;

export const toolCall = (toolName: string, input: unknown) => ({ type: "tool-call" as const, toolCallId: `c${++n}`, toolName, input: JSON.stringify(input) });
export const json = (obj: unknown) => ({ type: "text" as const, text: JSON.stringify(obj) });

/** Flatten what the model was sent, so handlers (and tests) can inspect it as plain text. */
export function promptText(prompt: unknown): { system: string; all: string } {
  const msgs = prompt as Array<{ role: string; content: unknown }>;
  const text = (c: unknown): string =>
    typeof c === "string" ? c : Array.isArray(c) ? c.map((p: any) => p.text ?? (p.output ? JSON.stringify(p.output.value) : JSON.stringify(p.input ?? ""))).join("\n") : "";
  return { system: msgs.filter((m) => m.role === "system").map((m) => text(m.content)).join("\n"), all: msgs.map((m) => `${m.role}: ${text(m.content)}`).join("\n") };
}

/** A model whose every reply comes from `handler(system, fullText, callNumber)`. */
export function scriptedModel(handler: (system: string, all: string, i: number) => Content) {
  let i = 0;
  const seen: string[] = [];
  const model = new MockLanguageModelV4({
    doGenerate: async (opts: any) => {
      const { system, all } = promptText(opts.prompt);
      seen.push(all);
      const content = handler(system, all, i++);
      const hasTool = content.some((c) => c.type === "tool-call");
      return { content, finishReason: { unified: hasTool ? "tool-calls" : "stop", raw: undefined }, usage, warnings: [] } as any;
    },
  });
  return { model, seen };
}

/** Replies from a fixed list, in order (the last one repeats). */
export const sequence = (...steps: Content[]) => scriptedModel((_s, _a, i) => steps[Math.min(i, steps.length - 1)]!);

/** A run of one pasted board. */
export const screenBoard = (board: string, deps: Parameters<typeof screenBoards>[1], o: Parameters<typeof screenBoards>[2]) => screenBoards([{ name: board, url: board }], deps, o);
