// What a finished run comes to, as plain data: the counts, one row per checked job, and the notes.
// The terminal table (report.ts) and the web page (server.ts) both draw from this, so they say the
// same thing in the same words.

import { MAX_AGE_DAYS } from "./posted.ts";
import type { BoardRun, RunReport } from "./run.ts";
import type { Bucket, CheckId, JobResult, VerifiedClaim } from "./types.ts";
import { cleanTitle, plainQuote, shortReason } from "./format.ts";
import { cleanUrl } from "./verify.ts";
import { isLabel } from "./verdict.ts";
import { readReason, type DoubtedCheck, type Reason } from "./reasons.ts";
import { DEFAULT_WHERE, phrases, type Where } from "./search.ts";

export type SummaryRow = {
  bucket: Bucket;
  /** "1", "2"… for jobs to act on; "" for skips. */
  n: string;
  company: string;
  role: string;
  /** Where the posting says the job is, as the board wrote it. */
  location?: string;
  /** The sites that listed it ("moaijobs, Hacker News"). */
  board: string;
  /** The boards' full names, as in the board list ("moaijobs · Remote AI"), to find their icons. */
  boards: string[];
  pay: string;
  /** Where you apply: the company's own application page when the posting links to one. */
  url: string;
  /** What to do, in a few words ("Apply", "Ask if they hire in Europe", "Not remote from the US"). */
  step: string;
  reasons: string[];
  toCheck?: string;
  /** The four checks in plain words, in a fixed order, each with the quote it rests on. */
  checks: Check[];
  /** The checker's own two or three sentences on the job, catches included. */
  about: string;
};

/** yes / no / unclear: what one check came to, as the verdict read it (verdict.ts), not the raw model label. */
export type Check = { id: CheckId; status: "yes" | "no" | "unclear"; label: string; note: string; quote?: string };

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
  reserve?: string[];
  checked: number;
  credits: number;
  creditCap: number;
  dollars?: number;
  ms: number;
};

const plural = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

/** Older saved runs recorded the cutoff as a read error. Only this exact message meant no request went out. */
export function inReserve(b: BoardRun): boolean {
  return !!b.reserved || /^not read: the credit cap \(\d+\) leaves room for \d+ boards and the checks$/.test(b.error ?? "");
}

/** `recheck` names how to check earlier jobs again: the flag in the terminal; null on the page, which can't. */
export function summarize(r: RunReport, cacheOnly = false, recheck: { add: string; does: string } | null = { add: "Add --fresh to check them again.", does: "--fresh checks them again" }): Summary {
  const where = whereOf(r);
  const boards = (r.boards ?? []).filter((b) => !inReserve(b));
  const reserve = r.boards?.filter(inReserve).map((b) => b.name);
  const many = boards.length > 1;
  const applies = r.results.filter((x) => x.bucket === "apply");
  const maybes = r.results.filter((x) => x.bucket === "maybe");
  const skips = shownSkips(r.results);

  // 1. The lead: what happened, when it isn't simply "here are the counts".
  const old = r.oldPosts ?? 0;
  const considered = Math.max(0, r.jobsOnBoard - r.seenBefore.length - old);
  const here = many ? "on these boards" : "here";
  let lead: Summary["lead"];
  if (r.error) lead = { tone: "error", text: r.error };
  else if (r.stopped) lead = { tone: "warn", text: `Stopped early. Kept the ${plural(r.results.length, "job")} that finished.` };
  else if (!r.results.length) {
    if (r.jobsOnBoard === 0 && !many) lead = { tone: "plain", text: "No jobs were found on this page. It may need a sign-in, build its list in the browser, or not be a job list. Paste a page that lists jobs, like a category or a search." };
    else if (!considered && old) lead = { tone: "plain", text: `Nothing new: every job ${here} not checked before was posted more than ${MAX_AGE_DAYS} days ago.` };
    else if (!considered && r.seenBefore.length) lead = { tone: "plain", text: `Nothing new: all ${r.jobsOnBoard} jobs ${here} were checked in an earlier run.${recheck ? ` ${recheck.add}` : ""}` };
    else if (!considered) lead = { tone: "plain", text: "No jobs were found on these boards." };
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
      location: place(x.job.location),
      // The site: "moaijobs" from "moaijobs · Remote AI", "weworkremotely.com" from your own board's link name.
      boards: x.job.boards ?? [],
      board: [...new Set((x.job.boards ?? []).map((b) => b.split(" · ")[0]!.split("/")[0]!))].join(", "),
      pay: (x.job.pay || payQuote(x) || "").replace(/^\p{Extended_Pictographic}\s*/u, "").replace(/\s*[-–—]\s*/g, "–").replace(/ per year| a year|\/year/i, "").replace(/\s*[·•|]\s*/g, ", "), // dots made commas, as in place()
      url: cleanUrl(x.job.applyUrl ?? x.job.url),
      step: nextStep(x, cacheOnly, where),
      reasons: x.reasons,
      toCheck: x.toCheck,
      checks: checksOf(x, where),
      about: clean(x.summary ?? ""),
    }),
  );

  // 3. The notes, one line each.
  const notes: Summary["notes"] = [];
  // Few checked out of many: say why the rest weren't picked (the shortlist's own words).
  if (r.results.length && !r.stopped && considered > r.results.length && r.skippedNote) notes.push({ text: `Not picked (${considered - r.results.length} of ${considered}): ${firstSentence(r.skippedNote).replace(/^[A-Z]/, (ch) => ch.toLowerCase())}` });
  if (old && considered) notes.push({ text: `Left out ${plural(old, "job")} posted more than ${MAX_AGE_DAYS} days ago.` });
  const trouble = boards.filter((b) => b.error || b.movedTo || (!b.jobs && many));
  if (many && trouble.length) notes.push({ text: `${plural(trouble.length, "board")} had trouble: ${trouble.map((b) => `${b.name} (${b.error ? "couldn't read it" : b.movedTo ? "its link moved" : "no jobs found"})`).join(", ")}.` });
  // A board cut to its newest pages because many boards share the credits (pagesPerBoard) is how a wide search
  // works, not something to fix, so it gets no note. The report keeps each board's line.
  const isShared = (b: { shortfall?: string }) => !!b.shortfall?.includes("With this many boards ticked");
  const partial = many ? boards.filter((b) => b.shortfall && !isShared(b)).map((b) => b.name) : r.shortfall ? ["the board"] : [];
  if (partial.length) notes.push({ text: `Not every job was read on ${partial.join(", ")}: a narrower link reaches more.` });
  const earlier = r.seenBefore.filter((s) => s.bucket !== "skip");
  if (earlier.length) {
    const ea = earlier.filter((s) => s.bucket === "apply").length;
    const parts = [ea && `${ea} to apply to`, earlier.length - ea && `${earlier.length - ea} to ask about`].filter(Boolean);
    notes.push({ text: `From earlier runs: ${parts.join(", ")} (${[...new Set(earlier.map((s) => day(s.at)))].join(", ")}). They're in the report${recheck ? `; ${recheck.does}` : ""}.` });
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
    reserve,
    checked: r.results.length,
    credits: r.creditsSpent,
    creditCap: r.creditCap,
    dollars: r.usage.dollars,
    ms: r.ms,
  };
}

/** A board can list one opening twice under two links; as a Skip it shows (and counts) once. The Runs list counts the same way. */
export function shownSkips<T extends { bucket?: string; job?: { company?: string; title?: string } }>(results: T[]): T[] {
  const shown = new Set<string>();
  return results.filter((x) => {
    if (x.bucket !== "skip") return false;
    if (!x.job) return true;
    const k = `${x.job.company}|${x.job.title}`.toLowerCase();
    return !shown.has(k) && !!shown.add(k);
  });
}

/** The run's search place. Runs saved before it was recorded were remote from India. */
export const whereOf = (r: Pick<RunReport, "workplaces" | "regions">): Where => (r.workplaces || r.regions ? { workplaces: r.workplaces ?? [], regions: r.regions ?? [] } : DEFAULT_WHERE);

/**
 * The check the second look doubted first, when the job was an Apply. Only the first is read, as the text match this
 * replaced did: when both quotes fail, the live one goes unnoticed here.
 */
const firstDoubt = (r?: Reason) => (r?.code === "apply-quote-failed" ? r.doubts[0]?.check : undefined);
const disagree = (r: Reason | undefined, check: DoubtedCheck) => r?.code === "sources-disagree" && r.check === check;

/** A reason that leaves where you can work from unsure, so the next step asks about it. */
function locationUnsure(r?: Reason): boolean {
  return r?.code === "location-unconfirmed" || r?.code === "only-board-tag" || r?.code === "other-site-label" || disagree(r, "location") || firstDoubt(r) === "location";
}

/** A reason that leaves "still open" unsure. */
function openUnsure(r?: Reason): boolean {
  return r?.code === "open-unconfirmed" || disagree(r, "live") || firstDoubt(r) === "live";
}

/** What to do about a job, in a few words, naming the search ("Not remote from the US", "Ask if they hire in Europe"). */
export function nextStep(x: Pick<JobResult, "bucket" | "toCheck" | "reasons">, cacheOnly = false, where: Where = DEFAULT_WHERE): string {
  const p = phrases(where);
  if (x.bucket === "apply") return "Apply";
  const reasons = x.reasons.map(readReason);
  if (x.bucket === "skip") {
    // The quote behind it is in report.md; cut to fit here it read as noise.
    const r = x.reasons[0] ?? "";
    if (reasons[0]?.code === "dead-link") return "Dead link";
    if (reasons[0]?.code === "closed") return "Closed";
    // Any other Skip was on location (verdict.ts), said in the words of the search.
    if (!p.off) return p.skip;
    return shortReason(r).replace(/ · ".*$/, "");
  }
  const t = (x.toCheck ?? "").toLowerCase();
  if (/couldn't be opened/.test(t)) return cacheOnly ? "Not in cache; run live" : "Open the link, check it";
  if (/doesn't clearly rule you out/.test(t)) return "Read its location, decide";
  // From the reasons; a Maybe's toCheck sentence ends in the same ask (verdict.ts), so it's read too.
  const ask = !p.off && (reasons.some(locationUnsure) || t.includes(p.ask.toLowerCase()));
  const open = reasons.some(openUnsure) || /also check it's still open|not that the job is still open|sources disagree on whether it's still open/.test(t);
  if (ask && open) return `${p.askAbout} + if open`;
  if (ask) return p.ask;
  if (open) return "Check it's still open";
  return "Read the posting";
}

/** The one line that says why a job landed where it did: the quote it rests on, or what to ask. */
export function whyOf(x: Pick<JobResult, "bucket" | "toCheck" | "reasons" | "claims">, where: Where = DEFAULT_WHERE): string {
  if (x.bucket === "maybe" && x.toCheck) return x.toCheck.replace(/\s*\(".*?"\)/g, "").replace(/; the posting's own text doesn't\./, ", not the posting.");
  const checks = checksOf(x, where);
  if (x.bucket === "skip") {
    const no = checks.find((c) => c.status === "no");
    return no?.quote ? `${no.label}: “${no.quote}”` : nextStep(x, false, where);
  }
  const yes = checks.find((c) => c.id === "location");
  return yes?.quote ? `“${yes.quote}”` : "Fits where you want to work and still open, both quoted.";
}

export const firstSentence = (s: string) => s.match(/^.*?[.!?](\s|$)/)?.[0]?.trim() ?? s;
export const clock = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms / 1000) % 60)).padStart(2, "0")}`;

/** "2026-11-27T…" → "Nov 27" */
const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });

/** A board's location text as one plain phrase: "🌏 Worldwide · Chiasson Office," → "Worldwide, Chiasson Office". */
const place = (s?: string) =>
  s
    ?.replace(/[\p{Extended_Pictographic}\p{Regional_Indicator}\uFE0F]/gu, "")
    .replace(/\s*[·•|]\s*/g, ", ")
    .replace(/\s+/g, " ")
    .replace(/^[\s,;]+|[\s,;]+$/g, "") || undefined;

/** "[unverified quote: too_short]" and the like are notes for the trace, not for a person. */
const clean = (s: string) => s.replace(/\s*\[unverified quote:[^\]]*\]/g, "").trim();

/** The pay a check found on the posting when the board listed none. */
const payQuote = (x: JobResult) => x.claims.find((c) => c.check === "pay" && c.status === "meets" && c.grounding === "grounded")?.quote;

const LABELS: Record<Exclude<CheckId, "location">, Record<Check["status"], string>> = {
  live: { yes: "Still open", no: "Closed", unclear: "Open not confirmed" },
  role_fit: { yes: "Fits your roles", no: "Role may not fit", unclear: "Role fit unclear" },
  pay: { yes: "Pay listed", no: "Pay not listed", unclear: "Pay not listed" },
};

/**
 * Each check as the verdict saw it. Apply means remote and open were both quoted; a Skip names the check that
 * failed in its first reason; a Maybe's reasons say which check is unsure. A remote "yes" needs a sentence, not
 * a board's tag, the same rule the verdict uses.
 */
export function checksOf(x: Pick<JobResult, "bucket" | "reasons" | "claims">, where: Where = DEFAULT_WHERE): Check[] {
  const p = phrases(where);
  const of = (id: CheckId) => x.claims.filter((c) => c.check === id);
  const first = (cs: VerifiedClaim[], ...tests: ((c: VerifiedClaim) => boolean)[]) => tests.map((t) => cs.find(t)).find(Boolean) ?? cs[0];
  const reasons = x.reasons.map(readReason);
  const closed = reasons.some((r) => r?.code === "closed" || r?.code === "dead-link");
  // Only these turn a quoted place back to "unclear"; nextStep's locationUnsure reads more of them.
  const locationDoubted = reasons.some((r) => disagree(r, "location") || firstDoubt(r) === "location");
  // Any reason about the live check, even a settled one ("live: the posting's own words overrule a board tag").
  const openDoubted = reasons.some((r) => r?.code === "open-unconfirmed" || (!!r && "check" in r && r.check === "live") || firstDoubt(r) === "live");
  const sentence = (c: VerifiedClaim) => c.status === "meets" && c.kind !== "tag" && !isLabel(c.quote);
  const out: Check[] = [];
  const label = (id: CheckId, status: Check["status"]) => (id === "location" ? { yes: p.yes, no: p.no, unclear: p.unclear }[status] : LABELS[id][status]);
  const push = (id: CheckId, status: Check["status"], c?: VerifiedClaim, text = label(id, status)) =>
    out.push({ id, status, label: text, note: clean(c?.note ?? ""), quote: c?.quote ? plainQuote(c.quote) : undefined });

  // The location check, in the words of the search ("Open to India", "Hybrid in the US"). A Skip that
  // isn't "closed" was skipped on location (verdict.ts). With nothing ticked, any place is a yes.
  const remote = of("location");
  const locationSkip = x.bucket === "skip" && !closed && x.reasons.length > 0;
  if (p.off) push("location", "yes", first(remote, (c) => c.status === "meets"));
  else if (locationSkip) push("location", "no", first(remote, (c) => c.status === "conflicts" && c.kind !== "tag", (c) => c.status === "conflicts"));
  else if (x.bucket === "apply" || (remote.some(sentence) && !remote.some((c) => c.status === "conflicts") && !locationDoubted))
    push("location", "yes", first(remote, sentence, (c) => c.status === "meets"));
  else push("location", "unclear", first(remote, (c) => c.status === "unknown" && c.kind !== "tag", (c) => c.status === "meets", (c) => c.status === "unknown"));

  const live = of("live");
  if (x.bucket === "skip" && closed) push("live", "no", first(live, (c) => c.status === "conflicts"));
  else if (x.bucket === "apply" || (live.some((c) => c.status === "meets") && !openDoubted)) push("live", "yes", first(live, (c) => c.status === "meets"));
  else push("live", "unclear", first(live, (c) => c.status === "unknown", (c) => c.status === "meets"));

  const fit = of("role_fit");
  if (fit.some((c) => c.status === "conflicts") || reasons.some((r) => r?.code === "role-mismatch")) push("role_fit", "no", first(fit, (c) => c.status === "conflicts"));
  else if (fit.some((c) => c.status === "meets")) push("role_fit", "yes", first(fit, (c) => c.status === "meets"));
  else push("role_fit", "unclear", fit[0]);

  const pay = of("pay").filter((c) => c.status === "meets" && c.grounding === "grounded");
  if (pay.length) push("pay", "yes", pay[0], shortPay(pay[0]!.quote ?? "") || LABELS.pay.yes);
  else push("pay", "unclear", of("pay")[0]);
  return out;
}

/** "Salary range: $85,000–$100,000 per year" → "$85,000–$100,000". Long or odd quotes keep the plain label. */
function shortPay(q: string): string {
  const t = q.replace(/^[^$€£₹\d]*/, "").replace(/\s*(per year|a year|\/year|annually)\b.*$/i, "").replace(/\s*[-–—]\s*/g, "–").trim();
  return t.length && t.length <= 32 && /\d/.test(t) ? t : "";
}
