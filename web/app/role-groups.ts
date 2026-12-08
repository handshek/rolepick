// The Role picker's groups, in order: "Selected" (the roles ticked when the menu opened), "Yours", the role list's
// groups, then the Add row. Pure, so test/role-groups.test.ts covers the order; web/app/search-bar.tsx draws it.

import { ROLE_GROUPS, findRole } from "../../src/role-list.ts";

/** The Add row's value. Never a real role: roles are trimmed text. */
export const ADD = "\u0001add";
export const SELECTED = "Selected";
export const YOURS = "Yours";

export type Group = { value: string; items: string[] };

const norm = (s: string) => s.toLowerCase().replace(/[\s-]+/g, " ").trim();
export const same = (a: string, b: string) => norm(a) === norm(b);
const listed = new Set(ROLE_GROUPS.flatMap((g) => g.roles.map(norm)));

/** Your roles: the ones you added, and any ticked role the list doesn't have (from a resume or a recent search). */
export function yours(own: string[], picked: string[]): string[] {
  const out: string[] = [];
  for (const r of [...own, ...picked]) if (!listed.has(norm(r)) && !out.some((o) => same(o, r))) out.push(r);
  return out;
}

/**
 * Every group, Add row last. `selected` is the snapshot of ticked roles taken when the menu opened: they head the
 * list and leave their own group until it closes, so ticking or unticking never moves a row under the pointer.
 */
export function roleGroups(own: string[], value: string[], selected: string[]): Group[] {
  const sel: string[] = [];
  for (const r of selected) if (!sel.some((s) => same(s, r))) sel.push(r);
  const free = (r: string) => !sel.some((s) => same(s, r));
  const mine = yours(own, value).filter(free);
  const lists = ROLE_GROUPS.map((g) => ({ value: g.group, items: g.roles.filter(free) })).filter((g) => g.items.length);
  return [...(sel.length ? [{ value: SELECTED, items: sel }] : []), ...(mine.length ? [{ value: YOURS, items: mine }] : []), ...lists, { value: ADD, items: [ADD] }];
}

/** What the list shows for the typed text: the groups' matching roles, in the same order, and Add when the text isn't a role yet. */
export function shownGroups(groups: Group[], q: string, own: string[], value: string[]): Group[] {
  const lists = groups.filter((g) => g.value !== ADD);
  if (!q) return lists;
  const hits = lists.map((g) => ({ ...g, items: g.items.filter((r) => norm(r).includes(norm(q))) })).filter((g) => g.items.length);
  const exists = findRole(q) || yours(own, value).some((r) => same(r, q));
  return exists ? hits : [...hits, { value: ADD, items: [ADD] }];
}
