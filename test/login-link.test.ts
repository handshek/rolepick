// `rolepick service link`, install and status as the owner runs them, in a home folder of its own. Nothing here talks to
// launchd: a launchctl that says the service is running stands in for it.

import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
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
let wait = 0; // ms before it answers there
const page = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(r) {
    if (r.headers.get("host") !== PUB) return new Response("");
    await Bun.sleep(wait);
    return new Response("", { status });
  },
});
afterAll(() => page.stop(true));

const home = (publicHost?: string) => {
  const h = mkdtempSync(join(tmpdir(), "rolepick-link-"));
  mkdirSync(join(h, "Library/LaunchAgents"), { recursive: true });
  writeFileSync(join(h, "Library/LaunchAgents", `${LABEL}.plist`), plist({ label: LABEL, bun: "bun", repo: h, port: page.port!, webArgs: [], log: join(h, "log"), publicHost }));
  return h;
};
const bin = mkdtempSync(join(tmpdir(), "rolepick-launchctl-"));
writeFileSync(join(bin, "launchctl"), `#!/bin/sh\necho "$1" >> "$HOME/launchctl"\nprintf '\\tstate = running\\n\\tpid = 1\\n'\n`, { mode: 0o755 });
const service = async (h: string, ...args: string[]) => {
  const p = Bun.spawn([process.execPath, cli, "service", ...args], { env: { ...process.env, HOME: h, PATH: `${bin}:${process.env.PATH}`, JOB_SCREENER_SERVICE_LABEL: LABEL }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  return { out: await new Response(p.stdout).text(), err: await new Response(p.stderr).text(), code: await p.exited };
};
const link = (h: string, ...args: string[]) => service(h, "link", ...args);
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

mac("status doesn't say the login is on while the version without one still runs", async () => {
  const h = home(PUB);
  expect((await service(h, "status")).out).toContain(`https://${PUB} opens with its access link`);
  status = 200;
  try {
    const r = await service(h, "status");
    expect(r.out).not.toContain("opens with its access link");
    expect(r.err).toContain("still open to everyone");
  } finally {
    status = 401;
  }
});

mac("install prints the link, and restarts a version without a login even when nothing else changed", async () => {
  const h = home(PUB);
  mkdirSync(join(h, ".config/job-screener"), { recursive: true });
  writeFileSync(join(h, ".config/job-screener/anthropic.key"), "not a real key\n");
  const install = () => service(h, "install", "--port", String(page.port), "--public-host", PUB, "--cache-only");
  const first = await install();
  expect([first.code, first.err]).toEqual([0, ""]);
  const key = loginKey(h)!;
  expect(first.out).toContain(loginLink(PUB, key));
  expect(readFileSync(join(h, "Library/LaunchAgents", `${LABEL}.plist`), "utf8")).not.toContain(key);

  const again = await install();
  expect(again.out).toContain("Already installed");
  expect(again.out).toContain(loginLink(PUB, key));
  const restarts = () => readFileSync(join(h, "launchctl"), "utf8").split("\n").filter((l) => l === "bootstrap").length;
  expect(restarts()).toBe(1);
  status = 200;
  try {
    await install();
    expect(restarts()).toBe(2);
  } finally {
    status = 401;
  }
});

// Only a 401 proves the login is on. A slow answer, a broken one or none at all proves nothing.
for (const [name, answer, ms] of [["too slow an answer", 200, 2350], ["a broken answer", 500, 0]] as const) {
  mac(`${name} isn't taken for a login: install restarts, status and link say it's unknown`, async () => {
    const h = home(PUB);
    mkdirSync(join(h, ".config/job-screener"), { recursive: true });
    writeFileSync(join(h, ".config/job-screener/anthropic.key"), "not a real key\n");
    const install = () => service(h, "install", "--port", String(page.port), "--public-host", PUB, "--cache-only");
    await install();
    const restarts = () => readFileSync(join(h, "launchctl"), "utf8").split("\n").filter((l) => l === "bootstrap").length;
    expect(restarts()).toBe(1);
    [status, wait] = [answer, ms];
    try {
      expect((await install()).out).not.toContain("Already installed");
      expect(restarts()).toBe(2);

      const shown = await service(h, "status");
      expect(shown.out).not.toContain("opens with its access link");
      expect(shown.err).toContain("Couldn't tell");

      // The link still comes: a page that's stopped or stuck is no reason to keep the owner from cancelling the old one.
      const old = loginKey(h)!;
      const next = await link(h, "--new");
      expect(next.err).toContain("Couldn't tell");
      expect(loginKey(h)).not.toBe(old);
      expect(next.out).toContain(loginLink(PUB, loginKey(h)!));
    } finally {
      [status, wait] = [401, 0];
    }
  }, 30_000);
}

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
