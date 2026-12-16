// Builds what the package ships (`npm pack` runs it first, as prepack): the CLI as one file for Node, with every
// dependency inside it (dist/cli.js), and the page as static files (dist/web). An installed RolePick has no
// node_modules of its own, no web/ source and no Tailwind: it runs on plain Node, or on Bun for `bunx rolepick`.

import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildPage, PREBUILT } from "../src/page.ts";
import { REPO } from "../src/options.ts";

/** The CLI bundle, into `outdir` as cli.js. */
export async function buildCli(outdir = join(REPO, "dist")): Promise<string> {
  rmSync(join(outdir, "cli.js"), { force: true });
  const r = await Bun.build({
    entrypoints: [join(REPO, "src/cli.ts")],
    outdir,
    naming: "cli.js",
    target: "node",
    format: "esm",
    minify: true,
    // Imported only to build the page, which the package never does (page.ts).
    external: ["bun-plugin-tailwind"],
  });
  if (!r.success) throw new Error(`the CLI didn't build:\n${r.logs.map(String).join("\n")}`);
  // The entry's `#!/usr/bin/env bun` makes Bun mark the bundle `// @bun`: already built for Bun, so Bun runs it
  // without reading it as UTF-8 and every non-ASCII character (› • ✔) comes out garbled under `bunx`. It's a
  // bundle for Node; Bun reads that like any other file.
  const file = join(outdir, "cli.js");
  const text = readFileSync(file, "utf8").replace(/^(#![^\n]*\n)?(\/\/ @bun[^\n]*\n)?/, "#!/usr/bin/env node\n");
  writeFileSync(file, text);
  return file;
}

if (import.meta.main) {
  await buildPage(PREBUILT);
  console.log(`Built the page into ${PREBUILT}`);
  console.log(`Built the CLI into ${await buildCli()}`);
}
