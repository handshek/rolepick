// Company job boards on an applicant-tracking system (Greenhouse, Lever, Ashby, Workday) publish
// their whole list through a public API: every job, with its place, for free. The page itself
// often shows less: Greenhouse's GitLab page read as 200 of 243 jobs, NVIDIA's Workday page as 20
// of 2000 (it loads the rest as you scroll). So when the pasted link is one of these boards, the
// list comes from the API and no credits are spent reading it.
//
// API text is untrusted web text like any page: it's only ever quoted as evidence.

import type { Job } from "./types.ts";
import type { Web } from "./web.ts";
import { cleanUrl } from "./verify.ts";

export type AtsList = { system: string; company: string; jobs: Job[]; total: number; note?: string };

/** Workday hands out 20 jobs per call; past this many the run would mostly be spent on titles. */
const WORKDAY_MAX = 1000;

const titleCase = (s: string) => s.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
const join = (...parts: (string | undefined | null | false)[]) => parts.filter((p): p is string => !!p && !!p.trim()).join(" · ");

function job(o: { title: string; company: string; location?: string; workplace?: string; pay?: string; posted?: string; url: string; board: string }): Job {
  const location = join(o.location, o.workplace) || undefined;
  return {
    title: o.title.trim(),
    company: o.company,
    location,
    pay: o.pay || undefined,
    posted: o.posted,
    url: cleanUrl(o.url),
    // The company's own list, quoted as board text (like a listing row).
    listing: [o.title.trim(), location && `Location: ${location}`, o.pay && `Pay: ${o.pay}`].filter(Boolean).join("\n"),
    listingUrl: o.board,
    from: "api",
  };
}

const json = (body: string): any => {
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
};

/** Which system a pasted link is, and its board name. A single job's link is not a board. */
export function atsBoard(url: string): { system: "greenhouse" | "lever" | "ashby" | "workday"; host: string; name: string; site?: string; locale?: string; query: URLSearchParams } | undefined {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return undefined;
  }
  const host = u.hostname.toLowerCase();
  const seg = u.pathname.split("/").filter(Boolean);
  const query = u.searchParams;
  if (/^(job-)?boards(\.eu)?\.greenhouse\.io$/.test(host)) {
    if (seg[0] === "embed" && query.get("for")) return { system: "greenhouse", host, name: query.get("for")!, query: new URLSearchParams() };
    return seg.length === 1 ? { system: "greenhouse", host, name: seg[0]!, query } : undefined;
  }
  if (/^jobs(\.eu)?\.lever\.co$/.test(host)) return seg.length === 1 ? { system: "lever", host, name: seg[0]!, query } : undefined;
  if (host === "jobs.ashbyhq.com") return seg.length === 1 ? { system: "ashby", host, name: seg[0]!, query } : undefined;
  const wd = host.match(/^([\w-]+)\.wd\d+\.myworkdayjobs\.com$/);
  if (wd) {
    const locale = seg[0] && /^[a-z]{2}-[A-Z]{2}$/.test(seg[0]) ? seg.shift() : undefined;
    // /<site> is the board; /<site>/job/... is one posting; /<site>/details/... too.
    if (seg.length !== 1) return undefined;
    return { system: "workday", host, name: wd[1]!, site: seg[0]!, locale, query };
  }
  return undefined;
}

/** The whole list from the board's public API, or undefined when the link isn't one or the API fails. */
export async function readAts(boardUrl: string, web: Web): Promise<AtsList | undefined> {
  const b = atsBoard(boardUrl);
  if (!b) return undefined;
  try {
    if (b.system === "greenhouse") return await greenhouse(b.host, b.name, boardUrl, b.query, web);
    if (b.system === "lever") return await lever(b.host, b.name, boardUrl, b.query, web);
    if (b.system === "ashby") return await ashby(b.name, boardUrl, b.query, web);
    return await workday(b.host, b.name, b.site!, b.locale, boardUrl, b.query, web);
  } catch {
    return undefined; // an API that changed shape: fall back to reading the page
  }
}

/** The company's name as its board page titles itself ("OpenAI Jobs", "CAREERS AT NVIDIA"); else from the link. */
async function companyName(web: Web, board: string, slug: string): Promise<string> {
  const r = await web.fetchRaw(board);
  const html = r?.body ?? "";
  const t = html.match(/property=["']og:title["'][^>]*content=["']([^"']+)/i)?.[1] ?? html.match(/<title>([^<]*)<\/title>/i)?.[1] ?? "";
  const name = t
    .replace(/\b(careers?|jobs?|current openings|open positions)\b(\s+(at|@))?/gi, " ")
    .replace(/[|·–—-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return name.length >= 2 && name.length <= 40 ? name : titleCase(slug);
}

const filterNote = (q: URLSearchParams) => (q.size ? `the link's filters (${[...new Set(q.keys())].join(", ")}) can't be applied to this list, so it holds every job on the board` : undefined);

async function greenhouse(host: string, token: string, board: string, q: URLSearchParams, web: Web): Promise<AtsList | undefined> {
  const api = host.includes(".eu.") ? "https://boards-api.eu.greenhouse.io" : "https://boards-api.greenhouse.io";
  const r = await web.fetchRaw(`${api}/v1/boards/${encodeURIComponent(token)}/jobs`);
  const d = r && json(r.body);
  if (!Array.isArray(d?.jobs)) return undefined;
  const company = d.jobs.find((j: any) => j.company_name)?.company_name ?? titleCase(token);
  const jobs = d.jobs
    .filter((j: any) => j.title && j.absolute_url)
    .map((j: any) => job({ title: j.title, company: j.company_name ?? company, location: j.location?.name, posted: j.first_published ?? j.updated_at, url: j.absolute_url, board }));
  return { system: "Greenhouse", company, jobs, total: d.meta?.total ?? jobs.length, note: filterNote(q) };
}

async function lever(host: string, name: string, board: string, q: URLSearchParams, web: Web): Promise<AtsList | undefined> {
  const api = host.includes(".eu.") ? "https://api.eu.lever.co" : "https://api.lever.co";
  // Lever's API takes the board's own filters (location, team, department, commitment).
  const params = new URLSearchParams(q);
  params.set("mode", "json");
  const r = await web.fetchRaw(`${api}/v0/postings/${encodeURIComponent(name)}?${params}`, { max: 40_000_000 });
  const d = r && json(r.body);
  if (!Array.isArray(d)) return undefined;
  const company = await companyName(web, board, name);
  const WORK: Record<string, string> = { remote: "Remote", hybrid: "Hybrid", onsite: "On-site" };
  const jobs = d
    .filter((j: any) => j.text && j.hostedUrl)
    .map((j: any) => {
      const places: string[] = j.categories?.allLocations?.length ? j.categories.allLocations : [j.categories?.location].filter(Boolean);
      const pay = j.salaryRange ? `${j.salaryRange.currency ?? ""} ${j.salaryRange.min ?? "?"}–${j.salaryRange.max ?? "?"}${j.salaryRange.interval ? ` ${j.salaryRange.interval}` : ""}`.trim() : undefined;
      return job({ title: j.text, company, location: places.join(" / "), workplace: WORK[j.workplaceType], pay, posted: j.createdAt ? new Date(j.createdAt).toISOString() : undefined, url: j.hostedUrl, board });
    });
  return { system: "Lever", company, jobs, total: jobs.length };
}

async function ashby(name: string, board: string, q: URLSearchParams, web: Web): Promise<AtsList | undefined> {
  // The list carries every job's full description: OpenAI's is 15 MB.
  const r = await web.fetchRaw(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(name)}?includeCompensation=true`, { max: 60_000_000 });
  const d = r && json(r.body);
  if (!Array.isArray(d?.jobs)) return undefined;
  const company = await companyName(web, board, name);
  const jobs = d.jobs
    .filter((j: any) => j.title && j.jobUrl && j.isListed !== false)
    .map((j: any) => {
      const places = [j.location, ...(j.secondaryLocations ?? []).map((s: any) => s.location)].filter(Boolean);
      const workplace = j.workplaceType === "OnSite" ? "On-site" : j.workplaceType || (j.isRemote ? "Remote" : undefined);
      const pay = j.shouldDisplayCompensationOnJobPostings !== false ? j.compensation?.compensationTierSummary : undefined;
      return job({ title: j.title, company, location: places.join(" / "), workplace, pay, posted: j.publishedAt, url: j.jobUrl, board });
    });
  return { system: "Ashby", company, jobs, total: jobs.length, note: filterNote(q) };
}

async function workday(host: string, tenant: string, site: string, locale: string | undefined, board: string, q: URLSearchParams, web: Web): Promise<AtsList | undefined> {
  const api = `https://${host}/wday/cxs/${tenant}/${site}/jobs`;
  // The board's own filters live in the link (?locationCountry=…&jobFamilyGroup=…, q= is the search).
  const appliedFacets: Record<string, string[]> = {};
  for (const [k, v] of q) if (k !== "q") (appliedFacets[k] ??= []).push(v);
  const searchText = q.get("q") ?? "";
  const page = async (offset: number) => {
    const r = await web.fetchRaw(api, { body: JSON.stringify({ appliedFacets, limit: 20, offset, searchText }) });
    return r ? json(r.body) : undefined;
  };
  const first = await page(0);
  if (!Array.isArray(first?.jobPostings)) return undefined;
  const total: number = first.total ?? first.jobPostings.length;
  const want = Math.min(total, WORKDAY_MAX);
  const posts: any[] = [...first.jobPostings];
  const offsets = Array.from({ length: Math.ceil(want / 20) - 1 }, (_, i) => (i + 1) * 20);
  for (let i = 0; i < offsets.length; i += 5) {
    const batch = await Promise.all(offsets.slice(i, i + 5).map(page));
    for (const p of batch) if (Array.isArray(p?.jobPostings)) posts.push(...p.jobPostings);
  }
  const company = await companyName(web, board, tenant);
  const base = `https://${host}${locale ? `/${locale}` : ""}/${site}`;
  const jobs = posts
    .filter((j) => j.title && j.externalPath)
    .map((j) => job({ title: j.title, company, location: j.locationsText, posted: j.postedOn, url: `${base}${j.externalPath}`, board }));
  const note = total > jobs.length ? `the board lists ${total} jobs; read the first ${jobs.length} (paste a link with the board's filters set, e.g. a country or a job family, to narrow it)` : undefined;
  return { system: "Workday", company, jobs, total, note };
}
