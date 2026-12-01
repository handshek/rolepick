// The Level choice on the home page. Each one replaces the profile's levels and notLevels for one run,
// which the shortlist (filter.ts) and the checker's role_fit (agent.ts) both read. "Your levels" keeps the profile's.

import type { Profile } from "./types.ts";

export type LevelId = "profile" | "junior" | "mid" | "senior" | "staff";

export const LEVELS: { id: LevelId; label: string; levels?: string[]; notLevels?: string[] }[] = [
  { id: "profile", label: "Your levels" },
  { id: "junior", label: "Junior", levels: ["junior", "entry level", "new grad", "Engineer I"], notLevels: ["intern", "senior", "staff", "principal", "lead", "manager", "director", "head of"] },
  { id: "mid", label: "Mid-level", levels: ["mid-level (plain 'Engineer', 'Engineer II')", "founding engineer"], notLevels: ["intern", "new grad", "senior", "staff", "principal", "lead", "manager", "director", "head of"] },
  { id: "senior", label: "Senior", levels: ["senior", "founding engineer"], notLevels: ["intern", "new grad", "junior", "staff", "principal", "manager", "director", "head of"] },
  { id: "staff", label: "Staff and up", levels: ["staff", "principal", "lead"], notLevels: ["intern", "new grad", "junior", "manager", "director"] },
];

export function isLevel(x: unknown): x is LevelId {
  return LEVELS.some((l) => l.id === x);
}

/** The profile with this level's levels in place of its own. */
export function withLevel(p: Profile, id: LevelId | undefined): Profile {
  const l = LEVELS.find((x) => x.id === id);
  return l?.levels ? { ...p, levels: l.levels, notLevels: l.notLevels ?? [] } : p;
}

export function levelLabel(id: LevelId | undefined): string {
  return LEVELS.find((l) => l.id === id)?.label ?? LEVELS[0]!.label;
}
