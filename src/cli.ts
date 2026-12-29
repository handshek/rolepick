#!/usr/bin/env bun
// rolepick: at a terminal, asks for missing keys, search limits, then whether to run here or in the browser.
// rolepick screen [board-url] [--max-jobs 10] [--max-credits 50] [--pages 5] (see --help): the terminal run.
// rolepick web: the same, in a page on this computer.
// rolepick resume [run folder]: pick up a run whose process died (its terminal closed, a crash).
// rolepick keys: change the keys saved on this computer (keys.ts).
// rolepick profile: change the roles and countries the terminal looks for (profile.ts).
// rolepick forget: delete the keys, runs and profile saved on this computer (forget.ts).
// rolepick service install|uninstall|status|logs: keep the page running from login (see service.ts).
// (`bun run screen …` is the same inside the repo.) Runs from any folder; files stay in
// the data folder: the repo for a checkout, ~/.rolepick for an installed package (options.ts).

import { existsSync, mkdirSync, readFileSync, watch } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { createColors } from "picocolors";
import { allBoards, loadSaved, pickedBoards, saveSaved, type BoardRef } from "./boards.ts";
import { askDepth, chooseDepth, depthFlags } from "./depth.ts";
import { checkBoardAddress } from "./public-fetch.ts";
import { pickBoards } from "./picker.ts";
import { urlKey } from "./verify.ts";
import { writeAtomic } from "./write-atomic.ts";
import { terminal } from "./report.ts";
import { LiveView } from "./ui.ts";
import { DATA, parseOptions, REPO, USAGE, type Options } from "./options.ts";
import { SAVED, Session } from "./session.ts";
import { runCap } from "./estimate.ts";
import { cleanWhere, DEFAULT_WHERE, phrases, type Region, type Where } from "./search.ts";
import { askProfile, saveProfile, withAnswers } from "./profile.ts";
import type { Profile } from "./types.ts";
import { resumable } from "./past-runs.ts";
import type { RunReport } from "./run.ts";
import { parseService, runService, runsAsService, SERVICE_USAGE } from "./service.ts";
import { choose, introFor, KeyReader, missingKeys, missingMessage, needFor, Quit, setupKeys } from "./keys.ts";
import { defaultModel } from "./llm.ts";
import { spawn } from "./runtime.ts";
import { fileURLToPath } from "node:url";
import { forget, leftovers } from "./forget.ts";

const argv = process.argv.slice(2);
if (argv[0] === "service") {
  const s = parseService(argv.slice(1));
  if (s.ok) process.exit(await runService(s.command));
  if ("usage" in s) {
    (s.exitCode ? console.error : console.log)(SERVICE_USAGE);
    process.exit(s.exitCode);
  }
  console.error(`✖ ${s.error}`);
  process.exit(2);
}
const tty = !!process.stdin.isTTY && !!process.stderr.isTTY;
const color = !("NO_COLOR" in process.env);
const io = { input: process.stdin, out: process.stderr };
if (argv[0] === "keys") await changeKeys();
if (argv[0] === "profile") await changeProfile();
if (argv[0] === "forget") await forgetAll();

// `rolepick` alone, at a terminal, asks where to run. Any word or option after it says, and skips the question.
const asks = argv.length === 0 && tty && !process.env.JOB_SCREENER_WORKER;
let webMode = argv[0] === "web";
const resumeMode = argv[0] === "resume";
// `screen` names the terminal run; without it, a link or options alone mean the same.
const args = argv[0] === "screen" ? argv.slice(1) : argv;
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
useDataFolder();
if (resumeMode) await resumeRun();
if (!process.env.JOB_SCREENER_WORKER) await askForKeys(o);
const promptForLimits = !process.env.JOB_SCREENER_WORKER && !runsAsService() && askDepth(tty, optArgs);
const launchLimits = promptForLimits && (asks || (webMode && !o.board)) ? await limitsOrQuit() : undefined;
if (launchLimits) Object.assign(o, launchLimits, { capSet: true });
if (asks) webMode = (await chooseWhere()) === "browser";
if (!webMode && o.needsProfile) await askForProfile(o);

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
    console.error("✖ rolepick web takes no board link: pick boards on the page");
    process.exit(2);
  }
  const { serve, RESTART } = await import("./server.ts");
  if (process.env.JOB_SCREENER_WORKER) {
    // The IPC channel to the supervisor closes however the supervisor ends, SIGKILL included, so the worker never
    // outlives it and keeps the port.
    process.on("disconnect", () => process.exit(0));
    await serve(o, { session, watch: true });
  } else await supervise(RESTART, ["web", ...(launchLimits ? depthFlags(launchLimits) : []), ...optArgs]);
} else {
  await terminalRun();
}

async function limitsOrQuit(boards?: number) {
  const limits = await chooseDepth(io, boards, color);
  if (limits) return limits;
  process.stderr.write(" Nothing started.\n");
  process.exit(0);
}

async function terminalRun() {
  // No link: the board checklist. It needs a person at a terminal; a script gets the help text.
  const interactive = promptForLimits && !launchLimits;
  const saved = loadSaved(SAVED);
  let refs: BoardRef[];
  if (o.board) {
    try {
      await checkBoardAddress(o.board, o.cacheOnly);
    } catch (e) {
      console.error(`✖ ${(e as Error).message}`);
      process.exit(2);
    }
    refs = [{ name: o.board, url: o.board }];
  } else if (!process.stdin.isTTY || !process.stderr.isTTY) {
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
      chooseLimits: interactive,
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

  if (interactive) {
    const limits = await limitsOrQuit(refs.length);
    session = new Session({ ...o, ...limits, capSet: true });
  } else if (refs.length > 1 && !o.capSet) {
    session = new Session({ ...o, maxCredits: runCap(o.maxCredits, o.capSet, refs.length, o.maxJobs) });
  }
  const s = session;
  await follow(s, { boards: refs, roles: o.roles, where: o.profile.where ?? DEFAULT_WHERE }, (listen, signal) => s.run(refs, listen, { signal }));
}

/** `rolepick resume`: the interrupted run, in its own mode, cap and model (unless --model names another). */
async function resumeRun(): Promise<never> {
  const run = resumable(join(DATA, "runs"), runName);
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
  return follow(s, { boards: r.boards, roles: r.roles, where: r.where, maxJobs: r.drawn?.picks.length ?? r.limits?.maxJobs }, (listen, signal) => s.resume(run.dir, listen, { signal }));
}

/** The live view while a run goes, Ctrl+C, then the summary and the exit code. */
async function follow(s: Session, what: { boards: BoardRef[]; roles?: string[]; where: Where; maxJobs?: number }, go: (listen: (e: object) => void, signal: AbortSignal) => Promise<{ report: RunReport; dir: string }>): Promise<never> {
  const n = what.boards.length;
  const board = n === 1 ? what.boards[0]!.url : `${n} boards`;
  const view = new LiveView({ board, model: s.o.model, maxJobs: what.maxJobs ?? s.o.maxJobs, budget: s.budget, usage: s.usage, cacheOnly: s.o.cacheOnly, roles: what.roles, where: phrases(what.where).fit });

  // Ctrl+C once: start no new jobs and write the report with the finished ones. Twice: quit now, and the run is left
  // interrupted for rolepick resume.
  const stop = new AbortController();
  const input = process.stdin;
  const browsing = tty && n > 1 && process.env.TERM !== "dumb";
  const interrupt = () => {
    if (stop.signal.aborted) {
      if (browsing) input.setRawMode(false);
      view.stop();
      process.stderr.write("\n Quit. Jobs still running were dropped. To pick the run up again: rolepick resume\n");
      process.exit(130);
    }
    stop.abort();
    view.on({ kind: "warning", message: "stopping: writing the report with the jobs already finished (Ctrl+C again to quit now)" });
  };
  process.on("SIGINT", interrupt);

  // Scroll long board lists and open the reserve. In raw mode Ctrl+C arrives as a byte.
  const key = (data: Buffer | string) => {
    if (String(data).includes("\x03")) interrupt();
    else view.key(String(data));
  };
  if (browsing) {
    input.setRawMode(true);
    input.on("data", key);
    input.resume();
  }
  view.start();
  const { report, dir } = await go((e) => view.on(e as { kind: string }), stop.signal).finally(() => {
    if (browsing) {
      input.off("data", key);
      input.setRawMode(false);
      input.pause();
    }
    view.stop();
  });
  process.stdout.write(terminal(report, { balance: s.web.balance, reportPath: resolve(DATA, dir, "report.md"), cacheOnly: s.o.cacheOnly }));
  process.exit(report.stopped ? 130 : report.error || report.violations.length ? 1 : 0);
}

/**
 * `rolepick web` runs the server as a child process. When server code changes, the child exits
 * with RESTART once no run is going (see watchSource in server.ts) and this starts a fresh one on the
 * same port. Ctrl+C reaches both; the child decides what it means (stop the run, or quit). A restart into
 * code that doesn't start waits for the next change instead of ending the server.
 */
async function supervise(RESTART: number, args: string[]) {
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
  if (service) console.log(`${new Date().toISOString()} Starting rolepick web on http://localhost:${process.env.JOB_SCREENER_PORT}`);
  for (;;) {
    const child = spawn([process.execPath, fileURLToPath(import.meta.url), ...args], {
      stdio: "inherit",
      env: { ...process.env, JOB_SCREENER_WORKER: "1", ...(port ? { JOB_SCREENER_PORT: String(port) } : {}), ...(restart ? { JOB_SCREENER_RESTART: "1" } : {}) },
      ipc: (msg) => {
        const m = msg as { port?: number } | undefined;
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

/** Runs, data/ and the page cache are written in the data folder, wherever the command was typed. */
function useDataFolder() {
  mkdirSync(DATA, { recursive: true });
  process.chdir(DATA);
}

/** The first terminal run of an installed RolePick: the roles and countries to look for, saved in the data folder. */
async function askForProfile(o: Options) {
  if (!tty) {
    console.error(`✖ No profile yet. Run rolepick profile in a terminal, or pass --role "AI engineer" (and --country de).`);
    process.exit(2);
  }
  const a = await askOrQuit({ roles: [], regions: [] });
  const p = withAnswers(undefined, a);
  saveProfile(join(DATA, "profile.json"), p);
  const countryGiven = optArgs.some((x) => /^--country(=|$)/.test(x));
  o.profile = countryGiven ? { ...p, where: o.profile.where } : p;
  o.needsProfile = false;
  process.stderr.write(`\n ${createColors(color).green("✔")} Saved. ${createColors(color).dim("rolepick profile changes it.")}\n`);
}

/** `rolepick profile`: the roles and countries again, the saved ones ticked. Everything else in the profile stays. */
async function changeProfile(): Promise<never> {
  if (argv.length > 1) {
    console.error(`✖ rolepick profile takes nothing after it, got "${argv.slice(1).join(" ")}"`);
    process.exit(2);
  }
  if (!tty) {
    console.error("✖ rolepick profile asks in a terminal. In a script, pass --role and --country, or --profile FILE.");
    process.exit(2);
  }
  const file = join(DATA, "profile.json");
  let now: Profile | undefined;
  try {
    now = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Profile) : undefined;
  } catch {
    console.error(`✖ ${file} isn't valid JSON. Fix it or remove it, then run rolepick profile again.`);
    process.exit(2);
  }
  // A profile with no "where" has always meant remote from India (DEFAULT_WHERE).
  const a = await askOrQuit({ roles: now?.roles ?? [], regions: now ? cleanWhere(now.where ?? DEFAULT_WHERE).regions : [] });
  mkdirSync(DATA, { recursive: true });
  saveProfile(file, withAnswers(now, a));
  process.stderr.write(`\n ${createColors(color).green("✔")} Saved to ${file.replace(homedir(), "~")}.\n`);
  process.exit(0);
}

/** `rolepick forget`: lists what RolePick saved on this computer, and deletes it once you say yes (or with --yes). */
async function forgetAll(): Promise<never> {
  const rest = argv.slice(1);
  const yes = rest.some((x) => x === "--yes" || x === "-y");
  const extra = rest.filter((x) => x !== "--yes" && x !== "-y");
  if (extra.length) {
    console.error(`✖ rolepick forget takes only --yes, got "${extra.join(" ")}"`);
    process.exit(2);
  }
  const c = createColors(color);
  const where = { data: DATA, repo: REPO, home: homedir() };
  const paths = leftovers(where);
  const inEnv = ["CONTEXT_DEV_API_KEY", "ANTHROPIC_API_KEY", "OPENROUTER_API_KEY"].filter((v) => process.env[v]);
  const envLine = inEnv.length ? ` ${c.dim(`${inEnv.join(" and ")} ${inEnv.length > 1 ? "are" : "is"} set in your shell, not by RolePick, so ${inEnv.length > 1 ? "they stay" : "it stays"}.`)}\n` : "";
  if (!paths.length) {
    process.stderr.write(` Nothing from RolePick is saved on this computer.\n${envLine}`);
    process.exit(0);
  }
  process.stderr.write(`\n ${c.bold("RolePick saved these on this computer:")}\n${paths.map((p) => `   ${p.startsWith(homedir() + "/") ? "~" + p.slice(homedir().length) : p}`).join("\n")}\n\n`);
  if (!yes) {
    if (!tty) {
      console.error("✖ rolepick forget asks first, in a terminal. In a script, run rolepick forget --yes.");
      process.exit(2);
    }
    const keys = new KeyReader(io);
    let go = false;
    try {
      go = (await choose<"keep" | "delete">(keys, process.stderr, { question: "Delete them?", options: [{ id: "keep", label: "No, keep them" }, { id: "delete", label: "Yes, delete them" }], color, quit: true })) === "delete";
    } catch (e) {
      if (!(e instanceof Quit)) throw e;
    } finally {
      keys.close();
    }
    if (!go) {
      process.stderr.write(" Nothing deleted.\n");
      process.exit(0);
    }
  }
  forget(paths, where);
  process.stderr.write(`\n ${c.green("✔")} Deleted.${DATA === REPO ? " The runs in this checkout stay." : ""}\n${envLine}`);
  process.exit(0);
}

async function askOrQuit(now: { roles: string[]; regions: Region[] }) {
  try {
    return await askProfile(io, now, color);
  } catch (e) {
    if (!(e instanceof Quit)) throw e;
    process.stderr.write(" Nothing saved.\n");
    process.exit(130);
  }
}

/** The keys this run is missing, asked for at a terminal. A script gets one line naming the variables to set. */
async function askForKeys(o: Options) {
  const need = needFor(o);
  const missing = missingKeys(need);
  if (!missing.length) return;
  if (!tty) {
    console.error(`✖ ${missingMessage(missing)}`);
    process.exit(2);
  }
  const c = createColors(color);
  process.stderr.write(`\n ${c.bold(introFor(missing))}\n`);
  try {
    await setupKeys({ need, io, color });
  } catch (e) {
    if (!(e instanceof Quit)) throw e;
    process.stderr.write(" Stopped. Keys not yet accepted weren't saved.\n");
    process.exit(130);
  }
  if (!o.modelSet) o.model = defaultModel();
  process.stderr.write(`\n ${c.green("✔")} Keys saved. ${c.dim("rolepick keys changes them.")}\n`);
}

/** `rolepick keys`: every key again, enter keeps a saved one. */
async function changeKeys(): Promise<never> {
  if (argv.length > 1) {
    console.error(`✖ rolepick keys takes nothing after it, got "${argv.slice(1).join(" ")}"`);
    process.exit(2);
  }
  if (!tty) {
    console.error("✖ rolepick keys asks for keys in a terminal. In a script, set CONTEXT_DEV_API_KEY, and ANTHROPIC_API_KEY or OPENROUTER_API_KEY.");
    process.exit(2);
  }
  try {
    await setupKeys({ need: { context: true, model: "either" }, io, color, change: true });
  } catch (e) {
    if (!(e instanceof Quit)) throw e;
    process.stderr.write(" Stopped. Keys already accepted are saved.\n");
    process.exit(130);
  }
  process.stderr.write(`\n ${createColors(color).green("✔")} Done.\n`);
  process.exit(0);
}

/** Where `rolepick` alone runs: here, or in the browser. The last choice comes up first. */
async function chooseWhere(): Promise<"terminal" | "browser"> {
  const file = "data/start.json";
  let last: "terminal" | "browser" | undefined;
  try {
    last = JSON.parse(readFileSync(file, "utf8")).open;
  } catch {}
  const keys = new KeyReader(io);
  try {
    process.stderr.write("\n");
    const where = await choose<"terminal" | "browser">(keys, process.stderr, {
      question: "Where should RolePick run?",
      options: [
        { id: "terminal", label: "Run in the terminal" },
        { id: "browser", label: "Open in the browser" },
      ],
      initial: last,
      color,
      quit: true,
    });
    writeAtomic(file, JSON.stringify({ open: where }) + "\n");
    if (where === "browser") process.env.ROLEPICK_OPEN = "1"; // the server opens the page once it listens
    return where;
  } catch (e) {
    if (!(e instanceof Quit)) throw e;
    process.stderr.write(" Nothing started.\n");
    process.exit(0);
  } finally {
    keys.close();
  }
}
