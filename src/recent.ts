// Recent searches on the home page: the last few runs that named their roles, read back from runs/<time>/run.json.
// Picking one fills the search again; it never starts a run by itself.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanLevels, isLevel, type LevelId } from "./levels.ts";
import { cleanWhere, DEFAULT_WHERE, type Region, type Workplace } from "./search.ts";

export type RecentSearch = {
  at: string;
  /** The run's folder under runs/, to open its results. */
  dir: string;
  roles: string[];
  levels: LevelId[];
  workplaces: Workplace[];
  regions: Region[];
  boards: { name: string; url: string }[];
  apply: number;
  maybe: number;
  skip: number;
};

/** The newest `max` distinct searches (same roles, levels, place and boards count once), newest first. Broken or stopped runs are left out. */
export function recentSearches(root = "runs", max = 3): RecentSearch[] {
  if (!existsSync(root)) return [];
  const out: RecentSearch[] = [];
  const keys = new Set<string>();
  for (const dir of readdirSync(root).sort().reverse()) {
    if (out.length >= max) break;
    const r = readRun(join(root, dir, "run.json"), dir);
    if (!r) continue;
    const key = JSON.stringify([r.roles.map((x) => x.toLowerCase()).sort(), r.levels, r.workplaces, r.regions, r.boards.map((b) => b.url).sort()]);
    if (keys.has(key)) continue;
    keys.add(key);
    out.push(r);
  }
  return out;
}

/**
 * One run's search. Runs saved before Workplace and Region existed were all remote from India, and
 * carried one `level` (or none, for the profile's levels): they read as levels [level] or [].
 */
function readRun(file: string, dir: string): RecentSearch | undefined {
  if (!existsSync(file)) return undefined;
  try {
    const d = JSON.parse(readFileSync(file, "utf8"));
    const roles = Array.isArray(d.roles) ? d.roles.filter((x: unknown) => typeof x === "string" && x.trim()) : [];
    const boards = (Array.isArray(d.boards) ? d.boards : []).filter((b: any) => typeof b?.name === "string" && typeof b?.url === "string").map((b: any) => ({ name: b.name, url: b.url }));
    if (!roles.length || !boards.length || d.stopped || typeof d.startedAt !== "string") return undefined;
    const results: { bucket?: string }[] = Array.isArray(d.results) ? d.results : [];
    const count = (b: string) => results.filter((x) => x?.bucket === b).length;
    const levels = Array.isArray(d.levels) ? cleanLevels(d.levels) : isLevel(d.level) ? [d.level] : [];
    const where = Array.isArray(d.workplaces) || Array.isArray(d.regions) ? cleanWhere(d) : structuredClone(DEFAULT_WHERE);
    return { at: d.startedAt, dir, roles, levels, ...where, boards, apply: count("apply"), maybe: count("maybe"), skip: count("skip") };
  } catch {
    return undefined;
  }
}
