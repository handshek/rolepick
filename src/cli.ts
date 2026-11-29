#!/usr/bin/env bun
// job-screener <board-url> [--max-jobs 10] [--max-credits 50] [--pages 5] (see --help)
// (or `bun run screen <board-url>` inside the repo). Runs from any folder; files stay in the repo.

import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { LanguageModel } from "ai";
import type { TraceEvent } from "./types.ts";
import { Budget, ContextWeb, loadContextKey } from "./web.ts";
import { makeModel, Usage } from "./llm.ts";
import { Seen } from "./seen.ts";
import { screenBoards } from "./run.ts";
import { readBoard } from "./board.ts";
import { allBoards, loadSaved, pickedBoards, saveSaved, type BoardRef } from "./boards.ts";
import { pickBoards } from "./picker.ts";
import { urlKey } from "./verify.ts";
import { makeRunDir, terminal, writeOutputs } from "./report.ts";
import { LiveView } from "./ui.ts";
import { parseOptions, REPO, USAGE } from "./options.ts";

const parsed = parseOptions(Bun.argv.slice(2));
if (!parsed.ok) {
  if ("usage" in parsed) {
    (parsed.exitCode ? console.error : console.log)(USAGE);
    process.exit(parsed.exitCode);
  }
  console.error(`✖ ${parsed.error}`);
  process.exit(2);
}
const o = parsed.opts;
process.chdir(REPO); // runs/, data/ and .cache/ live in the repo, wherever the command was typed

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

// No link: the board checklist. It needs a person at a terminal; a script gets the help text.
const SAVED = "data/boards.json";
const saved = loadSaved(SAVED);
let refs: BoardRef[];
if (o.board) refs = [{ name: o.board, url: o.board }];
else if (!process.stdin.isTTY || !process.stderr.isTTY) {
  console.error(USAGE);
  process.exit(1);
} else {
  // Trying a pasted link reads its first page once (0-1 credits), on its own small cap.
  const tryWeb = new ContextWeb(new Budget(5), { cacheOnly: o.cacheOnly });
  const done = await pickBoards({
    boards: allBoards(pickedBoards(REPO), saved),
    selection: saved.selection,
    last: saved.last,
    maxJobs: o.maxJobs,
    maxCredits: o.maxCredits,
    tryBoard: async (url) => ({ jobs: (await readBoard(url, { web: tryWeb, model, usage, profile: o.profile, maxPages: 1, trace: () => {} })).jobs.length }),
  });
  const removed = new Set(done.removed.map(urlKey));
  saved.own = [...saved.own.filter((b) => !removed.has(urlKey(b.url))), ...done.own];
  saved.selection = saved.selection.filter((u) => !removed.has(urlKey(u)));
  if ("quit" in done) {
    saveSaved(SAVED, saved);
    process.stderr.write(" Nothing started.\n");
    process.exit(0);
  }
  saved.selection = done.boards.map((b) => b.url);
  saveSaved(SAVED, saved);
  refs = done.boards;
}

const dir = makeRunDir();
mkdirSync("data", { recursive: true });
const t0 = Date.now();
const view = new LiveView({ board: o.board ?? `${refs.length} board${refs.length === 1 ? "" : "s"}`, model: o.model, maxJobs: o.maxJobs, budget, usage, cacheOnly: o.cacheOnly, roles: o.roles });

// One stream of events: saved to trace.jsonl and shown live.
emit = (e) => {
  if (e.kind !== "web_start") appendFileSync(join(dir, "trace.jsonl"), JSON.stringify({ t: Date.now() - t0, ...e }) + "\n");
  view.on(e as { kind: string });
};
const seen = new Seen("data/seen.json", 14, { ignorePast: o.fresh, dryRun: o.cacheOnly });

// Ctrl+C once: start no new jobs and write the report with the finished ones. Twice: quit now.
const stop = new AbortController();
process.on("SIGINT", () => {
  if (stop.signal.aborted) {
    view.stop();
    process.stderr.write("\n Quit. Jobs still running were dropped.\n");
    process.exit(130);
  }
  stop.abort();
  emit({ kind: "warning", message: "stopping: writing the report with the jobs already finished (Ctrl+C again to quit now)" });
});

view.start();
if (seen.warning) emit({ kind: "warning", message: seen.warning });
const report = await screenBoards(
  refs,
  { web, model, modelId: o.model, profile: o.profile, seen, trace: emit, usage, signal: stop.signal },
  { maxJobs: o.maxJobs, maxPages: o.pages, maxToolsPerJob: o.toolsPerJob, maxStepsPerJob: o.stepsPerJob, concurrency: o.concurrency },
);
view.stop();
seen.save();
// Each board's result, for the "last: …" note in the checklist.
for (const b of report.boards ?? []) if (b.counts && !report.stopped) saved.last[urlKey(b.url)] = { at: report.startedAt, ...b.counts };
if (!o.cacheOnly) saveSaved(SAVED, saved);
writeOutputs(dir, report);
process.stdout.write(terminal(report, { balance: web.balance, reportPath: join(REPO, dir, "report.md"), cacheOnly: o.cacheOnly }));
process.exit(report.stopped ? 130 : report.error || report.violations.length ? 1 : 0);
