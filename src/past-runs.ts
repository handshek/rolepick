// Past runs, read back from runs/<time>: the list the clock menu and the Runs page show, and one run's results
// rebuilt with the same summarize() the live page uses. A finished run is read from its run.json; one still running
// or interrupted from its record (run-record.ts). The folders are the record; nothing is copied.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { RunView } from "./api.ts";
import type { RunReport } from "./run.ts";
import { newProgress, onEvent, type Progress } from "./progress.ts";
import { inReserve, shownSkips, summarize, whyOf } from "./summary.ts";
import { Usage } from "./llm.ts";
import { alive, lastTally, readRun, type RunOnDisk } from "./run-record.ts";
import { cleanLevels, isLevel, type LevelId } from "./levels.ts";
import { cleanWhere, DEFAULT_WHERE, type Region, type Workplace } from "./search.ts";

/** One past run, as a list shows it. */
export type RunEntry = {
  /** Its folder under runs/, to open its results. */
  dir: string;
  /** Still going (here or in another process), interrupted by a crash, or done. */
  status: "running" | "interrupted" | "done";
  at: string;
  /** The roles it searched; empty for a terminal run that used the profile's roles. */
  roles: string[];
  levels: LevelId[];
  workplaces: Workplace[];
  regions: Region[];
  boards: { name: string; url: string }[];
  apply: number;
  maybe: number;
  skip: number;
  /** Stopped before it finished: the results are the jobs that finished. */
  stopped: boolean;
  /** Ended on an error (no board could be read, the model refused…). */
  failed: boolean;
  credits: number;
  dollars?: number;
};

/** A run's folder name, as makeRunDir writes it ("2026-12-04T10-21-44-883Z", maybe "-2"). Nothing else reaches the disk. */
export const isRunDir = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d\d-\d\dT[\w-]+$/.test(s);

/** Every run on disk, newest first. Broken folders, and those from before runs kept a record, are left out. */
export function listRuns(root = "runs", isAlive = alive): RunEntry[] {
  if (!existsSync(root)) return [];
  const out: RunEntry[] = [];
  for (const dir of readdirSync(root).sort().reverse()) {
    if (!isRunDir(dir)) continue;
    const run = readRun(join(root, dir), isAlive);
    const r = !run ? undefined : run.status === "finished" ? readEntry(join(root, dir, "run.json"), dir) : unfinishedEntry(run);
    if (r) out.push(r);
  }
  return out;
}

/** The newest run on disk, when it was interrupted: the page offers to resume it. */
export function lastInterrupted(root = "runs", isAlive = alive): Unfinished | undefined {
  if (!existsSync(root)) return undefined;
  for (const dir of readdirSync(root).sort().reverse()) {
    if (!isRunDir(dir)) continue;
    const run = readRun(join(root, dir), isAlive);
    if (run) return run.status === "interrupted" ? run : undefined;
  }
}

type Unfinished = Exclude<RunOnDisk, { status: "finished" }>;

function unfinishedEntry(run: Unfinished): RunEntry {
  const { record } = run;
  const results = run.checks.map((c) => c.result);
  const count = (b: string) => results.filter((x) => x.bucket === b).length;
  const { credits, dollars } = spent(run);
  return { dir: basename(run.dir), status: run.status, at: record.startedAt, roles: record.roles ?? [], levels: record.levels ?? [], ...record.where, boards: record.boards.map(({ name, url }) => ({ name, url })), apply: count("apply"), maybe: count("maybe"), skip: shownSkips(results).length, stopped: false, failed: false, credits, dollars };
}

function spent(run: Unfinished): { credits: number; dollars?: number } {
  const tally = lastTally(run);
  const usage = Object.assign(new Usage(run.record.model), { input: tally?.input ?? 0, output: tally?.output ?? 0 });
  return { credits: tally?.credits ?? 0, dollars: usage.dollars };
}

/**
 * A run that stopped without finishing, as the run screen shows it: the boards it read, its shortlist, and its
 * finished checks, folded through the same onEvent the live run uses. A check finished before now carries `at` 0,
 * so the time left after a resume is paced by the checks done since.
 */
export function unfinishedView(run: Unfinished): RunView {
  const { record } = run;
  const { credits, dollars } = spent(run);
  return {
    id: 0,
    status: run.status === "running" ? "running" : "interrupted",
    startedAt: record.startedAt,
    boards: record.boards.map((b) => b.name),
    roles: record.roles,
    levels: record.levels,
    ...record.where,
    model: record.model,
    progress: progressOf(run),
    credits,
    creditCap: record.creditCap,
    dollars,
    dir: basename(run.dir),
  };
}

function progressOf({ record, checks }: Unfinished, now = Date.now()): Progress {
  const p = newProgress();
  const d = record.drawn;
  const active = d?.boards.filter((b) => !inReserve(b));
  onEvent(p, { kind: "stage", stage: "board", boards: (active ?? record.boards).map(b => b.name), reserve: d?.boards.filter(inReserve).map((b) => b.name) });
  if (!d || !active) return p;
  for (const b of active) onEvent(p, b.error ? { kind: "board_error", board: b.name, error: b.error } : { kind: "board", board: b.name, jobs: b.jobs });
  onEvent(p, { kind: "boards", jobs: d.jobsOnBoard });
  onEvent(p, { kind: "stage", stage: "filter", considered: d.jobsOnBoard - d.seenBefore.length, seen: d.seenBefore.length });
  onEvent(p, { kind: "filter", picked: d.picks.map((c) => ({ url: c.job.url, title: c.job.title, company: c.job.company, board: c.job.boards?.[0] })) }, now);
  for (const c of checks) {
    const job = c.result.job.url;
    onEvent(p, c.error ? { kind: "job_error", job, error: c.error } : { kind: "job_done", job, bucket: c.result.bucket, why: whyOf(c.result, record.where) }, 0);
  }
  return p;
}

/**
 * One run's entry. Runs saved before Workplace and Region existed were all remote from India, and
 * carried one `level` (or none, for the profile's levels): they read as levels [level] or [].
 */
function readEntry(file: string, dir: string): RunEntry | undefined {
  if (!existsSync(file)) return undefined;
  try {
    const d = JSON.parse(readFileSync(file, "utf8"));
    if (typeof d.startedAt !== "string" || !Array.isArray(d.results)) return undefined;
    const roles = Array.isArray(d.roles) ? d.roles.filter((x: unknown) => typeof x === "string" && x.trim()) : [];
    const boards = (Array.isArray(d.boards) ? d.boards : []).filter((b: any) => typeof b?.name === "string" && typeof b?.url === "string").map((b: any) => ({ name: b.name, url: b.url }));
    const results: { bucket?: string; job?: { company?: string; title?: string } }[] = d.results.filter(Boolean);
    const count = (b: string) => results.filter((x) => x.bucket === b).length;
    const levels = Array.isArray(d.levels) ? cleanLevels(d.levels) : isLevel(d.level) ? [d.level] : [];
    const where = Array.isArray(d.workplaces) || Array.isArray(d.regions) ? cleanWhere(d) : structuredClone(DEFAULT_WHERE);
    const dollars = typeof d.usage?.dollars === "number" ? d.usage.dollars : undefined;
    return { dir, status: "done", at: d.startedAt, roles, levels, ...where, boards, apply: count("apply"), maybe: count("maybe"), skip: shownSkips(results).length, stopped: !!d.stopped, failed: typeof d.error === "string" && d.error.length > 0, credits: Number(d.creditsSpent) || 0, dollars };
  } catch {
    return undefined;
  }
}

/**
 * A run read back from disk: a finished one as the results page shows it, an interrupted one as the run screen
 * does. Undefined when it's missing, broken or still running.
 */
export function pastRun(root: string, dir: string, isAlive = alive): RunView | undefined {
  if (!isRunDir(dir)) return undefined;
  const run = readRun(join(root, dir), isAlive);
  if (run?.status === "interrupted") return { ...unfinishedView(run), past: true };
  const file = join(root, dir, "run.json");
  if (!existsSync(file)) return undefined;
  try {
    const r = JSON.parse(readFileSync(file, "utf8")) as RunReport;
    if (!Array.isArray(r.results) || typeof r.startedAt !== "string") return undefined;
    const report = join(root, dir, "report.md");
    const where = r.workplaces || r.regions ? cleanWhere(r) : structuredClone(DEFAULT_WHERE);
    return {
      id: 0,
      status: "done",
      startedAt: r.startedAt,
      boards: (r.boards ?? []).map((b) => b.name),
      roles: r.roles,
      levels: r.levels,
      ...where,
      model: r.model,
      progress: newProgress(),
      credits: r.creditsSpent,
      creditCap: r.creditCap,
      dollars: r.usage?.dollars,
      summary: summarize(r, false, null),
      reportPath: existsSync(report) ? report : undefined,
      dir,
      past: true,
    };
  } catch {
    return undefined;
  }
}

/**
 * The run `rolepick resume` picks up: the one named (its folder, or a path ending in it), else the newest run when
 * it was interrupted. Otherwise one line saying why there's nothing to resume.
 */
export function resumable(root: string, name?: string, isAlive = alive): Extract<RunOnDisk, { status: "interrupted" }> | { error: string } {
  const runs = existsSync(root) ? readdirSync(root).filter(isRunDir).sort().reverse() : [];
  const why = (status?: RunOnDisk["status"]) =>
    status === "running" ? "is still going" : status === "finished" ? "finished" : "has no record to resume from";
  if (name !== undefined) {
    const dir = basename(name.replace(/\/+$/, ""));
    if (!isRunDir(dir) || !existsSync(join(root, dir))) return { error: `"${name}" isn't a run. Name one by its folder in runs/, like ${runs[0] ?? "2026-12-12T10-21-44-883Z"}` };
    const run = readRun(join(root, dir), isAlive);
    return run?.status === "interrupted" ? run : { error: `That run (${dir}) ${why(run?.status)}, so there's nothing to resume.` };
  }
  if (!runs.length) return { error: "No run to resume: there are no runs yet." };
  const run = readRun(join(root, runs[0]!), isAlive);
  return run?.status === "interrupted" ? run : { error: `The last run (${runs[0]}) ${why(run?.status)}, so there's nothing to resume. To pick up an older one: rolepick resume <its folder>` };
}
