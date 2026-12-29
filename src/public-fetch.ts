// The free direct fetches (feeds, raw board pages, dead-link checks, favicons) go out from this computer,
// to links that board pages and feeds chose. So they may only reach the public internet: never this
// computer, the home network, or a link-local address. Each redirect is checked the same way, and each
// request connects to the address that was checked.

import { lookup } from "node:dns/promises";
import { type IncomingMessage, request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { pipeline, Readable } from "node:stream";
import { constants, createBrotliDecompress, createUnzip } from "node:zlib";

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

/** The addresses a direct fetch may connect to for this link: none unless it's http(s) to a host whose every address is public. */
export async function publicAddresses(url: string, resolve: Lookup = dnsLookup): Promise<string[]> {
  const u = URL.parse(url);
  if (!u || (u.protocol !== "http:" && u.protocol !== "https:")) return [];
  const host = hostOf(u).replace(/\.$/, "").toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".localhost")) return [];
  const addrs = isIP(host) ? [host] : await resolve(host).catch(() => [] as string[]);
  return addrs.every((a) => !isPrivateIp(a)) ? addrs : [];
}

/** Check a pasted board before sending its URL to Context.dev. A cache replay needs no DNS. */
export async function checkBoardAddress(url: string, cacheOnly: boolean, resolve?: Lookup) {
  if (cacheOnly) return;
  const addresses = await orAbort(publicAddresses(url, resolve), AbortSignal.timeout(5000)).catch(() => []);
  if (!addresses.length) throw new Error("Could not verify a public address for this board.");
}

/** A link's host, an IPv6 address without its brackets. */
const hostOf = (u: URL) => u.hostname.replace(/^\[|\]$/g, "");

export class PrivateAddressError extends Error {}

const MAX_REDIRECTS = 10;

/**
 * fetch(), refused before it connects to anything but a public address, and following redirects
 * itself so each hop is checked too. The returned response's `url` is the last hop's.
 */
export async function publicFetch(url: string, init: RequestInit = {}, addressesOf: (url: string) => Promise<string[]> = publicAddresses): Promise<Response> {
  let at = url;
  let req = init;
  for (let hop = 0; ; hop++) {
    const addresses = await orAbort(addressesOf(at), init.signal);
    if (!addresses.length) throw new PrivateAddressError(`refused: ${URL.parse(at)?.host ?? "that link"} is not a public address`);
    const r = await fetchFrom(addresses, at, req);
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

/** Stops waiting when the signal aborts: a name's lookup can't be cancelled, and may never finish. */
function orAbort<T>(work: Promise<T>, signal: AbortSignal | null | undefined): Promise<T> {
  if (!signal) return work;
  return new Promise((done, fail) => {
    const stop = () => fail(signal.reason);
    if (signal.aborted) stop();
    signal.addEventListener("abort", stop, { once: true });
    work.then(done, fail).finally(() => signal.removeEventListener("abort", stop));
  });
}

// Set to pass on what a decoder has at the end: some sites mark an empty body as gzip.
const unzip = () => createUnzip({ finishFlush: constants.Z_SYNC_FLUSH });
const DECODERS = {
  gzip: unzip,
  "x-gzip": unzip, // these two aren't asked for, but a site can send them anyway
  deflate: unzip,
  br: () => createBrotliDecompress({ finishFlush: constants.BROTLI_OPERATION_FLUSH }),
};

/**
 * One request, no redirects, sent to one of these addresses. fetch() can't be told where to connect: it looks the
 * name up again, and a hostile name can answer differently the second time.
 */
async function fetchFrom(addresses: string[], url: string, init: RequestInit): Promise<Response> {
  const u = new URL(url);
  const host = hostOf(u);
  const asked = new Request(url, init); // fetch's own reading of the method, headers and body
  const body = asked.body ? Buffer.from(await asked.arrayBuffer()) : undefined;
  init.signal?.throwIfAborted(); // reading the body may have used up the time
  const res = await new Promise<IncomingMessage>((done, fail) => {
    const secure = u.protocol === "https:";
    const failed = (e: Error) => fail(init.signal?.aborted ? init.signal.reason : e);
    (secure ? httpsRequest : httpRequest)({
      // Not the real name: an old Bun that ignores `lookup` then fails, instead of looking the name up again.
      hostname: isIP(host) ? host : "checked.invalid",
      // Tried in turn. Answered a moment later, as a real lookup is: a connection refused at once (no route) would
      // otherwise fail before Node listens for errors, and end the process.
      lookup: (_name, _options, found) => void setImmediate(found, null, addresses.map((address) => ({ address, family: isIP(address) }))),
      ...(secure && !isIP(host) ? { servername: host } : {}), // the name the certificate must be for
      port: u.port,
      path: u.pathname + u.search,
      method: asked.method,
      headers: { accept: "*/*", "accept-encoding": "gzip, br", ...Object.fromEntries(asked.headers), host: u.host },
      maxHeaderSize: 256 * 1024, // some sites send more than the default 16 KB of cookies and policies
      // The first: take the lookup's list, whatever this process's default is. The second: ms before the next address,
      // as the default gives up on a far away one. Spread, as the types leave them out.
      ...{ autoSelectFamily: true, autoSelectFamilyAttemptTimeout: 1000 },
      agent: false, // a connection of its own, never one opened for another name
      signal: init.signal ?? undefined,
    })
      .on("response", done)
      .on("error", failed)
      .on("close", () => failed(new Error("the site gave no answer"))) // a 101 closes with no response and no error
      .end(body);
  });

  const status = res.statusCode!;
  if (status > 599) {
    res.destroy(); // LinkedIn's 999: a Response can't hold it
    throw new Error(`the site answered ${status}`);
  }
  const headers = new Headers();
  for (let i = 0; i < res.rawHeaders.length; i += 2) headers.append(res.rawHeaders[i]!, res.rawHeaders[i + 1]!);
  const decoder = DECODERS[headers.get("content-encoding")?.toLowerCase() as keyof typeof DECODERS];
  const stream = decoder ? pipeline(res, decoder(), () => {}) : res; // an error also reaches whoever reads the stream
  const empty = [204, 205, 304].includes(status);
  if (empty) res.resume();
  const r = new Response(empty ? null : (Readable.toWeb(stream) as unknown as ReadableStream), { status, statusText: res.statusMessage, headers });
  return Object.defineProperty(r, "url", { value: u.href });
}
