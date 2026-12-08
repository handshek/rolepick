// What location text says about the person's search (search.ts). One set of word lists, shared by the
// shortlist (ordering what to check first) and the verdict (whether a board tag counts as evidence).
// Only tags and short board text go through these: a sentence is judged by the model and the second look.

import { DEFAULT_WHERE, areaOf, countriesIn, isWholeArea, ruleOf, type Area, type Place, type Where } from "./search.ts";

/** Words that mean "open to the whole world". Word-bounded, so "Global HQ" doesn't count. */
const WORLDWIDE = /\b(anywhere|everywhere|worldwide|world-?wide|internationally|all countries|location[- ]independent|no location)\b|\bany (country|location|time ?zone)\b|\bglobal(ly)?\b(?!\s*(hq|headquarters))/i;

/** Words ending at a letter boundary that also knows accents ("Bogotá", "São Paulo"), any case. */
const words = (...ws: string[]) => new RegExp(`\\b(${ws.join("|")})(?![\\p{L}])`, "iu");

/** Each country's words: its names and main cities. Word-bounded, so "Indiana" isn't India. */
const COUNTRY_WORDS: Record<Exclude<Place, "europe" | "latam">, RegExp[]> = {
  us: [
    words("u\\.s\\.a?\\.?", "usa", "united states", "(?<!(latin|south|central) )america(?!s)", "san francisco", "new york", "nyc", "seattle", "austin", "boston", "los angeles", "chicago", "denver", "bay area", "silicon valley", "california", "texas", "washington,? d\\.?c\\.?"),
    // "US" in capitals only ("join us" isn't the country), and a US state after a comma ("San Jose, CA").
    /\bUS\b|,\s*(A[KLRZ]|C[AOT]|DE|FL|GA|HI|I[ADLN]|K[SY]|LA|M[ADEINOST]|N[CDEHJMVY]|O[HKR]|PA|RI|S[CD]|T[NX]|UT|V[AT]|W[AIVY])\b/,
  ],
  ca: [words("canada", "canadian", "toronto", "vancouver", "montr[eé]al", "ottawa", "calgary")],
  ar: [words("argentina", "buenos aires")],
  br: [words("brazil", "brasil", "s[aã]o paulo", "rio de janeiro")],
  cl: [words("chile")],
  co: [words("colombia", "bogot[aá]", "medell[ií]n")],
  mx: [words("mexico", "m[eé]xico", "guadalajara", "monterrey")],
  fr: [words("france", "paris", "lyon")],
  de: [words("germany", "deutschland", "berlin", "munich", "m[uü]nchen", "hamburg", "frankfurt", "cologne")],
  ie: [words("ireland", "dublin")],
  it: [words("italy", "milan", "rome")],
  nl: [words("netherlands", "holland", "amsterdam", "rotterdam")],
  pl: [words("poland", "warsaw", "krak[oó]w", "wroc[lł]aw")],
  pt: [words("portugal", "lisbon", "porto")],
  ro: [words("romania", "bucharest")],
  es: [words("spain", "madrid", "barcelona")],
  se: [words("sweden", "stockholm")],
  ch: [words("switzerland", "z[uü]rich", "geneva")],
  ua: [words("ukraine", "kyiv", "kiev", "lviv")],
  gb: [words("uk", "u\\.k\\.", "united kingdom", "great britain", "britain", "england", "scotland", "wales", "london", "manchester", "edinburgh")],
  au: [words("australia", "sydney", "melbourne")],
  india: [words("india", "bengaluru", "bangalore", "mumbai", "delhi", "hyderabad", "pune", "chennai", "gurgaon", "gurugram", "noida", "kolkata")],
  id: [words("indonesia", "jakarta")],
  jp: [words("japan", "tokyo")],
  nz: [words("new zealand", "auckland")],
  pk: [words("pakistan", "karachi", "lahore", "islamabad")],
  ph: [words("philippines", "manila")],
  sg: [words("singapore")],
  vn: [words("vietnam", "viet nam", "hanoi", "ho chi minh")],
  eg: [words("egypt", "cairo")],
  il: [words("israel", "tel aviv")],
  ke: [words("kenya", "nairobi")],
  ng: [words("nigeria", "lagos")],
  za: [words("south africa", "cape town", "johannesburg")],
  ae: [words("uae", "u\\.a\\.e\\.", "united arab emirates", "dubai", "abu dhabi")],
};

/** Each area's own words: its names, blocs and time zones, and countries in it that the list doesn't have. */
const AREA_WORDS: Record<Area, RegExp[]> = {
  na: [words("north america", "americas")],
  latam: [words("latam", "latin america", "south america", "central america", "americas", "peru", "uruguay", "costa rica")],
  europe: [words("europe", "european", "eu", "emea", "cet", "cest", "denmark", "norway", "finland", "austria", "belgium", "czechia", "prague")],
  apac: [words("asia", "asia-pacific", "asia pacific", "apac")],
  mea: [words("emea", "mena", "middle east", "africa")],
};

/**
 * Does the text name this place? A country: its names and cities, and with `area`, its area's words too ("Remote,
 * EU" names Germany's area). A whole area: its words and every country in it. A worldwide word doesn't.
 */
export function namesPlace(text: string, p: Place, area = true): boolean {
  const test = (res: RegExp[]) => res.some((re) => re.test(text));
  if (isWholeArea(p)) return test(AREA_WORDS[areaOf(p)]) || countriesIn(areaOf(p)).some((c) => namesPlace(text, c, false));
  return test(COUNTRY_WORDS[p as keyof typeof COUNTRY_WORDS]) || (area && test(AREA_WORDS[areaOf(p)]));
}

/**
 * Text that narrows a worldwide word to one place: "anywhere in the U.S.", "Canada only", "US citizens only".
 * "Anywhere in the world" is not narrowed.
 */
const REGION = "(u\\.s\\.?a?\\.?|usa|united states|america|americas|north america|canada|uk|united kingdom|eu|europe|emea|latam|latin america|india|apac|asia|germany|france|spain|portugal|netherlands|ireland|poland|italy|sweden|switzerland|romania|ukraine|brazil|mexico|argentina|colombia|chile|australia|new zealand|japan|singapore|philippines|pakistan|indonesia|vietnam|israel|uae|egypt|nigeria|kenya|south africa)";
const NARROWED = new RegExp(`\\b(any|every)where\\s+(in|within|across)\\s+(?!(the\\s+)?world\\b)|\\b${REGION}\\s*(-\\s*)?(only|based)\\b|\\b(citizens?|residents?|nationals?)\\s+only\\b`, "i");
/** "US" in capitals only, so the word "us" ("join us based anywhere") doesn't narrow anything. */
const NARROWED_US = /\bUS\b\s*(-\s*)?(only|based)\b|\((US|USA|U\.S\.?)\b/;
const REMOTE = /\b(remote|distributed|work from home|wfh)\b/i;
const OFFICE_WORDS = { hybrid: /\bhybrid\b/i, onsite: /\b(on-?site|in[- ]office|in[- ]person|office[- ]based)\b/i };

/** Open to the whole world, not narrowed to one place. */
export const saysWorldwide = (text = "") => WORLDWIDE.test(text) && !NARROWED.test(text) && !NARROWED_US.test(text);

/**
 * Does this location text show a place the search accepts? Used for board tags and the shortlist
 * order, never to overrule a sentence.
 *   Remote + India: names India (or APAC, Asia, an Indian city), or says worldwide and isn't narrowed.
 *   Remote + Germany: names Germany or a German city, or Europe, the EU or EMEA (its area), or says worldwide.
 *   Remote + "anywhere": worldwide only. Remote with no region: "remote" or a worldwide word.
 *   Hybrid/On-site + US: names the US or a US city or state. With no region: says "hybrid"/"on-site".
 * A search with nothing ticked accepts any text.
 */
export function placeFits(text = "", where: Where = DEFAULT_WHERE): boolean {
  const r = ruleOf(where);
  if (r.off) return true;
  if (r.remote === "any" && (REMOTE.test(text) || saysWorldwide(text))) return true;
  if (Array.isArray(r.remote)) {
    if (saysWorldwide(text)) return true;
    if (r.remote[0] !== "anywhere" && (r.remote as Place[]).some((p) => namesPlace(text, p))) return true;
  }
  if (r.office) {
    const arrangement = r.office.workplaces.some((w) => OFFICE_WORDS[w].test(text));
    if (r.office.regions === "any") return arrangement;
    // An office search: the place must be named, and the text mustn't say it's a remote job instead. An office in "the
    // EU" isn't an office in Germany, so a country's area words don't count here.
    if (r.office.regions.some((p) => namesPlace(text, p, false)) && (arrangement || !REMOTE.test(text))) return true;
  }
  return false;
}

/** Text that says the job is worked the way the search wants, though the place is unclear. */
function arrangementFits(text: string, where: Where): boolean {
  const r = ruleOf(where);
  if (r.off) return true;
  return (!!r.remote && REMOTE.test(text)) || (!!r.office && r.office.workplaces.some((w) => OFFICE_WORDS[w].test(text)));
}

/**
 * How promising a board's location text is, for ordering the shortlist:
 * 3 fits the search · 2 the arrangement fits, place unclear · 1 not shown · 0 neither.
 * With nothing ticked, every job is 1: location orders nothing.
 */
export function locationScore(location?: string, where: Where = DEFAULT_WHERE): number {
  const t = location ?? "";
  if (!t.trim() || ruleOf(where).off) return 1;
  if (placeFits(t, where)) return 3;
  if (arrangementFits(t, where)) return 2;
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
