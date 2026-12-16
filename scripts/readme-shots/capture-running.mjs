// Starts a run from the home page and screenshots the running screen every two seconds, then stops it.
// usage: node capture-running.mjs --base http://localhost:4408 --out <dir> --boards <link>,<link> [--seconds 20]
// The boards are added as your own boards first (the page's own API, as Add board does), then ticked alone.
// Run it against a server started with --cache-only and the model pointed at model-stub.mjs (shoot.sh does both):
// boards whose pages are cached are read, and the run waits at the first model call, so nothing is spent.
import { join } from "node:path";
import { mkdirSync } from "node:fs";
import { args, launch, view, settle, sleep } from "./browser.mjs";

const a = args(["base", "out", "boards"]);
const links = String(a.boards).split(",").filter(Boolean);
const seconds = Number(a.seconds ?? 20);
mkdirSync(a.out, { recursive: true });
const browser = await launch();
const page = await browser.newPage();
page.on("pageerror", (e) => console.error("page error:", e.message));
await view(page, 1512, 982, 2);
await page.goto(`${a.base}/`, { waitUntil: "domcontentloaded" });
await page.waitForSelector("form[aria-label='Search']");

// Add each board the way Add board does: try the link, then keep it.
for (const url of links) {
  const r = await page.evaluate(async (url) => {
    const t = await fetch("/api/boards/try", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url }) }).then((r) => r.json());
    if (t.error) return t.error;
    await fetch("/api/boards", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url, jobs: t.jobs }) });
    return `${t.jobs} jobs`;
  }, url);
  console.log(`added ${url}: ${r}`);
}
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForSelector("form[aria-label='Search']");
await settle(page);

// Untick everything, then tick only these boards.
const button = async (text) => {
  for (const b of await page.$$("main button")) if ((await b.evaluate((e) => e.textContent.trim())) === text) return b;
};
if (!(await button("Clear all"))) await (await button("Tick all"))?.click();
await (await button("Clear all"))?.click();
await sleep(300);
const slugs = links.map((u) => new URL(u).pathname.split("/").filter(Boolean).pop().toLowerCase());
for (const box of await page.$$("main [role=checkbox][aria-label]")) {
  const label = (await box.evaluate((e) => e.getAttribute("aria-label"))).toLowerCase();
  if (slugs.some((s) => label.endsWith(s) || label.includes(`, ${s}`) || label.includes(`/${s}`))) await box.click();
}
await sleep(300);
const ticked = await page.$$eval("main [role=checkbox][aria-checked=true]", (c) => c.map((e) => e.getAttribute("aria-label")));
console.log(`ticked ${ticked.length}: ${ticked.join("; ")}`);
if (ticked.length !== links.length) throw new Error(`expected ${links.length} boards ticked`);
await page.screenshot({ path: join(a.out, "running-home.png") });

await page.click("form[aria-label='Search'] button[type=submit]");
const t0 = Date.now();
while (Date.now() - t0 < seconds * 1000) {
  await sleep(2000);
  const s = String(Math.round((Date.now() - t0) / 1000)).padStart(3, "0");
  await page.screenshot({ path: join(a.out, `running-${s}.png`) });
  console.log(`running-${s}.png`);
}
const stop = await button("Stop run");
if (stop) {
  await stop.click();
  console.log("stopped the run");
}
await sleep(1500);
await browser.close();
