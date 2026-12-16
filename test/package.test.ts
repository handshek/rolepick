// npx rolepick, Dec 16: the package is one bundle for plain Node, with nothing to install but itself.

import { expect, test } from "bun:test";
import { cpSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import nodeStringWidth from "string-width";
import { REPO } from "../src/options.ts";
import { buildPage } from "../src/page.ts";
import { buildCli } from "../scripts/build.ts";

const pkg = JSON.parse(readFileSync(join(REPO, "package.json"), "utf8"));

test("the package installs nothing else: every library is inside dist/cli.js", () => {
  expect(pkg.dependencies ?? {}).toEqual({});
  expect(pkg.optionalDependencies ?? {}).toEqual({});
  expect(pkg.engines.node).toBe(">=22"); // the AI SDK's own floor
});

test("src/ reaches Bun only through runtime.ts, which has a Node twin for each call", () => {
  const wrong: string[] = [];
  for (const f of readdirSync(join(REPO, "src")).filter((f) => f.endsWith(".ts") && f !== "runtime.ts")) {
    readFileSync(join(REPO, "src", f), "utf8")
      .split("\n")
      .forEach((line, i) => {
        if (/^\s*(\/\/|\*)/.test(line)) return;
        // Bun.build makes the page; the package ships it built and never calls it (page.ts).
        if (/\bBun\.(?!build\b)\w+|import\.meta\.(dir|path)\b/.test(line)) wrong.push(`${f}:${i + 1}: use src/runtime.ts (or import.meta.url), so the Node bundle runs it`);
      });
  }
  expect(wrong).toEqual([]);
});

test("the owner's profile.json is not in the package, nor runs, data, keys or .env", () => {
  expect(pkg.files).toEqual(["bin/", "dist/", "boards.json"]);
  expect(pkg.license).toBe("MIT");
  expect(readFileSync(join(REPO, "LICENSE"), "utf8")).toStartWith("MIT License");
  expect(pkg.bin).toEqual({ rolepick: "bin/rolepick.js", "job-screener": "bin/rolepick.js" });
  expect(pkg.scripts.prepack).toBe("bun scripts/build.ts");
});

test("Node counts a string's columns as Bun does, for everything the terminal draws", () => {
  const samples = ["plain", "✔ ✖ • … ❯ ◉ ◯ ↑↓", "┌─┬─┐ ╞═╡", "＋ Add", "日本語", "😀 🔍", "\x1b[1mbold\x1b[22m", "\x1b]8;;https://a.example\x07Apply ↗\x1b]8;;\x07", "é (e + ́)", ""];
  for (const s of samples) expect([s, nodeStringWidth(s)]).toEqual([s, Bun.stringWidth(s)]);
});

test(
  "the built package runs on plain Node with no node_modules: help, and the page with its API",
  async () => {
    const node = Bun.which("node");
    if (!node) return; // nothing to prove without Node
    const root = mkdtempSync(join(tmpdir(), "rolepick-pkg-"));
    await buildCli(join(root, "dist"));
    await buildPage(join(root, "dist/web"));
    cpSync(join(REPO, "boards.json"), join(root, "boards.json"));
    cpSync(join(REPO, "bin"), join(root, "bin"), { recursive: true });
    const env = { PATH: "/usr/bin:/bin", HOME: root, ROLEPICK_HOME: join(root, "data"), CONTEXT_DEV_API_KEY: "x", ANTHROPIC_API_KEY: "x", BROWSER: "none" };

    // Bun runs it too (bunx), and reads it as UTF-8: no `// @bun` mark (live: › came out as â€º under bunx).
    expect(readFileSync(join(root, "dist/cli.js"), "utf8").split("\n", 2)).toEqual(["#!/usr/bin/env node", expect.not.stringContaining("@bun")]);
    const help = Bun.spawnSync([node, join(root, "bin/rolepick.js"), "--help"], { env });
    expect(help.exitCode).toBe(0);
    expect(help.stdout.toString()).toContain("Usage: rolepick");

    const probe = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
    const port = probe.port!;
    probe.stop(true);
    const web = Bun.spawn([node, join(root, "bin/rolepick.js"), "web"], { env: { ...env, JOB_SCREENER_PORT: String(port) }, stdout: "pipe", stderr: "pipe" });
    try {
      const url = `http://localhost:${port}`;
      let page: Response | undefined;
      for (let i = 0; i < 100 && !page; i++) page = await fetch(url).catch(() => Bun.sleep(100).then(() => undefined));
      expect(page?.status).toBe(200);
      expect(await page!.text()).toContain('<meta name="build"');
      const state = (await (await fetch(`${url}/api/state`)).json()) as { boards: unknown[] };
      expect(state.boards.length).toBeGreaterThan(10);
      expect((await fetch(`${url}/api/run/stop`, { method: "POST", headers: { origin: "http://evil.example" } })).status).toBe(403);
    } finally {
      // Ctrl+C in a terminal reaches the supervisor and its worker alike.
      const worker = Bun.spawnSync(["pgrep", "-P", String(web.pid)]).stdout.toString().trim().split("\n").filter(Boolean).map(Number);
      for (const pid of [web.pid, ...worker]) process.kill(pid, "SIGINT");
      await web.exited;
    }
  },
  60_000,
);
