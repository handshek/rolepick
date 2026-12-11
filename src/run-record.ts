// A run's record on disk, so a run outlives the process that runs it. Two files sit in its folder next to
// trace.jsonl: record.json (what was asked, then the shortlist once it is drawn), replaced whole by a rename, and
// checks.jsonl, one line appended per finished check. run.json, written at the end, closes the run.
//
// The lifecycle is read from those files, never stored beside them, so the two can't disagree:
//   running      record.json, no run.json, and the process that owns the record is alive
//   interrupted  record.json, no run.json, and that process is gone (a crash, a kill -9, a reboot)
//   finished     run.json (done, or stopped with the checks that finished)
// Resume moves an interrupted run back to running: it takes over the record and checks only the picks
// with no line in checks.jsonl. A crash during a resume leaves it interrupted again, with more lines.

import { appendFileSync, closeSync, existsSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Candidate, JobResult, Page } from "./types.ts";
import type { BoardRef } from "./boards.ts";
import type { BoardRun } from "./run.ts";
import type { SeenEntry } from "./seen.ts";
import type { LevelId } from "./levels.ts";
import type { Where } from "./search.ts";
import { writeAtomic } from "./web.ts";
import { urlKey } from "./verify.ts";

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

export type RunRecord = RunAsk & { pid: number; drawn?: Drawn; tally?: Tally };

type Unfinished = { dir: string; record: RunRecord; checks: Check[] };
export type RunOnDisk = ({ status: "running" } & Unfinished) | ({ status: "interrupted" } & Unfinished) | { status: "finished"; dir: string };

const RECORD = "record.json";
const CHECKS = "checks.jsonl";

/** Whether a process is still there. EPERM: it is, under another user. */
export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as { code?: string }).code === "EPERM";
  }
}

export function startRecord(dir: string, ask: RunAsk) {
  writeAtomic(join(dir, RECORD), JSON.stringify({ ...ask, pid: process.pid } satisfies RunRecord));
}

export function saveDrawn(dir: string, drawn: Drawn, tally: Tally) {
  const record = readRecord(dir);
  if (record) writeAtomic(join(dir, RECORD), JSON.stringify({ ...record, drawn, tally } satisfies RunRecord));
}

export function saveCheck(dir: string, check: Check) {
  appendFileSync(join(dir, CHECKS), JSON.stringify(check) + "\n");
}

/** Where the run in `dir` is in its lifecycle. Undefined for a folder with neither file (a run from before records). */
export function readRun(dir: string, isAlive = alive): RunOnDisk | undefined {
  if (existsSync(join(dir, "run.json"))) return { status: "finished", dir };
  const record = readRecord(dir);
  if (!record) return undefined;
  return { status: isAlive(record.pid) ? "running" : "interrupted", dir, record, checks: readChecks(dir) };
}

/**
 * Makes this process the owner of an interrupted run, and returns it. A line a crash cut short is closed, so the
 * next check appends on a line of its own. Undefined when the run isn't interrupted.
 */
export function takeOver(dir: string, isAlive = alive): Extract<RunOnDisk, { status: "interrupted" }> | undefined {
  const run = readRun(dir, isAlive);
  if (run?.status !== "interrupted") return undefined;
  const file = join(dir, CHECKS);
  if (existsSync(file) && !endsWithNewline(file)) appendFileSync(file, "\n");
  writeAtomic(join(dir, RECORD), JSON.stringify({ ...run.record, pid: process.pid } satisfies RunRecord));
  return run;
}

/** The last tally written: the drawn shortlist's, or the newest check's. */
export const lastTally = (run: { record: RunRecord; checks: Check[] }): Tally | undefined => run.checks.at(-1)?.tally ?? run.record.tally;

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
