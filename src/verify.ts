// Quote checking. This is the line between "the model said so" and "the page says so".
//
// The model writes claims like { check: "remote_abroad", status: "conflicts", quote: "US citizens only", url }.
// verifyClaims() looks for that quote, verbatim, in the pages the agent actually read. If it's not
// there, the claim's status is downgraded to "unknown": the app never trusts a quote it can't find.
//
// What this proves: the text exists. What it does NOT prove: that the text means what the model
// says it means. That's what the second check in quotecheck.ts is for.

import type { Claim, Grounding, VerifiedClaim, Page, SearchHit } from "./types.ts";

/** Lowercase, straighten curly quotes and dashes, drop markdown punctuation, collapse spaces (none before . , ; : ! ?). */
export const norm = (s: string) =>
  s
    .normalize("NFC")
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/[*_`#>\[\]()\\|]/g, " ")
    .replace(/\s+/g, " ")
    // "**Bangalore, Mumbai or Delhi**." must still match "...or Delhi." (live: OpenAI's posting)
    .replace(/ ([.,;:!?])/g, "$1")
    .trim();

/**
 * Same page <=> same key. Keeps the query string (?gh_jid=1 and ?gh_jid=2 are different postings)
 * but drops the fragment, tracking params, scheme, "www." and trailing slashes.
 */
const TRACKING = /^(utm_[a-z]+|gclid|fbclid|ref|source|trk)=/i;
/** LinkedIn's search-result params. Elsewhere ?position= can be the posting id, so these are LinkedIn-only. */
const LINKEDIN_TRACKING = /^(trackingId|refId|position|pageNum)=/i;

/** Indeed's result links (/rc/clk?jk=…&bb=<300 chars>) and posting links: the posting is ?jk= alone. */
const INDEED = /^(https?:\/\/([a-z]+\.)?indeed\.com)\/(rc\/clk|viewjob|pagead\/clk)$/i;

function split(u: string): [string, string[]] {
  const [base = "", query = ""] = u.trim().replace(/#.*$/, "").split("?");
  const indeed = base.match(INDEED);
  const jk = indeed && query.split("&").find((p) => /^jk=/i.test(p));
  if (indeed && jk) return [`${indeed[1]}/viewjob`, [jk]];
  const linkedin = /^https?:\/\/([^/]+\.)?linkedin\.com\//i.test(base);
  return [base, query.split("&").filter((p) => p && !TRACKING.test(p) && !(linkedin && LINKEDIN_TRACKING.test(p)))];
}

/** The link to show a person: same page, minus tracking params and the #fragment. */
export function cleanUrl(u: string): string {
  const [base, params] = split(u);
  return params.length ? `${base}?${params.join("&")}` : base;
}

export function urlKey(u: string): string {
  const [base, unsorted] = split(u);
  const params = unsorted.sort();
  const s = base.replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/+$/, "").toLowerCase();
  return params.length ? `${s}?${params.join("&")}` : s;
}

const alnum = /[\p{L}\p{N}]/u;

/** Word-boundary match, so "us" can't match inside "status". */
function contains(hay: string, q: string): boolean {
  const esc = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pre = alnum.test(q[0] ?? "") ? "(^|[^\\p{L}\\p{N}])" : "";
  const post = alnum.test(q[q.length - 1] ?? "") ? "($|[^\\p{L}\\p{N}])" : "";
  return new RegExp(`${pre}${esc}${post}`, "u").test(hay);
}

/**
 * A quote must have at least 3 real words and 12 characters, or it can't prove much.
 * Pay is an exception: "$85,000–$100,000" is one "word" but very specific, so a number is enough.
 * So is an apply button for "live": "Apply Now" is often the only sign a posting is open.
 */
const APPLY_BUTTON = /^(easy )?apply (now|here|today)$/;
/** "Apply Now" and the like: proof only when it's on the posting itself (see verdict.ts). */
export const isApplyButton = (quote = "") => APPLY_BUTTON.test(norm(quote));
export function substantive(quote: string, check?: Claim["check"]): boolean {
  const q = norm(quote);
  if (check === "pay") return q.length >= 4 && /\d/.test(q);
  if (check === "live" && APPLY_BUTTON.test(q)) return true;
  return q.length >= 12 && q.split(" ").filter((w) => alnum.test(w)).length >= 3;
}

export function ground(quote: string | undefined, pages: Page[], snippets: SearchHit[], check?: Claim["check"]): { grounding: Grounding; url?: string } {
  if (!quote?.trim()) return { grounding: "no_quote" };
  if (!substantive(quote, check)) return { grounding: "too_short" };
  const q = norm(quote);
  for (const p of pages) if (contains(norm(p.markdown), q)) return { grounding: "grounded", url: p.url };
  for (const s of snippets) if (contains(norm(`${s.title} ${s.description}`), q)) return { grounding: "snippet_only", url: s.url };
  return { grounding: "ungrounded" };
}

/** Normalized page text around a grounded quote (for the second check on Skip), or undefined. */
export function contextAround(quote: string | undefined, pages: Page[], chars = 220): string | undefined {
  if (!quote) return undefined;
  const q = norm(quote);
  for (const p of pages) {
    const t = norm(p.markdown);
    const i = t.indexOf(q);
    if (i >= 0) return t.slice(Math.max(0, i - chars), i + q.length + chars);
  }
  return undefined;
}

/**
 * Check every claim. The quote may be on any page the agent read (models often cite the wrong URL),
 * and the claim then points at the page where it really was found.
 */
export function verifyClaims(claims: Claim[], pages: Page[], snippets: SearchHit[]): VerifiedClaim[] {
  return claims.map((c) => {
    const { grounding, url } = ground(c.quote, pages, snippets, c.check);
    const trusted = grounding === "grounded";
    return {
      ...c,
      url: url ?? c.url,
      grounding,
      modelStatus: c.status,
      status: c.status !== "unknown" && !trusted ? "unknown" : c.status,
      note: c.status !== "unknown" && !trusted ? `${c.note} [unverified quote: ${grounding}]` : c.note,
    };
  });
}
