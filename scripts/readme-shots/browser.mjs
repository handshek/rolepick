// Shared by the capture scripts: argument parsing and a headless Chrome with a fresh profile, light theme.
import { createRequire } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export function args(required) {
  const out = {};
  for (let i = 2; i < process.argv.length; i++) {
    const a = process.argv[i];
    if (!a.startsWith("--")) continue;
    const v = process.argv[i + 1];
    out[a.slice(2)] = v === undefined || v.startsWith("--") ? true : (i++, v);
  }
  const missing = required.filter((r) => out[r] === undefined);
  if (missing.length) {
    console.error(`missing: ${missing.map((m) => `--${m}`).join(" ")}`);
    process.exit(2);
  }
  return out;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** puppeteer-core from PUPPETEER_NODE_MODULES (shoot.sh sets it). */
export async function launch() {
  const mods = process.env.PUPPETEER_NODE_MODULES;
  if (!mods) throw new Error("set PUPPETEER_NODE_MODULES to a node_modules folder holding puppeteer-core");
  const puppeteer = createRequire(join(mods, "noop.js"))("puppeteer-core");
  return puppeteer.launch({
    executablePath: process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    headless: true,
    userDataDir: mkdtempSync(join(tmpdir(), "rolepick-shots-profile-")),
    args: ["--no-first-run", "--hide-scrollbars", "--allow-file-access-from-files"],
  });
}

/** Sets the viewport and the light theme; motion is reduced so screenshots show settled screens. */
export async function view(page, w, h, dpr, mobile = false) {
  await page.setViewport({ width: w, height: h, deviceScaleFactor: dpr, isMobile: mobile, hasTouch: mobile });
  await page.emulateMediaFeatures([
    { name: "prefers-color-scheme", value: "light" },
    { name: "prefers-reduced-motion", value: "reduce" },
  ]);
}

export async function settle(page) {
  await page
    .waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Infinity), { timeout: 5000, polling: 100 })
    .catch(() => {});
  await sleep(400);
}
