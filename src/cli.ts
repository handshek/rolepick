#!/usr/bin/env bun
// bun run screen <board-url> [--max-jobs 10] [--max-credits 50] [--pages 3] [--model claude-haiku-5-5]

import { parseArgs } from "node:util";
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Profile, TraceEvent } from "./types.ts";
import { Budget, ContextWeb } from "./web.ts";
import { DEFAULT_MODEL, makeModel, Usage } from "./llm.ts";
import { Seen } from "./seen.ts";
import { screenBoard } from "./run.ts";
import { terminal, writeOutputs } from "./report.ts";
import { LiveView } from "./ui.ts";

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
    "cache-only": { type: "boolean", default: false },
    help: { type: "boolean", short: "h" },
  },
});

const board = positionals[0];
if (values.help || !board) {
  console.log("Usage: bun run screen <job-board-url> [--max-jobs 10] [--max-credits 50] [--pages 3] [--model claude-haiku-5-5] [--fresh] [--cache-only]\n  --fresh       recheck jobs checked in the last 14 days\n  --cache-only  replay pages saved in .cache/web; makes no Context.dev calls (0 credits)");
  process.exit(values.help ? 0 : 1);
}

const profile = JSON.parse(readFileSync(values.profile!, "utf8")) as Profile;
const dir = join("runs", new Date().toISOString().replace(/[:.]/g, "-"));
mkdirSync(dir, { recursive: true });
mkdirSync("data", { recursive: true });
const t0 = Date.now();
const budget = new Budget(Number(values["max-credits"]));
const usage = new Usage(values.model!);
const view = new LiveView({ board, model: values.model!, maxJobs: Number(values["max-jobs"]), budget, usage, cacheOnly: values["cache-only"] });

// One stream of events: saved to trace.jsonl and shown live.
const emit = (e: Omit<TraceEvent, "t">) => {
  if (e.kind !== "web_start") appendFileSync(join(dir, "trace.jsonl"), JSON.stringify({ t: Date.now() - t0, ...e }) + "\n");
  view.on(e as { kind: string });
};

const web = new ContextWeb(budget, {
  onStart: (e) => emit({ kind: "web_start", call: e.kind, key: e.key }),
  onCall: (e) => emit({ ...e, kind: "web", call: e.kind }),
  cacheOnly: values["cache-only"],
});
const seen = new Seen("data/seen.json", 14, { ignorePast: values.fresh, dryRun: values["cache-only"] });

view.start();
const report = await screenBoard(
  board,
  { web, model: makeModel(values.model), modelId: values.model!, profile, seen, trace: emit, usage },
  {
    maxJobs: Number(values["max-jobs"]),
    maxPages: Number(values.pages),
    maxToolsPerJob: Number(values["tools-per-job"]),
    maxStepsPerJob: Number(values["steps-per-job"]),
    concurrency: Number(values.concurrency),
  },
);
view.stop();
seen.save();
writeOutputs(dir, report);
process.stdout.write(terminal(report, { balance: web.balance, reportPath: join(dir, "report.md"), cacheOnly: values["cache-only"] }));
process.exit(report.error || report.violations.length ? 1 : 0);
