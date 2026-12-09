// Past runs, read back from runs/<time>/run.json: the list the clock menu and the Runs page show, and one run's
// results rebuilt with the same summarize() the live page uses. The folders are the record; nothing is copied.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { RunView } from "./api.ts";
import type { RunReport } from "./run.ts";
import { newProgress } from "./progress.ts";
import { shownSkips, summarize } from "./summary.ts";
import { cleanLevels, isLevel, type LevelId } from "./levels.ts";
import { cleanWhere, DEFAULT_WHERE, type Region, type Workplace } from "./search.ts";

/** One past run, as a list shows it. */
export type RunEntry = {
  /** Its folder under runs/, to open its results. */
  dir: string;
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

/** Every run on disk, newest first. Broken or unfinished folders are left out. */
export function listRuns(root = "runs"): RunEntry[] {
  if (!existsSync(root)) return [];
  const out: RunEntry[] = [];
  for (const dir of readdirSync(root).sort().reverse()) {
    if (!isRunDir(dir)) continue;
    const r = readEntry(join(root, dir, "run.json"), dir);
    if (r) out.push(r);
  }
  return out;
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
    return { dir, at: d.startedAt, roles, levels, ...where, boards, apply: count("apply"), maybe: count("maybe"), skip: shownSkips(results).length, stopped: !!d.stopped, failed: typeof d.error === "string" && d.error.length > 0, credits: Number(d.creditsSpent) || 0, dollars };
  } catch {
    return undefined;
  }
}

/** A finished run read back from disk, as the results page shows it. Undefined when it's missing or broken. */
export function pastRun(root: string, dir: string): RunView | undefined {
  if (!isRunDir(dir)) return undefined;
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
