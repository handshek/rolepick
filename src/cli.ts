#!/usr/bin/env bun
// bun run screen <board-url> [--max-jobs 10] [--max-credits 50] [--pages 3] [--model claude-haiku-5-5]

import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { LanguageModel } from "ai";
import type { TraceEvent } from "./types.ts";
import { Budget, ContextWeb, loadContextKey } from "./web.ts";
import { makeModel, Usage } from "./llm.ts";
import { Seen } from "./seen.ts";
import { screenBoard } from "./run.ts";
import { makeRunDir, terminal, writeOutputs } from "./report.ts";
import { LiveView } from "./ui.ts";
import { parseOptions, USAGE } from "./options.ts";

const parsed = parseOptions(Bun.argv.slice(2));
if (!parsed.ok) {
  if ("usage" in parsed) {
    console.log(USAGE);
    process.exit(parsed.exitCode);
  }
  console.error(`✖ ${parsed.error}`);
  process.exit(2);
}
const o = parsed.opts;

// Missing keys fail here, before the live view starts, as one line. A replay needs no Context.dev key.
const budget = new Budget(o.maxCredits);
const usage = new Usage(o.model);
let emit: (e: Omit<TraceEvent, "t">) => void = () => {};
let model: LanguageModel, web: ContextWeb;
try {
  model = makeModel(o.model);
  if (!o.cacheOnly) loadContextKey();
  web = new ContextWeb(budget, {
    onStart: (e) => emit({ kind: "web_start", call: e.kind, key: e.key }),
    onCall: (e) => emit({ ...e, kind: "web", call: e.kind }),
    cacheOnly: o.cacheOnly,
  });
} catch (e) {
  console.error(`✖ ${(e as Error).message}`);
  process.exit(2);
}

const dir = makeRunDir();
mkdirSync("data", { recursive: true });
const t0 = Date.now();
const view = new LiveView({ board: o.board, model: o.model, maxJobs: o.maxJobs, budget, usage, cacheOnly: o.cacheOnly });

// One stream of events: saved to trace.jsonl and shown live.
emit = (e) => {
  if (e.kind !== "web_start") appendFileSync(join(dir, "trace.jsonl"), JSON.stringify({ t: Date.now() - t0, ...e }) + "\n");
  view.on(e as { kind: string });
};
const seen = new Seen("data/seen.json", 14, { ignorePast: o.fresh, dryRun: o.cacheOnly });

view.start();
if (seen.warning) emit({ kind: "warning", message: seen.warning });
const report = await screenBoard(
  o.board,
  { web, model, modelId: o.model, profile: o.profile, seen, trace: emit, usage },
  { maxJobs: o.maxJobs, maxPages: o.pages, maxToolsPerJob: o.toolsPerJob, maxStepsPerJob: o.stepsPerJob, concurrency: o.concurrency },
);
view.stop();
seen.save();
writeOutputs(dir, report);
process.stdout.write(terminal(report, { balance: web.balance, reportPath: join(dir, "report.md"), cacheOnly: o.cacheOnly }));
process.exit(report.error || report.violations.length ? 1 : 0);
