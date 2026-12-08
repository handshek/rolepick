// What a person searches for: roles, levels, and where they want to work (Workplace × Country).
// Pure data and words, no server code, so the web page can import it too.
//
// A place ("Region" in the code, `regions` in saved searches) is a country, a whole area ("europe", "latam"), or
// "anywhere". The ids are stable: searches saved before countries existed used us, europe, latam, india and anywhere,
// and each still means what it did.
//
// How Workplace and the places combine:
//   Remote + a country  a remote job open to people living there. A job open to the country's whole area ("Remote,
//                       EU" for Germany) or to the whole world counts.
//   Remote + an area    a remote job open to people living in any of its countries.
//   Hybrid/On-site + P  the office is in P.
//   "anywhere"          a remote job open worldwide. It doesn't pair with hybrid or on-site.
//   A job fits if it matches ANY ticked (workplace, place) pair.
//   No workplace ticked = any arrangement. No place ticked = no place condition: the arrangement alone has to hold.
//   Nothing ticked in either = no location check at all.

import { cleanLevels, type LevelId } from "./levels.ts";

export type Workplace = "remote" | "hybrid" | "onsite";

export const WORKPLACES: { id: Workplace; label: string }[] = [
  { id: "remote", label: "Remote" },
  { id: "hybrid", label: "Hybrid" },
  { id: "onsite", label: "On-site" },
];

/** The areas countries are grouped in. Europe and Latin America can be picked whole; the others group the list. */
export const AREAS = [
  { id: "na", label: "North America", adjective: "North American" },
  { id: "latam", label: "Latin America", adjective: "Latin American" },
  { id: "europe", label: "Europe", adjective: "European" },
  { id: "apac", label: "Asia-Pacific", adjective: "Asia-Pacific" },
  { id: "mea", label: "Middle East and Africa", adjective: "Middle Eastern or African", name: "the Middle East and Africa" },
] as const;
export type Area = (typeof AREAS)[number]["id"];

type PlaceInfo = {
  id: string;
  /** In the picker: "United States", "All of Europe". */
  label: string;
  /** In a sentence: "the US", "Germany", "Europe". */
  name?: string;
  /** Before "not confirmed": "US", "UK". */
  short?: string;
  /** A country's area; an area pick names itself. */
  area: Area;
  /** A whole area, not one country. */
  whole?: true;
  /** Other words the picker's search finds it by. */
  aka?: string[];
};

/**
 * Every place a search can name: Anywhere, then each area's countries, a whole area first where it can be picked.
 * India keeps the id "india" and the US "us", from before countries; the rest are ISO codes in lower case.
 */
const PLACES = [
  { id: "us", label: "United States", name: "the US", short: "US", area: "na", aka: ["usa", "america"] },
  { id: "ca", label: "Canada", area: "na" },
  { id: "latam", label: "All of Latin America", name: "Latin America", area: "latam", whole: true, aka: ["latam", "south america"] },
  { id: "ar", label: "Argentina", area: "latam" },
  { id: "br", label: "Brazil", area: "latam", aka: ["brasil"] },
  { id: "cl", label: "Chile", area: "latam" },
  { id: "co", label: "Colombia", area: "latam" },
  { id: "mx", label: "Mexico", area: "latam" },
  { id: "europe", label: "All of Europe", name: "Europe", area: "europe", whole: true, aka: ["eu", "emea"] },
  { id: "fr", label: "France", area: "europe" },
  { id: "de", label: "Germany", area: "europe", aka: ["deutschland"] },
  { id: "ie", label: "Ireland", area: "europe" },
  { id: "it", label: "Italy", area: "europe" },
  { id: "nl", label: "Netherlands", name: "the Netherlands", area: "europe", aka: ["holland"] },
  { id: "pl", label: "Poland", area: "europe" },
  { id: "pt", label: "Portugal", area: "europe" },
  { id: "ro", label: "Romania", area: "europe" },
  { id: "es", label: "Spain", area: "europe" },
  { id: "se", label: "Sweden", area: "europe" },
  { id: "ch", label: "Switzerland", area: "europe" },
  { id: "ua", label: "Ukraine", area: "europe" },
  { id: "gb", label: "United Kingdom", name: "the UK", short: "UK", area: "europe", aka: ["uk", "britain", "england"] },
  { id: "au", label: "Australia", area: "apac" },
  { id: "india", label: "India", area: "apac" },
  { id: "id", label: "Indonesia", area: "apac" },
  { id: "jp", label: "Japan", area: "apac" },
  { id: "nz", label: "New Zealand", area: "apac" },
  { id: "pk", label: "Pakistan", area: "apac" },
  { id: "ph", label: "Philippines", name: "the Philippines", area: "apac" },
  { id: "sg", label: "Singapore", area: "apac" },
  { id: "vn", label: "Vietnam", area: "apac" },
  { id: "eg", label: "Egypt", area: "mea" },
  { id: "il", label: "Israel", area: "mea" },
  { id: "ke", label: "Kenya", area: "mea" },
  { id: "ng", label: "Nigeria", area: "mea" },
  { id: "za", label: "South Africa", area: "mea" },
  { id: "ae", label: "United Arab Emirates", name: "the UAE", short: "UAE", area: "mea", aka: ["uae", "dubai", "emirates"] },
] as const satisfies readonly PlaceInfo[];

export type Region = (typeof PLACES)[number]["id"] | "anywhere";
/** A ticked place other than Anywhere: a country or a whole area. */
export type Place = Exclude<Region, "anywhere">;

const INFO = new Map<string, PlaceInfo>(PLACES.map((p) => [p.id, p]));
const info = (p: Place) => INFO.get(p)!;

/** Every choice, in the picker's order: Anywhere first. */
export const REGIONS: { id: Region; label: string; area?: Area; whole?: boolean; aka?: readonly string[] }[] = [
  { id: "anywhere", label: "Anywhere", aka: ["worldwide", "global", "remote"] },
  ...PLACES.map((p: PlaceInfo) => ({ id: p.id as Place, label: p.label, area: p.area, ...(p.whole ? { whole: true } : {}), ...(p.aka ? { aka: p.aka } : {}) })),
];

/** The area a place belongs to (a whole area is its own). */
export const areaOf = (p: Place): Area => info(p).area;
/** A whole area ("europe", "latam"), not one country. */
export const isWholeArea = (p: Place): boolean => !!info(p).whole;
/** The countries an area holds. */
export const countriesIn = (a: Area): Place[] => PLACES.filter((p: PlaceInfo) => p.area === a && !p.whole).map((p) => p.id as Place);
/** "Europe", "the Middle East and Africa". */
const areaName = (a: Area): string => {
  const x: { label: string; name?: string } = AREAS.find((y) => y.id === a)!;
  return x.name ?? x.label;
};
/** "the US", "Germany", "Europe". */
export const placeName = (p: Place): string => info(p).name ?? info(p).label;

/** The place a person typed: an id ("de", "india", "europe"), a name ("Germany", "All of Europe") or another word for it ("UK", "LATAM"). */
export function findRegion(text: string): Region | undefined {
  const t = text.trim().toLowerCase().replace(/\s+/g, " ");
  if (!t) return undefined;
  return REGIONS.find((r) => r.id === t || r.label.toLowerCase() === t || (r.id !== "anywhere" && placeName(r.id).toLowerCase().replace(/^the /, "") === t.replace(/^the /, "")) || r.aka?.includes(t))?.id;
}

/** "United States", "Anywhere", or "3 countries" ("3 places" when a whole area is among them); `none` with nothing ticked. */
export function regionsLabel(value: Region[], none = "Any country"): string {
  const ids = cleanWhere({ regions: value }).regions;
  if (!ids.length) return none;
  if (ids.length === 1) return REGIONS.find((r) => r.id === ids[0])!.label;
  return `${ids.length} ${ids.every((r) => r !== "anywhere" && !isWholeArea(r)) ? "countries" : "places"}`;
}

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
  // On the page: up to three names, then "Germany, France or 3 more". For the model: every name.
  const shown = (xs: string[]) => (xs.length <= 3 ? orList(xs) : orList([...xs.slice(0, 2), `${xs.length - 2} more`]));
  const names = (ps: Place[]) => shown(ps.map(placeName));
  const shorts = (ps: Place[]) => shown(ps.map((p) => info(p).short ?? placeName(p)));
  const all = (ps: Place[]) => orList(ps.map(placeName));
  // Who may take a remote job. A country: someone living there; a job open to its whole area counts ("Remote, EU" for
  // Germany). A whole area: one of its countries is enough, so a job limited to one European country fits All of
  // Europe. "Any European country" read as "every one" to the model and turned such jobs into Skips.
  const countryPicks = remotePlaces.filter((p) => !isWholeArea(p));
  const areaPicks = remotePlaces.filter(isWholeArea);
  const adjective = (p: Place) => AREAS.find((a) => a.id === areaOf(p))!.adjective;
  const remoteWants = [
    ...(countryPicks.length ? [`a remote job that someone living in ${all(countryPicks)} may take (a job open to all of ${orList([...new Set(countryPicks.map(areaOf))].map(areaName))}, or to the whole world, counts)`] : []),
    ...(areaPicks.length ? [`a remote job that people living in at least one ${orList(areaPicks.map(adjective))} country may take (a job limited to a single ${orList(areaPicks.map(adjective))} country counts, and so does one open to all of ${orList(areaPicks.map(placeName))} or to the whole world)`] : []),
  ];
  // What rules a remote job out: it reaches none of the places. A job limited to Germany doesn't "leave out the US or
  // Germany", so several countries read "include none of"; a whole area reads "lie outside".
  const andList = (xs: string[]) => orList(xs).replace(/ or ([^,]*)$/, " and $1");
  const oneCountries = countryPicks.map(placeName);
  const wholeAreas = areaPicks.map(placeName);
  const leftOut = andList([
    ...(oneCountries.length === 1 ? [`leave out ${oneCountries[0]}`] : oneCountries.length ? [`include none of ${andList(oneCountries)}`] : []),
    ...(wholeAreas.length ? [`lie outside ${andList(wholeAreas)}`] : []),
  ]);

  // What the model is told the person wants, one line per pair group.
  const wants = [
    ...(r.remote === "any" ? ["a remote job (open to any country)"] : []),
    ...(worldwide ? ["a remote job open to people anywhere in the world"] : []),
    ...remoteWants,
    ...(r.office ? [officeAny ? `${article(ow)} ${ow} job (the office can be anywhere)` : `${article(ow)} ${ow} job with the office in ${all(officePlaces)}`] : []),
  ];
  const notWanted = [...(r.remote ? [] : ["fully remote"]), ...(["hybrid", "onsite"] as Office[]).filter((x) => !ows.includes(x)).map((x) => `${OFFICE[x]} only`)];
  const rulesOut = [
    ...(notWanted.length ? [orList(notWanted)] : []),
    ...(worldwide ? ["remote limited to certain countries or regions", "requiring work authorization or a local address in a certain country"] : []),
    ...(remotePlaces.length ? [`remote limited to countries or regions that ${leftOut}`, `requiring work authorization or a local address outside ${all(remotePlaces)}`] : []),
    ...(officePlaces.length ? [`an office outside ${all(officePlaces)}`] : []),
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
