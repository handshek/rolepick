#!/usr/bin/env node
// `rolepick` and `job-screener`. The package runs its bundle, dist/cli.js, on Node or on Bun (`bunx rolepick`).
// A checkout has src/ and runs it on Bun, as `bun src/cli.ts` would: under Node, with the `bun` on the PATH.

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const src = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "cli.ts");

if (!existsSync(src)) await import("../dist/cli.js");
else if (process.versions.bun) await import(pathToFileURL(src).href);
else {
  const child = spawn("bun", [src, ...process.argv.slice(2)], { stdio: "inherit" });
  process.on("SIGINT", () => {}); // the terminal sends Ctrl+C to Bun too, and Bun decides what it means
  child.on("error", () => {
    console.error("✖ A checkout of RolePick runs on Bun: install it from https://bun.sh");
    process.exit(1);
  });
  child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
}
