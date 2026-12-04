// Saved jobs, kept in this browser's localStorage. Each one is the job's result as it was when saved (the verdict,
// the four checks with their quotes, pay, boards, the checker's summary) plus where it came from: the run, its
// search and model. Other tabs see a change at once (the storage event).

import { useSyncExternalStore } from "react";
import type { LevelId, Region, RunView, SummaryRow, Workplace } from "../../src/api.ts";

const KEY = "job-screener.saved-jobs";

export type SavedFrom = {
  /** The run's folder under runs/, to open its results again. */
  dir?: string;
  at: string;
  roles: string[];
  levels?: LevelId[];
  workplaces?: Workplace[];
  regions?: Region[];
  boards: string[];
  model?: string;
};

export type SavedJob = {
  version: 1;
  /** The job's link; one entry per link. */
  url: string;
  savedAt: string;
  job: SummaryRow;
  from?: SavedFrom;
};

/** What a saved job records about the run it came from. */
export const fromRun = (r: RunView): SavedFrom => ({ dir: r.dir, at: r.startedAt, roles: r.roles ?? [], levels: r.levels, workplaces: r.workplaces, regions: r.regions, boards: r.boards, model: r.model });

let cache: SavedJob[] | undefined;
const listeners = new Set<() => void>();

function read(): SavedJob[] {
  try {
    const d = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(d) ? d.filter((j) => typeof j?.url === "string" && j.job && typeof j.job.role === "string") : [];
  } catch {
    return [];
  }
}

/** Newest saved first. The same array until something changes, as useSyncExternalStore needs. */
export const savedJobs = () => (cache ??= read());

function write(jobs: SavedJob[]) {
  cache = jobs;
  try {
    localStorage.setItem(KEY, JSON.stringify(jobs));
  } catch {}
  for (const f of listeners) f();
}

function subscribe(f: () => void) {
  const onStorage = (e: StorageEvent) => {
    if (e.key !== KEY && e.key !== null) return;
    cache = undefined;
    f();
  };
  listeners.add(f);
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(f);
    window.removeEventListener("storage", onStorage);
  };
}

export const useSavedJobs = () => useSyncExternalStore(subscribe, savedJobs);

export const isSaved = (jobs: SavedJob[], url: string) => jobs.some((j) => j.url === url);

/** Saves the job on top; saving it again replaces the old copy. */
export function saveJob(row: SummaryRow & { id?: string }, from?: SavedFrom) {
  const { id: _, ...job } = row;
  write([{ version: 1, url: row.url, savedAt: new Date().toISOString(), job, from }, ...savedJobs().filter((j) => j.url !== row.url)]);
}

const IMPORTED = "job-screener.saved-before-imported";

/** Whether this browser still has to take the jobs the server kept before saves moved here. */
export function needsImport() {
  try {
    return !localStorage.getItem(IMPORTED);
  } catch {
    return false;
  }
}

/** Jobs the server kept before saves moved here (data/saved-jobs.json), added once below anything saved here. */
export function importOld(old: { savedAt?: string; run?: string; runAt?: string; row?: SummaryRow }[]) {
  try {
    localStorage.setItem(IMPORTED, new Date().toISOString());
  } catch {}
  const have = new Set(savedJobs().map((j) => j.url));
  const add = old
    .filter((o) => o.row && typeof o.row.url === "string" && !have.has(o.row.url))
    .map((o): SavedJob => ({ version: 1, url: o.row!.url, savedAt: o.savedAt ?? new Date().toISOString(), job: o.row!, from: o.runAt ? { dir: o.run, at: o.runAt, roles: [], boards: [] } : undefined }));
  if (add.length) write([...savedJobs(), ...add]);
}

export function unsaveJob(url: string) {
  write(savedJobs().filter((j) => j.url !== url));
}
