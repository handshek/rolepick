// The Level choice on the home page, several at once. The ticked levels replace the profile's levels
// and notLevels for one run, which the shortlist (filter.ts) and the checker's role_fit (agent.ts)
// both read. None ticked = any level. The terminal has no Level choice and keeps the profile's.

import type { Profile } from "./types.ts";

export type LevelId = "junior" | "mid" | "senior" | "staff";

export const LEVELS: { id: LevelId; label: string; levels: string[]; notLevels: string[] }[] = [
  { id: "junior", label: "Junior", levels: ["junior", "entry level", "new grad", "Engineer I"], notLevels: ["intern", "senior", "staff", "principal", "lead", "manager", "director", "head of"] },
  { id: "mid", label: "Mid-level", levels: ["mid-level (plain 'Engineer', 'Engineer II')", "founding engineer"], notLevels: ["intern", "new grad", "senior", "staff", "principal", "lead", "manager", "director", "head of"] },
  { id: "senior", label: "Senior", levels: ["senior", "founding engineer"], notLevels: ["intern", "new grad", "junior", "staff", "principal", "manager", "director", "head of"] },
  { id: "staff", label: "Staff and up", levels: ["staff", "principal", "lead"], notLevels: ["intern", "new grad", "junior", "manager", "director"] },
];

export function isLevel(x: unknown): x is LevelId {
  return LEVELS.some((l) => l.id === x);
}

/** Known ids only, each once, in LEVELS order. */
export const cleanLevels = (v: unknown): LevelId[] => LEVELS.map((l) => l.id).filter((id) => Array.isArray(v) && v.includes(id));

/**
 * The profile with the ticked levels in place of its own. None ticked: any level (no notLevels).
 * Several: the union of their levels, and of their notLevels minus anything a ticked level wants
 * (Mid-level refuses "senior" and Senior wants it, so Mid-level + Senior keeps senior jobs).
 */
export function withLevels(p: Profile, ids: LevelId[]): Profile {
  const picked = LEVELS.filter((l) => ids.includes(l.id));
  if (!picked.length) return { ...p, levels: ["any level"], notLevels: [] };
  const wanted = new Set(picked.flatMap((l) => l.levels.map((x) => x.toLowerCase())));
  return {
    ...p,
    levels: [...new Set(picked.flatMap((l) => l.levels))],
    notLevels: [...new Set(picked.flatMap((l) => l.notLevels))].filter((x) => !wanted.has(x.toLowerCase())),
  };
}

/** "Any level", the one level's label, or "3 levels". */
export function levelsLabel(ids: LevelId[]): string {
  const picked = LEVELS.filter((l) => ids.includes(l.id));
  if (!picked.length) return "Any level";
  if (picked.length === 1) return picked[0]!.label;
  return `${picked.length} levels`;
}
