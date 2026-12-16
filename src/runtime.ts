// What RolePick needs from the runtime it runs on. In the repo that's Bun, and every function here is Bun's own.
// The published package is one bundle for Node (scripts/build.ts), so each has a Node twin: node:http for serve,
// node:child_process for spawn, string-width for stringWidth. Nothing else in src/ touches the Bun global.

import { spawn as nodeSpawn, spawnSync as nodeSpawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { extname } from "node:path";
import nodeStringWidth from "string-width";

const bun = (globalThis as { Bun?: typeof Bun }).Bun;

/** Running on Bun (the repo, or `bunx rolepick`), not Node. */
export const onBun = !!bun;

/** Columns a string takes in a terminal: wide characters count 2, escape codes and links 0. */
export const stringWidth = (s: string): number => (bun ? bun.stringWidth(s) : nodeStringWidth(s));

export const sleep = (ms: number): Promise<void> => (bun ? bun.sleep(ms) : new Promise((done) => setTimeout(done, ms)));

/** Blocks the thread: for a lock held only for milliseconds. */
export function sleepSync(ms: number): void {
  if (bun) return bun.sleepSync(ms);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

export type Ran = { exitCode: number | null; stdout: string; stderr: string };

/** Runs a command to the end; its output as text. */
export function spawnSync(cmd: string[], o: { env?: Record<string, string | undefined> } = {}): Ran {
  if (bun) {
    const r = bun.spawnSync(cmd, { env: o.env, stdout: "pipe", stderr: "pipe" });
    return { exitCode: r.exitCode, stdout: r.stdout.toString(), stderr: r.stderr.toString() };
  }
  const r = nodeSpawnSync(cmd[0]!, cmd.slice(1), { env: o.env as NodeJS.ProcessEnv | undefined, encoding: "utf8" });
  if (r.error) throw r.error;
  return { exitCode: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

export type Child = { exited: Promise<number | null>; readonly signalCode: string | null; unref(): void; kill(signal?: NodeJS.Signals): void };

/**
 * Starts a command. `inherit` shares this terminal, `ignore` drops its output. `ipc` gets the messages it sends with
 * process.send (the web worker telling the supervisor its port, cli.ts).
 */
export function spawn(cmd: string[], o: { stdio: "inherit" | "ignore"; env?: Record<string, string | undefined>; ipc?: (m: unknown) => void }): Child {
  if (bun) {
    const p = bun.spawn(cmd, { stdio: [o.stdio, o.stdio, o.stdio], env: o.env, ...(o.ipc ? { ipc: o.ipc } : {}) });
    return { exited: p.exited, get signalCode() { return (p.signalCode as string | null) ?? null; }, unref: () => p.unref(), kill: (s) => p.kill(s) };
  }
  const p = nodeSpawn(cmd[0]!, cmd.slice(1), { stdio: o.ipc ? [o.stdio, o.stdio, o.stdio, "ipc"] : o.stdio, env: o.env as NodeJS.ProcessEnv | undefined });
  if (o.ipc) p.on("message", o.ipc);
  const exited = new Promise<number | null>((done) => {
    p.on("exit", (code) => done(code));
    p.on("error", () => done(1));
  });
  return { exited, get signalCode() { return p.signalCode as string | null; }, unref: () => p.unref(), kill: (s) => void p.kill(s) };
}

export type Server = { readonly port: number; stop(): Promise<void> };
export type Handler = (req: Request) => Response | Promise<Response>;

/** Serves `fetch` on the address; fails (EADDRINUSE…) when the port can't be had. Requests never time out. */
export async function serve(o: { hostname: string; port: number; fetch: Handler }): Promise<Server> {
  if (bun) {
    const s = bun.serve({ hostname: o.hostname, port: o.port, idleTimeout: 0, fetch: o.fetch });
    return { port: s.port!, stop: () => s.stop(true) };
  }
  const server = createServer((inc, res) => void answer(o.fetch, inc, res, o.hostname));
  server.requestTimeout = 0; // a run's event stream stays open for as long as the page does
  await new Promise<void>((done, fail) => {
    server.once("error", fail);
    server.listen(o.port, o.hostname, () => {
      server.off("error", fail);
      done();
    });
  });
  return {
    port: (server.address() as AddressInfo).port,
    stop: () =>
      new Promise<void>((done) => {
        server.closeAllConnections();
        server.close(() => done());
      }),
  };
}

/** One Node request through a fetch-style handler, its body streamed back as it comes (the page's event stream). */
async function answer(fetch: Handler, inc: IncomingMessage, res: ServerResponse, hostname: string) {
  const gone = new AbortController();
  res.on("close", () => gone.abort()); // the page went away: the handler's req.signal says so
  try {
    const method = inc.method ?? "GET";
    const chunks: Buffer[] = [];
    if (method !== "GET" && method !== "HEAD") for await (const c of inc) chunks.push(c as Buffer);
    const headers = new Headers();
    for (const [k, v] of Object.entries(inc.headers)) if (v !== undefined) for (const one of Array.isArray(v) ? v : [v]) headers.append(k, one);
    const req = new Request(`http://${inc.headers.host ?? hostname}${inc.url ?? "/"}`, { method, headers, body: chunks.length ? Buffer.concat(chunks) : undefined, signal: gone.signal });
    const r = await fetch(req);
    res.writeHead(r.status, Object.fromEntries(r.headers));
    if (r.body && method !== "HEAD") {
      for await (const c of r.body as unknown as AsyncIterable<Uint8Array | string>) {
        if (res.destroyed) break;
        res.write(c);
      }
    }
    res.end();
  } catch (e) {
    if (!res.headersSent) res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
    res.end(gone.signal.aborted ? undefined : `Internal error: ${(e as Error).message}`);
  }
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
  ".woff2": "font/woff2",
};

/** A file as a response, its type from its name. */
export function fileResponse(file: string, headers: Record<string, string> = {}): Response {
  if (bun) return new Response(bun.file(file), { headers });
  return new Response(readFileSync(file), { headers: { "content-type": TYPES[extname(file).toLowerCase()] ?? "application/octet-stream", ...headers } });
}
