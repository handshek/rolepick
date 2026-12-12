#!/usr/bin/env bun
// job-screener [board-url] [--max-jobs 10] [--max-credits 50] [--pages 5] (see --help)
// job-screener web: the same, in a page on this computer.
// job-screener resume [run folder]: pick up a run whose process died (its terminal closed, a crash).
// job-screener service install|uninstall|status|logs: keep the page running from login (see service.ts).
// (or `bun run screen …` inside the repo). Runs from any folder; files stay in the repo.

import { watch } from "node:fs";
import { join, resolve } from "node:path";
import { allBoards, loadSaved, pickedBoards, saveSaved, type BoardRef } from "./boards.ts";
import { pickBoards } from "./picker.ts";
import { urlKey } from "./verify.ts";
import { terminal } from "./report.ts";
import { LiveView } from "./ui.ts";
import { parseOptions, REPO, USAGE } from "./options.ts";
import { SAVED, Session } from "./session.ts";
import { runCap } from "./estimate.ts";
import { DEFAULT_WHERE, phrases, type Where } from "./search.ts";
import { resumable } from "./past-runs.ts";
import type { RunReport } from "./run.ts";
import { parseService, runService, runsAsService, SERVICE_USAGE } from "./service.ts";

const args = Bun.argv.slice(2);
if (args[0] === "service") {
  const s = parseService(args.slice(1));
  if (s.ok) process.exit(await runService(s.command));
  if ("usage" in s) {
    (s.exitCode ? console.error : console.log)(SERVICE_USAGE);
    process.exit(s.exitCode);
  }
  console.error(`✖ ${s.error}`);
  process.exit(2);
}
const webMode = args[0] === "web";
const resumeMode = args[0] === "resume";
// `resume` may name the run's folder first; the rest are options, as for a run.
const runName = resumeMode && args[1] && !args[1].startsWith("-") ? args[1] : undefined;
const optArgs = webMode ? args.slice(1) : resumeMode ? args.slice(runName ? 2 : 1) : args;
const parsed = parseOptions(optArgs);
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
if (resumeMode) await resumeRun();

// Missing keys fail here, before anything starts, as one line.
let session: Session;
try {
  session = new Session(o);
} catch (e) {
  console.error(`✖ ${(e as Error).message}`);
  process.exit(2);
}

if (webMode) {
  if (o.board) {
    console.error("✖ job-screener web takes no board link: pick boards on the page");
    process.exit(2);
  }
  const { serve, RESTART } = await import("./server.ts");
  if (process.env.JOB_SCREENER_WORKER) await serve(o, { session, watch: true });
  else await supervise(RESTART);
} else {
  await terminalRun();
}

async function terminalRun() {
  // No link: the board checklist. It needs a person at a terminal; a script gets the help text.
  const saved = loadSaved(SAVED);
  let refs: BoardRef[];
  if (o.board) refs = [{ name: o.board, url: o.board }];
  else if (!process.stdin.isTTY || !process.stderr.isTTY) {
    console.error(USAGE);
    process.exit(1);
  } else {
    const done = await pickBoards({
      boards: allBoards(pickedBoards(REPO), saved),
      selection: saved.selection,
      last: saved.last,
      maxJobs: o.maxJobs,
      maxCredits: o.maxCredits,
      capSet: o.capSet,
      tryBoard: async (url) => ({ jobs: await session.tryBoard(url) }),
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
    saved.selectionByHand = true; // ticked in the checklist
    saveSaved(SAVED, saved);
    refs = done.boards;
  }

  if (refs.length > 1) session = new Session({ ...o, maxCredits: runCap(o.maxCredits, o.capSet, refs.length, o.maxJobs) });
  const s = session;
  await follow(s, { boards: refs, roles: o.roles, where: o.profile.where ?? DEFAULT_WHERE }, (listen, signal) => s.run(refs, listen, { signal }));
}

/** `job-screener resume`: the interrupted run, in its own mode, cap and model (unless --model names another). */
async function resumeRun(): Promise<never> {
  const run = resumable(join(REPO, "runs"), runName);
  if ("error" in run) {
    console.error(`✖ ${run.error}`);
    process.exit(1);
  }
  const r = run.record;
  const model = optArgs.some((a) => /^--model(=|$)/.test(a)) ? o.model : r.model;
  let s: Session;
  try {
    s = new Session({ ...o, model, maxCredits: r.creditCap, cacheOnly: r.cacheOnly });
  } catch (e) {
    console.error(`✖ ${(e as Error).message}`);
    process.exit(2);
  }
  return follow(s, { boards: r.boards, roles: r.roles, where: r.where, maxJobs: r.drawn?.picks.length }, (listen, signal) => s.resume(run.dir, listen, { signal }));
}

/** The live view while a run goes, Ctrl+C, then the summary and the exit code. */
async function follow(s: Session, what: { boards: BoardRef[]; roles?: string[]; where: Where; maxJobs?: number }, go: (listen: (e: object) => void, signal: AbortSignal) => Promise<{ report: RunReport; dir: string }>): Promise<never> {
  const n = what.boards.length;
  const board = n === 1 ? what.boards[0]!.url : `${n} boards`;
  const view = new LiveView({ board, model: s.o.model, maxJobs: what.maxJobs ?? s.o.maxJobs, budget: s.budget, usage: s.usage, cacheOnly: s.o.cacheOnly, roles: what.roles, where: phrases(what.where).fit });

  // Ctrl+C once: start no new jobs and write the report with the finished ones. Twice: quit now, and the run is left
  // interrupted for job-screener resume.
  const stop = new AbortController();
  process.on("SIGINT", () => {
    if (stop.signal.aborted) {
      view.stop();
      process.stderr.write("\n Quit. Jobs still running were dropped. To pick the run up again: job-screener resume\n");
      process.exit(130);
    }
    stop.abort();
    view.on({ kind: "warning", message: "stopping: writing the report with the jobs already finished (Ctrl+C again to quit now)" });
  });

  view.start();
  const { report, dir } = await go((e) => view.on(e as { kind: string }), stop.signal);
  view.stop();
  process.stdout.write(terminal(report, { balance: s.web.balance, reportPath: resolve(REPO, dir, "report.md"), cacheOnly: s.o.cacheOnly }));
  process.exit(report.stopped ? 130 : report.error || report.violations.length ? 1 : 0);
}

/**
 * `job-screener web` runs the server as a child process. When server code changes, the child exits
 * with RESTART once no run is going (see watchSource in server.ts) and this starts a fresh one on the
 * same port. Ctrl+C reaches both; the child decides what it means (stop the run, or quit). A restart into
 * code that doesn't start waits for the next change instead of ending the server.
 */
async function supervise(RESTART: number) {
  let port: number | undefined;
  // While a child runs, Ctrl+C is the child's to handle; while waiting for a fix, it quits.
  let waiting = false;
  process.on("SIGINT", () => {
    if (waiting) process.exit(130);
  });
  // Only the LaunchAgent (service.ts) sets JOB_SCREENER_SERVICE. Its log gets a time for each start, and a worker
  // that dies ends the supervisor too: launchd starts both again, at most every 10 s.
  const service = runsAsService();
  // Every worker after the first runs new server code, and says so.
  let restart = false;
  if (service) console.log(`${new Date().toISOString()} Starting job-screener web on http://localhost:${process.env.JOB_SCREENER_PORT}`);
  for (;;) {
    const child = Bun.spawn([process.execPath, import.meta.path, ...args], {
      stdio: ["inherit", "inherit", "inherit"],
      env: { ...process.env, JOB_SCREENER_WORKER: "1", ...(port ? { JOB_SCREENER_PORT: String(port) } : {}), ...(restart ? { JOB_SCREENER_RESTART: "1" } : {}) },
      ipc: (m: { port?: number }) => {
        if (m?.port) port = m.port;
      },
    });
    restart = true;
    const code = await child.exited;
    if (code === RESTART) continue;
    // A server that ran and then quit (Ctrl+C) ends here; so does one that never started.
    if (service || !port || code === 0 || code === 130 || child.signalCode) process.exit(code ?? 1);
    // A restart into code that doesn't start (an edit half done): wait for the next change and try again.
    console.error("\nThe new server code didn't start. Waiting for the next change in src/ (Ctrl+C quits).");
    waiting = true;
    await nextChange(join(REPO, "src"));
    waiting = false;
  }
}

/** Resolves on the next .ts change in `dir`, a little after the last write of a burst. */
function nextChange(dir: string): Promise<void> {
  return new Promise((done) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const w = watch(dir, { recursive: true }, (_e, f) => {
      if (!String(f ?? "").endsWith(".ts")) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        w.close();
        done();
      }, 300);
    });
  });
}
