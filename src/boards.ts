// Which boards a run screens: the picked boards (boards.json, chosen and tested by us), the
// person's own boards, and what they ticked last time. See CONTEXT.md for the words.

import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { writeAtomic } from "./write-atomic.ts";
import { isLevel } from "./levels.ts";
import { cleanRoles, cleanSearch, emptySearch, type Search } from "./search.ts";
import type { BoardRegion } from "./recommend.ts";
import { boardLink } from "./board-link.ts";
import { urlKey } from "./verify.ts";

/** `fits` and `regions` (picked boards only): the role groups and regions a board is for; none means any (recommend.ts). */
export type BoardRef = { name: string; url: string; note?: string; fits?: string[]; regions?: BoardRegion[] };
export type OwnBoard = BoardRef & { addedAt: string; jobsWhenAdded: number };
/** How a board's jobs came out in the last run that screened it. */
export type LastResult = { at: string; apply: number; maybe: number; skip: number };
export type Saved = {
  own: OwnBoard[];
  selection: string[];
  /** The selection was ticked by hand. Otherwise the home page ticks the boards that suit the search. */
  selectionByHand: boolean;
  last: Record<string, LastResult>;
  /** The last search on the home page (roles, levels, workplaces, regions). */
  search: Search;
  /** Roles the person added themselves, offered again next time. */
  ownRoles: string[];
};

/** At most 50 own roles. */
export const OWN_ROLES_MAX = 50;
export const cleanOwnRoles = (v: unknown) => cleanRoles(v, OWN_ROLES_MAX);

/** The picked boards, from boards.json in the repo. */
export function pickedBoards(repo: string): BoardRef[] {
  const list = JSON.parse(readFileSync(join(repo, "boards.json"), "utf8")) as BoardRef[];
  return list.filter((b) => b && typeof b.name === "string" && /^https?:\/\//.test(b.url ?? ""));
}

const EMPTY = (): Saved => ({ own: [], selection: [], selectionByHand: false, last: {}, search: emptySearch(), ownRoles: [] });

/** The person's own boards, last selection and last results. A missing or broken file is a fresh start. */
export function loadSaved(file: string): Saved {
  if (!existsSync(file)) return EMPTY();
  try {
    const d = JSON.parse(readFileSync(file, "utf8"));
    // Files from before the search was saved kept only one `level`; it becomes the search's levels.
    const search = d.search ? cleanSearch(d.search) : { ...emptySearch(), levels: isLevel(d.level) ? [d.level] : [] };
    return { own: Array.isArray(d.own) ? d.own : [], selection: Array.isArray(d.selection) ? d.selection : [], selectionByHand: d.selectionByHand === true, last: d.last && typeof d.last === "object" ? d.last : {}, search, ownRoles: cleanOwnRoles(d.ownRoles) };
  } catch {
    return EMPTY();
  }
}

export function saveSaved(file: string, s: Saved) {
  mkdirSync(dirname(file), { recursive: true });
  writeAtomic(file, JSON.stringify(s, null, 2));
}

/** Every board on offer: picked first, then own; a board added twice shows once. */
export function allBoards(picked: BoardRef[], s: Pick<Saved, "own">): (BoardRef & { own: boolean })[] {
  const seen = new Set<string>();
  const out: (BoardRef & { own: boolean })[] = [];
  for (const [b, own] of [...picked.map((b) => [b, false] as const), ...s.own.map((b) => [b, true] as const)]) {
    if (own && "error" in boardLink(b?.url)) continue;
    const k = urlKey(b.url);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ ...b, own });
  }
  return out;
}

/** A name for a pasted link: "berlinstartupjobs.com/engineering". */
export function nameFor(url: string): string {
  try {
    const u = new URL(url);
    const path = u.pathname.replace(/\/+$/, "");
    const tail = path.split("/").filter(Boolean).slice(-2).join("/");
    return u.hostname.replace(/^www\./, "") + (tail ? `/${tail}` : "");
  } catch {
    return url;
  }
}

/** "last: 2 apply, 1 maybe · Nov 27", or "last: nothing to apply to · Nov 27". */
export function lastLabel(l: LastResult | undefined): string {
  if (!l) return "";
  const day = new Date(l.at).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const parts = [l.apply && `${l.apply} apply`, l.maybe && `${l.maybe} maybe`].filter(Boolean);
  return `last: ${parts.length ? parts.join(", ") : "nothing to apply to"} · ${day}`;
}

export { estimateCredits } from "./estimate.ts";
