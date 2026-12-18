// Which boards suit a search. Each picked board in boards.json may name the role groups it is for (`fits`, the
// groups in role-list.ts) and the regions it is for (`regions`). A board with neither suits every search: the general
// remote boards follow their own filter for the roles searched. The home page lists the boards that suit the search
// first, ticked, and the rest after them.
//
// A board's regions are wider than a search's countries: us, europe, latam, india, or anywhere (open worldwide). A
// picked country reaches the boards of its area: Germany and All of Europe reach Europe's boards, Mexico Latin
// America's. The US and India have boards of their own; other countries (Canada, Japan, Kenya…) have none yet, so
// only the general and worldwide boards suit them.

import { ROLE_GROUPS } from "./role-list.ts";
import { areaOf, type Region } from "./search.ts";

/** The places a board can be for. */
export const BOARD_REGIONS = ["us", "europe", "latam", "india", "anywhere"] as const;
export type BoardRegion = (typeof BOARD_REGIONS)[number];

export type Suitable = { fits?: string[]; regions?: BoardRegion[]; own?: boolean };

/** The board regions a search's places reach. Anywhere reaches only worldwide boards, which suit every search anyway. */
export function boardRegionsFor(places: Region[]): Set<BoardRegion> {
  const out = new Set<BoardRegion>();
  for (const p of places) {
    if (p === "anywhere") continue;
    if (p === "us" || p === "india") out.add(p);
    else if (areaOf(p) === "europe" || areaOf(p) === "latam") out.add(areaOf(p) as "europe" | "latam");
  }
  return out;
}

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
function score(b: Suitable, groups: Set<string>, reach: Set<BoardRegion>): number {
  if (b.own) return 3; // the person added it
  const roleFit = !b.fits?.length || b.fits.some((f) => groups.has(f));
  // A worldwide board suits every search. A board for a place suits only a search that reaches it: with no place
  // picked, none does, so a search with no place doesn't tick every region's boards.
  const regionFit = !b.regions?.length || b.regions.some((r) => r === "anywhere" || reach.has(r));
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
  const reach = boardRegionsFor(regions);
  const scored = boards.map((b, i) => ({ b, i, s: score(b, groups, reach) }));
  const first = scored.filter((x) => x.s >= 0).sort((a, b) => b.s - a.s || a.i - b.i).map((x) => x.b);
  const rest = scored.filter((x) => x.s < 0).map((x) => x.b);
  return { first, rest };
}
