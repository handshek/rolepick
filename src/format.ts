// Small text helpers shared by the live view (ui.ts) and the end-of-run summary (report.ts).

import type { createColors } from "picocolors";
import type { Bucket } from "./types.ts";

export type Colors = ReturnType<typeof createColors>;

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

/**
 * The verdict's first reason, shortened for one line: `not remote from India: "…"` → `not remote · "…"`.
 * Matches the wording verdict.ts writes; an unknown reason passes through unchanged.
 */
export function shortReason(r: string) {
  return r
    .replace(/^not remote from India: /, "not remote · ")
    .replace(/^closed: /, "closed · ")
    .replace(/^remote_abroad: sources disagree$/, "sources disagree on remote")
    .replace(/^live: sources disagree$/, "sources disagree on open/closed")
    .replace(/^remote from India and live, both quoted$/, "remote and open, both quoted")
    .replace(/^remote-from-India not confirmed$/, "remote not confirmed")
    .replace(/^only a board tag says remote-from-India; the posting doesn't$/, "only the board's tag says remote")
    .replace(/remote_abroad/g, "remote");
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
    if (line && Bun.stringWidth(line) + 1 + Bun.stringWidth(word) > max) {
      lines.push(line);
      line = "";
      max = room;
    }
    line = line ? `${line} ${word}` : cut(word, max);
  }
  if (line) lines.push(line);
  return lines.join("\n" + " ".repeat(indent));
}

/** A quote as shown on screen: the page's markdown marks (bold, italics, code) are dropped. */
export const plainQuote = (q: string) =>
  q
    .replace(/(\*\*|__|`)/g, " ")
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
