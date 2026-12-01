// What a person searches for: roles, levels, and where they want to work (Workplace × Region).
// Pure data and words, no server code, so the web page can import it too.
//
// How Workplace and Region combine ("region by workplace"):
//   Remote + R          a remote job open to people living in R. A job open worldwide counts for any R.
//   Hybrid/On-site + R  the office is in R.
//   "anywhere"          a remote job open worldwide. It doesn't pair with hybrid or on-site.
//   A job fits if it matches ANY ticked (workplace, region) pair.
//   No workplace ticked = any arrangement. No region ticked = no place condition: the arrangement alone has to hold.
//   Nothing ticked in either = no location check at all.

import { cleanLevels, type LevelId } from "./levels.ts";

export type Workplace = "remote" | "hybrid" | "onsite";
export type Region = "us" | "europe" | "latam" | "india" | "anywhere";

export const WORKPLACES: { id: Workplace; label: string }[] = [
  { id: "remote", label: "Remote" },
  { id: "hybrid", label: "Hybrid" },
  { id: "onsite", label: "On-site" },
];

export const REGIONS: { id: Region; label: string }[] = [
  { id: "us", label: "United States" },
  { id: "europe", label: "Europe" },
  { id: "latam", label: "Latin America" },
  { id: "india", label: "India" },
  { id: "anywhere", label: "Anywhere (remote)" },
];

export type Search = { roles: string[]; levels: LevelId[]; workplaces: Workplace[]; regions: Region[] };
/** The place half of a search. */
export type Where = Pick<Search, "workplaces" | "regions">;

export const isWorkplace = (x: unknown): x is Workplace => WORKPLACES.some((w) => w.id === x);
export const isRegion = (x: unknown): x is Region => REGIONS.some((r) => r.id === x);

/** The terminal's place when nothing else is given: remote from India, as before. */
export const DEFAULT_WHERE: Where = { workplaces: ["remote"], regions: ["india"] };

/**
 * The search the terminal runs: the profile's roles, remote from India. `levels: []` here means the
 * terminal leaves the profile's own levels alone (it has no Level choice).
 */
export function defaultSearch(p: { roles: string[] }): Search {
  return { roles: [...p.roles], levels: [], ...structuredClone(DEFAULT_WHERE) };
}

/** Known values only, each once, in the listed order. */
export function cleanWhere(w: { workplaces?: unknown; regions?: unknown }): Where {
  const list = (v: unknown) => (Array.isArray(v) ? v : []);
  return {
    workplaces: WORKPLACES.map((x) => x.id).filter((id) => list(w.workplaces).includes(id)),
    regions: REGIONS.map((x) => x.id).filter((id) => list(w.regions).includes(id)),
  };
}

/** Roles as typed: trimmed, no empties, no repeats (any case), each at most 60 characters, at most `max`. */
export function cleanRoles(v: unknown, max = 10): string[] {
  const seen = new Set<string>();
  return (Array.isArray(v) ? v : [])
    .map((x) => (typeof x === "string" ? x.replace(/\s+/g, " ").trim().slice(0, 60).trim() : ""))
    .filter((x) => x && !seen.has(x.toLowerCase()) && !!seen.add(x.toLowerCase()))
    .slice(0, max);
}

/** A search from anywhere (a request, a saved file): unknown values dropped, nothing missing. */
export function cleanSearch(v: unknown): Search {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  return { roles: cleanRoles(o.roles), levels: cleanLevels(o.levels), ...cleanWhere(o) };
}

/** The empty search a first visit starts from. */
export const emptySearch = (): Search => ({ roles: [], levels: [], workplaces: [], regions: [] });

type Office = "hybrid" | "onsite";
type Place = Exclude<Region, "anywhere">;

/**
 * The ticked pairs, folded into what each arrangement needs.
 * remote: "any" (any remote job), ["anywhere"] (worldwide only), or the regions it must be open to.
 * office: the office arrangements wanted, and "any" place or the regions the office must be in.
 */
export type Rule = { off: true } | { off: false; remote?: "any" | ["anywhere"] | Place[]; office?: { workplaces: Office[]; regions: "any" | Place[] } };

export function ruleOf(w: Where = DEFAULT_WHERE): Rule {
  const { workplaces, regions } = cleanWhere(w);
  if (!workplaces.length && !regions.length) return { off: true };
  const all = workplaces.length ? workplaces : WORKPLACES.map((x) => x.id);
  const offices = all.filter((x): x is Office => x !== "remote");
  const places = regions.filter((r): r is Place => r !== "anywhere");
  const wantsRemote = all.includes("remote");
  if (!regions.length) return { off: false, ...(wantsRemote ? { remote: "any" as const } : {}), ...(offices.length ? { office: { workplaces: offices, regions: "any" as const } } : {}) };
  const remote = wantsRemote ? (places.length ? places : (["anywhere"] as ["anywhere"])) : undefined;
  const office = offices.length && places.length ? { workplaces: offices, regions: places } : undefined;
  // Hybrid/on-site with only "anywhere": no pair is left, so the arrangement alone has to hold.
  if (!remote && !office) return { off: false, office: { workplaces: offices, regions: "any" } };
  return { off: false, ...(remote ? { remote } : {}), ...(office ? { office } : {}) };
}

const NAME: Record<Place, string> = { us: "the US", europe: "Europe", latam: "Latin America", india: "India" };
const SHORT: Record<Place, string> = { us: "US", europe: "Europe", latam: "Latin America", india: "India" };
const OFFICE: Record<Office, string> = { hybrid: "hybrid", onsite: "on-site" };

/** "a", "a or b", "a, b or c" */
export const orList = (xs: string[]) => (xs.length <= 2 ? xs.join(" or ") : `${xs.slice(0, -1).join(", ")} or ${xs.at(-1)}`);
const article = (s: string) => (/^[aeiou]/i.test(s) ? "an" : "a");
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** "Open to India" → "open to India"; "US not confirmed" stays (an acronym). */
export const lc = (s: string) => (/^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);

/** The words every message about the location check uses, for one search. */
export type Phrases = {
  /** No location condition: the check is off. */
  off: boolean;
  /** What fits, as a phrase: "remote from India", "hybrid in the US", "remote worldwide". */
  fit: string;
  /** The check's label when it holds, fails, or isn't settled: "Open to India" / "Not open to India" / "India not confirmed". */
  yes: string;
  no: string;
  unclear: string;
  /** A Skip's next step: "Not remote from India", "Office not in India". */
  skip: string;
  /** A Maybe's next step: "Ask if they hire in India". */
  ask: string;
  /** Shorter, for "… + if open": "Ask about India". */
  askAbout: string;
  /** After "that" or "whether": "you can work from India", "the office is in the US". */
  claim: string;
  /** What the person wants, for the model: "a remote job that someone living in India may take (…)". */
  wants: string[];
  /** For the model: what rules the job out. */
  rulesOut: string;
};

export function phrases(w: Where = DEFAULT_WHERE): Phrases {
  const r = ruleOf(w);
  if (r.off)
    return { off: true, fit: "any place", yes: "Any place", no: "Any place", unclear: "Any place", skip: "Skipped", ask: "Read the posting", askAbout: "Read the posting", claim: "it fits", wants: ["any job, wherever it is and however it's worked"], rulesOut: "nothing: every place and arrangement fits" };
  const ows = r.office?.workplaces ?? [];
  const ow = orList(ows.map((x) => OFFICE[x]));
  const officeAny = r.office?.regions === "any";
  const officePlaces = r.office && r.office.regions !== "any" ? r.office.regions : [];
  const remotePlaces = Array.isArray(r.remote) && r.remote[0] !== "anywhere" ? (r.remote as Place[]) : [];
  const worldwide = Array.isArray(r.remote) && r.remote[0] === "anywhere";
  const names = (ps: Place[]) => orList(ps.map((p) => NAME[p]));
  const shorts = (ps: Place[]) => orList(ps.map((p) => SHORT[p]));

  // What the model is told the person wants, one line per pair group.
  const wants = [
    ...(r.remote === "any" ? ["a remote job (open to any country)"] : []),
    ...(worldwide ? ["a remote job open to people anywhere in the world"] : []),
    ...(remotePlaces.length ? [`a remote job that someone living in ${names(remotePlaces)} may take (a job open to the whole world counts)`] : []),
    ...(r.office ? [officeAny ? `${article(ow)} ${ow} job (the office can be anywhere)` : `${article(ow)} ${ow} job with the office in ${names(officePlaces)}`] : []),
  ];
  const notWanted = [...(r.remote ? [] : ["fully remote"]), ...(["hybrid", "onsite"] as Office[]).filter((x) => !ows.includes(x)).map((x) => `${OFFICE[x]} only`)];
  const rulesOut = [
    ...(notWanted.length ? [orList(notWanted)] : []),
    ...(remotePlaces.length || worldwide ? [`remote limited to ${worldwide ? "certain countries or regions" : "other countries or regions"}`, `requiring work authorization or a local address ${worldwide ? "in a certain country" : `outside ${names(remotePlaces)}`}`] : []),
    ...(officePlaces.length ? [`an office outside ${names(officePlaces)}`] : []),
  ].join("; ");

  // Remote only.
  if (r.remote && !r.office) {
    if (r.remote === "any") return { off: false, fit: "remote", yes: "Remote", no: "Not remote", unclear: "Remote not confirmed", skip: "Not remote", ask: "Ask if it's remote", askAbout: "Ask if remote", claim: "it's remote", wants, rulesOut };
    if (worldwide) return { off: false, fit: "remote worldwide", yes: "Open worldwide", no: "Not open worldwide", unclear: "Worldwide not confirmed", skip: "Not remote worldwide", ask: "Ask if they hire worldwide", askAbout: "Ask if worldwide", claim: "it's open worldwide", wants, rulesOut };
    return { off: false, fit: `remote from ${names(remotePlaces)}`, yes: `Open to ${names(remotePlaces)}`, no: `Not open to ${names(remotePlaces)}`, unclear: `${shorts(remotePlaces)} not confirmed`, skip: `Not remote from ${names(remotePlaces)}`, ask: `Ask if they hire in ${names(remotePlaces)}`, askAbout: `Ask about ${names(remotePlaces)}`, claim: `you can work from ${names(remotePlaces)}`, wants, rulesOut };
  }
  // Office only.
  if (r.office && !r.remote) {
    const both = ows.length === 2;
    if (officeAny) return { off: false, fit: ow, yes: cap(ow), no: `Not ${ow}`, unclear: `${cap(ow)} not confirmed`, skip: `Not ${ow}`, ask: `Ask if it's ${ow}`, askAbout: `Ask if ${ow}`, claim: `it's ${ow}`, wants, rulesOut };
    const fit = `${ow} in ${names(officePlaces)}`;
    const no = both ? `Office not in ${names(officePlaces)}` : `Not ${fit}`;
    return { off: false, fit, yes: cap(fit), no, unclear: "Office not confirmed", skip: no, ask: `Ask if the office is in ${names(officePlaces)}`, askAbout: "Ask about the office", claim: both ? `the office is in ${names(officePlaces)}` : `it's ${fit}`, wants, rulesOut };
  }
  // Both remote and office work fit. With no region, the arrangement is what counts.
  if (officeAny) {
    const fit = `remote or ${ow}`;
    return { off: false, fit, yes: cap(fit), no: `Not ${fit}`, unclear: "Arrangement not confirmed", skip: `Not ${fit}`, ask: `Ask if it's ${fit}`, askAbout: "Ask how it's worked", claim: `it's ${fit}`, wants, rulesOut };
  }
  // Otherwise both share the ticked places (ruleOf): every arrangement there reads as "open to India",
  // some of them as "remote or hybrid in India".
  const places = officePlaces;
  const fit = ows.length === 2 ? `open to ${names(places)}` : `${orList(["remote", ...ows.map((x) => OFFICE[x])])} in ${names(places)}`;
  return {
    off: false,
    fit,
    yes: `Open to ${names(places)}`,
    no: `Not ${fit}`,
    unclear: `${shorts(places)} not confirmed`,
    skip: `Not ${fit}`,
    ask: `Ask if they hire in ${names(places)}`,
    askAbout: `Ask about ${names(places)}`,
    claim: `you can work from ${names(places)}`,
    wants,
    rulesOut,
  };
}
