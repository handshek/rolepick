// npx rolepick, Dec 16: what the installed package needs to start, without the repo around it.

import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { REPO } from "../src/options.ts";

const pkg = JSON.parse(readFileSync(join(REPO, "package.json"), "utf8"));

test("src/ loads only what the package installs: a devDependency is there only to build, so it's imported when building", () => {
  const runtime = new Set(Object.keys(pkg.dependencies));
  const wrong: string[] = [];
  for (const f of readdirSync(join(REPO, "src")).filter((f) => f.endsWith(".ts"))) {
    const text = readFileSync(join(REPO, "src", f), "utf8");
    for (const m of text.matchAll(/^import (?!type )[^;]*? from "([^"]+)"/gm)) {
      const spec = m[1]!;
      if (spec.startsWith(".") || spec.startsWith("node:") || spec === "bun") continue;
      const name = spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0]!;
      if (!runtime.has(name)) wrong.push(`${f} imports ${name}: move it to dependencies, or import it inside the function that builds`);
    }
  }
  expect(wrong).toEqual([]);
});

test("the package ships the launcher, the source, the built page and the picked boards, and names both commands", () => {
  expect(pkg.name).toBe("rolepick");
  expect(pkg.private).toBeUndefined();
  expect(pkg.bin).toEqual({ rolepick: "bin/rolepick.js", "job-screener": "bin/rolepick.js" });
  expect(pkg.files).toEqual(expect.arrayContaining(["bin/", "src/", "dist/web/", "boards.json", "profile.json"]));
  expect(pkg.scripts.prepack).toContain("build-page");
  expect(pkg.dependencies.bun).toMatch(/^\d+\.\d+\.\d+$/);
});

test("under Node with no bun on the PATH, the launcher runs RolePick on the Bun the package installed", async () => {
  const node = Bun.which("node");
  if (!node) return; // nothing to prove without Node
  const p = Bun.spawn([node, join(REPO, "bin/rolepick.js"), "--help"], { env: { PATH: "/usr/bin:/bin", HOME: "/tmp" }, stdout: "pipe", stderr: "pipe" });
  const [out, code] = [await new Response(p.stdout).text(), await p.exited];
  expect(code).toBe(0);
  expect(out).toContain("Usage: rolepick");
});
