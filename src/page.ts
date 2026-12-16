// The web page as files: built from web/ when the server starts (and again when web/ changes), and
// served from the built folder. The server (server.ts) asks for a build and hands requests for
// anything outside /api/ to pageFile. An installed package has no web/: it serves the page built when
// it was packed (PREBUILT, see scripts/build-page.ts).

import { join, normalize } from "node:path";
import { existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { REPO } from "./options.ts";
import { fileResponse } from "./runtime.ts";

/** Where the page is built. */
export const DIST = join(REPO, ".web-dist");

/** The page built when the package was packed. */
export const PREBUILT = join(REPO, "dist/web");

/** A checkout has the page's source and builds it; an installed package has only PREBUILT. */
export const PAGE_SOURCE = existsSync(join(REPO, "web/index.html"));

/**
 * Stylesheets served as written (less comments and spacing: minifyCss), after the built CSS. Tailwind's build
 * rewrites color-mix() for older browsers and drops some of it (the primary button's lit gradient, the secondary hover), so Quartz's
 * tokens load again untouched, then the Pine palette on top. Neither file holds Tailwind directives.
 */
const RAW_CSS = [
  ["quartz-tokens.css", "web/components/quartz/tokens.css"],
  ["pine.css", "web/app/pine.css"],
  ["app.css", "web/app/app.css"],
] as const;

/**
 * Builds web/ into `out`: one HTML file, its script and its CSS (Tailwind), plus RAW_CSS. It builds
 * next to `out` and swaps the folder in at the end, so a page loading during a rebuild never sees a
 * half-written one. Its links are from the root, so a page opened at /runs/<time> loads them too.
 * The HTML carries a build id (a hash of what the page loads): an open page compares it with the
 * server's and reloads when they differ.
 */
export async function buildPage(out = DIST): Promise<string> {
  const next = `${out}-next`;
  rmSync(next, { recursive: true, force: true });
  // Tailwind is only there to build with: an installed package doesn't have it.
  const { default: tailwind } = await import("bun-plugin-tailwind");
  const r = await Bun.build({ entrypoints: [join(REPO, "web/index.html")], outdir: next, publicPath: "/", plugins: [tailwind], minify: true, target: "browser", define: { "process.env.NODE_ENV": JSON.stringify("production") } });
  if (!r.success) throw new Error(`the page didn't build:\n${r.logs.map(String).join("\n")}`);
  const hash = createHash("sha1");
  for (const [name, src] of RAW_CSS) {
    const css = minifyCss(readFileSync(join(REPO, src), "utf8"));
    writeFileSync(join(next, name), css);
    hash.update(css);
  }
  const html = join(next, "index.html");
  const built = readFileSync(html, "utf8");
  hash.update(built); // names the hashed script and CSS files, so it changes when they do
  const links = RAW_CSS.map(([name]) => `<link rel="stylesheet" href="/${name}">`).join("");
  writeFileSync(html, built.replace("</head>", `<meta name="build" content="${hash.digest("hex").slice(0, 12)}">${links}</head>`));
  const old = `${out}-old`;
  rmSync(old, { recursive: true, force: true });
  if (existsSync(out)) renameSync(out, old);
  renameSync(next, out);
  rmSync(old, { recursive: true, force: true }); // old chunks would pile up
  return out;
}

/**
 * RAW_CSS without its comments and spare whitespace, and nothing else changed: strings are kept as written, and no
 * value is rewritten. Bun's own CSS minifier isn't used: it rewrites color-mix() too (13 calls in tokens.css became 15).
 */
export function minifyCss(css: string): string {
  let out = "";
  for (let i = 0; i < css.length; ) {
    const c = css[i]!;
    if (c === "/" && css[i + 1] === "*") {
      const end = css.indexOf("*/", i + 2);
      i = end === -1 ? css.length : end + 2;
      if (!out.endsWith(" ")) out += " "; // a comment between two words still parts them
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < css.length && css[j] !== c) j += css[j] === "\\" ? 2 : 1;
      out += css.slice(i, j + 1);
      i = j + 1;
    } else if (/\s/.test(c)) {
      while (i < css.length && /\s/.test(css[i]!)) i++;
      if (!out.endsWith(" ")) out += " ";
    } else {
      out += c;
      i++;
    }
  }
  // Spaces next to { } ; and , never matter outside a string, nor a ; just before a }.
  return out
    .split(/("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/)
    .map((part, k) => (k % 2 ? part : part.replace(/ *([{};,]) */g, "$1").replace(/;}/g, "}")))
    .join("")
    .trim();
}

/** The build id written into a built page (see buildPage). */
export function buildIdOf(dist: string): string {
  try {
    return /<meta name="build" content="([^"]+)">/.exec(readFileSync(join(dist, "index.html"), "utf8"))?.[1] ?? "";
  } catch {
    return "";
  }
}

/** A file from the built page; anything else (a route like /runs/<time>, a missing file, a path out of `dist`) gets the page itself. */
export function pageFile(dist: string, path: string): Response {
  let file = "";
  try {
    file = normalize(join(dist, decodeURIComponent(path)));
  } catch {}
  if (file.startsWith(dist + "/") && existsSync(file) && statSync(file).isFile()) return fileResponse(file);
  return fileResponse(join(dist, "index.html"), { "content-type": "text/html; charset=utf-8" });
}
