// What a person sees when a key, a balance or the network fails (2026-12-12): one line that says which service
// and what to do, once. Before, the terminal printed the API's own words twice ("✖ invalid x-api-key").

import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { APICallError } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { screenBoards } from "../src/run.ts";
import { terminal } from "../src/report.ts";
import { LiveView } from "../src/ui.ts";
import { Seen } from "../src/seen.ts";
import { Budget } from "../src/web.ts";
import { Usage } from "../src/llm.ts";
import { FakeWeb } from "./fakes.ts";

const BOARD = "https://board.example.com/jobs";
const profile = { about: "", roles: ["frontend engineer"], levels: [], notLevels: [], location: "x", pay: "x" };

/** A one-board run whose model answers every call with `fail`, or whose board read fails with `boardError`. */
async function run(o: { modelId: string; fail?: Error; boardError?: string }) {
  const web = new FakeWeb(o.boardError ? {} : { [BOARD]: "# Jobs\n- [Frontend Engineer](https://board.example.com/job/1)" });
  if (o.boardError) web.scrape = async () => Promise.reject(new Error(o.boardError));
  const model = new MockLanguageModelV4({ doGenerate: async () => Promise.reject(o.fail ?? new Error("unused")) });
  const seen = new Seen(join(mkdtempSync(join(tmpdir(), "js-errors-")), "seen.json"));
  let text = "";
  const out = { isTTY: true, columns: 100, rows: 30, write: (s: string) => ((text += s), true) };
  const view = new LiveView({ board: BOARD, model: o.modelId, maxJobs: 2, budget: web.budget, usage: new Usage(o.modelId), out });
  view.start();
  const report = await screenBoards([{ name: BOARD, url: BOARD }], { web, model, modelId: o.modelId, profile, seen, trace: (e) => view.on(e as { kind: string }) }, { maxJobs: 2, maxPages: 1, maxToolsPerJob: 2, maxStepsPerJob: 3, concurrency: 1 });
  view.stop();
  const screen = (text + terminal(report)).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/\s+/g, " ");
  return { error: report.error, screen };
}

const apiError = (statusCode: number, message: string, url: string) => new APICallError({ message, url, requestBodyValues: {}, statusCode, isRetryable: false });

describe("a run the model or Context.dev refuses says which and how to fix it, once", () => {
  test("Anthropic balance too low (live: the default key, Dec 12)", async () => {
    const { error, screen } = await run({ modelId: "claude-haiku-5-5", fail: apiError(400, "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.", "https://api.anthropic.com/v1/messages") });
    const said = "Your Anthropic credit balance is too low. Add credit at console.anthropic.com/settings/billing, or use an OpenRouter model: --model anthropic/claude-haiku-5.5";
    expect(error).toBe(said);
    expect(screen.split(said)).toHaveLength(2);
  });

  test("a spending limit you set at Anthropic, for the account or a workspace, says when it resets", async () => {
    for (const which of ["", "workspace "]) {
      const { error } = await run({ modelId: "claude-haiku-5-5", fail: apiError(400, `You have reached your specified ${which}API usage limits. You will regain access on 2027-01-01 at 00:00 UTC.`, "https://api.anthropic.com/v1/messages") });
      expect(error).toBe("You've reached the spending limit set in your Anthropic account. Raise it at platform.claude.com/spending/spend-limits, or wait until 2027-01-01 at 00:00 UTC");
    }
    const { error } = await run({ modelId: "claude-haiku-5-5", fail: apiError(400, "You have reached your specified API usage limits.", "https://api.anthropic.com/v1/messages") });
    expect(error).toBe("You've reached the spending limit set in your Anthropic account. Raise it at platform.claude.com/spending/spend-limits, or wait until it resets");
  });

  test("Anthropic's monthly cap for the account's tier", async () => {
    const { error } = await run({ modelId: "claude-haiku-5-5", fail: apiError(429, "You have reached your API usage limits: your organization has crossed its monthly API usage threshold, set based on your organization's API tier. You will regain access on 2026-09-01 at 00:00 UTC.", "https://api.anthropic.com/v1/messages") });
    expect(error).toBe("Your Anthropic account has reached its monthly spending cap. Ask for a higher tier at platform.claude.com/spending/rate-limits, or wait until 2026-09-01 at 00:00 UTC");
  });

  test("a wrong key, for each service", async () => {
    expect((await run({ modelId: "claude-haiku-5-5", fail: apiError(401, "invalid x-api-key", "https://api.anthropic.com/v1/messages") })).error).toBe(
      "Anthropic refused the API key. Check ANTHROPIC_API_KEY or ~/.config/job-screener/anthropic.key",
    );
    expect((await run({ modelId: "anthropic/claude-haiku-5.5", fail: apiError(401, "Missing Authentication header", "https://openrouter.ai/api/v1/messages") })).error).toBe(
      "OpenRouter refused the API key. Check OPENROUTER_API_KEY or ~/.config/job-screener/openrouter.key",
    );
    expect((await run({ modelId: "claude-haiku-5-5", boardError: "401 API key not found, are you sure you have the correct API key? Please check your API key on https://context.dev/dashboard or contact hello@context.dev if the error persists." })).error).toBe(
      "Context.dev refused the API key. Check CONTEXT_DEV_API_KEY or ~/.config/context-dev/account1.key",
    );
  });

  test("OpenRouter balance too low", async () => {
    const { error } = await run({ modelId: "anthropic/claude-haiku-5.5", fail: apiError(402, "This request requires more credits, or fewer max_tokens. You requested up to 8000 tokens, but can only afford 120.", "https://openrouter.ai/api/v1/messages") });
    expect(error).toBe("Your OpenRouter credit balance is too low. Add credit at openrouter.ai/settings/credits");
  });

  test("offline: the model's API, or Context.dev, can't be reached", async () => {
    expect((await run({ modelId: "anthropic/claude-haiku-5.5", fail: apiError(0, "Cannot connect to API: ECONNREFUSED: Unable to connect. Is the computer able to access the url?", "https://openrouter.ai/api/v1/messages") })).error).toBe(
      "Couldn't reach OpenRouter. Check the internet connection, then run it again",
    );
    expect((await run({ modelId: "claude-haiku-5-5", boardError: "Connection error." })).error).toBe("Couldn't reach Context.dev. Check the internet connection, then run it again");
  });

  test("an error it doesn't know is shown as it came", async () => {
    expect((await run({ modelId: "claude-haiku-5-5", boardError: "404 https://board.example.com/jobs" })).error).toBe("404 https://board.example.com/jobs");
  });
});
