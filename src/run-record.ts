// A run's record on disk, so a run outlives the process that runs it. Two files sit in its folder next to
// trace.jsonl: record.json (what was asked, then the shortlist once it is drawn), replaced whole by a rename, and
// checks.jsonl, one line appended per finished check. run.json, written at the end, closes the run.
//
// The lifecycle is read from those files, never stored beside them, so the two can't disagree:
//   running      record.json, no run.json, and the process that owns the record is alive (same pid, same start time)
//   interrupted  record.json, no run.json, and that process is gone (a crash, a kill -9, a reboot) or let the run go
//                (`paused`: the account's spending limit was reached)
//   finished     run.json (done, or stopped with the checks that finished)
// Resume moves an interrupted run back to running: it takes over the record and checks only the picks
// with no line in checks.jsonl. A crash during a resume leaves it interrupted again, with more lines.
// spend.json holds what the run has spent, rewritten on every paid call and model call, so a resume counts the
// checks a crash cut off too.

import { appendFileSync, closeSync, existsSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Candidate, JobResult, Page } from "./types.ts";
import type { BoardRef } from "./boards.ts";
import type { BoardRun } from "./run.ts";
import { lock, type SeenEntry } from "./seen.ts";
import type { LevelId } from "./levels.ts";
import type { Where } from "./search.ts";
import { writeAtomic } from "./write-atomic.ts";
import { urlKey } from "./verify.ts";
import { spawnSync } from "./runtime.ts";
import { randomUUID } from "node:crypto";

/** What the run was asked to do: enough to run it again in another process. */
export type RunAsk = {
  startedAt: string;
  boards: BoardRef[];
  /** As Session.run was given them: missing roles or levels are the profile's. */
  roles?: string[];
  levels?: LevelId[];
  where: Where;
  fresh: boolean;
  model: string;
  creditCap: number;
  limits?: { maxJobs: number; pages: number };
  /** Replayed from the page cache: a resume must replay too, never spend. */
  cacheOnly: boolean;
};

/** What the run knows once its shortlist is drawn: the picks to check, and what the report says about the boards. */
export type Drawn = {
  boards: BoardRun[];
  strategy: string[];
  unreadPages?: number;
  shortfall?: string;
  movedTo?: string;
  jobsOnBoard: number;
  seenBefore: SeenEntry[];
  /** Board postings left out as too old (posted.ts). */
  oldPosts?: number;
  skippedNote: string;
  picks: Candidate[];
  /** The boards that listed each pick and each seen job, by urlKey: each board's counts at the end. */
  listedOn: Record<string, string[]>;
};

/** What the run had spent when a line was written. A resume starts its counters here. */
export type Tally = { credits: number; calls: number; input: number; output: number };

export type CheckedJob = JobResult & { pages: Page[] };
/** One finished check. `error`: the check failed, and `result` is the Maybe it became. */
export type Check = { result: CheckedJob; error?: string; tally: Tally };

/**
 * The process that owns a record. A pid alone can be another process's after a crash or a reboot, so its start time
 * and command go with it (`started`), and an id of its own for when the pid is this process's.
 */
export type Owner = { pid: number; started?: string; id?: string };

export type RunRecord = RunAsk & Owner & { drawn?: Drawn; tally?: Tally; paused?: boolean };

type Unfinished = { dir: string; record: RunRecord; checks: Check[]; spend?: Tally };
export type RunOnDisk = ({ status: "running" } & Unfinished) | ({ status: "interrupted" } & Unfinished) | { status: "finished"; dir: string };

const RECORD = "record.json";
const CHECKS = "checks.jsonl";
const SPEND = "spend.json";

/**
 * When a process started and what it runs, as ps prints them in C and UTC, so every process reads the same text.
 * Start times count whole seconds; the command tells apart two processes from the same second. Undefined when gone.
 */
export function startedAt(pid: number): string | undefined {
  try {
    const r = spawnSync(["ps", "-o", "lstart=,command=", "-p", String(pid)], { env: { ...process.env, LC_ALL: "C", TZ: "UTC" } });
    const out = r.stdout.trim();
    return r.exitCode === 0 && out ? out : undefined;
  } catch {
    return undefined;
  }
}

let me: Owner | undefined;
const thisProcess = (): Owner => (me ??= { pid: process.pid, started: startedAt(process.pid), id: randomUUID() });

/** Whether the owner is still there: its pid is in use, by the process that started then. */
export function alive(owner: Owner): boolean {
  if (owner.pid === process.pid && owner.id) return owner.id === thisProcess().id;
  if (owner.started) return startedAt(owner.pid) === owner.started;
  // A record without a start time: only the pid to go on.
  try {
    process.kill(owner.pid, 0);
    return true;
  } catch (e) {
    return (e as { code?: string }).code === "EPERM";
  }
}

export function startRecord(dir: string, ask: RunAsk) {
  writeAtomic(join(dir, RECORD), JSON.stringify({ ...ask, ...thisProcess() } satisfies RunRecord));
}

/** What the run has spent so far, kept as it happens: a crash loses no more than the calls still in flight. */
export function saveSpend(dir: string, tally: Tally) {
  writeAtomic(join(dir, SPEND), JSON.stringify(tally));
}

export function saveDrawn(dir: string, drawn: Drawn, tally: Tally) {
  const record = readRecord(dir);
  if (record) writeAtomic(join(dir, RECORD), JSON.stringify({ ...record, drawn, tally } satisfies RunRecord));
}

/** Lets go of a run this process can't finish now, so it can be resumed, here too. */
export function pauseRecord(dir: string) {
  const record = readRecord(dir);
  if (record) writeAtomic(join(dir, RECORD), JSON.stringify({ ...record, paused: true } satisfies RunRecord));
}

export function saveCheck(dir: string, check: Check) {
  appendFileSync(join(dir, CHECKS), JSON.stringify(check) + "\n");
}

/** Where the run in `dir` is in its lifecycle. Undefined for a folder with neither file (a run from before records). */
export function readRun(dir: string, isAlive: (owner: Owner) => boolean = alive): RunOnDisk | undefined {
  if (existsSync(join(dir, "run.json"))) return { status: "finished", dir };
  const record = readRecord(dir);
  if (!record) return undefined;
  return { status: !record.paused && isAlive(record) ? "running" : "interrupted", dir, record, checks: readChecks(dir), spend: readSpend(dir) };
}

/**
 * Makes this process the owner of an interrupted run, and returns it. A line a crash cut short is closed, so the
 * next check appends on a line of its own. Undefined when the run isn't interrupted.
 */
export function takeOver(dir: string, isAlive: (owner: Owner) => boolean = alive): Extract<RunOnDisk, { status: "interrupted" }> | undefined {
  // Two servers can resume the same run at once. The lock makes the read and the write one step, so the second
  // reads the first as the run's live owner and leaves it.
  const unlock = lock(join(dir, "takeover.lock"));
  try {
    const run = readRun(dir, isAlive);
    if (run?.status !== "interrupted") return undefined;
    const file = join(dir, CHECKS);
    if (existsSync(file) && !endsWithNewline(file)) appendFileSync(file, "\n");
    writeAtomic(join(dir, RECORD), JSON.stringify({ ...run.record, paused: undefined, ...thisProcess() } satisfies RunRecord));
    return run;
  } finally {
    unlock();
  }
}

/** What the run had spent when it stopped: the running spend, else the newest check's, else the drawn shortlist's. */
export const lastTally = (run: { record: RunRecord; checks: Check[]; spend?: Tally }): Tally | undefined => run.spend ?? run.checks.at(-1)?.tally ?? run.record.tally;

function readSpend(dir: string): Tally | undefined {
  try {
    const t = JSON.parse(readFileSync(join(dir, SPEND), "utf8")) as Tally;
    return Number.isFinite(t.credits) ? t : undefined;
  } catch {
    return undefined;
  }
}

function readRecord(dir: string): RunRecord | undefined {
  try {
    const r = JSON.parse(readFileSync(join(dir, RECORD), "utf8")) as RunRecord;
    return typeof r.startedAt === "string" && Array.isArray(r.boards) && Number.isInteger(r.pid) ? r : undefined;
  } catch {
    return undefined;
  }
}

/** Every whole line, one per job: a line a crash cut short is skipped, and a job's first line wins. */
function readChecks(dir: string): Check[] {
  let text: string;
  try {
    text = readFileSync(join(dir, CHECKS), "utf8");
  } catch {
    return [];
  }
  const out = new Map<string, Check>();
  for (const line of text.split("\n")) {
    try {
      const c = JSON.parse(line) as Check;
      const k = urlKey(c.result.job.url);
      if (!out.has(k)) out.set(k, c);
    } catch {}
  }
  return [...out.values()];
}

function endsWithNewline(file: string): boolean {
  const size = statSync(file).size;
  if (!size) return true;
  const fd = openSync(file, "r");
  try {
    const b = Buffer.alloc(1);
    readSync(fd, b, 0, 1, size - 1);
    return b[0] === 0x0a;
  } finally {
    closeSync(fd);
  }
}
