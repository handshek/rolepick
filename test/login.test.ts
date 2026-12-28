// The public address (service install --public-host) opens only with its access link. The link's key becomes a cookie;
// without that cookie nothing is served there, and localhost needs none.

import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { LOGIN_KEY_FILE, loginKey, loginLink, newLoginKey } from "../src/login.ts";
import { parseOptions } from "../src/options.ts";
import { serve, type Server } from "../src/runtime.ts";
import { App } from "../src/server.ts";

const parsed = parseOptions(["--cache-only"]);
if (!parsed.ok) throw new Error("options");
const PUB = "rolepick.example.com";
const home = mkdtempSync(join(tmpdir(), "rolepick-login-"));
const dist = mkdtempSync(join(tmpdir(), "rolepick-login-dist-"));
writeFileSync(join(dist, "index.html"), "<title>RolePick</title>");
writeFileSync(join(dist, "chunk.js"), "1");

const app = new App(parsed.opts, {} as never);
app.publicHost = PUB;
app.loginKey = () => loginKey(home);
let port = 0;
const server: Server = await serve({ hostname: "127.0.0.1", port: 0, fetch: (req) => app.handle(req, dist, port) });
port = server.port;
afterAll(() => server.stop());

/** As the tunnel sends it: from this computer, with the public name as Host. */
const ask = (path: string, headers: Record<string, string> = {}, method = "GET") => fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { host: PUB, ...headers }, redirect: "manual" });
const open = (key: string) => ask(`/login?key=${key}`);
const cookieOf = (r: Response) => r.headers.get("set-cookie")?.split(";")[0] ?? "";
const EVERY = ["/", "/chunk.js", "/runs/2026-01-01T00-00-00-000Z", "/api/state", "/api/runs", "/api/icon?host=x.example", "/api/run/report", "/api/run/events", "/login"];

let key = "";
beforeEach(() => {
  key = newLoginKey(home);
});

describe("the public address without its cookie", () => {
  test("every route is refused: the page, its files, the API and the event stream", async () => {
    for (const path of EVERY) expect([path, (await ask(path)).status]).toEqual([path, 401]);
    expect((await ask("/api/run/stop", { origin: `https://${PUB}` }, "POST")).status).toBe(401);
    expect(await (await ask("/")).text()).toContain("rolepick service link");
    expect(((await (await ask("/api/state")).json()) as { error: string }).error).toContain("rolepick service link");
  });

  test("a wrong cookie or key is refused, and the key itself is no cookie", async () => {
    const good = cookieOf(await open(key));
    const name = good.split("=")[0];
    for (const cookie of [`${name}=`, `${name}=x`, `${name}=${key}`, `${good}x`, good.slice(0, -1), `other=${good.split("=")[1]}`]) expect([cookie, (await ask("/", { cookie })).status]).toEqual([cookie, 401]);
    for (const wrong of ["", "x", "undefined", key.slice(1), `${key}x`]) {
      const r = await open(wrong);
      expect([wrong, r.status, r.headers.get("set-cookie")]).toEqual([wrong, 401, null]);
    }
  });

  // The runtime logs an error the server throws, with the address it was asked for: the key would be in the log.
  test("a broken host name is refused, not an error that logs the address", async () => {
    for (const host of ["[", "a b", ""]) {
      const r = await ask(`/login?key=${key}`, { host });
      expect([host, r.status, await r.text()]).toEqual([host, 403, "Forbidden"]);
    }
  });

  test("with no key made yet, or a damaged key file, nothing opens it", async () => {
    app.loginKey = () => loginKey(mkdtempSync(join(tmpdir(), "rolepick-login-none-")));
    try {
      for (const r of [await ask("/"), await open(""), await open("undefined"), await ask("/", { cookie: "__Host-rolepick=" })]) expect(r.status).toBe(401);
    } finally {
      app.loginKey = () => loginKey(home);
    }
    writeFileSync(join(home, LOGIN_KEY_FILE), "\n");
    expect(loginKey(home)).toBe(undefined);
    expect((await open("")).status).toBe(401);
  });
});

describe("the access link", () => {
  test("sets a cookie only https sends and no script reads, then drops the key from the address", async () => {
    const r = await open(key);
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toBe("/");
    expect(r.headers.get("referrer-policy")).toBe("no-referrer");
    expect(r.headers.get("cache-control")).toContain("no-store");
    const set = r.headers.get("set-cookie")!;
    expect(set).toMatch(/^__Host-rolepick=[0-9a-f]{64}; /);
    for (const flag of ["Path=/", "Secure", "HttpOnly", "SameSite=Lax"]) expect(set.split("; ")).toContain(flag);
    expect(set).not.toContain(key);
    expect(set).not.toContain("Domain");
    expect(loginLink(PUB, key)).toBe(`https://${PUB}/login?key=${key}`);
  });

  test("the cookie opens every route, among other cookies too, and no shared cache keeps an answer", async () => {
    const cookie = cookieOf(await open(key));
    for (const path of ["/", "/chunk.js", "/api/state"]) {
      const r = await ask(path, { cookie: `a=1; ${cookie}; b=2` });
      expect([path, r.status]).toEqual([path, 200]);
      expect(r.headers.get("cache-control")).toContain("private");
    }
    const events = await ask("/api/run/events", { cookie });
    expect(events.headers.get("content-type")).toBe("text/event-stream");
    await events.body!.cancel();
    // The cookie is no pass for another site's page.
    expect((await ask("/api/run/stop", { cookie, origin: "https://evil.example" }, "POST")).status).toBe(403);
    expect((await ask("/api/run/stop", { cookie, origin: `https://${PUB}` }, "POST")).status).toBe(200);
  });

  test("a new link cancels the old link, its cookies and a stream already open", async () => {
    const cookie = cookieOf(await open(key));
    const reader = (await ask("/api/run/events", { cookie })).body!.getReader();
    await reader.read();
    // With the cookie still good, the stream goes on.
    app.newBuild("before-the-new-link");
    expect(new TextDecoder().decode((await reader.read()).value)).toContain("before-the-new-link");
    const old = key;
    key = newLoginKey(home);
    expect((await open(old)).status).toBe(401);
    expect((await ask("/", { cookie })).status).toBe(401);
    app.newBuild("after-the-new-link");
    let rest = "";
    for (let r = await reader.read(); !r.done; r = await reader.read()) rest += new TextDecoder().decode(r.value);
    expect(rest).not.toContain("after-the-new-link");
    expect((await ask("/", { cookie: cookieOf(await open(key)) })).status).toBe(200);
  });

  test("its key is random and in a file only the owner can read, whatever was there before", () => {
    const h = mkdtempSync(join(tmpdir(), "rolepick-login-mode-"));
    const file = join(h, LOGIN_KEY_FILE);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, "old", { mode: 0o644 });
    const made = newLoginKey(h);
    expect(made).toMatch(/^[\w-]{43}$/);
    expect(newLoginKey(h)).not.toBe(made);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(readFileSync(file, "utf8").trim()).toBe(loginKey(h)!);
  });
});

describe("localhost beside a public address", () => {
  test("needs no login, as before", async () => {
    for (const host of [`localhost:${port}`, `127.0.0.1:${port}`]) {
      for (const path of ["/", "/chunk.js", "/api/state"]) {
        const r = await ask(path, { host });
        expect([host, path, r.status, r.headers.get("cache-control")]).toEqual([host, path, 200, null]);
      }
      expect((await ask("/api/run/stop", { host, origin: `http://${host}` }, "POST")).status).toBe(200);
    }
  });

  // A tunnel connects from this computer, so the address it comes from says nothing. What it adds to a request does.
  test("a visitor through a tunnel can't pass as localhost by its name", async () => {
    const cookie = cookieOf(await open(key));
    for (const added of ["cf-connecting-ip", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "forwarded", "x-real-ip", "via"]) {
      const r = await ask("/api/state", { host: `localhost:${port}`, [added]: "203.0.113.7", cookie });
      expect([added, r.status]).toEqual([added, 403]);
    }
    expect((await ask("/", { "x-forwarded-host": `localhost:${port}` })).status).toBe(401);
  });

  test("without a public address, localhost behind a local proxy answers as before", async () => {
    app.publicHost = undefined;
    try {
      expect((await ask("/api/state", { host: `localhost:${port}`, "x-forwarded-for": "127.0.0.1" })).status).toBe(200);
      expect((await ask("/")).status).toBe(403);
    } finally {
      app.publicHost = PUB;
    }
  });
});
