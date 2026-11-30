// What a finished run comes to, as plain data: the counts, one row per checked job, and the notes.
// The terminal table (report.ts) and the web page (server.ts) both draw from this, so they say the
// same thing in the same words.

import type { RunReport } from "./run.ts";
import type { Bucket, JobResult } from "./types.ts";
import { cleanTitle, shortReason } from "./format.ts";
import { cleanUrl } from "./verify.ts";

export type SummaryRow = {
  bucket: Bucket;
  /** "1", "2"… for jobs to act on; "" for skips. */
  n: string;
  company: string;
  role: string;
  /** The sites that listed it ("moaijobs, Hacker News"). */
  board: string;
  pay: string;
  /** Where you apply: the company's own application page when the posting links to one. */
  url: string;
  /** What to do, in a few words ("Apply", "Ask if they hire in India", "Not remote from India"). */
  step: string;
  reasons: string[];
  toCheck?: string;
};

export type Summary = {
  apply: number;
  maybe: number;
  skip: number;
  /** A sentence to show instead of (or above) the counts: an error, a stop, or why nothing came back. */
  lead?: { tone: "error" | "warn" | "plain"; text: string };
  movedTo?: string;
  rows: SummaryRow[];
  notes: { text: string; bad?: boolean }[];
  /** Several boards in the run (the Board column is worth showing). */
  many: boolean;
  jobs: number;
  boards: number;
  checked: number;
  credits: number;
  creditCap: number;
  dollars?: number;
  ms: number;
};

const plural = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

/** `recheck` names how to check earlier jobs again: the flag in the terminal, the tick box on the page. */
export function summarize(r: RunReport, cacheOnly = false, recheck: { add: string; does: string } = { add: "Add --fresh to check them again.", does: "--fresh checks them again" }): Summary {
  const boards = r.boards ?? [];
  const many = boards.length > 1;
  const applies = r.results.filter((x) => x.bucket === "apply");
  const maybes = r.results.filter((x) => x.bucket === "maybe");
  // A board can list one opening twice; it shows once.
  const shownSkip = new Set<string>();
  const skips = r.results.filter((x) => x.bucket === "skip").filter((x) => {
    const k = `${x.job.company}|${x.job.title}`.toLowerCase();
    return !shownSkip.has(k) && !!shownSkip.add(k);
  });

  // 1. The lead: what happened, when it isn't simply "here are the counts".
  const considered = Math.max(0, r.jobsOnBoard - r.seenBefore.length);
  const here = many ? "on these boards" : "here";
  let lead: Summary["lead"];
  if (r.error) lead = { tone: "error", text: r.error };
  else if (r.stopped) lead = { tone: "warn", text: `Stopped early. Kept the ${plural(r.results.length, "job")} that finished.` };
  else if (!r.results.length) {
    if (r.jobsOnBoard === 0 && !many) lead = { tone: "plain", text: "No jobs were found on this page. It may need a sign-in, build its list in the browser, or not be a job list. Paste a page that lists jobs, like a category or a search." };
    else if (!considered && r.seenBefore.length) lead = { tone: "plain", text: `Nothing new: all ${r.jobsOnBoard} jobs ${here} were checked in an earlier run. ${recheck.add}` };
    else lead = { tone: "plain", text: `Nothing to apply to. None of the ${considered} new jobs fit your roles. ${firstSentence(r.skippedNote)}`.trimEnd() };
  }

  // 2. The rows: jobs to act on first and numbered, then skips.
  let k = 0;
  const rows = [...applies, ...maybes, ...skips].map(
    (x): SummaryRow => ({
      bucket: x.bucket,
      n: x.bucket === "skip" ? "" : String(++k),
      company: x.job.company.replace(/\s*\(YC [A-Z]\d+\)/i, "") || "?",
      role: x.job.company ? cleanTitle(x.job.title, x.job.company) : x.job.title,
      // The site: "moaijobs" from "moaijobs · Remote AI", "weworkremotely.com" from your own board's link name.
      board: [...new Set((x.job.boards ?? []).map((b) => b.split(" · ")[0]!.split("/")[0]!))].join(", "),
      pay: (x.job.pay ?? "").replace(/\s*[-–]\s*/g, "–").replace(/ per year| a year|\/year/i, "").replace(/\s*•.*$/, ""),
      url: cleanUrl(x.job.applyUrl ?? x.job.url),
      step: nextStep(x, cacheOnly),
      reasons: x.reasons,
      toCheck: x.toCheck,
    }),
  );

  // 3. The notes, one line each.
  const notes: Summary["notes"] = [];
  // Few checked out of many: say why the rest weren't picked (the shortlist's own words).
  if (r.results.length && !r.stopped && considered > r.results.length && r.skippedNote) notes.push({ text: `Not picked (${considered - r.results.length} of ${considered}): ${firstSentence(r.skippedNote).replace(/^[A-Z]/, (ch) => ch.toLowerCase())}` });
  const trouble = boards.filter((b) => b.error || b.movedTo || (!b.jobs && many));
  if (many && trouble.length) notes.push({ text: `${plural(trouble.length, "board")} had trouble: ${trouble.map((b) => `${b.name} (${b.error ? "couldn't read it" : b.movedTo ? "its link moved" : "no jobs found"})`).join(", ")}.` });
  const partial = many ? boards.filter((b) => b.shortfall).map((b) => b.name) : r.shortfall ? ["the board"] : [];
  if (partial.length) notes.push({ text: `Not every job was read on ${partial.join(", ")}: a narrower link reaches more.` });
  const earlier = r.seenBefore.filter((s) => s.bucket !== "skip");
  if (earlier.length) {
    const ea = earlier.filter((s) => s.bucket === "apply").length;
    const parts = [ea && `${ea} to apply to`, earlier.length - ea && `${earlier.length - ea} to ask about`].filter(Boolean);
    notes.push({ text: `From earlier runs: ${parts.join(", ")} (${[...new Set(earlier.map((s) => day(s.at)))].join(", ")}). They're in the report; ${recheck.does}.` });
  }
  if (r.violations.length) notes.push({ text: `Rule checks failed: ${r.violations.join("; ")}`, bad: true });

  return {
    apply: applies.length,
    maybe: maybes.length,
    skip: skips.length,
    lead,
    movedTo: r.movedTo,
    rows,
    notes,
    many,
    jobs: r.jobsOnBoard,
    boards: boards.length,
    checked: r.results.length,
    credits: r.creditsSpent,
    creditCap: r.creditCap,
    dollars: r.usage.dollars,
    ms: r.ms,
  };
}

/** What to do about a job, in a few words. */
export function nextStep(x: Pick<JobResult, "bucket" | "toCheck" | "reasons">, cacheOnly = false): string {
  if (x.bucket === "apply") return "Apply";
  if (x.bucket === "skip") {
    // The quote behind it is in report.md; cut to fit here it read as noise.
    const r = x.reasons[0] ?? "";
    if (/^not remote/.test(r)) return "Not remote from India";
    if (/link is dead/.test(r)) return "Dead link";
    if (/^closed/.test(r)) return "Closed";
    return shortReason(r).replace(/ · ".*$/, "");
  }
  const t = `${x.toCheck ?? ""} ${x.reasons.join(" ")}`.toLowerCase();
  if (/couldn't be opened/.test(t)) return cacheOnly ? "Not in cache; run live" : "Open the link, check it";
  if (/doesn't clearly rule you out/.test(t)) return "Read its location, decide";
  const ask = /hire in india|work from india|where you can work|location tag|board's tag|another site/.test(t);
  const open = /still open|sources disagree on open/.test(t);
  if (ask && open) return "Ask about India + if open";
  if (ask) return "Ask if they hire in India";
  if (open) return "Check it's still open";
  return "Read the posting";
}

export const firstSentence = (s: string) => s.match(/^.*?[.!?](\s|$)/)?.[0]?.trim() ?? s;
export const clock = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms / 1000) % 60)).padStart(2, "0")}`;

/** "2026-11-27T…" → "Nov 27" */
const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
