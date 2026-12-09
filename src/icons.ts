// Board favicons for the web page. Each is fetched once from the board's own site (no credits: a
// plain request, not Context.dev) and kept in data/icons, so the page never calls a third-party
// icon service. The server only asks for hosts of boards in the list (server.ts checks).

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { publicFetch } from "./public-fetch.ts";

const DIR = "data/icons";
const MAX_BYTES = 200_000;
/** A site with no icon is asked again after a week. */
const RETRY_MS = 7 * 24 * 3600_000;
const TYPES = /^image\/(png|x-icon|vnd\.microsoft\.icon|gif|jpeg|webp|svg\+xml)$/;

export type Icon = { body: Uint8Array; type: string };

/** Only public addresses, redirects included (public-fetch.ts): an icon link in a page can point anywhere. */
type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

/** "www.Himalayas.app" → "himalayas.app"; anything that isn't a plain host name → undefined. */
export function iconHost(s: string): string | undefined {
  const h = s.trim().toLowerCase().replace(/^www\./, "");
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h) ? h : undefined;
}

export async function boardIcon(host: string, fetcher: Fetcher = publicFetch): Promise<Icon | undefined> {
  mkdirSync(DIR, { recursive: true });
  const file = join(DIR, host);
  if (existsSync(file) && existsSync(`${file}.type`)) return { body: readFileSync(file), type: readFileSync(`${file}.type`, "utf8") };
  if (existsSync(`${file}.none`) && Date.now() - statSync(`${file}.none`).mtimeMs < RETRY_MS) return undefined;
  const icon = await find(host, fetcher).catch(() => undefined);
  if (!icon) {
    writeFileSync(`${file}.none`, "");
    return undefined;
  }
  writeFileSync(file, icon.body);
  writeFileSync(`${file}.type`, icon.type);
  return icon;
}

async function find(host: string, fetcher: Fetcher): Promise<Icon | undefined> {
  const get = (url: string) => fetcher(url, { signal: AbortSignal.timeout(6000), headers: { "user-agent": "Mozilla/5.0 job-screener (favicon)" } });
  const tried = new Set<string>();
  const take = async (url: string): Promise<Icon | undefined> => {
    if (tried.has(url) || !/^https:\/\//.test(url)) return undefined;
    tried.add(url);
    const r = await get(url).catch(() => undefined);
    if (!r?.ok) return undefined;
    const type = (r.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    const body = new Uint8Array(await r.arrayBuffer());
    const ico = body[0] === 0 && body[1] === 0 && body[2] === 1 && body[3] === 0;
    if (!body.length || body.length > MAX_BYTES) return undefined;
    if (TYPES.test(type)) return { body, type };
    // Some servers send an .ico as octet-stream or text/plain.
    return ico ? { body, type: "image/x-icon" } : undefined;
  };

  // The page's own <link rel="icon">, then /favicon.ico.
  const home = await get(`https://${host}/`).catch(() => undefined);
  if (home?.ok && (home.headers.get("content-type") ?? "").includes("html")) {
    const html = (await home.text()).slice(0, 200_000);
    for (const href of iconLinks(html)) {
      try {
        const icon = await take(new URL(href, home.url).href);
        if (icon) return icon;
      } catch {}
    }
  }
  return take(`https://${host}/favicon.ico`);
}

/** The icon links in a page, best first: a small png or ico, then any icon, then the apple touch icon. */
export function iconLinks(html: string): string[] {
  const links = [...html.matchAll(/<link\b[^>]*>/gi)].map((m) => m[0]);
  const attr = (tag: string, name: string) => tag.match(new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"))?.slice(2).find((v) => v !== undefined);
  const icons = links
    .map((tag) => ({ rel: (attr(tag, "rel") ?? "").toLowerCase(), href: attr(tag, "href"), size: Number((attr(tag, "sizes") ?? "").split("x")[0]) || 0 }))
    .filter((l) => l.href && /(^|\s)(icon|shortcut icon|apple-touch-icon)(\s|$)/.test(l.rel));
  const score = (l: (typeof icons)[number]) => (l.rel.includes("apple") ? 2 : 0) + (l.size > 64 ? 1 : 0);
  return icons.sort((a, b) => score(a) - score(b)).map((l) => l.href!.replace(/&amp;/g, "&"));
}

export function iconResponse(icon: Icon): Response {
  return new Response(new Blob([icon.body as Uint8Array<ArrayBuffer>]), {
    headers: {
      "content-type": icon.type,
      "cache-control": "max-age=86400",
      "x-content-type-options": "nosniff",
      // An SVG opened on its own runs no script.
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    },
  });
}
