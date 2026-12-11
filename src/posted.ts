// How old a posting is, from what the board shows. Board pages keep listings up long after the job is filled
// (Wellfound showed jobs posted 1 and 4 years earlier), so a run leaves out postings older than MAX_AGE_DAYS
// before the shortlist, where they would take a check. A date it can't read leaves the job in.

import type { Job } from "./types.ts";

/** Older than this, a board's posting is left out. Two months: past it, few board listings are still open. */
export const MAX_AGE_DAYS = 60;

const DAY = 86_400_000;
const UNIT: Record<string, number> = { min: 0, h: 0, d: 1, w: 7, mo: 30, y: 365 };

/** "minutes", "hrs", "d", "weeks", "mo", "years" → the key in UNIT. */
function unit(word: string): string | undefined {
  const w = word.toLowerCase();
  if (/^(m|mins?|minutes?)$/.test(w)) return "min";
  if (/^(h|hrs?|hours?)$/.test(w)) return "h";
  if (/^(d|days?)$/.test(w)) return "d";
  if (/^(w|wks?|weeks?)$/.test(w)) return "w";
  if (/^(mo|mos|months?)$/.test(w)) return "mo";
  if (/^(y|yrs?|years?)$/.test(w)) return "y";
  return undefined;
}

/** Whole days since the posting, or undefined when the text gives no date ("Featured", "Nov 3" with no year). */
export function ageDays(text: string | undefined, now: Date = new Date()): number | undefined {
  const t = (text ?? "").trim();
  if (!t) return undefined;
  if (/^(new|today|just now|just posted)$/i.test(t)) return 0;
  if (/^yesterday$/i.test(t)) return 1;
  const rel = t.match(/(\d+)\+?\s*([a-z]+)(?:\s+ago)?$/i);
  if (rel) {
    const u = unit(rel[2]!);
    if (u !== undefined) return Number(rel[1]) * UNIT[u]!;
  }
  // A date with its year: ISO ("2026-06-01T08:53:34Z") or written out ("4 Nov 2025").
  if (!/\b\d{4}\b/.test(t)) return undefined;
  const at = Date.parse(t);
  if (Number.isNaN(at)) return undefined;
  return Math.max(0, Math.floor((now.getTime() - at) / DAY));
}

/**
 * A board's posting older than MAX_AGE_DAYS. A company's own job system (`from: "api"`: Greenhouse, Lever…) lists
 * only open jobs, so an old date there means a role open a long time, not a gone one.
 */
export function tooOld(job: Job, now: Date = new Date()): boolean {
  if (job.from === "api") return false;
  const age = ageDays(job.posted, now);
  return age !== undefined && age > MAX_AGE_DAYS;
}
