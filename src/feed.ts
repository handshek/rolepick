// A board's RSS or Atom feed, read as a job list. Feeds often hold far more jobs than the page shows
// (moaijobs: the remote page shows 90, the feed holds 320; We Work Remotely has one per category),
// they cost no credits, and they state title, company and place in fixed fields.
//
// Parsed here with plain code, no model: the fields are explicit, and a feed can be 2 MB.
// Feed text is untrusted web text like any page: it's only ever quoted as evidence.

import type { Job } from "./types.ts";
import { cleanUrl } from "./verify.ts";

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function decode(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] === "#") {
        const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1));
        return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
      }
      return ENTITIES[e.toLowerCase()] ?? m;
    });
}

/** HTML (often entity-escaped inside the XML) to plain lines of text. */
function text(s: string): string {
  return decode(decode(s).replace(/<(br|\/p|\/h\d|\/li|\/div|\/tr)\b[^>]*>/gi, "\n").replace(/<[^>]+>/g, " "))
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}

/** The text of the first <name> (any namespace prefix, e.g. job_listing:location) with content. */
function tag(item: string, ...names: string[]): string | undefined {
  for (const name of names) {
    const m = item.match(new RegExp(`<(?:[\\w-]+:)?${name}\\b[^>]*>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>`, "i"));
    const v = m && text(m[1]!);
    if (v) return v;
  }
  return undefined;
}

const isWeb = (u: string | undefined): u is string => !!u && /^https?:\/\//i.test(u);

function link(item: string): string | undefined {
  const rss = tag(item, "link");
  if (isWeb(rss)) return rss;
  // Atom: <link href="…"/>, the alternate one (or one with no rel)
  for (const m of item.matchAll(/<link\b([^>]*)>/gi)) {
    const attrs = m[1]!;
    const rel = attrs.match(/rel=["']([^"']+)["']/i)?.[1];
    const href = attrs.match(/href=["']([^"']+)["']/i)?.[1];
    if (href && (!rel || rel === "alternate") && isWeb(decode(href))) return decode(href);
  }
  const guid = tag(item, "guid", "id");
  return isWeb(guid) ? guid : undefined;
}

const field = (body: string, label: string) => body.match(new RegExp(`^${label}:\\s*(.+)$`, "im"))?.[1]?.trim();

export function parseFeed(xml: string, feedUrl: string): Job[] {
  if (!/<(rss|feed|rdf:RDF)\b/i.test(xml)) return [];
  const items = xml.match(/<item\b[\s\S]*?<\/item>|<entry\b[\s\S]*?<\/entry>/gi) ?? [];
  const jobs: Job[] = [];
  for (const item of items) {
    const url = link(item);
    const rawTitle = tag(item, "title");
    if (!url || !rawTitle) continue;
    const bodyXml = item.match(/<(content:encoded|description|content|summary)\b[^>]*>([\s\S]*?)<\/\1>/i)?.[2] ?? "";
    const body = text(bodyXml);
    const placeTags = [...new Set(["region", "location", "country", "state"].map((n) => tag(item, n)).filter((v): v is string => !!v))];

    let title = rawTitle;
    let company = tag(item, "company", "companyName", "hiringOrganization") ?? field(body, "Company");
    if (company) {
      const lower = title.toLowerCase();
      if (lower.endsWith(` at ${company.toLowerCase()}`)) title = title.slice(0, -(company.length + 4)).trim();
      else if (lower.startsWith(`${company.toLowerCase()}: `)) title = title.slice(company.length + 2).trim();
    } else {
      const colon = rawTitle.match(/^([^:]{2,60}):\s+(.+)$/); // We Work Remotely: "Company: Title"
      const at = rawTitle.match(/^(.+?)\s+at\s+([^,]{2,60})$/); // "Title at Company"
      if (colon) [company, title] = [colon[1]!.trim(), colon[2]!.trim()];
      else if (at) [title, company] = [at[1]!.trim(), at[2]!.trim()];
    }

    jobs.push({
      title,
      company: company ?? "",
      location: placeTags.length ? placeTags.join(" · ") : field(body, "Location"),
      posted: tag(item, "pubDate", "published", "updated"),
      url: cleanUrl(url),
      // The feed's own words for this job, quoted as board text (like a listing row).
      listing: [rawTitle, ...placeTags.map((p) => `Region: ${p}`), body.slice(0, 700)].filter(Boolean).join("\n"),
      listingUrl: feedUrl,
      from: "feed",
    });
  }
  return jobs;
}

/** Feed links a page's HTML advertises: <link rel="alternate" type="application/rss+xml" href=…>. */
export function feedLinks(html: string, base: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const t = m[0];
    if (!/rel=["']?alternate/i.test(t) || !/type=["']?application\/(rss|atom)\+xml/i.test(t)) continue;
    const href = t.match(/href=["']([^"']+)["']/i)?.[1];
    try {
      if (href) out.push(new URL(decode(href), base).toString());
    } catch {}
  }
  return out;
}
