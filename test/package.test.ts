// npx rolepick, Dec 16: the package is one bundle for plain Node, with nothing to install but itself.

import { expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import nodeStringWidth from "string-width";
import { REPO } from "../src/options.ts";
import { buildPage, minifyCss } from "../src/page.ts";
import { buildCli, README, restoreReadme, useShortReadme } from "../scripts/build.ts";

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
  expect(pkg.scripts.prepack).toBe("bun scripts/build.ts --pack");
  expect(pkg.scripts.postpack).toBe("bun scripts/build.ts --unpack");
});

/** The package as `npm pack` sees it after prepack, built once for the tests below: dist/, bin/, boards.json, LICENSE, package.json and both READMEs. */
let packRoot: Promise<string> | undefined;
function packageRoot(): Promise<string> {
  return (packRoot ??= (async () => {
    const root = mkdtempSync(join(tmpdir(), "rolepick-pkg-"));
    await buildCli(join(root, "dist"));
    await buildPage(join(root, "dist/web"));
    for (const f of ["boards.json", "bin", "LICENSE", "package.json", "README.md"]) cpSync(join(REPO, f), join(root, f), { recursive: true });
    mkdirSync(join(root, "scripts"));
    cpSync(README.short, join(root, "scripts/package-readme.md"));
    return root;
  })());
}

test("npm gets a short README; the repo keeps its guide, even after a pack that died halfway", () => {
  const short = readFileSync(README.short, "utf8");
  const lines = short.trimEnd().split("\n").length;
  expect(lines).toBeGreaterThanOrEqual(40);
  expect(lines).toBeLessThanOrEqual(60);
  for (const must of ["npx rolepick", "bunx rolepick", "Node", "22", "Context.dev", "Anthropic", "OpenRouter", "only on this computer", "rolepick keys", "rolepick profile", "rolepick web", "rolepick screen", "rolepick resume", "~/.rolepick", "MIT", "https://github.com/handshek/job-screener"]) expect([must, short.includes(must)]).toEqual([must, true]);
  expect(short).not.toMatch(/[—·]/);

  const dir = mkdtempSync(join(tmpdir(), "rolepick-readme-"));
  const r = { repo: join(dir, "README.md"), kept: join(dir, ".README.full.md"), short: README.short };
  cpSync(README.repo, r.repo);
  const guide = readFileSync(README.repo, "utf8");
  useShortReadme(r);
  expect(readFileSync(r.repo, "utf8")).toBe(short);
  useShortReadme(r); // prepack again, with no postpack between: the guide isn't lost
  restoreReadme(r);
  expect(readFileSync(r.repo, "utf8")).toBe(guide);
  expect(readdirSync(dir)).toEqual(["README.md"]);
  restoreReadme(r); // postpack with nothing swapped
  expect(readFileSync(r.repo, "utf8")).toBe(guide);
});

test("the stylesheets served as written lose only comments and spacing", () => {
  // With every comment, space and closing ; gone from both, the source and what ships are the same text.
  const bare = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, "").replace(/;}/g, "}");
  for (const f of ["web/components/quartz/tokens.css", "web/app/pine.css", "web/app/app.css"]) {
    const src = readFileSync(join(REPO, f), "utf8");
    const min = minifyCss(src);
    expect([f, min.includes("/*")]).toEqual([f, false]);
    expect(bare(min)).toBe(bare(src));
    expect(min.length).toBeLessThan(src.length * 0.85);
  }
  // A string keeps its spaces and the characters around which spaces are dropped; a comment between two words still parts them.
  expect(minifyCss(`a /* x */ b {\n  c: url("x, y ; } z") ;\n}\n/* end */\nd,  e > f { --g: 1px/**/solid; }`)).toBe(`a b{c: url("x, y ; } z")}d,e > f{--g: 1px solid}`);
});

test(
  "the packed tarball holds the short README and comment-free CSS",
  async () => {
    if (!Bun.which("npm")) return;
    const root = await packageRoot();
    const r = { repo: join(root, "README.md"), kept: join(root, ".README.full.md"), short: join(root, "scripts/package-readme.md") };
    useShortReadme(r);
    const out = mkdtempSync(join(tmpdir(), "rolepick-tgz-"));
    const pack = Bun.spawnSync(["npm", "pack", "--ignore-scripts", "--json", "--pack-destination", out], { cwd: root });
    restoreReadme(r);
    expect(pack.exitCode).toBe(0);
    const [info] = JSON.parse(pack.stdout.toString()) as { filename: string; files: { path: string }[] }[];
    const files = info!.files.map((f) => f.path).sort();
    expect(files.filter((f) => !f.startsWith("dist/web/chunk-")).sort()).toEqual(["LICENSE", "README.md", "bin/rolepick.js", "boards.json", "dist/cli.js", "dist/web/app.css", expect.stringMatching(/^dist\/web\/favicon-.*\.svg$/), "dist/web/index.html", "dist/web/pine.css", "dist/web/quartz-tokens.css", "package.json"]);
    Bun.spawnSync(["tar", "-xzf", join(out, info!.filename), "-C", out]);
    expect(readFileSync(join(out, "package/README.md"), "utf8")).toBe(readFileSync(README.short, "utf8"));
    for (const css of ["quartz-tokens.css", "pine.css", "app.css"]) expect([css, readFileSync(join(out, "package/dist/web", css), "utf8").includes("/*")]).toEqual([css, false]);
    expect(readFileSync(r.repo, "utf8")).toBe(readFileSync(README.repo, "utf8"));
  },
  60_000,
);

test("Node counts a string's columns as Bun does, for everything the terminal draws", () => {
  const samples = ["plain", "✔ ✖ • … ❯ ◉ ◯ ↑↓", "┌─┬─┐ ╞═╡", "＋ Add", "日本語", "😀 🔍", "\x1b[1mbold\x1b[22m", "\x1b]8;;https://a.example\x07Apply ↗\x1b]8;;\x07", "é (e + ́)", ""];
  for (const s of samples) expect([s, nodeStringWidth(s)]).toEqual([s, Bun.stringWidth(s)]);
});

test(
  "the built package runs on plain Node with no node_modules: help, and the page with its API",
  async () => {
    const node = Bun.which("node");
    if (!node) return; // nothing to prove without Node
    const root = await packageRoot();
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
