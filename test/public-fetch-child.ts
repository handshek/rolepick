// publicFetch against local test servers, in a process of its own: public-fetch.test.ts runs it on Bun and on Node.
// Prints what each request came to, as JSON.
//   <bun|node> public-fetch-child.js <certs dir>, with NODE_EXTRA_CA_CERTS=<certs dir>/good.pem

import dns from "node:dns";
import { readFileSync } from "node:fs";
import { createServer, type RequestListener, type Server } from "node:http";
import { createServer as createTlsServer } from "node:https";
import { syncBuiltinESMExports } from "node:module";
import { type AddressInfo, setDefaultAutoSelectFamily } from "node:net";
import { join } from "node:path";
import { brotliCompressSync, deflateSync, gzipSync } from "node:zlib";

// stuck.example is a name whose lookup never finishes.
const stuck = new Promise<never>(() => {});
// flips.example answers a public address the first time (one kept for documentation: nothing is there), then this computer.
const PUBLIC = "192.0.2.1";
let lookups = 0;
const flip = () => [{ address: ++lookups === 1 ? PUBLIC : "127.0.0.1", family: 4 }];
const real = { lookup: dns.lookup, promise: dns.promises.lookup };
dns.lookup = ((name: string, o: never, cb: (e: null, a: unknown) => void) => (name === "flips.example" ? cb(null, flip()) : real.lookup(name, o, cb as never))) as typeof dns.lookup;
dns.promises.lookup = ((name: string, o: never) => (name === "stuck.example" ? stuck : name === "flips.example" ? Promise.resolve(flip()) : real.promise(name, o))) as typeof dns.promises.lookup;
syncBuiltinESMExports();
const { publicFetch } = await import("../src/public-fetch.ts");

const certs = process.argv[2]!;
const tls = (name: string) => ({ key: readFileSync(join(certs, `${name}.key`)), cert: readFileSync(join(certs, `${name}.pem`)) });
const listen = (s: Server, host: string) => new Promise<number>((done) => s.listen(0, host, () => done((s.address() as AddressInfo).port)));

let hits = 0;
const privateServer = await listen(createServer((_, res) => (hits++, res.end("private"))), "127.0.0.1");

let closed = () => {};
const site: RequestListener = (req, res) => {
  const path = req.url!;
  const redirect = (to: string) => res.writeHead(302, { location: to }).end();
  if (path === "/to-landed") return redirect(`https://good.example:${good}/landed`);
  if (path === "/to-refused") return redirect(`http://private.example:${privateServer}/`);
  if (path === "/to-stuck") return redirect("http://stuck.example/");
  if (path === "/to-flipped") return redirect(`http://localhost:${privateServer}/`);
  if (path === "/gzip") return res.writeHead(200, { "content-encoding": "gzip" }).end(gzipSync("squeezed"));
  if (path === "/br") return res.writeHead(200, { "content-encoding": "br" }).end(brotliCompressSync("squeezed"));
  if (path === "/gzip-empty") return res.writeHead(200, { "content-encoding": "gzip" }).end();
  if (path === "/deflate") return res.writeHead(200, { "content-encoding": "deflate" }).end(deflateSync("squeezed"));
  if (path === "/none") return res.writeHead(204).end();
  if (path === "/reset") return res.writeHead(205).end();
  if (path === "/upgrade") return req.socket.end("HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n");
  if (path === "/long-headers") return res.writeHead(200, { "x-long": "x".repeat(100_000) }).end("long");
  if (path === "/odd-status") return res.writeHead(999).end();
  if (path === "/hang") return;
  if (path === "/stall") return res.on("close", () => closed()).writeHead(200).write("the start");
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => res.end(`${req.method} ${req.headers.host!.replace(/\d+$/, "PORT")}${path} ${body}`));
};
const good = await listen(createTlsServer(tls("good"), site), "127.0.0.1");
const untrusted = await listen(createTlsServer(tls("untrusted"), site), "127.0.0.1");
const plain = await listen(createServer(site), "127.0.0.1");
const plain6 = await listen(createServer(site), "::1");

/** What the address check found for each name. localhost stands for a name whose answer changed: the system says this computer. */
const NAMES: Record<string, string[]> = {
  "good.example": ["127.0.0.1"],
  "other.example": ["127.0.0.1"],
  "six.example": ["::1"],
  "refused-first.example": ["::1", "127.0.0.1"],
  "silent-first.example": [PUBLIC, "127.0.0.1"],
  "silent.example": [PUBLIC],
  "no-route.example": ["255.255.255.255"], // the system won't connect there: it says no at once, as it does with no route
  "all-refused.example": ["::1", "127.0.0.1"],
  "[::1]": ["::1"],
  "127.0.0.1": ["127.0.0.1"],
  localhost: [PUBLIC],
};
const get = (url: string, init: RequestInit = {}) => publicFetch(url, { signal: AbortSignal.timeout(5000), ...init }, async (u) => (new URL(u).hostname === "stuck.example" ? stuck : (NAMES[new URL(u).hostname] ?? [])));
const text = (r: Response) => r.text();
const failed = (e: Error & { code?: string }) => `failed: ${e.code && typeof e.code === "string" ? e.code : e.name}`;
const brief = () => AbortSignal.timeout(300);
const G = `https://good.example:${good}`;

const out: Record<string, unknown> = {};
const unreached = async (p: Promise<Response>) => {
  hits = 0;
  await p.then(text).catch(() => {});
  return hits === 0 ? "not reached" : "REACHED";
};
out.flipped = await unreached(get(`http://localhost:${privateServer}/`, { signal: brief() }));
out.flippedRedirect = await unreached(get(`http://127.0.0.1:${plain}/to-flipped`, { signal: brief() }));
out.flippedDns = await unreached(publicFetch(`http://flips.example:${privateServer}/`, { signal: brief() }));
out.lookups = lookups;
out.refusedRedirect = await get(`${G}/to-refused`).then(text, (e: Error) => e.constructor.name);

out.https = await get(`${G}/`).then(text, failed);
out.wrongName = await get(`https://other.example:${good}/`).then(text, failed);
out.untrusted = await get(`https://good.example:${untrusted}/`).then(text, (e: Error) => `failed: ${/certificate|CERT/i.test(`${e.message} ${(e as { code?: string }).code}`) ? "certificate" : e.message}`);
out.redirect = await get(`${G}/to-landed`).then(async (r) => [r.url === `${G}/landed`, r.redirected, await r.text()], failed);
out.post = await get(`${G}/`, { method: "POST", body: "é", headers: { "content-type": "application/json" } }).then(text, failed);

out.sixName = await get(`http://six.example:${plain6}/`).then(text, failed);
out.sixLiteral = await get(`http://[::1]:${plain6}/`).then(text, failed);
out.refusedFirst = await get(`http://refused-first.example:${plain}/`).then(text, failed);
// A silent address may only be far away, so it gets a second. (Offline there is no route to it, and it fails at once.)
const offline = await get("http://silent.example/", { signal: brief() }).then(text, (e: Error) => e.name !== "TimeoutError");
const asked = Date.now();
out.silentFirst = await get(`http://silent-first.example:${plain}/`).then(text, failed);
out.silentWait = offline || Date.now() - asked > 900 ? "a second" : `${Date.now() - asked} ms`;
out.allRefused = await get("http://all-refused.example:1/").then(text, () => "failed");
out.noRoute = await get("http://no-route.example/").then(text, () => "failed");
out.noRouteHttps = await get("https://no-route.example/").then(text, () => "failed");

out.gzip = await get(`${G}/gzip`).then(text, failed);
out.br = await get(`${G}/br`).then(text, failed);
out.gzipEmpty = await get(`${G}/gzip-empty`).then(text, failed);
out.deflate = await get(`${G}/deflate`).then(text, failed);
out.none = await get(`${G}/none`).then(async (r) => [r.status, await r.text()], failed);
out.reset = await get(`${G}/reset`).then(async (r) => [r.status, await r.text()], failed);
out.longHeaders = await get(`${G}/long-headers`).then(text, failed);
out.upgrade = await Promise.race([get(`${G}/upgrade`).then(text, (e: Error) => e.message), new Promise((done) => setTimeout(done, 6000, "hung"))]);
out.oddStatus = await get(`${G}/odd-status`).then(text, (e: Error) => e.message);

out.timeout = await get(`${G}/hang`, { signal: brief() }).then(text, (e: Error) => e.name);
const stop = new AbortController();
setTimeout(() => stop.abort(), 100);
out.abort = await get(`${G}/hang`, { signal: stop.signal }).then(text, (e: Error) => e.name);
out.abortedBefore = await get(`${G}/`, { signal: AbortSignal.abort() }).then(text, (e: Error) => e.name);
const orHung = (p: Promise<Response>) => Promise.race([p.then(text, (e: Error) => e.name), new Promise((done) => setTimeout(done, 2000, "hung"))]);
out.stuckLookup = await orHung(publicFetch("http://stuck.example/", { signal: brief() }));
const stopLookup = new AbortController();
setTimeout(() => stopLookup.abort(), 100);
out.stuckLookupAbort = await orHung(publicFetch("http://stuck.example/", { signal: stopLookup.signal }));
out.stuckRedirect = await orHung(get(`${G}/to-stuck`, { signal: brief() }));
out.timeoutInBody = await get(`${G}/stall`, { signal: brief() }).then((r) => r.text()).catch(() => "failed");
// Never read: its timeout must not take the process down.
out.leftUnread = await get(`${G}/stall`, { signal: brief() }).then((r) => r.status, failed);
await new Promise((done) => setTimeout(done, 500));
const gone = new Promise<string>((done) => (closed = () => done("closed")));
await get(`${G}/stall`).then((r) => r.body!.cancel(), () => {});
out.cancel = await Promise.race([gone, new Promise((done) => setTimeout(done, 1000, "still open"))]);

// Set by a program or by Node's --no-network-family-autoselection: then a connection asks its lookup for one address.
setDefaultAutoSelectFamily(false);
out.oneAddress = await get(`${G}/`).then(text, failed);
out.twoAddresses = await get(`http://refused-first.example:${plain}/`).then(text, failed);

console.log(JSON.stringify(out));
process.exit(0);
