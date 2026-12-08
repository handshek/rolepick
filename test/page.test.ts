// The built page as files (page.ts): which file a path gets, and the build id an open page compares.

import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildIdOf, pageFile } from "../src/page.ts";

function built() {
  const root = mkdtempSync(join(tmpdir(), "page-"));
  const dist = join(root, "dist");
  mkdirSync(join(dist, "chunks"), { recursive: true });
  writeFileSync(join(dist, "index.html"), `<html><head><meta name="build" content="abc123def456"></head></html>`);
  writeFileSync(join(dist, "chunks/app-1.js"), "console.log(1)");
  writeFileSync(join(root, "secret.txt"), "not for the page");
  return { root, dist };
}

describe("the built page", () => {
  test("a built file is served as itself", async () => {
    const { dist } = built();
    expect(await pageFile(dist, "/chunks/app-1.js").text()).toBe("console.log(1)");
  });

  test("routes, missing files and folders get the page itself, as HTML", async () => {
    const { dist } = built();
    for (const path of ["/", "/runs/2026-12-04T10-21-44-883Z", "/saved", "/missing.js", "/chunks"]) {
      const res = pageFile(dist, path);
      expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
      expect(await res.text()).toContain('content="abc123def456"');
    }
  });

  test("nothing outside the built folder, however the path is written", async () => {
    const { dist } = built();
    for (const path of ["/../secret.txt", "/%2e%2e/secret.txt", "/chunks/%2E%2E/%2E%2E/secret.txt", "/%E0%A4%A"]) {
      expect(await pageFile(dist, path).text()).not.toContain("not for the page");
    }
  });

  test("the build id is read back from the page; no page, no id", () => {
    const { root, dist } = built();
    expect(buildIdOf(dist)).toBe("abc123def456");
    expect(buildIdOf(join(root, "nowhere"))).toBe("");
  });
});
