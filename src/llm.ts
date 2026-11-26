// Model setup and token accounting. The model is a setting: Haiku while building, then compare.

import { createAnthropic } from "@ai-sdk/anthropic";
import type { LanguageModel, LanguageModelUsage } from "ai";

export const DEFAULT_MODEL = "claude-haiku-5-5";

/** List prices, $ per million tokens (input, output). Used only to report cost. */
const PRICES: Record<string, [number, number]> = {
  "claude-haiku-5-5": [0.1, 0.5],
  "claude-sonnet-5-5": [2, 10],
  "claude-opus-5-5": [4, 20],
};

export function makeModel(id: string = DEFAULT_MODEL): LanguageModel {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error("Set ANTHROPIC_API_KEY (create one at console.anthropic.com)");
  return createAnthropic({})(id);
}

/** Counts tokens across every model call in a run. */
export class Usage {
  input = 0;
  output = 0;
  calls = 0;
  constructor(readonly modelId: string) {}
  add(u: LanguageModelUsage | undefined) {
    this.calls++;
    this.input += u?.inputTokens ?? 0;
    this.output += u?.outputTokens ?? 0;
  }
  get dollars(): number | undefined {
    const p = PRICES[this.modelId];
    return p ? (this.input * p[0] + this.output * p[1]) / 1e6 : undefined;
  }
}
