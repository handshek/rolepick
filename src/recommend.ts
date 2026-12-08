// Which boards suit a search. Each picked board in boards.json may name the role groups it is for (`fits`, the
// groups in role-list.ts) and the regions it is for (`regions`). A board with neither suits every search: the general
// remote boards follow their own filter for the roles searched. The home page lists the boards that suit the search
// first, ticked, and the rest after them.

import { ROLE_GROUPS } from "./role-list.ts";
import type { Region } from "./search.ts";

export type Suitable = { fits?: string[]; regions?: Region[]; own?: boolean };

const GROUP_OF = new Map(ROLE_GROUPS.flatMap((g) => g.roles.map((r) => [r.toLowerCase(), g.group] as const)));

/** For a role the list doesn't have (one the person typed): the groups its words point to. */
const WORDS: [RegExp, string][] = [
  [/\b(engineer|engineering|developer|programmer|architect|devops|sre|coder)\b/i, "Engineering"],
  [/\b(data|machine learning|ml|ai|analyst|scientist|analytics)\b/i, "AI and data"],
  [/\b(design|designer|ux|ui|visual|illustrat\w*)\b/i, "Design"],
  [/\b(product|program|project) (manager|owner|lead)\b/i, "Product and program"],
  [/\b(marketing|marketer|sales|seo|content|growth|account executive|business development|copywriter)\b/i, "Marketing and sales"],
  [/\b(support|success|operations|ops|community)\b/i, "Operations and support"],
  [/\b(recruit\w*|talent|hr|human resources|payroll|accountant|accounting|bookkeep\w*|finance|financial|tax)\b/i, "People and finance"],
  [/\b(hardware|firmware|embedded|robotics|mechanical|electrical|manufacturing|fpga|asic|pcb)\b/i, "Hardware"],
];

/** The role groups a search's roles belong to. */
export function groupsOf(roles: string[]): Set<string> {
  const out = new Set<string>();
  for (const role of roles) {
    const g = GROUP_OF.get(role.trim().toLowerCase());
    if (g) {
      out.add(g);
      continue;
    }
    const found = new Set(WORDS.filter(([re]) => re.test(role)).map(([, group]) => group));
    // "Hardware engineer" is a hardware role: "engineer" alone doesn't make it software.
    if (found.has("Hardware") && !/\bsoftware\b/i.test(role)) found.delete("Engineering");
    for (const group of found) out.add(group);
  }
  return out;
}

/** 3: your own; 2: made for one of these roles; 1: for one of these regions; 0: suits any search; -1: not for this search. */
function score(b: Suitable, groups: Set<string>, regions: Region[]): number {
  if (b.own) return 3; // the person added it
  const roleFit = !b.fits?.length || b.fits.some((f) => groups.has(f));
  // A worldwide board suits every region; with no region ticked, every region board suits.
  const regionFit = !b.regions?.length || !regions.length || b.regions.some((r) => r === "anywhere" || regions.includes(r));
  if (!roleFit || !regionFit) return -1;
  return b.fits?.length ? 2 : b.regions?.length ? 1 : 0;
}

/**
 * The boards that suit these roles and regions, most specific first (own boards, boards made for the roles, boards for
 * the region, then general boards), and the rest in their usual order. No roles: nothing suits yet.
 */
export function splitBoards<T extends Suitable>(boards: T[], roles: string[], regions: Region[]): { first: T[]; rest: T[] } {
  if (!roles.length) return { first: [], rest: boards };
  const groups = groupsOf(roles);
  const scored = boards.map((b, i) => ({ b, i, s: score(b, groups, regions) }));
  const first = scored.filter((x) => x.s >= 0).sort((a, b) => b.s - a.s || a.i - b.i).map((x) => x.b);
  const rest = scored.filter((x) => x.s < 0).map((x) => x.b);
  return { first, rest };
}
