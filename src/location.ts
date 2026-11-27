// What location text says about "remote from abroad". One keyword list, shared by the shortlist
// (ordering what to check first) and the verdict (whether a board tag counts as evidence).

/** Words that make location text mean "open to someone in India". Word-bounded, so "Indiana" and "Global HQ" don't count. */
const ABROAD = /\b(anywhere|everywhere|worldwide|world-?wide|internationally|india|asia|asia-pacific|apac|all countries|location[- ]independent|no location)\b|\bany (country|location|time ?zone)\b|\bglobal(ly)?\b(?!\s*(hq|headquarters))/i;
/** Text that narrows it to somewhere else: "anywhere in the U.S.", "Canada only", "US citizens only". These win over ABROAD. */
const REGION = "(u\\.s\\.?a?\\.?|usa|united states|america|americas|north america|canada|uk|united kingdom|eu|europe|emea|latam|latin america)";
const NARROWED = new RegExp(
  `\\b(any|every)where\\s+(in|within|across)\\s+(?!(the\\s+)?(world|india|asia|apac)\\b)|\\b${REGION}\\s*(-\\s*)?(only|based)\\b|\\b(citizens?|residents?|nationals?)\\s+only\\b`,
  "i",
);
/** "US" in capitals only, so the word "us" ("join us based anywhere") doesn't narrow anything. */
const NARROWED_US = /\bUS\b\s*(-\s*)?(only|based)\b|\((US|USA|U\.S\.?)\b/;
const REMOTE = /\b(remote|distributed|work from home|wfh)\b/i;

export const saysAbroad = (text = "") => ABROAD.test(text) && !NARROWED.test(text) && !NARROWED_US.test(text);

/**
 * How promising a board's location text is, for ordering the shortlist:
 * 3 remote + worldwide/APAC/India · 2 remote, region unclear · 1 not shown · 0 a place with no "remote".
 */
export function locationScore(location?: string): number {
  const t = location ?? "";
  if (!t.trim()) return 1;
  if (saysAbroad(t)) return 3;
  if (REMOTE.test(t)) return 2;
  return 0;
}

/** Job-application systems: a page on one of these is the company's own posting. */
const ATS = /(^|\.)(ashbyhq\.com|greenhouse\.io|lever\.co|workable\.com|smartrecruiters\.com|myworkdayjobs\.com|workday\.com|bamboohr\.com|recruitee\.com|teamtailor\.com|breezy\.hr|jobvite\.com|icims\.com|rippling-ats\.com|ats\.rippling\.com|personio\.(de|com)|pinpointhq\.com|dover\.com)$/i;

const hostOf = (url?: string) => {
  try {
    return new URL(url ?? "").hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
};
/** Is this URL on a job-application system (Ashby, Greenhouse, Lever…)? */
export const isAtsUrl = (url?: string) => ATS.test(hostOf(url));

/**
 * Is this URL the company's own posting (its ATS or its own site)? Used to let the company's
 * page beat a board's badge. Unknown sites (aggregators, other boards) are not.
 */
export function isCompanySource(url: string | undefined, company: string): boolean {
  const host = hostOf(url);
  if (!host) return false;
  if (ATS.test(host)) return true;
  const slug = company.toLowerCase().replace(/\b(inc|llc|ltd|gmbh|corp|co|labs?|ai|hq)\b/g, "").replace(/[^a-z0-9]/g, "");
  return slug.length >= 3 && host.replace(/[^a-z0-9]/g, "").includes(slug);
}
