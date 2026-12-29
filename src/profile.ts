// The profile of someone who installed RolePick: the roles they want and where they can work remotely from, asked
// in the terminal the first time they run it there (and by `rolepick profile`), from the same role and country
// lists the web page's pickers use. Saved as profile.json in the data folder (~/.rolepick). A checkout keeps its own
// profile.json. The web page asks for a search on every run, so it needs none of this.

import { createColors } from "picocolors";
import type { Profile } from "./types.ts";
import { COUNTRY_ITEMS, ROLE_ITEMS, suggestions, type PickItem } from "./profile-search.ts";
import { cleanWhere, type Region, type Where } from "./search.ts";
import { KeyReader, Quit, type KeyIO } from "./keys.ts";
import { writeAtomic } from "./write-atomic.ts";
import { fit } from "./ui.ts";

export { COUNTRY_ITEMS, ROLE_ITEMS, type PickItem };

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

type Row = { item: PickItem } | { group: string } | { add: string };
type Browse = "groups" | { group: string; index: number };

/** Typing always searches the whole list. Down on an empty prompt opens the groups. */
export class MultiPick {
  query = "";
  cursor = 0;
  ticked: string[];
  message = "";
  done?: string[];
  private browse?: Browse;
  private items: PickItem[];
  private c;

  constructor(private o: { title: string; items: PickItem[]; ticked?: string[]; add?: boolean; min?: number; noneLabel?: string; color?: boolean }) {
    this.ticked = [...(o.ticked ?? [])];
    this.items = [...o.items];
    for (const id of this.ticked) {
      if (!this.items.some((i) => i.id === id)) this.items.push({ id, label: id, group: "Yours" });
    }
    this.c = createColors(o.color ?? false);
  }

  rows(): Row[] {
    if (this.browse) {
      if (this.browse !== "groups") {
        const { group } = this.browse;
        return this.items.filter((i) => i.group === group).map((item) => ({ item }));
      }
      const groups = new Set(this.items.map((i) => i.group).filter((g) => g !== undefined));
      return [...Array.from(groups, (group) => ({ group })), ...this.items.filter((i) => !i.group).map((item) => ({ item }))];
    }
    const text = this.query.trim().replace(/\s+/g, " ");
    if (!text) return [];
    const found = suggestions(this.items, text);
    const rows: Row[] = found.items.map((item) => ({ item }));
    if (this.o.add && !found.exact) rows.push({ add: text });
    return rows;
  }

  key(k: string) {
    if (this.done) return;
    if (k === "\x03") throw new Quit();
    this.message = "";
    if (k === "\x1b[A" || k === "\x1b[B" || k === "\t") {
      const up = k === "\x1b[A";
      if (!this.query && !this.browse) {
        this.browse = "groups";
        this.cursor = up ? this.rows().length - 1 : 0;
      } else {
        const n = this.rows().length;
        if (n) this.cursor = (this.cursor + (up ? -1 : 1) + n) % n;
      }
    } else if (k === "\x1b" || k === "\x15") {
      if (this.browse && this.browse !== "groups" && k === "\x1b") {
        this.cursor = this.browse.index;
        this.browse = "groups";
      } else this.search("");
    } else if (k.startsWith("\x1b")) return;
    else if (k === "\x7f" || k === "\b") {
      if (this.query) this.search([...this.query].slice(0, -1).join(""));
      else if (this.browse) this.key("\x1b");
      else this.ticked.pop();
    } else if (k === "\r" || k === "\n" || (k === " " && this.browse)) {
      this.select(k === " ");
    } else if (k >= " ") {
      const text = (this.query + k).trimStart();
      this.search([...text].slice(0, 60).join(""));
    }
  }

  private select(stay: boolean) {
    if (!this.query && !this.browse) {
      if (this.ticked.length < (this.o.min ?? 0)) this.message = "Select at least one role.";
      else this.done = [...this.ticked];
      return;
    }
    const row = this.rows()[this.cursor];
    if (!row) return;
    if ("group" in row) {
      this.browse = { group: row.group, index: this.cursor };
      this.cursor = 0;
      return;
    }
    if ("add" in row) this.items.push({ id: row.add, label: row.add, group: "Yours" });
    const id = "add" in row ? row.add : row.item.id;
    this.ticked = this.ticked.includes(id) ? this.ticked.filter((t) => t !== id) : [...this.ticked, id];
    if (!stay) this.search("");
  }

  private search(q: string) {
    this.query = q;
    this.cursor = 0;
    this.browse = undefined;
  }

  labelOf(id: string) {
    return this.items.find((i) => i.id === id)?.label ?? id;
  }

  render(room = 24): string[] {
    const c = this.c;
    const rows = this.rows();
    const count = this.ticked.length;
    const noun = this.o.add ? "role" : "country";
    const placeholder = `Type ${count ? "another" : "a"} ${noun}…`;
    const category = this.browse && this.browse !== "groups" ? this.browse.group : undefined;
    const input = this.browse ? c.bold(category ?? (this.o.add ? "Categories" : "Regions"))
      : this.query ? `  ${c.bold(this.query)}${c.inverse(" ")}` : `${c.cyan("❯")} ${c.dim(placeholder)}`;
    const idle = !this.browse && !this.query;
    const keys = idle
      ? [count ? "enter continue" : this.o.noneLabel && `enter ${this.o.noneLabel}`, "↓ browse", count && "backspace remove last"].filter(Boolean).join("  ")
      : this.browse ? `↑↓ move  enter select  ${category ? "space toggle  " : ""}esc back`
      : rows.length ? "↑↓ move  enter select  esc clear" : "esc clear";

    // Leave a line for the terminal cursor and keep the highlighted row visible in short windows.
    const available = Math.max(1, room - 4);
    const size = Math.min(this.browse ? 5 : rows.length, available);
    const start = Math.max(0, Math.min(this.cursor - Math.floor(size / 2), rows.length - size));
    const shown = rows.slice(start, start + size).map((row, i) => {
      const active = start + i === this.cursor;
      const label = "group" in row ? row.group + "  ›" : "add" in row ? `Add "${row.add}"` : row.item.label;
      const checked = "item" in row && this.ticked.includes(row.item.id);
      return ` ${active ? c.cyan("❯") : " "} ${checked ? c.green("✓ ") : ""}${active ? c.bold(label) : label}`;
    });
    if (!idle && !rows.length) shown.push(c.dim("   No matches"));
    const slots = Math.min(5, available - shown.length);
    const visible = count > slots ? Math.max(0, slots - 1) : count;
    const selected = this.ticked.slice(count - visible).map((id) => `   ${c.green("✓")} ${this.labelOf(id)}`);
    if (count > visible && slots > 0) selected.unshift(c.dim(`   +${count - visible} selected`));
    const position = this.browse && rows.length > size ? c.dim(`  ${this.cursor + 1}/${rows.length}`) : "";
    return [` ${c.bold(this.o.title)}`, ...selected, ` ${input}${position}`, ...shown, " " + (this.message ? c.yellow(this.message) : c.dim(keys))];
  }
}

/** Runs a MultiPick in the terminal and leaves one line naming what was ticked. */
export async function pickMany(keys: KeyReader, out: KeyIO["out"] & { columns?: number; rows?: number }, o: ConstructorParameters<typeof MultiPick>[0] & { done: string }): Promise<string[]> {
  const p = new MultiPick(o);
  let drawn = 0;
  const draw = (lines: string[]) => {
    const width = Math.max(1, (out.columns || 100) - 1);
    out.write((drawn ? `\x1b[${drawn}A\r` : "") + "\x1b[J" + lines.map((l) => fit(l, width)).join("\n") + "\n");
    drawn = lines.length;
  };
  out.write("\x1b[?25l");
  draw(p.render(out.rows || 24));
  try {
    while (!p.done) {
      const chunk = await keys.next();
      // An arrow is one escape sequence; a paste is text to search for.
      const text = chunk.replace(/\x1b\[200~(.*?)\x1b\[201~/gs, (_, paste: string) => paste.replace(/\s+/g, " "));
      const pressed = text.replace(/\r\n/g, "\r").match(/\x1b\[[0-?]*[ -/]*[@-~]|./gsu) ?? [];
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
