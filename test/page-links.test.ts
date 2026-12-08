// The page is served at /, /saved, /runs and /runs/<time>. A relative link ("./chunk.js") in the built HTML
// resolves against the path, so at /runs/<time> it asks for /runs/chunk.js and the page loads blank. ff3f66a fixed
// that by building with publicPath "/" and writing the extra CSS links from the root (buildPage in src/server.ts).

import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildPage } from "../src/server.ts";

test("every script and stylesheet the built page loads is linked from the root", async () => {
  const dir = mkdtempSync(join(tmpdir(), "job-screener-page-"));
  try {
    const out = join(dir, "dist");
    await buildPage(out);
    const html = readFileSync(join(out, "index.html"), "utf8");
    const links = [...html.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)="([^"]+)"/g)].map((m) => m[1]!);
    expect(links.length).toBeGreaterThanOrEqual(3); // the script, Tailwind's CSS, Quartz's raw CSS

    const relative = links
      .filter((l) => !l.startsWith("/") || l.startsWith("//"))
      .map((l) => `${l} breaks /runs/<time>: buildPage in src/server.ts builds with publicPath "/" and writes links as "/name"`);
    expect(relative).toEqual([]);
    for (const l of links) expect(existsSync(join(out, l))).toBe(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30_000);
