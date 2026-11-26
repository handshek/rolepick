// Small text helpers shared by the live view (ui.ts) and the end-of-run summary (report.ts).

import type { createColors } from "picocolors";
import type { Bucket } from "./types.ts";

export type Colors = ReturnType<typeof createColors>;

/** Fixed width (7) so names line up. */
export const badge = (c: Colors, b: Bucket) => (b === "apply" ? c.bold(c.green("APPLY  ")) : b === "maybe" ? c.bold(c.yellow("MAYBE  ")) : c.dim("skip   "));

export const jobName = (j: { title: string; company: string }) => (j.company ? `${j.company} · ${j.title}` : j.title);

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
