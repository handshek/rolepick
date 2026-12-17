// Why a job got its verdict. Every reason the app can give is named here once, next to the words a person reads.
//
// The verdict (verdict.ts) and the second look (judge.ts) build these. A finished job keeps them as text
// (`JobResult.reasons`), because that's what run.json, seen.json and trace.jsonl have always saved. Code that
// reads a saved job turns the text back into a Reason with readReason(), then switches on `code`.

/** A check the second look can doubt, or two sources can disagree on. */
export type DoubtedCheck = "location" | "live";

/** One quote the second look (quotecheck.ts) didn't accept, and the model's words on why. */
export type Doubt = { check: DoubtedCheck; why: string };

/** A `quote` is the claim's quote as the model gave it; a claim can come without one. */
export type Reason =
  /** Apply. `place` names the search ("open to India"); none when nothing is ticked under Workplace or Country. */
  | { code: "apply"; place?: string }
  /** Maybe: place and still open are quoted, but the role looks wrong. */
  | { code: "role-mismatch"; place?: string }
  /** Skip: a quote rules out the search. `rule` is what it rules out ("not remote from India"). */
  | { code: "location-rules-out"; rule: string; quote?: string }
  /** Skip: a quote says the job is closed. */
  | { code: "closed"; quote?: string }
  /** Skip: the link to apply returns 404 or 410 (run.ts). */
  | { code: "dead-link"; status: number }
  /** Maybe: only a board's tag names a place that fits ("open to India"), not the posting. */
  | { code: "only-board-tag"; place: string }
  /** Maybe: nothing says where the job can be done. `place` is the search ("remote from India"). */
  | { code: "location-unconfirmed"; place: string }
  /** Maybe: nothing says the job is still taking applications. */
  | { code: "open-unconfirmed" }
  /** Set aside: only another site's label says no, so it can't make a Skip. */
  | { code: "other-site-label"; quote?: string }
  /** Maybe: two sources of the same weight disagree on this check. */
  | { code: "sources-disagree"; check: DoubtedCheck }
  /** Settled: the posting's own sentence beat a board's tag. `quote` is the tag that lost. */
  | { code: "posting-overrules-tag"; check: DoubtedCheck; quote?: string }
  /** Settled: the company's own page beat another site's tag. `quote` is the tag that lost. */
  | { code: "company-overrules-tag"; check: DoubtedCheck; quote?: string }
  /** Maybe: it was an Apply, but a quote behind it didn't hold up on a second look. */
  | { code: "apply-quote-failed"; doubts: Doubt[] }
  /** Maybe: it was a Skip, but no quote behind it held up on a second look. */
  | { code: "skip-quote-failed"; doubts: Doubt[] };

export type ReasonCode = Reason["code"];

/** The reasons the second look can give. Only these can move a job (to Maybe), see toResult in verdict.ts. */
export type SecondLook = Extract<Reason, { code: "apply-quote-failed" | "skip-quote-failed" }>;

export const doubtText = (d: Doubt) => `${d.check}: quote doesn't support it (${d.why})`;
const doubtsText = (ds: Doubt[]) => ds.map(doubtText).join("; ");

/** The words a person reads for a reason: in report.md, the terminal, and saved in run.json. */
export function reasonText(r: Reason): string {
  switch (r.code) {
    case "apply":
      return r.place ? `${r.place} and still open, both quoted` : "still open, quoted";
    case "role-mismatch":
      return `${r.place ? `${r.place} and still open` : "still open"}, but the role looks like a mismatch`;
    case "location-rules-out":
      return `${r.rule}: "${r.quote}"`;
    case "closed":
      return `closed: "${r.quote}"`;
    case "dead-link":
      return `closed: the posting's link is dead (HTTP ${r.status})`;
    case "only-board-tag":
      return `only a board tag says ${r.place}; the posting doesn't`;
    case "location-unconfirmed":
      return `location not confirmed: ${r.place}`;
    case "open-unconfirmed":
      return "still-open not confirmed";
    case "other-site-label":
      return `only another site's label says no ("${r.quote}"); the company's own pages don't`;
    case "sources-disagree":
      return `${r.check}: sources disagree`;
    case "posting-overrules-tag":
      return `${r.check}: the posting's own words overrule a board tag ("${r.quote}")`;
    case "company-overrules-tag":
      return `${r.check}: the company's own page overrules the board's tag ("${r.quote}")`;
    case "apply-quote-failed":
      return `${doubtsText(r.doubts)} (was apply before this check)`;
    case "skip-quote-failed":
      return `the quote behind Skip doesn't hold up: ${doubtsText(r.doubts)} (was skip before this check)`;
  }
}

/**
 * A saved reason's text read back into a Reason, the reverse of reasonText. Undefined for text it doesn't know,
 * like the wording of runs saved by older versions ("remote_abroad: sources disagree"); those count for nothing.
 * (`[\s\S]` is any character, newlines included: a quote can run over two lines.)
 */
export function readReason(text: string): Reason | undefined {
  let m: RegExpMatchArray | null;
  if ((m = text.match(/^closed: the posting's link is dead \(HTTP (\d+)\)$/))) return { code: "dead-link", status: Number(m[1]) };
  if ((m = text.match(/^closed: "([\s\S]*)"$/))) return { code: "closed", quote: m[1]! };
  if (text === "still-open not confirmed") return { code: "open-unconfirmed" };
  if ((m = text.match(/^location not confirmed: ([\s\S]+)$/))) return { code: "location-unconfirmed", place: m[1]! };
  if ((m = text.match(/^only a board tag says ([\s\S]+); the posting doesn't$/))) return { code: "only-board-tag", place: m[1]! };
  if ((m = text.match(/^only another site's label says no \("([\s\S]*)"\); the company's own pages don't$/))) return { code: "other-site-label", quote: m[1]! };
  if ((m = text.match(/^(location|live): sources disagree$/))) return { code: "sources-disagree", check: m[1] as DoubtedCheck };
  if ((m = text.match(/^(location|live): the posting's own words overrule a board tag \("([\s\S]*)"\)$/))) return { code: "posting-overrules-tag", check: m[1] as DoubtedCheck, quote: m[2]! };
  if ((m = text.match(/^(location|live): the company's own page overrules the board's tag \("([\s\S]*)"\)$/))) return { code: "company-overrules-tag", check: m[1] as DoubtedCheck, quote: m[2]! };
  // Runs saved before the "(was … before this check)" ending was added read the same.
  if ((m = text.match(/^((?:location|live): quote doesn't support it [\s\S]*?)(?: \(was apply before this check\))?$/))) {
    const doubts = readDoubts(m[1]!);
    return doubts && { code: "apply-quote-failed", doubts };
  }
  if ((m = text.match(/^the quote behind Skip doesn't hold up: ([\s\S]*?)(?: ?\(was skip before this check\))?$/))) {
    const doubts = readDoubts(m[1]!);
    return doubts && { code: "skip-quote-failed", doubts };
  }
  if ((m = text.match(/^(?:([\s\S]+) and still open, both quoted|still open, quoted)$/))) return { code: "apply", place: m[1] };
  // Runs saved before "still open" was the wording said "live" ("remote and live, but the role…").
  if ((m = text.match(/^(?:([\s\S]+) and (?:still open|live)|still open), but the role looks like a mismatch$/))) return { code: "role-mismatch", place: m[1] };
  if ((m = text.match(/^([a-z][^:"]+): "([\s\S]*)"$/))) return { code: "location-rules-out", rule: m[1]!, quote: m[2]! };
  return undefined;
}

/**
 * "location: quote doesn't support it (…); live: quote doesn't support it (…)" back into doubts. The model's words
 * can hold "; " too, so a piece that isn't a whole doubt yet joins the next one.
 */
function readDoubts(text: string): Doubt[] | undefined {
  if (!text) return [];
  const doubts: Doubt[] = [];
  let piece = "";
  for (const part of text.split(/; (?=(?:location|live): quote doesn't support it \()/)) {
    piece = piece ? `${piece}; ${part}` : part;
    const m = piece.match(/^(location|live): quote doesn't support it \(([\s\S]*)\)$/);
    if (!m) continue;
    doubts.push({ check: m[1] as DoubtedCheck, why: m[2]! });
    piece = "";
  }
  return piece ? undefined : doubts;
}
