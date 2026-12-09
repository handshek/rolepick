// The free direct fetches (feeds, raw board pages, dead-link checks, favicons) go out from this computer,
// to links that board pages and feeds chose. So they may only reach the public internet: never this
// computer, the home network, or a link-local address. Each redirect is checked the same way.

import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

type Lookup = (host: string) => Promise<string[]>;

const dnsLookup: Lookup = async (host) => (await lookup(host, { all: true, verbatim: true })).map((a) => a.address);

/** True for loopback, private, link-local, shared, multicast and other non-public addresses. */
export function isPrivateIp(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number) as [number, number];
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) || // shared address space (carrier NAT)
      (a === 169 && b === 254) || // link-local, cloud metadata
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0 && ip.split(".")[2] === "0") ||
      (a === 198 && (b === 18 || b === 19)) // benchmarking
    );
  }
  if (isIP(ip) !== 6) return true;
  const g = ipv6Groups(ip);
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return isPrivateIp([g[6]! >> 8, g[6]! & 255, g[7]! >> 8, g[7]! & 255].join(".")); // ::ffff:a.b.c.d
  if (g.slice(0, 6).every((x) => x === 0)) return true; // ::, ::1 and the old IPv4-compatible form
  const first = g[0]!;
  return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80 || (first & 0xffc0) === 0xfec0 || (first & 0xff00) === 0xff00;
}

/** An IPv6 address as its eight 16-bit groups ("::1" → [0,0,0,0,0,0,0,1]). */
function ipv6Groups(ip: string): number[] {
  let s = ip.toLowerCase().replace(/%.*$/, "");
  const v4 = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(s);
  if (v4) {
    const [a, b, c, d] = v4.slice(1).map(Number) as [number, number, number, number];
    s = s.slice(0, v4.index) + `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head, tail] = s.split("::") as [string, string | undefined];
  const part = (x: string | undefined) => (x ? x.split(":").map((h) => parseInt(h, 16)) : []);
  const h = part(head);
  const t = part(tail);
  return tail === undefined ? h : [...h, ...Array(8 - h.length - t.length).fill(0), ...t];
}

/** May a direct fetch go to this link? Only http(s) to a host whose every address is public. */
export async function isPublicUrl(url: string, resolve: Lookup = dnsLookup): Promise<boolean> {
  const u = URL.parse(url);
  if (!u || (u.protocol !== "http:" && u.protocol !== "https:")) return false;
  const host = u.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".localhost")) return false;
  if (isIP(host)) return !isPrivateIp(host);
  const addrs = await resolve(host).catch(() => [] as string[]);
  return addrs.length > 0 && addrs.every((a) => !isPrivateIp(a));
}

export class PrivateAddressError extends Error {}

const MAX_REDIRECTS = 10;

/**
 * fetch(), refused before it connects to anything but a public address, and following redirects
 * itself so each hop is checked too. The returned response's `url` is the last hop's.
 */
export async function publicFetch(url: string, init: RequestInit = {}, allowed: (url: string) => Promise<boolean> = isPublicUrl): Promise<Response> {
  let at = url;
  let req: RequestInit = { ...init, redirect: "manual" };
  for (let hop = 0; ; hop++) {
    if (!(await allowed(at))) throw new PrivateAddressError(`refused: ${URL.parse(at)?.host ?? "that link"} is not a public address`);
    const r = await fetch(at, req);
    const to = r.status >= 300 && r.status < 400 ? r.headers.get("location") : null;
    if (!to || init.redirect === "manual") return r;
    await r.body?.cancel();
    if (hop >= MAX_REDIRECTS) throw new Error("too many redirects");
    at = new URL(to, at).toString();
    // Like fetch: a 303, or a 301/302 after a POST, turns into a plain GET.
    if (r.status === 303 || ((r.status === 301 || r.status === 302) && (req.method ?? "GET").toUpperCase() === "POST")) {
      const headers = new Headers(req.headers);
      headers.delete("content-type");
      req = { ...req, method: "GET", body: undefined, headers };
    }
  }
}
