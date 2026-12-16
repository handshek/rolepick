// Screenshots of a past run and the home page from a running `rolepick web --cache-only`.
// usage: node capture-web.mjs --base http://localhost:4406 --out <dir> --run <runs/ folder name> [--row 1]
// Writes results.png, results-drawer.png (1512 x 982 at 2x), phone-results.png, phone-drawer.png (402 x 820 at 3x),
// home.png and picker-roles.png. --row picks the job whose drawer opens (0 is the first).
import { join } from "node:path";
import { mkdirSync } from "node:fs";
import { args, launch, view, settle, sleep } from "./browser.mjs";

const a = args(["base", "out", "run"]);
const row = Number(a.row ?? 1);
mkdirSync(a.out, { recursive: true });
const browser = await launch();
const page = await browser.newPage();
page.on("pageerror", (e) => console.error("page error:", e.message));
const shot = (name) => page.screenshot({ path: join(a.out, `${name}.png`) });

async function results(phone) {
  phone ? await view(page, 402, 820, 3, true) : await view(page, 1512, 982, 2);
  await page.goto(`${a.base}/runs/${a.run}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("main [aria-label*=' at ']", { timeout: 20000 });
  await settle(page);
  await shot(phone ? "phone-results" : "results");
  let rows = await page.$$("main tr[aria-label*=' at '] td:first-child");
  if (!rows.length) rows = await page.$$("main [aria-label*=' at ']");
  await rows[row].click();
  await page.waitForSelector("[role=dialog]");
  await settle(page);
  await shot(phone ? "phone-drawer" : "results-drawer");
}

await results(false);
await results(true);

await view(page, 1512, 982, 2);
await page.goto(`${a.base}/`, { waitUntil: "domcontentloaded" });
await page.waitForSelector("form[aria-label='Search']");
await settle(page);
await shot("home");
await page.click("form[aria-label='Search'] [aria-label^='Roles']");
await page.waitForSelector("[aria-label='Search roles']");
await settle(page);
await shot("picker-roles");
await sleep(100);
await browser.close();
console.log(`web screens in ${a.out}`);
