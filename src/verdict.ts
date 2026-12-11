// Step 4: the verdict. Plain code, not the model: the model only supplies claims, and only
// claims with a quote found on a real page count (see verify.ts).
//
//   skip  = a verified conflict on location or live
//   apply = location AND live both verified "meets" (location by an explicit sentence, not just a tag),
//           and role_fit isn't a verified conflict
//   maybe = everything else: unknowns, tag-only evidence, or explicit sources that disagree
//
// "location" means the person's search (search.ts): remote from India, hybrid in the US, and so on.
// With nothing ticked there is no location condition, and only live decides.
//
// Disagreements: an explicit sentence beats a generic tag. Boards like We Work Remotely put
// "Anywhere in the World" on every listing, so the tag can't outvote "must live in the US".
// Two explicit sentences that disagree are a real conflict -> maybe.
// Two tags that disagree: the company's own page (its ATS chip, e.g. "Location Type: Hybrid")
// beats the board's badge. Only when both come from the same kind of source is it a real "maybe".
//
// A bare "Remote" badge says nothing about who may take the job, so a location tag only counts as
// "meets" when it names a place the search accepts ("Anywhere in the World" or "Remote - APAC" for
// remote from India, "San Francisco, CA" for on-site in the US).
//
// Inside each bucket: strong role fit first, then higher pay.

import { BOARD_LISTING, type Bucket, type Candidate, type Job, type JobResult, type VerifiedClaim } from "./types.ts";
import type { AgentOutput } from "./agent.ts";
import { isCompanySource, placeFits } from "./location.ts";
import { isApplyButton, urlKey } from "./verify.ts";
import { DEFAULT_WHERE, lc, phrases, type Where } from "./search.ts";

const get = (cs: VerifiedClaim[], check: VerifiedClaim["check"]) => cs.filter((c) => c.check === check);

/**
 * `basis` = the claims a skip or an apply rests on (the surviving conflicts; for an apply, the place
 * sentences and the open quotes), so the second look checks the quotes that actually decided it and
 * not a tag or a board's button the rules already set aside.
 * `company` = the employer's name, to recognise its own site.
 */
export type Decision = { bucket: Bucket; reasons: string[]; basis: VerifiedClaim[] };

/**
 * The model labels each quote explicit or tag, and it isn't consistent about field labels like
 * Wellfound's "Hires remotely in Everywhere". For a remote "meets" quote (the side that can make
 * Apply) the app decides: four words or fewer, or a "•"/"·"/"|" separator, is a label.
 */
export function isLabel(quote = ""): boolean {
  return /[•·|]/.test(quote) || BOARD_FIELD.test(quote) || quote.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length <= 4;
}

/**
 * A board's own field names. A quote that starts with one is the field, however long: the model ran two of
 * Wellfound's together ("Hires remotely in Everywhere Remote Work Policy Remote only") and called it explicit.
 */
const BOARD_FIELD = /^\s*(hires remotely in|remote work policy)\b/i;

/**
 * `job` says where the quotes came from: `listingUrl` is the board page (its text is the board's
 * badges, whatever the model calls them), `url` the posting itself.
 */
/** A location "meets" quote the verdict ignores: a label that names no place the search accepts ("Hires remotely in", "Remote"). */
export const isEmptyRemoteLabel = (c: Pick<VerifiedClaim, "check" | "status" | "kind" | "quote">, where: Where = DEFAULT_WHERE) =>
  c.check === "location" && c.status === "meets" && (c.kind === "tag" || isLabel(c.quote)) && !placeFits(c.quote, where);

/** Reasons the verdict writes, which the summary and toCheck read back. Kept in one place. */
export const REASON = {
  apply: (w: Where) => `${lc(phrases(w).yes)} and still open, both quoted`,
  tagOnly: (w: Where) => `only a board tag says ${lc(phrases(w).yes)}; the posting doesn't`,
  unconfirmed: (w: Where) => `location not confirmed: ${lc(phrases(w).fit)}`,
  skip: (w: Where, quote?: string) => `${lc(phrases(w).skip)}: "${quote}"`,
};

export function decide(claims: VerifiedClaim[], job: Partial<Pick<Job, "company" | "url" | "listingUrl">> = {}, where: Where = DEFAULT_WHERE): Decision {
  const reasons: string[] = [];
  // Nothing ticked under Workplace or Country: no location condition, so its claims decide nothing.
  if (phrases(where).off) claims = claims.filter((c) => c.check !== "location");
  const company = job.company ?? "";
  const same = (a?: string, b?: string) => !!a && !!b && urlKey(a) === urlKey(b);
  const onBoard = (c: VerifiedClaim) => same(c.url, job.listingUrl) && !same(c.url, job.url);
  // Another site's label ("Founding Team Member | United States" on an aggregator) is a guess, not
  // the company's rule: it can't hide a job. The company's pages, the posting and the board still count.
  const elsewhere = (c: VerifiedClaim) => !!c.url && !isCompanySource(c.url, company) && !same(c.url, job.url) && !same(c.url, job.listingUrl);
  const guesses = get(claims, "location").filter((c) => c.status === "conflicts" && (c.kind === "tag" || isLabel(c.quote)) && elsewhere(c));
  if (guesses.length) reasons.push(`only another site's label says no ("${guesses[0]!.quote}"); the company's own pages don't`);
  // A location "meets" tag that names no place the search accepts ("Remote" for remote from India) proves nothing.
  const remote = get(claims, "location")
    .filter((c) => !guesses.includes(c))
    .map((c) => (c.status === "meets" && c.kind !== "tag" && (isLabel(c.quote) || onBoard(c)) ? { ...c, kind: "tag" as const } : c))
    .filter((c) => !(c.status === "meets" && c.kind === "tag" && !placeFits(c.quote, where)));
  // An apply button proves the job is open only on the posting itself or the company's page;
  // on a board's list page it's some other job's button.
  const live = get(claims, "live").filter((c) => !(c.status === "meets" && isApplyButton(c.quote) && !same(c.url, job.url) && !isCompanySource(c.url, company)));
  const fit = get(claims, "role_fit");
  const has = (cs: VerifiedClaim[], s: VerifiedClaim["status"]) => cs.some((c) => c.status === s);

  // Resolve tag-vs-explicit disagreements first; keep the overruled quote in the reasons.
  const resolve = (name: string, cs: VerifiedClaim[]): VerifiedClaim[] => {
    if (!(has(cs, "conflicts") && has(cs, "meets"))) return cs;
    const explicit = (s: VerifiedClaim["status"]) => cs.some((c) => c.status === s && c.kind !== "tag");
    const [eC, eM] = [explicit("conflicts"), explicit("meets")];
    if (eC && !eM) {
      reasons.push(`${name}: the posting's own words overrule a board tag ("${cs.find((c) => c.status === "meets")?.quote}")`);
      return cs.filter((c) => c.status !== "meets");
    }
    if (eM && !eC) {
      reasons.push(`${name}: the posting's own words overrule a board tag ("${cs.find((c) => c.status === "conflicts")?.quote}")`);
      return cs.filter((c) => c.status !== "conflicts");
    }
    if (!eM && !eC) {
      // Tag vs tag: the company's own page (its ATS or its site) beats any other site's badge.
      const own = (s: VerifiedClaim["status"]) => cs.some((c) => c.status === s && isCompanySource(c.url, company));
      const [cC, cM] = [own("conflicts"), own("meets")];
      if (cC !== cM) {
        const lose = cC ? "meets" : "conflicts";
        reasons.push(`${name}: the company's own page overrules the board's tag ("${cs.find((c) => c.status === lose)?.quote}")`);
        return cs.filter((c) => c.status !== lose);
      }
    }
    reasons.push(`${name}: sources disagree`);
    return [];
  };
  const r2 = resolve("location", remote);
  const l2 = resolve("live", live);
  if (reasons.some((r) => r.endsWith("sources disagree"))) return { bucket: "maybe", reasons, basis: [] };
  return decideResolved(r2, l2, fit, reasons, where);
}

function decideResolved(remote: VerifiedClaim[], live: VerifiedClaim[], fit: VerifiedClaim[], reasons: string[], where: Where): Decision {
  const has = (cs: VerifiedClaim[], s: VerifiedClaim["status"]) => cs.some((c) => c.status === s);
  const conflicts = (cs: VerifiedClaim[]) => cs.filter((c) => c.status === "conflicts");
  const off = phrases(where).off;
  if (has(remote, "conflicts")) return { bucket: "skip", reasons: [REASON.skip(where, conflicts(remote)[0]?.quote), ...reasons], basis: conflicts(remote) };
  if (has(live, "conflicts")) return { bucket: "skip", reasons: [`closed: "${conflicts(live)[0]?.quote}"`, ...reasons], basis: conflicts(live) };

  // A place that fits, said in a sentence on a page (not just a tag). With no location condition, nothing to show.
  const explicitPlace = off || remote.some((c) => c.status === "meets" && c.kind !== "tag");
  if (explicitPlace && has(live, "meets")) {
    if (has(fit, "conflicts")) return { bucket: "maybe", reasons: [`${off ? "still open" : `${lc(phrases(where).yes)} and still open`}, but the role looks like a mismatch`, ...reasons], basis: [] };
    const basis = [...remote.filter((c) => c.status === "meets" && c.kind !== "tag"), ...live.filter((c) => c.status === "meets")];
    return { bucket: "apply", reasons: [off ? "still open, quoted" : REASON.apply(where), ...reasons], basis };
  }
  if (!off && has(remote, "meets") && !explicitPlace) reasons.push(REASON.tagOnly(where));
  else if (!off && !has(remote, "meets")) reasons.push(REASON.unconfirmed(where));
  if (!has(live, "meets")) reasons.push("still-open not confirmed");
  return { bucket: "maybe", reasons, basis: [] };
}

/** The reason an Apply gives, which a later demotion drops. */
const isApplyReason = (r: string) => r.endsWith("and still open, both quoted") || r === "still open, quoted";

/**
 * `override` is the second look's answer (judge.ts). Its type allows only "maybe": a model reading the quotes can move
 * a job toward Maybe, never decide Apply or Skip; those come from decide() above.
 */
export function toResult(c: Candidate, out: AgentOutput, override?: { bucket: "maybe"; reason: string }, where: Where = DEFAULT_WHERE): JobResult {
  const { bucket, reasons } = decide(out.claims, c.job, where);
  const payClaim = out.claims.find((x) => x.check === "pay" && x.status === "meets");
  return {
    job: c.job,
    fit: c.fit,
    bucket: override?.bucket ?? bucket,
    reasons: override ? [`${override.reason} (was ${bucket} before this check)`, ...reasons.filter((r) => !isApplyReason(r))] : reasons,
    claims: out.claims,
    summary: out.summary,
    payUsd: parsePayUsd(payClaim?.quote ?? c.job.pay),
    toCheck: (override?.bucket ?? bucket) === "maybe" ? toCheck(override ? [override.reason] : reasons, out.claims, out.pages.some((p) => p.title !== BOARD_LISTING), where) : undefined,
    stats: out.stats,
  };
}

/** What a person should check next, from the reason the job is a Maybe. Every sentence names the search ("in India", "an office in the US"). */
function toCheck(reasons: string[], claims: VerifiedClaim[], readAPage: boolean, where: Where): string {
  const p = phrases(where);
  const has = (s: string) => reasons.some((r) => r.includes(s));
  const q = (check: string, status: string) => claims.find((c) => c.check === check && c.status === status)?.quote;
  const open = !has("still-open not confirmed");
  if (has("only another site's label says no")) return `Another site says "${claims.find((c) => c.check === "location" && c.status === "conflicts")?.quote}", but the company's own pages don't. ${p.ask}.`;
  if (has("the quote behind Skip doesn't hold up")) return `It looked like a Skip, but this quote doesn't clearly rule you out: "${q("location", "conflicts") ?? q("live", "conflicts")}". Read it and decide.`;
  if (has("location: quote doesn't support it")) return `The quote saying ${p.claim} didn't hold up on a second look ("${q("location", "meets")}"). ${p.ask}.`;
  if (has("live: quote doesn't support it")) return `The quote for still open didn't hold up on a second look ("${q("live", "meets")}"). Open the link to check it's still taking applications.`;
  if (has("location: sources disagree")) return `Two sources disagree on where you can work from ("${q("location", "meets")}" vs "${q("location", "conflicts")}"). Ask which is right.`;
  if (has("live: sources disagree")) return `Two sources disagree on whether it's still open ("${q("live", "meets")}" vs "${q("live", "conflicts")}"). Open the link to check.`;
  if (has("role looks like a mismatch")) return p.off ? "It's quoted as taking applications, but the role may not fit. Read the job description." : `It's quoted that ${p.claim} and that it's taking applications, but the role may not fit. Read the job description.`;
  const also = open ? "" : " Also check it's still open.";
  const badges = claims.filter((c) => c.check === "location" && c.status === "meets");
  if (has("only a board tag says")) return `Only a location tag says ${p.claim} ("${(badges.find((c) => placeFits(c.quote, where)) ?? badges[0])?.quote}"); the posting's own text doesn't. ${p.ask}.${also}`;
  // Nothing opened (a dead link, a failed read, a replay without the page): don't claim the posting is silent.
  if (!readAPage && has("location not confirmed")) return `The posting couldn't be opened, so only the board's listing was seen. Open the link and check that ${p.claim} and that it's still open.`;
  if (has("location not confirmed")) return `The posting never says whether ${p.claim}. ${p.ask}.${also}`;
  if (p.off) return readAPage ? "It's not confirmed the job is still open. Open the link and look for an apply button or a deadline." : "The posting couldn't be opened, so only the board's listing was seen. Open the link and check it's still open.";
  return `It's quoted that ${p.claim}, but not that the job is still open. Open the link and look for an apply button or a deadline.`;
}

/** For a Maybe: how close it is to Apply. A place that fits, quoted, counts most, then still open. */
const closeness = (r: JobResult) => (r.claims.some((c) => c.check === "location" && c.status === "meets") ? 2 : 0) + (r.claims.some((c) => c.check === "live" && c.status === "meets") ? 1 : 0);
const ORDER: Record<Bucket, number> = { apply: 0, maybe: 1, skip: 2 };

export function rank(rs: JobResult[]): JobResult[] {
  const fitScore = (r: JobResult) => (r.fit === "strong" ? 2 : 1) - (r.claims.some((c) => c.check === "role_fit" && c.status === "conflicts") ? 2 : 0);
  return [...rs].sort((a, b) => ORDER[a.bucket] - ORDER[b.bucket] || (a.bucket === "maybe" ? closeness(b) - closeness(a) : 0) || fitScore(b) - fitScore(a) || (b.payUsd ?? -1) - (a.payUsd ?? -1));
}

/** Rough USD per year, from the top of a stated range. Only for sorting, never for rejecting. */
const FX: Record<string, number> = { $: 1, usd: 1, "€": 1.1, eur: 1.1, "£": 1.3, gbp: 1.3, "ca$": 0.72, cad: 0.72, "₹": 0.012, inr: 0.012 };
export function parsePayUsd(text?: string): number | undefined {
  if (!text) return undefined;
  const t = text.toLowerCase().replace(/,/g, "");
  const cur = Object.keys(FX)
    .sort((a, b) => b.length - a.length)
    .find((k) => t.includes(k));
  if (!cur) return undefined;
  const nums = [...t.matchAll(/(\d+(?:\.\d+)?)\s*(k|l|lakh|lpa|m)?\b/g)].map(([, n, u]) => {
    const v = Number(n);
    return u === "k" ? v * 1e3 : u === "m" ? v * 1e6 : u && u.startsWith("l") ? v * 1e5 : v;
  });
  // Pay is a number of 1,000 or more, except hourly pay like "$23-34/hr" or "$80 - $100 an hour".
  // A yearly figure next to "40 hours a week" stays yearly.
  const big = nums.filter((n) => n >= 1000);
  const hourly = !big.length && /hour|\/\s*hr?\b/.test(t);
  const top = Math.max(...(hourly ? nums.filter((n) => n >= 5) : big));
  if (!Number.isFinite(top)) return undefined;
  const perYear = hourly ? top * 2000 : /month|\/\s*mo\b/.test(t) ? top * 12 : top;
  return Math.round(perYear * FX[cur]!);
}
