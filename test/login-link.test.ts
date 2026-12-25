// `rolepick service link` as the owner runs it, in a home folder of its own. Nothing here talks to launchd.

import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loginKey, loginLink } from "../src/login.ts";
import { noLinkMessage } from "../src/server.ts";
import { plist } from "../src/service.ts";

const cli = join(import.meta.dir, "../src/cli.ts");
const PUB = "rolepick.example.com";
const LABEL = "dev.job-screener.test-link";

// Stands in for the page the service runs: with a login it answers 401 there, an older one answers 200.
let status = 401;
const page = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (r) => new Response("", { status: r.headers.get("host") === PUB ? status : 200 }) });
afterAll(() => page.stop(true));

const home = (publicHost?: string) => {
  const h = mkdtempSync(join(tmpdir(), "rolepick-link-"));
  mkdirSync(join(h, "Library/LaunchAgents"), { recursive: true });
  writeFileSync(join(h, "Library/LaunchAgents", `${LABEL}.plist`), plist({ label: LABEL, bun: "bun", repo: h, port: page.port!, webArgs: [], log: join(h, "log"), publicHost }));
  return h;
};
const link = async (h: string, ...args: string[]) => {
  const p = Bun.spawn(["bun", cli, "service", "link", ...args], { env: { ...process.env, HOME: h, JOB_SCREENER_SERVICE_LABEL: LABEL }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  return { out: await new Response(p.stdout).text(), err: await new Response(p.stderr).text(), code: await p.exited };
};
const mac = test.skipIf(process.platform !== "darwin");

mac("the first link is made when asked for, stays the same, and --new makes another", async () => {
  const h = home(PUB);
  expect(loginKey(h)).toBe(undefined);
  const first = await link(h);
  const key = loginKey(h)!;
  expect([first.code, first.err]).toEqual([0, ""]);
  expect(first.out).toContain(loginLink(PUB, key));
  expect(first.out).toContain("rolepick service link --new");
  expect((await link(h)).out).toBe(first.out);

  const next = await link(h, "--new");
  expect(loginKey(h)).not.toBe(key);
  expect(next.out).toContain(loginLink(PUB, loginKey(h)!));
  expect(next.out).not.toContain(key);
});

mac("a service still running the version without a login is named, with the way to restart it", async () => {
  status = 200;
  try {
    const r = await link(home(PUB));
    expect(r.code).toBe(1);
    expect(r.err).toContain("still open to everyone");
    expect(r.err).toContain("rolepick service install again");
  } finally {
    status = 401;
  }
});

mac("without a public address there's no link to give", async () => {
  const h = home();
  const r = await link(h);
  expect([r.code, r.out]).toEqual([1, ""]);
  expect(r.err).toContain("--public-host");
  expect(loginKey(h)).toBe(undefined);
});

test("a server upgraded without a link says in its log how to get one", () => {
  expect(noLinkMessage(PUB)).toContain("rolepick service link");
});
