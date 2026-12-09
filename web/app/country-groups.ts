// The Country picker's groups, in order: "Selected" (the places ticked when the list opened), Anywhere, then each
// area's countries, a whole area ("All of Europe") first. Pure, so test/country-groups.test.ts covers the order;
// web/app/search-bar.tsx draws it.

import { AREAS, REGIONS, type Region } from "../../src/search.ts";
import { SELECTED } from "./role-groups.ts";

export { SELECTED };
/** Anywhere's group: one row, drawn without a heading. */
export const WORLDWIDE = "Worldwide";

export type CountryGroup = { value: string; items: Region[] };

const norm = (s: string) => s.toLowerCase().replace(/[\s-]+/g, " ").trim();
/** "ger" finds Germany, not Nigeria; "kingdom" finds the United Kingdom. */
const startsAWord = (label: string, t: string) => label.startsWith(t) || label.includes(` ${t}`);
export const regionLabel = (id: Region) => REGIONS.find((r) => r.id === id)?.label ?? id;

/**
 * Every group. `selected` is the snapshot of ticked places taken when the list opened: they head the list and leave
 * their own group until it closes, so ticking or unticking never moves a row under the pointer.
 */
export function countryGroups(selected: Region[]): CountryGroup[] {
  const sel = REGIONS.map((r) => r.id).filter((id) => selected.includes(id));
  const free = (id: Region) => !sel.includes(id);
  const areas = AREAS.map((a) => ({ value: a.label as string, items: REGIONS.filter((r) => r.area === a.id && free(r.id)).map((r) => r.id) }));
  return [...(sel.length ? [{ value: SELECTED, items: sel }] : []), { value: WORLDWIDE, items: free("anywhere") ? (["anywhere"] as Region[]) : [] }, ...areas].filter((g) => g.items.length);
}

/**
 * What the list shows for the typed text, in the same order: the places with a word in their name starting with it,
 * or another word for them ("UK", "LATAM"). Typing an area's name ("Europe") shows its whole group.
 */
export function shownCountryGroups(groups: CountryGroup[], q: string): CountryGroup[] {
  const t = norm(q);
  if (!t) return groups;
  const hit = (id: Region) => {
    const r = REGIONS.find((x) => x.id === id)!;
    return startsAWord(norm(r.label), t) || !!r.aka?.some((a) => norm(a).startsWith(t));
  };
  const groupHit = (g: CountryGroup) => g.value !== SELECTED && g.value !== WORLDWIDE && t.length > 2 && startsAWord(norm(g.value), t);
  return groups.map((g) => (groupHit(g) ? g : { ...g, items: g.items.filter(hit) })).filter((g) => g.items.length);
}
