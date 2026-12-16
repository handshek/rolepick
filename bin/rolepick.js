#!/usr/bin/env node
// `npx rolepick` and `bunx rolepick` start here. RolePick runs on Bun. Under Bun this loads it in the same process.
// Under Node it runs it with the Bun that came with the package (the `bun` package on npm installs the binary for
// this platform), so a computer with only Node needs nothing else. A `bun` on the PATH is the last resort.

import { spawn } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { constants } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const cli = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "cli.ts");

if (process.versions.bun) {
  await import(cli);
} else {
  const child = spawn(findBun(), [cli, ...process.argv.slice(2)], { stdio: "inherit" });
  // Ctrl+C reaches Bun too (the terminal sends it to both), and Bun decides what it means: this process waits for it.
  process.on("SIGINT", () => {});
  for (const sig of ["SIGTERM", "SIGHUP"]) process.on(sig, () => child.kill(sig));
  child.on("error", (e) => {
    console.error(`✖ Couldn't start Bun, which RolePick runs on: ${e.message}. Install it from https://bun.sh and try again.`);
    process.exit(1);
  });
  child.on("exit", (code, signal) => process.exit(code ?? 128 + (constants.signals[signal] ?? 1)));
}

/**
 * The Bun binary the `bun` package installed for this platform. Its install script moves it from
 * @oven/bun-<os>-<arch> into bun/bin/bun.exe (a text placeholder until then); without install scripts it stays put.
 */
function findBun() {
  const os = process.platform === "win32" ? "windows" : process.platform;
  const arch = process.arch === "arm64" ? "aarch64" : process.arch;
  const exe = process.platform === "win32" ? "bun.exe" : "bun";
  const musl = os === "linux" && !process.report?.getReport?.().header?.glibcVersionRuntime;
  const names = [`@oven/bun-${os}-${arch}${musl ? "-musl" : ""}`, `@oven/bun-${os}-${arch}${musl ? "" : "-musl"}`, `@oven/bun-${os}-${arch}-baseline`];
  const here = createRequire(import.meta.url);
  const from = [here];
  try {
    const bunPackage = here.resolve("bun/package.json");
    const moved = join(dirname(bunPackage), "bin", "bun.exe");
    if (existsSync(moved) && statSync(moved).size > 1_000_000) return moved;
    from.push(createRequire(bunPackage));
  } catch {}
  for (const require of from)
    for (const name of names) {
      try {
        const file = join(dirname(require.resolve(`${name}/package.json`)), "bin", exe);
        if (existsSync(file)) return file;
      } catch {}
    }
  return "bun";
}
