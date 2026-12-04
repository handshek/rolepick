// Past runs and saved jobs. A past run's results are rebuilt from runs/<time>/run.json with the same
// summarize() the live page uses. A saved job is a copy of its result row, kept in data/saved-jobs.json
// so it survives new runs, with the run it came from.

import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { RunView } from "./api.ts";
import type { RunReport } from "./run.ts";
import { newProgress } from "./progress.ts";
import { summarize, type SummaryRow } from "./summary.ts";
import { urlKey } from "./verify.ts";
import { writeAtomic } from "./web.ts";

export const SAVED_JOBS = "data/saved-jobs.json";

export type SavedJob = {
  /** The job's link, normalised: the same job saved from two runs is kept once. */
  key: string;
  savedAt: string;
  /** The run it came from (its folder under runs/), to open those results again. */
  run: string;
  runAt: string;
  row: SummaryRow;
};

/** A run's folder name, as makeRunDir writes it ("2026-12-04T10-21-44-883Z", maybe "-2"). Nothing else reaches the disk. */
export const isRunDir = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d\d-\d\dT[\w-]+$/.test(s);

/** A finished run read back from disk, as the results page shows it. Undefined when it's missing or broken. */
export function pastRun(root: string, dir: string): RunView | undefined {
  if (!isRunDir(dir)) return undefined;
  const file = join(root, dir, "run.json");
  if (!existsSync(file)) return undefined;
  try {
    const r = JSON.parse(readFileSync(file, "utf8")) as RunReport;
    if (!Array.isArray(r.results) || typeof r.startedAt !== "string") return undefined;
    const summary = summarize(r, false, null);
    const report = join(root, dir, "report.md");
    return {
      id: 0,
      status: "done",
      startedAt: r.startedAt,
      boards: (r.boards ?? []).map((b) => b.name),
      roles: r.roles,
      progress: newProgress(),
      credits: r.creditsSpent,
      creditCap: r.creditCap,
      dollars: r.usage?.dollars,
      summary,
      reportPath: existsSync(report) ? report : undefined,
      dir,
      past: true,
    };
  } catch {
    return undefined;
  }
}

/** Newest saved first. A missing or broken file is an empty list. */
export function loadSavedJobs(file: string): SavedJob[] {
  if (!existsSync(file)) return [];
  try {
    const d = JSON.parse(readFileSync(file, "utf8"));
    return Array.isArray(d) ? d.filter((j) => typeof j?.key === "string" && j.row && typeof j.row.url === "string") : [];
  } catch {
    return [];
  }
}

function write(file: string, jobs: SavedJob[]) {
  mkdirSync(dirname(file), { recursive: true });
  writeAtomic(file, JSON.stringify(jobs, null, 2));
}

/** Saves the row with this link from that run. The server finds the row itself, so only real results are kept. */
export function saveJob(file: string, root: string, run: string, url: string, now = new Date()): SavedJob[] | string {
  const view = pastRun(root, run);
  if (!view?.summary) return "That run's results aren't on disk.";
  const row = view.summary.rows.find((r) => r.url === url);
  if (!row) return "That job isn't in that run.";
  const key = urlKey(row.url);
  const jobs = loadSavedJobs(file).filter((j) => j.key !== key);
  jobs.unshift({ key, savedAt: now.toISOString(), run, runAt: view.startedAt, row });
  write(file, jobs);
  return jobs;
}

export function unsaveJob(file: string, url: string): SavedJob[] {
  const key = urlKey(url);
  const jobs = loadSavedJobs(file).filter((j) => j.key !== key);
  write(file, jobs);
  return jobs;
}
