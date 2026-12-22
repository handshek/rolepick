#!/usr/bin/env node
// Drives `rolepick web` in headless Chrome the way the owner uses it, and writes proof to an evidence folder.
// Run it through web.sh, or by hand once web-start.sh is up:
//   node drive-web.mjs --url http://localhost:4406 --out <dir> --root <repo> --modules <node_modules with puppeteer-core>
//     [--widths 1440,390] [--themes light,dark] [--run] [--board "We Work Remotely · Front-end"]
// Each pass (one width, one theme): home, the past-runs menu, /runs, one run's results (/runs/<time>), its job
// drawer, the saved-jobs menu, /saved. Every screen gets a screenshot and a sideways-scroll check. --run then starts a
// cache-only run from home with one board and follows it to its results. Chrome gets a fresh temporary profile, so
// the owner's localStorage (saved jobs, theme) is never read or written.
// Exit: 0 all checks passed; 1 a check failed; 3 all checks passed but the model refused the run started by --run.

import { createRequire } from "node:module";
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1) return fallback;
  const v = process.argv[i + 1];
  return v === undefined || v.startsWith("--") ? true : v;
};
const BASE = String(arg("url", "")).replace(/\/$/, "");
const OUT = arg("out");
const ROOT = arg("root");
const MODULES = arg("modules");
const WIDTHS = String(arg("widths", "1440,390")).split(",").map(Number);
const THEMES = String(arg("themes", "light,dark")).split(",");
const RUN = arg("run", false) === true;
const BOARD = String(arg("board", "We Work Remotely · Front-end"));
const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
if (!BASE || !OUT || !ROOT || !MODULES) {
  console.error("usage: drive-web.mjs --url <http://localhost:PORT> --out <dir> --root <repo> --modules <node_modules>");
  process.exit(2);
}
if (/:4317\b/.test(BASE)) {
  console.error("refusing to drive port 4317: that is the owner's server");
  process.exit(2);
}
const puppeteer = createRequire(join(MODULES, "noop.js"))("puppeteer-core");
mkdirSync(join(OUT, "shots"), { recursive: true });

const checks = [];
const shots = [];
const problems = []; // console errors, page errors, failed requests
const check = (name, ok, detail = "") => {
  checks.push({ name, ok: !!ok, detail });
  console.log(`${ok ? "ok  " : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  return !!ok;
};

const profile = mkdtempSync(join(tmpdir(), "job-screener-verify-profile-"));
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  userDataDir: profile,
  args: ["--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-sync"],
});

let current = "";
async function newPage(width) {
  const page = await browser.newPage();
  const mobile = width < 640;
  await page.setViewport({ width, height: mobile ? 844 : 900, deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile });
  // "Failed to load resource" repeats a response the handler below already judged (icons 404 on purpose).
  page.on("console", (m) => m.type() === "error" && !/^Failed to load resource/.test(m.text()) && problems.push(`[${current}] console: ${m.text()}`));
  page.on("pageerror", (e) => problems.push(`[${current}] page error: ${e.message}`));
  page.on("response", (r) => {
    const u = new URL(r.url());
    // A board without a favicon answers 404 on purpose.
    if (r.status() >= 400 && !u.pathname.startsWith("/api/icon")) problems.push(`[${current}] ${r.status()} ${r.request().method()} ${u.pathname}`);
  });
  return page;
}

/** Waits for entrance animations and transitions to end, so a screenshot shows the settled screen. */
async function settle(page) {
  await page
    .waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Infinity), { timeout: 4000, polling: 100 })
    .catch(() => {});
  await new Promise((r) => setTimeout(r, 120));
}

/** No sideways scroll: the page is no wider than the window. Names the widest offenders when it is. */
async function noSideways(page, label) {
  const r = await page.evaluate(() => {
    const cw = document.documentElement.clientWidth;
    const sw = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth);
    const wide = [...document.querySelectorAll("body *")]
      .filter((el) => el.getBoundingClientRect().right > cw + 1 && getComputedStyle(el).position !== "fixed")
      .slice(0, 3)
      .map((el) => `${el.tagName.toLowerCase()}${el.className && typeof el.className === "string" ? "." + el.className.split(" ").slice(0, 2).join(".") : ""}`);
    return { cw, sw, wide };
  });
  return check(`${label}: no sideways scroll`, r.sw <= r.cw, `scrollWidth ${r.sw}, window ${r.cw}${r.sw > r.cw ? `, wide: ${r.wide.join(", ")}` : ""}`);
}

async function shot(page, name, what, fullPage = false) {
  const file = join(OUT, "shots", `${name}.png`);
  await page.screenshot({ path: file, fullPage });
  shots.push({ file, what });
}

const path = (page) => page.evaluate(() => location.pathname);
const theme = (page) => page.evaluate(() => document.documentElement.dataset.theme);

/** Picks the theme with the top bar's last button, as the owner does. It has no name until hover. */
async function setTheme(page, want) {
  if ((await theme(page)) !== want) await (await page.$$("header button")).at(-1).click();
  await page.waitForFunction((t) => document.documentElement.dataset.theme === t, { timeout: 3000 }, want);
}

/** Opens one of the top bar's two menus (0: saved jobs, 1: past runs) and returns its text. */
async function openMenu(page, index, label) {
  const triggers = await page.$$('header [aria-haspopup="menu"]');
  await triggers[index].click();
  await page.waitForFunction((l) => [...document.querySelectorAll('[role="menu"]')].some((m) => m.textContent.includes(l)), { timeout: 4000 }, label);
  if (label === "Past runs") await page.waitForFunction(() => !document.querySelector('[role="menu"]')?.textContent.includes("Loading the runs"), { timeout: 8000 });
  await settle(page);
  return page.$eval('[role="menu"]', (m) => m.innerText);
}

async function clickMenuLink(page, href) {
  await page.click(`[role="menu"] a[href="${href}"]`);
  await page.waitForFunction((h) => location.pathname === h, { timeout: 4000 }, href);
  await page.waitForFunction(() => !document.querySelector('[role="menu"]'), { timeout: 4000 }).catch(() => {});
}

// The page keeps an event stream open (/api/run/events), so never wait for network idle: wait for "load" and a selector.

// The run to open: the newest with an Apply, else the newest with any job.
const runs = await (await fetch(`${BASE}/api/runs`)).json();
const withJobs = runs.filter((r) => r.apply + r.maybe + r.skip > 0);
const pick = withJobs.find((r) => r.apply > 0) ?? withJobs[0];
check("a past run with jobs to open", pick, pick ? `${pick.dir}: ${pick.apply} apply, ${pick.maybe} maybe, ${pick.skip} skip` : `${runs.length} runs, none with jobs`);
const runHref = pick ? `/runs/${encodeURIComponent(pick.dir)}` : "";

/** "/" shows the server's last run once one ran; New run goes back to the search, as it does for the owner. */
async function goHome(page) {
  await page.waitForFunction(() => document.querySelector('section[aria-labelledby="boards-title"] li') || document.querySelector('[aria-label="This run"]') || document.querySelector('[aria-label="Progress"]'), { timeout: 15000 });
  if (await page.$('[aria-label="Progress"]')) throw new Error("a run is going on this server; wait for it or restart the server");
  if (!(await page.$('section[aria-labelledby="boards-title"] li'))) await page.click("::-p-aria([name='New run'][role='button'])");
  await page.waitForSelector('section[aria-labelledby="boards-title"] li', { timeout: 5000 });
}

let savedRole = "";
async function pass(width, want, first) {
  const tag = `${width}-${want}`;
  const page = await newPage(width);
  try {
    // Home: the search bar and the boards.
    current = `${tag} home`;
    await page.goto(`${BASE}/`, { waitUntil: "load" });
    await goHome(page);
    await setTheme(page, want);
    check(`${tag} theme is ${want}`, (await theme(page)) === want);
    if (first) {
      await page.reload({ waitUntil: "load" });
      await goHome(page);
      check(`${tag} theme choice survives a reload`, (await theme(page)) === want);
    }
    const boards = await page.$$eval('section[aria-labelledby="boards-title"] li', (l) => l.length);
    check(`${tag} home lists boards and the search bar`, boards > 0 && (await page.$('form[aria-label="Search"]')), `${boards} boards`);
    await settle(page);
    await noSideways(page, `${tag} home`);
    await shot(page, `${tag}-home`, `Home at ${width}px, ${want}: search bar and boards`, true);

    // Past runs menu, then /runs.
    current = `${tag} runs menu`;
    const runsMenu = await openMenu(page, 1, "Past runs");
    check(`${tag} past runs menu lists runs`, /View all runs/.test(runsMenu) && !/No runs yet/.test(runsMenu));
    await shot(page, `${tag}-menu-runs`, `Past runs menu (clock) at ${width}px, ${want}`);
    await clickMenuLink(page, "/runs");
    current = `${tag} /runs`;
    await page.waitForSelector('[aria-label="Past runs"] a[href^="/runs/"]', { timeout: 8000 });
    const showAll = await page.$("::-p-aria([name='Show all runs'][role='button'])");
    if (showAll) await showAll.click();
    const listed = await page.$$eval('[aria-label="Past runs"] a[href^="/runs/"]', (a) => a.length);
    check(`${tag} /runs lists every run`, listed === runs.length, `${listed} of ${runs.length}`);
    await settle(page);
    await noSideways(page, `${tag} /runs`);
    await shot(page, `${tag}-runs`, `/runs at ${width}px, ${want}: every past run`, true);

    if (!pick) return;
    // One run's results, opened from the list.
    current = `${tag} ${runHref}`;
    await page.$eval(`a[href="${runHref}"]`, (a) => a.scrollIntoView({ block: "center" }));
    await page.click(`a[href="${runHref}"]`);
    await page.waitForFunction((h) => location.pathname === h, { timeout: 4000 }, runHref);
    await page.waitForSelector('[aria-label="This run"]', { timeout: 10000 });
    const title = await page.$eval("main h1", (h) => h.textContent);
    const jobRows = await page.$$eval("main tr[aria-label*=' at ']", (c) => c.length);
    check(`${tag} results show the run`, jobRows > 0, `"${title}", ${jobRows} rows`);
    await settle(page);
    await noSideways(page, `${tag} results`);
    await shot(page, `${tag}-results`, `Results of ${pick.dir} at ${width}px, ${want}`, true);

    // The job drawer from the first row, clicked on its title.
    current = `${tag} drawer`;
    await page.click("main tr[aria-label*=' at '] td");
    await page.waitForSelector('[role="dialog"]', { visible: true, timeout: 5000 });
    check(`${tag} the open job's row is highlighted`, await page.$("main tr[aria-current='true']"));
    await settle(page);
    const role = await page.$eval('[role="dialog"] h2', (h) => h.textContent);
    check(`${tag} job drawer opens with the job`, role, role);
    await noSideways(page, `${tag} drawer`);
    await shot(page, `${tag}-drawer`, `Job drawer (${role}) at ${width}px, ${want}`);
    if (first) {
      // Save from the drawer: the button presses and the job lands in this browser's localStorage.
      const saveBtn = '[role="dialog"] button[aria-pressed]';
      const before = await page.$eval(saveBtn, (b) => b.getAttribute("aria-pressed"));
      if (before === "true") {
        await page.click(saveBtn);
        await page.waitForFunction((s) => document.querySelector(s)?.getAttribute("aria-pressed") === "false", { timeout: 3000 }, saveBtn);
      }
      await page.click(saveBtn);
      await page.waitForFunction((s) => document.querySelector(s)?.getAttribute("aria-pressed") === "true", { timeout: 3000 }, saveBtn);
      const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("job-screener.saved-jobs") ?? "[]").map((j) => j.job?.role));
      check(`${tag} Save in the drawer stores the job in localStorage`, stored.includes(role), `${stored.length} saved`);
      savedRole = role;
    }
    await page.keyboard.press("Escape");
    await page.waitForSelector('[role="dialog"]', { hidden: true, timeout: 4000 });
    check(`${tag} Escape closes the drawer`, true);

    // Saved jobs menu, then /saved.
    current = `${tag} saved menu`;
    const savedMenu = await openMenu(page, 0, "Saved jobs");
    check(`${tag} saved jobs menu lists the saved job`, !savedRole || savedMenu.includes(savedRole), savedRole);
    await shot(page, `${tag}-menu-saved`, `Saved jobs menu (bookmark) at ${width}px, ${want}`);
    await clickMenuLink(page, "/saved");
    current = `${tag} /saved`;
    await page.waitForFunction(() => document.querySelector("main h1")?.textContent === "Saved jobs", { timeout: 4000 });
    const savedCards = await page.$$eval("main [aria-label*=' at ']", (c) => c.map((x) => x.getAttribute("aria-label")));
    check(`${tag} /saved shows the saved job`, !savedRole || savedCards.some((l) => l.startsWith(`${savedRole} at `)), `${savedCards.length} cards`);
    await settle(page);
    await noSideways(page, `${tag} /saved`);
    await shot(page, `${tag}-saved`, `/saved at ${width}px, ${want}`, true);

    if (first) {
      // A copied link to a run opens straight onto its results.
      current = `${tag} deep link`;
      await page.goto(`${BASE}${runHref}`, { waitUntil: "load" });
      await page.waitForSelector('[aria-label="This run"]', { timeout: 10000 });
      check(`${tag} ${runHref} opens directly (reload or copied link)`, (await path(page)) === runHref);
    }
  } catch (e) {
    check(`${tag} pass finished`, false, `${current}: ${e.message.split("\n")[0]}`);
    await shot(page, `${tag}-error`, `Where the ${tag} pass stopped`).catch(() => {});
  } finally {
    await page.close();
  }
}

/** Starts a cache-only run from home with one board and follows it to its results. */
async function startRun() {
  const page = await newPage(1440);
  const tag = "run";
  try {
    current = "run home";
    await page.goto(`${BASE}/`, { waitUntil: "load" });
    await goHome(page);
    await setTheme(page, "light");
    // Untick every board with the boards header's button, then tick one.
    for (let i = 0; i < 2; i++) {
      const label = await page.$eval("[aria-labelledby='boards-title'] .flex.gap-1 button", (b) => b.textContent.trim());
      if (label === "Clear all") break;
      await page.click("::-p-aria([name='Tick all'][role='button'])");
    }
    await page.click("::-p-aria([name='Clear all'][role='button'])");
    // Its accessible name comes from the card's label, so match the checkbox's own aria-label attribute.
    await page.click(`[role="checkbox"][aria-label="${BOARD}"]`);
    const count = await page.$eval("#boards-title", (h) => h.innerText.replace(/\s+/g, " "));
    check(`${tag} one board ticked`, /\b1 of \d+/.test(count), count.trim());
    await settle(page);
    await shot(page, "run-1-home", `Home with only ${BOARD} ticked, before Find jobs`, true);
    const before = new Set(readdirSync(join(ROOT, "runs")));
    await page.click('form[aria-label="Search"] button[type="submit"]');
    current = "run running";
    await page.waitForFunction(() => document.querySelector('[aria-label="Progress"]') || document.querySelector('[aria-label="This run"]') || /The run failed|The run didn't start/.test(document.body.innerText), { timeout: 15000 });
    if (await page.$('[aria-label="Progress"]')) {
      await shot(page, "run-2-running", "The run in progress");
      check(`${tag} the running screen shows`, true);
    }
    current = "run results";
    await page.waitForFunction(() => document.querySelector('[aria-label="This run"]') || /The run failed|The run didn't start/.test(document.body.innerText), { timeout: 240000, polling: 500 });
    await settle(page);
    const text = await page.$eval("main", (m) => m.innerText);
    const failed = /The run failed/.test(text);
    const error = failed ? (await page.$$eval('[role="alert"], [data-slot="alert"]', (a) => a.map((x) => x.innerText).join(" | "))) : "";
    await noSideways(page, `${tag} results`);
    await shot(page, "run-3-results", failed ? "The run's end: it failed (alert shows why)" : "The run's results", true);
    const made = readdirSync(join(ROOT, "runs")).filter((d) => !before.has(d) && /^20/.test(d));
    check(`${tag} wrote a run folder`, made.length === 1, made.join(", "));
    if (made.length) {
      const trace = readFileSync(join(ROOT, "runs", made[0], "trace.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
      const reads = trace.filter((e) => e.kind === "web");
      check(`${tag} every page read came from .cache/web`, reads.every((e) => e.cached === true), `${reads.length} reads`);
      const credits = reads.reduce((n, e) => n + (e.credits ?? 0), 0);
      check(`${tag} 0 Context.dev credits`, credits === 0, `${credits}`);
      const runError = trace.find((e) => e.kind === "run_error")?.error;
      return { dir: made[0], failed, error: runError ?? error, modelRefused: !!runError && /credit balance|API key|authentication|Anthropic|overloaded|rate limit/i.test(runError) };
    }
    return { failed, error };
  } catch (e) {
    check(`${tag} finished`, false, `${current}: ${e.message.split("\n")[0]}`);
    await shot(page, "run-error", "Where the run step stopped").catch(() => {});
    return { failed: true, error: e.message };
  } finally {
    await page.close();
  }
}

let first = true;
for (const width of WIDTHS)
  for (const want of THEMES) {
    console.log(`\n== ${width}px ${want}`);
    await pass(width, want, first);
    first = false;
  }
let run;
if (RUN) {
  console.log("\n== run from home");
  run = await startRun();
  if (run.failed && run.modelRefused) console.log(`note  the run ended failed because the model refused: ${run.error}\n      The app did its part (cache, page, failure shown). Report this; it is not a pass of the run's results.`);
  else check("run finished without an error", !run.failed, run.error ?? "");
}

await browser.close();
rmSync(profile, { recursive: true, force: true });
const failed = checks.filter((c) => !c.ok);
const summary = { url: BASE, at: new Date().toISOString(), widths: WIDTHS, themes: THEMES, run, checks, shots, problems, passed: checks.length - failed.length, failed: failed.length };
writeFileSync(join(OUT, "summary.json"), JSON.stringify(summary, null, 2));
const md = [
  `# Web verification, ${summary.at}`,
  "",
  `${summary.passed} checks passed, ${summary.failed} failed. Server ${BASE}.`,
  run ? `\nRun from home: ${run.failed ? `failed: ${run.error}` : "finished"}${run.dir ? ` (runs/${run.dir})` : ""}` : "",
  "",
  "## Checks",
  ...checks.map((c) => `- ${c.ok ? "ok" : "FAIL"} ${c.name}${c.detail ? ` (${c.detail})` : ""}`),
  "",
  "## Screenshots",
  ...shots.map((s) => `- ${s.file}: ${s.what}`),
  "",
  "## Console errors, page errors, failed requests",
  ...(problems.length ? problems.map((p) => `- ${p}`) : ["- none"]),
  "",
].join("\n");
writeFileSync(join(OUT, "summary.md"), md);
console.log(`\n${summary.passed} passed, ${summary.failed} failed, ${shots.length} screenshots, ${problems.length} console/network problems`);
if (problems.length) console.log(problems.map((p) => `  ${p}`).join("\n"));
console.log(`evidence ${OUT}`);
// 3 mirrors terminal.sh: every check passed, but the model refused, so the run's own results weren't seen.
process.exit(failed.length ? 1 : run?.modelRefused ? 3 : 0);
