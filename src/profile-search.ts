import { ALL_ROLES, ROLE_GROUPS } from "./role-list.ts";
import { AREAS, REGIONS } from "./search.ts";

export type PickItem = { id: string; label: string; group?: string; aka?: readonly string[] };

const aliases: Record<string, string[]> = {
  "Software engineer": ["swe"],
  "Frontend engineer": ["fe"],
  "Backend engineer": ["be"],
  "Site reliability engineer": ["sre"],
  "Machine learning engineer": ["ml", "mle", "ml engineer"],
  "Product manager": ["pm"],
  "Technical program manager": ["tpm"],
};

export const ROLE_ITEMS: PickItem[] = ROLE_GROUPS.flatMap(({ group, roles }) =>
  roles.map((label) => ({ id: label, label, group, aka: aliases[label] })),
);
export const COUNTRY_ITEMS: PickItem[] = REGIONS.map(({ id, label, area, aka }) => ({
  id, label, group: AREAS.find((a) => a.id === area)?.label, aka: [id === "india" ? "in" : id, ...(aka ?? [])],
}));

const popularity = new Map(ALL_ROLES.map((id, i) => [id, i]));
const normalize = (s: string) => s.toLowerCase().replace(/[\s-]+/g, " ").trim();
const compact = (s: string) => s.replaceAll(" ", "");

// One missing, extra, substituted or transposed letter in a prefix. Short queries need an exact prefix.
function nearPrefix(name: string, q: string): boolean {
  if (q.length < 4 || name.length < q.length - 1) return false;
  let i = 0;
  while (i < q.length && name[i] === q[i]) i++;
  const rest = q.slice(i + 1);
  return name.startsWith(rest, i) || name.startsWith(rest, i + 1) || name.startsWith(q.slice(i), i + 1)
    || (q[i] === name[i + 1] && q[i + 1] === name[i] && name.startsWith(q.slice(i + 2), i + 2));
}

function score(item: PickItem, query: string): number {
  const name = normalize(item.label);
  const q = compact(query);
  if (compact(name) === q) return 0;
  if (!q) return Infinity;
  const names = [name, ...(item.aka ?? []).map(normalize)];
  if (names.some((n) => compact(n) === q)) return 1;
  if (names.some((n) => compact(n).startsWith(q))) return 2;
  const words = names.flatMap((n) => n.split(" "));
  const parts = query.split(" ");
  if (parts.every((p) => words.some((w) => w.startsWith(p)))) return 3;
  if (query.length >= 3 && names.some((n) => n.includes(query))) return 4;
  if (nearPrefix(compact(name), q) || parts.every((p) => words.some((w) => w.startsWith(p) || nearPrefix(w, p)))) return 5;
  return Infinity;
}

export function suggestions(items: PickItem[], text: string) {
  const query = normalize(text);
  const matches = items.map((item) => ({ item, rank: score(item, query), order: popularity.get(item.id) ?? ALL_ROLES.length }))
    .filter((m) => Number.isFinite(m.rank))
    .sort((a, b) => a.rank - b.rank || a.order - b.order);
  return { items: matches.slice(0, 5).map((m) => m.item), exact: matches[0]?.rank === 0 };
}
