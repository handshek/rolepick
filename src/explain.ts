// The failures a person can fix themselves, in their words: a key refused, a balance run out, a spending limit
// reached, no network. The APIs' own messages ("invalid x-api-key", "Connection error.") don't say which service or
// what to do. Anything else is shown as it came.

import { viaOpenRouter } from "./llm.ts";

type Service = "Anthropic" | "OpenRouter" | "Context.dev";

const KEY: Record<Service, string> = {
  Anthropic: "ANTHROPIC_API_KEY or ~/.config/job-screener/anthropic.key",
  OpenRouter: "OPENROUTER_API_KEY or ~/.config/job-screener/openrouter.key",
  "Context.dev": "CONTEXT_DEV_API_KEY or ~/.config/context-dev/account1.key",
};

const refused = (s: Service) => `${s} refused the API key. Check ${KEY[s]}`;
const offline = (s: Service) => `Couldn't reach ${s}. Check the internet connection, then run it again`;

/** When a spending limit ends, from Anthropic's "You will regain access on 2026-09-01 at 00:00 UTC." */
const resets = (message: string) => /regain access on ([^.]+)/i.exec(message)?.[1] ?? "it resets";

/** Each known failure: the words that give it away, and what to say. `model` is the run's model service. */
const KNOWN: { test: RegExp; say: (model: Service, message: string) => string }[] = [
  { test: /reached your specified (workspace )?API usage limits/i, say: (_, m) => `You've reached the spending limit set in your Anthropic account. Raise it at platform.claude.com/spending/spend-limits, or wait until ${resets(m)}` },
  { test: /reached your API usage limits/i, say: (_, m) => `Your Anthropic account has reached its monthly spending cap. Ask for a higher tier at platform.claude.com/spending/rate-limits, or wait until ${resets(m)}` },
  { test: /credit balance is too low to access the Anthropic API/i, say: () => "Your Anthropic credit balance is too low. Add credit at console.anthropic.com/settings/billing, or use an OpenRouter model: --model anthropic/claude-haiku-5.5" },
  { test: /requires more credits|insufficient credits/i, say: () => "Your OpenRouter credit balance is too low. Add credit at openrouter.ai/settings/credits" },
  { test: /invalid x-api-key/i, say: () => refused("Anthropic") },
  { test: /missing authentication header|no auth credentials found|user not found/i, say: () => refused("OpenRouter") },
  { test: /^401 API key not found/i, say: () => refused("Context.dev") },
  { test: /cannot connect to API/i, say: (model) => offline(model) },
  { test: /^Connection error\.?$/, say: () => offline("Context.dev") },
];

/** A run's error in words a person can act on. `modelId` names the model's service. */
export function explainError(message: string, modelId: string): string {
  const model: Service = viaOpenRouter(modelId) ? "OpenRouter" : "Anthropic";
  return KNOWN.find((k) => k.test.test(message))?.say(model, message) ?? message;
}
