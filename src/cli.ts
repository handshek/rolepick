#!/usr/bin/env bun
// bun run screen <board-url> [--max-jobs 10] [--max-credits 50] [--pages 3] [--model claude-haiku-5-5]

import { parseArgs } from "node:util";
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Profile } from "./types.ts";
import { Budget, ContextWeb } from "./web.ts";
import { DEFAULT_MODEL, makeModel } from "./llm.ts";
import { Seen } from "./seen.ts";
import { screenBoard } from "./run.ts";
import { terminal, writeOutputs } from "./report.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    "max-jobs": { type: "string", default: "10" },
    "max-credits": { type: "string", default: "50" },
    pages: { type: "string", default: "3" },
    model: { type: "string", default: DEFAULT_MODEL },
    "tools-per-job": { type: "string", default: "6" },
    "steps-per-job": { type: "string", default: "10" },
    concurrency: { type: "string", default: "3" },
    profile: { type: "string", default: "profile.json" },
    fresh: { type: "boolean", default: false },
    help: { type: "boolean", short: "h" },
  },
});

const board = positionals[0];
if (values.help || !board) {
  console.log("Usage: bun run screen <job-board-url> [--max-jobs 10] [--max-credits 50] [--pages 3] [--model claude-haiku-5-5] [--fresh]");
  process.exit(board ? 0 : 1);
}

const profile = JSON.parse(readFileSync(values.profile!, "utf8")) as Profile;
const dir = join("runs", new Date().toISOString().replace(/[:.]/g, "-"));
mkdirSync(dir, { recursive: true });
mkdirSync("data", { recursive: true });
const t0 = Date.now();
const trace = (e: object) => appendFileSync(join(dir, "trace.jsonl"), JSON.stringify({ t: Date.now() - t0, ...e }) + "\n");

const web = new ContextWeb(new Budget(Number(values["max-credits"])), {
  onCall: (e) => {
    trace({ kind: "web", ...e });
    if (!e.cached) process.stderr.write(`  · ${e.kind} ${String(e.key).slice(0, 90)} (${e.credits} credit${e.credits === 1 ? "" : "s"})\n`);
  },
});
// --fresh: ignore (but still update) the seen-jobs memory.
const seen = new Seen(values.fresh ? "data/seen.fresh-run.json" : "data/seen.json");

console.error(`Screening ${board} with ${values.model}, up to ${values["max-jobs"]} deep checks, ${values["max-credits"]} credits max…`);
const report = await screenBoard(
  board,
  { web, model: makeModel(values.model), modelId: values.model!, profile, seen, trace },
  {
    maxJobs: Number(values["max-jobs"]),
    maxPages: Number(values.pages),
    maxToolsPerJob: Number(values["tools-per-job"]),
    maxStepsPerJob: Number(values["steps-per-job"]),
    concurrency: Number(values.concurrency),
  },
);
seen.save();
writeOutputs(dir, report);
console.log(terminal(report));
console.log(`  Context.dev balance: ${web.balance ?? "unknown"} · report: ${join(dir, "report.md")}`);
process.exit(report.error || report.violations.length ? 1 : 0);
