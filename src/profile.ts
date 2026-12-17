// The profile of someone who installed RolePick: the roles they want and where they can work remotely from, asked
// in the terminal the first time they run it there (and by `rolepick profile`), from the same role and country
// lists the web page's pickers use. Saved as profile.json in the data folder (~/.rolepick). A checkout keeps its own
// profile.json. The web page asks for a search on every run, so it needs none of this.

import { createColors } from "picocolors";
import type { Profile } from "./types.ts";
import { ROLE_GROUPS } from "./role-list.ts";
import { AREAS, cleanWhere, REGIONS, type Region, type Where } from "./search.ts";
import { KeyReader, Quit, type KeyIO } from "./keys.ts";
import { writeAtomic } from "./write-atomic.ts";
import { fit } from "./ui.ts";

/** A profile that says nothing about the person: their roles, any level, remote from their countries. */
export function starterProfile(roles: string[] = [], regions: Region[] = []): Profile {
  return {
    about: "",
    roles,
    levels: ["any level"],
    notLevels: [],
    pay: "Report pay when stated. Higher is better. Never a dealbreaker.",
    where: cleanWhere({ workplaces: ["remote"], regions }),
  };
}

/** The profile with new roles and countries; everything else it had stays. */
export function withAnswers(p: Profile | undefined, a: { roles: string[]; regions: Region[] }): Profile {
  const base = p ?? starterProfile();
  const where: Where = cleanWhere({ workplaces: base.where?.workplaces.length ? base.where.workplaces : ["remote"], regions: a.regions });
  return { ...base, roles: a.roles, where };
}

export function saveProfile(file: string, p: Profile) {
  writeAtomic(file, JSON.stringify(p, null, 2) + "\n");
}

// ——— A list to tick, with a search row ———

export type PickItem = { id: string; label: string; group?: string; aka?: readonly string[] };
type Row = { add?: false; item: PickItem } | { add: true; text: string };

const norm = (s: string) => s.toLowerCase().replace(/[\s-]+/g, " ").trim();
/**
 * How well an item fits the search, lower is better, or undefined when it doesn't: a name that is the search ("uk"
 * is the United Kingdom), then every typed word starting a word ("ger" finds Germany), then words found anywhere
 * ("end" finds Frontend engineer).
 */
const score = (it: PickItem, q: string): number | undefined => {
  const words = norm(q).split(" ").filter(Boolean);
  const names = [it.label, ...(it.aka ?? [])].map(norm);
  if (names.includes(norm(q))) return 0;
  if (words.every((w) => names.some((n) => n.split(" ").some((x) => x.startsWith(w))))) return 1;
  if (words.every((w) => names.some((n) => n.includes(w)))) return 2;
  return undefined;
};

/**
 * The screen as plain state (keys in, lines out), so tests drive it without a terminal. Typing searches. With no
 * search, space ticks the row and enter finishes; while searching, enter ticks the row (or adds what was typed, when
 * `add` is set) and clears the search.
 */
export class MultiPick {
  query = "";
  cursor = 0;
  ticked: string[];
  message = "";
  done?: string[];
  private extra: PickItem[] = [];
  private c;

  constructor(private o: { title: string; items: PickItem[]; ticked?: string[]; add?: boolean; min?: number; noneLabel?: string; color?: boolean }) {
    // Ticked values the list doesn't have (a role added before) are kept, as rows of their own.
    this.ticked = [...(o.ticked ?? [])];
    for (const t of this.ticked) if (!o.items.some((i) => i.id === t)) this.extra.push({ id: t, label: t });
    this.c = createColors(o.color ?? false);
  }

  private get all(): PickItem[] {
    return [...this.extra, ...this.o.items];
  }

  rows(): Row[] {
    if (!this.query.trim()) {
      const on = this.all.filter((i) => this.ticked.includes(i.id));
      return [...on, ...this.all.filter((i) => !this.ticked.includes(i.id))].map((item) => ({ item }));
    }
    const found: Row[] = this.all
      .map((item) => ({ item, s: score(item, this.query) }))
      .filter((x) => x.s !== undefined)
      .sort((a, b) => a.s! - b.s!) // stable: the list's own order within each
      .map(({ item }) => ({ item }));
    const typed = this.query.replace(/\s+/g, " ").trim().slice(0, 60);
    if (this.o.add && !this.all.some((i) => norm(i.label) === norm(typed))) found.push({ add: true, text: typed });
    return found;
  }

  key(k: string) {
    if (this.done) return;
    if (k === "\x03") throw new Quit();
    this.message = "";
    const rows = this.rows();
    if (k === "\x1b[A") this.cursor = rows.length ? (this.cursor + rows.length - 1) % rows.length : 0;
    else if (k === "\x1b[B" || k === "\t") this.cursor = rows.length ? (this.cursor + 1) % rows.length : 0;
    else if (k === "\x1b") this.search("");
    else if (k.startsWith("\x1b")) return;
    else if (k === "\x7f" || k === "\b") this.search(this.query.slice(0, -1));
    else if (k === "\x15") this.search("");
    else if (k === "\r" || k === "\n") {
      if (this.query.trim()) {
        const row = rows[this.cursor];
        if (row) this.toggle(row);
        this.search("");
      } else if (this.ticked.length < (this.o.min ?? 0)) this.message = `Tick at least ${this.o.min === 1 ? "one" : this.o.min}.`;
      else this.done = [...this.ticked];
    } else if (k === " " && !this.query) {
      const row = rows[this.cursor];
      if (row) this.toggle(row);
    } else if (k >= " ") this.search(this.query + k);
  }

  private search(q: string) {
    this.query = q;
    this.cursor = 0;
  }

  private toggle(row: Row) {
    if (row.add) {
      if (!row.text) return;
      this.extra.unshift({ id: row.text, label: row.text });
      this.ticked.push(row.text);
      return;
    }
    const id = row.item.id;
    this.ticked = this.ticked.includes(id) ? this.ticked.filter((t) => t !== id) : [...this.ticked, id];
  }

  labelOf(id: string) {
    return this.all.find((i) => i.id === id)?.label ?? id;
  }

  /** At most `room` lines. */
  render(room = 24): string[] {
    const c = this.c;
    const rows = this.rows();
    const size = Math.max(3, Math.min(10, room - 7));
    const start = Math.max(0, Math.min(this.cursor - Math.floor(size / 2), rows.length - size));
    const shown = rows.slice(start, start + size).map((r, j) => {
      const at = start + j === this.cursor;
      const mark = at ? c.cyan("❯") : " ";
      if (r.add) return ` ${mark} ${c.cyan("＋")} ${at ? c.bold(`Add "${r.text}"`) : `Add "${r.text}"`}`;
      const on = this.ticked.includes(r.item.id);
      const box = on ? c.green("◉") : c.dim("◯");
      return ` ${mark} ${box} ${at ? c.bold(r.item.label) : r.item.label}${r.item.group ? `  ${c.dim(r.item.group)}` : ""}`;
    });
    if (start > 0) shown[0] = `   ${c.dim(`↑ ${start + 1} more`)}`;
    const below = rows.length - start - size;
    if (below > 0) shown[shown.length - 1] = `   ${c.dim(`↓ ${below + 1} more`)}`;
    if (!rows.length) shown.push(`   ${c.dim("Nothing matches.")}`);
    const picked = this.ticked.length ? this.ticked.map((t) => this.labelOf(t)).join(", ") : (this.o.noneLabel ?? "none");
    const keys = this.query
      ? `${c.bold("↑↓")} move  ${c.bold("enter")} tick  ${c.bold("esc")} clear`
      : `${c.bold("↑↓")} move  ${c.bold("space")} tick  ${c.bold("enter")} done  type to search`;
    return [` ${c.bold(this.o.title)}`, ` ${c.dim("Search:")} ${this.query}${c.inverse(" ")}`, ...shown, "", ` ${c.dim("Ticked:")} ${picked}`, this.message ? ` ${c.yellow(this.message)}` : ` ${keys}`];
  }
}

/** Runs a MultiPick in the terminal and leaves one line naming what was ticked. */
export async function pickMany(keys: KeyReader, out: KeyIO["out"] & { columns?: number; rows?: number }, o: ConstructorParameters<typeof MultiPick>[0] & { done: string }): Promise<string[]> {
  const p = new MultiPick(o);
  let drawn = 0;
  const draw = (lines: string[]) => {
    const width = Math.max(20, (out.columns || 100) - 1);
    out.write((drawn ? `\x1b[${drawn}A\r` : "") + "\x1b[J" + lines.map((l) => fit(l, width)).join("\n") + "\n");
    drawn = lines.length;
  };
  out.write("\x1b[?25l");
  draw(p.render(out.rows || 24));
  try {
    while (!p.done) {
      const chunk = await keys.next();
      // An arrow is one escape sequence; a paste is text to search for.
      const pressed = chunk.startsWith("\x1b") ? [chunk] : [...chunk];
      for (const [i, k] of pressed.entries()) {
        p.key(k);
        if (p.done) {
          keys.unread(pressed.slice(i + 1).join("").replace(/^\n/, ""));
          break;
        }
      }
      draw(p.render(out.rows || 24));
    }
    const c = createColors(o.color ?? false);
    draw([` ${c.bold(o.done)} ${p.done.length ? p.done.map((t) => p.labelOf(t)).join(", ") : (o.noneLabel ?? "none")}`]);
    return p.done;
  } finally {
    out.write("\x1b[?25h");
  }
}

/** Every role on the web page's Role list, with its group. */
export const ROLE_ITEMS: PickItem[] = ROLE_GROUPS.flatMap((g) => g.roles.map((r) => ({ id: r, label: r, group: g.group })));
/** Every place on the web page's Country list: Anywhere, then each area's. */
export const COUNTRY_ITEMS: PickItem[] = REGIONS.map((r) => ({ id: r.id, label: r.label, group: r.area ? AREAS.find((a) => a.id === r.area)?.label : undefined, aka: r.aka }));

/** Asks for roles, then countries. Throws Quit on Ctrl+C. */
export async function askProfile(io: KeyIO & { out: { columns?: number; rows?: number } }, now: { roles: string[]; regions: Region[] } = { roles: [], regions: [] }, color = false): Promise<{ roles: string[]; regions: Region[] }> {
  const keys = new KeyReader(io);
  try {
    io.out.write("\n");
    const roles = await pickMany(keys, io.out, { title: "Which roles are you looking for?", items: ROLE_ITEMS, ticked: now.roles, add: true, min: 1, done: "Roles:", color });
    io.out.write("\n");
    const regions = (await pickMany(keys, io.out, { title: "Where can you work remotely from?", items: COUNTRY_ITEMS, ticked: now.regions, noneLabel: "Any country", done: "Remote from:", color })) as Region[];
    return { roles, regions };
  } finally {
    keys.close();
  }
}
