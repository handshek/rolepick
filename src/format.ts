// Small text helpers shared by the live view (ui.ts) and the end-of-run summary (report.ts).

import type { createColors } from "picocolors";
import type { Bucket } from "./types.ts";
import { stringWidth } from "./runtime.ts";
import { readReason } from "./reasons.ts";

export type Colors = ReturnType<typeof createColors>;

/** C0 and C1 control codes but tab and newline (ESC, BEL, CR…). In text from the web they could rewrite or hide lines of the terminal. */
const CONTROLS = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/g;

/** A copy of `v` with every string in it free of control codes. */
export function noControls<T>(v: T): T {
  if (typeof v === "string") return v.replace(CONTROLS, "") as T;
  if (Array.isArray(v)) return v.map(noControls) as T;
  if (v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, noControls(x)])) as T;
  return v;
}

/** Fixed width (7) so names line up. */
export const badge = (c: Colors, b: Bucket) => (b === "apply" ? c.bold(c.green("APPLY  ")) : b === "maybe" ? c.bold(c.yellow("MAYBE  ")) : c.dim("skip   "));

export const jobName = (j: { title: string; company: string }) => (j.company ? `${j.company.replace(/\s*\(YC [A-Z]\d+\)/i, "")} · ${cleanTitle(j.title, j.company)}` : j.title);

/**
 * A title without the "<Company> (YC W25) is hiring a" in front that Hacker News titles carry:
 * "Mbodi AI (YC P25) Is Hiring Founding Machine Learning Engineer (Robotics)" → "Founding Machine
 * Learning Engineer (Robotics)", "is hiring an applied ML engineer" → "Applied ML engineer".
 */
export function cleanTitle(title: string, company: string): string {
  const esc = company.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const t = title
    .replace(new RegExp(`^\\s*${esc}\\s*(\\([^)]*\\))?\\s*`, "i"), "")
    .replace(/^(is|are)\s+hiring\s+(an?\s+|for\s+(an?\s+)?)?/i, "")
    .trim();
  return t.length >= 3 ? t[0]!.toUpperCase() + t.slice(1) : title;
}

export const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

/** The verdict's first reason, shortened for one line: `not remote from the US: "…"` → `not remote from the US · "…"`. */
export function shortReason(text: string) {
  const r = readReason(text);
  switch (r?.code) {
    case "closed":
      return `closed · "${r.quote}"`;
    case "dead-link":
      return `closed · the posting's link is dead (HTTP ${r.status})`;
    case "sources-disagree":
      return r.check === "location" ? "sources disagree on location" : "sources disagree on open/closed";
    case "location-unconfirmed":
      return `${r.place} not confirmed`;
    case "only-board-tag":
      return `only the board's tag says ${r.place}`;
    case "location-rules-out":
      return `${r.rule} · "${r.quote}"`;
    default:
      return text;
  }
}

/**
 * Word-wrap prose to the terminal width. The first line follows whatever is already printed
 * (`lead` columns of it); the rest start at `indent` spaces. A word longer than a line is cut.
 */
export function wrap(text: string, width: number, indent: number, lead = indent): string {
  const room = Math.max(20, width - indent);
  const lines: string[] = [];
  let line = "";
  let max = Math.max(20, width - lead);
  for (const word of text.replace(/\s+/g, " ").trim().split(" ")) {
    if (line && stringWidth(line) + 1 + stringWidth(word) > max) {
      lines.push(line);
      line = "";
      max = room;
    }
    line = line ? `${line} ${word}` : cut(word, max);
  }
  if (line) lines.push(line);
  return lines.join("\n" + " ".repeat(indent));
}

/**
 * A quote as shown on screen, in the terminal and on the page: the page's markdown marks are dropped. Bold and code
 * marks go anywhere (`Remote**Colombia**`); a single * or _ only around words (*remote*, _India_), so a sum ("5 * 3")
 * or a snake_case name keeps its marks. Text only: the page renders it as text, never as HTML.
 */
export const plainQuote = (q: string) =>
  q
    .replace(/(\*\*|__|`)/g, " ")
    .replace(/(^|[\s(“"'])[*_](?=\S)([^*_\n]*?\S)[*_](?=$|[\s).,;:!?”"'])/g, "$1$2")
    .replace(/\s+/g, " ")
    .replace(/ ([.,;:!?])/g, "$1")
    .trim();

/**
 * A one-line reason cut to n columns. A quote in it loses its middle, not its end: in
 * `not remote · "Part-time, under 20 hours a week…; fully remote, United States"` the end decides.
 */
export function cutReason(r: string, n: number): string {
  if (r.length <= n) return r;
  const m = r.match(/^(.*?")(.*)"$/s);
  const room = m ? n - m[1]!.length - 2 : 0; // the closing quote and the "…"
  if (!m || room < 16) return cut(r, n);
  const head = Math.ceil(room * 0.4);
  return `${m[1]}${m[2]!.slice(0, head).trimEnd()}…${m[2]!.slice(-(room - head)).trimStart()}"`;
}

/** `give`: lower gives up width first on a narrow screen. `lines`: a cell's most lines (the last ends in "…"). */
export type Column = { title: string; min: number; max: number; give?: number; lines?: number };
export type Row = { cells: string[]; paint: ((s: string) => string)[] };

/** A cell's text as lines of at most `w` columns: wrapped at spaces, a longer word cut after a dash or slash if it has one. */
function cellLines(text: string, w: number): string[] {
  const out: string[] = [];
  let line = "";
  for (const word of text.replace(/\s+/g, " ").trim().split(" ")) {
    let wd = word;
    while (stringWidth(wd) > w) {
      if (line) out.push(line), (line = "");
      // "$164,200–$229,900" splits after the dash, not in the middle of a number.
      const at = Math.max(...["–", "-", "/"].map((ch) => wd.lastIndexOf(ch, w - 1)));
      const n = at > 0 ? at + 1 : w;
      out.push(wd.slice(0, n));
      wd = wd.slice(n);
    }
    if (!wd) continue;
    if (line && stringWidth(line) + 1 + stringWidth(wd) > w) out.push(line), (line = "");
    line = line ? `${line} ${wd}` : wd;
  }
  if (line || !out.length) out.push(line);
  return out;
}

/**
 * A boxed table that fits `width`: borders all round, a line under the header and between rows,
 * long text wrapped inside its cell. Columns start at their content's width (within min..max) and
 * the widest give way first when the screen is too narrow. Returns undefined if even the minimums
 * don't fit, so the caller can drop a column and try again.
 */
export function boxTable(cols: Column[], rows: Row[], width: number, o: { border: (s: string) => string; head: (s: string) => string }): string[] | undefined {
  // Each column starts at its content's width (a short column stays short); `min` is only how far it shrinks.
  const w = cols.map((col, i) => Math.min(col.max, Math.max(stringWidth(col.title), ...rows.map((r) => stringWidth(r.cells[i] ?? "")))));
  const floor = cols.map((col, i) => Math.min(col.min, w[i]!));
  const frame = 3 * cols.length + 1;
  while (w.reduce((a, b) => a + b, 0) + frame > width) {
    // shrink the column that gives first (lowest `give`), then the one with the most room
    let best = -1;
    const give = (i: number) => cols[i]!.give ?? 0;
    for (let i = 0; i < w.length; i++) {
      if (w[i]! <= floor[i]!) continue;
      if (best < 0 || give(i) < give(best) || (give(i) === give(best) && w[i]! - floor[i]! > w[best]! - floor[best]!)) best = i;
    }
    if (best < 0) return undefined;
    w[best]!--;
  }
  const b = o.border;
  const rule = (l: string, m: string, r: string, h: string) => b(l + w.map((x) => h.repeat(x + 2)).join(m) + r);
  const pad = (s: string, n: number) => s + " ".repeat(Math.max(0, n - stringWidth(s)));
  const lines = (cells: string[], paint: ((s: string) => string)[]) => {
    const wrapped = cells.map((t, i) => {
      const all = cellLines(t, w[i]!);
      const max = cols[i]!.lines ?? Infinity;
      if (all.length <= max) return all;
      const kept = all.slice(0, max);
      kept[max - 1] = cut(`${kept[max - 1]} ${all[max]}`, w[i]!);
      return kept;
    });
    const h = Math.max(...wrapped.map((x) => x.length));
    return Array.from({ length: h }, (_, k) => b("│") + wrapped.map((x, i) => ` ${paint[i]!(pad(x[k] ?? "", w[i]!))} `).join(b("│")) + b("│"));
  };
  const out = [rule("┌", "┬", "┐", "─"), ...lines(cols.map((c) => c.title), cols.map(() => o.head)), rule("╞", "╪", "╡", "═")];
  rows.forEach((r, i) => {
    if (i) out.push(rule("├", "┼", "┤", "─"));
    out.push(...lines(r.cells, r.paint));
  });
  out.push(rule("└", "┴", "┘", "─"));
  return out;
}
