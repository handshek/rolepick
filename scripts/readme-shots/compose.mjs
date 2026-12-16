// Puts real RolePick screenshots in device frames (CSS layers: case, glass, screen, notch or island) and renders each
// mockup to a WebP with a transparent background, plus light and dark previews in --shots for checking.
// Geometry follows the device-frames skill (github.com/ibelick/skills, skills/device-frames): MacBook Pro 14-inch
// (screen 1512 x 982 pt, bezel 16/16/22, edge 4, lid corner 24, notch 196 x 32, base 50/38) and iPhone 18 Pro
// (screen 402 x 874 pt, case 71.85 x 150.01 mm, display 66.57 x 144.73 mm, island 15.66 x 6.07 mm). Both are
// approximations, not pixel-perfect hardware.
// usage: node compose.mjs --shots <dir from capture-web.mjs> --running <png> --terminal <png> --out docs/readme [--only running,phone]
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { args, launch } from "./browser.mjs";

const a = args(["shots", "running", "terminal", "out"]);
const only = a.only ? String(a.only).split(",") : undefined;
const SHOT = (name) => join(a.shots, `${name}.png`);
mkdirSync(a.out, { recursive: true });

// ---- Laptop: MacBook Pro 14-inch, front view, in screen points.
const L = { sw: 1512, sh: 982, side: 16, top: 16, bottom: 22, edge: 4, lidR: 24, hingeR: 6, scrR: 12, notchW: 196, notchH: 32, over: 50, baseH: 38 };
L.lidW = L.sw + 2 * (L.side + L.edge);
L.lidH = L.sh + L.top + L.bottom + 2 * L.edge;
L.w = L.lidW + 2 * L.over;
L.h = L.lidH + L.baseH;
function laptop(src, x, y, scale) {
  return `<div class="laptop" style="left:${x}px;top:${y}px;width:${L.w}px;height:${L.h}px;transform:scale(${scale})">
  <div class="lid" style="left:${L.over}px;width:${L.lidW}px;height:${L.lidH}px;border-radius:${L.lidR}px ${L.lidR}px ${L.hingeR}px ${L.hingeR}px">
    <div class="glass" style="inset:${L.edge}px;border-radius:${L.lidR - L.edge}px ${L.lidR - L.edge}px 3px 3px">
      <div class="screen" style="left:${L.side}px;top:${L.top}px;width:${L.sw}px;height:${L.sh}px;border-radius:${L.scrR}px ${L.scrR}px 0 0">
        <img src="${src}" style="width:${L.sw}px;height:${L.sh}px;object-fit:cover;object-position:top">
      </div>
      <div class="notch" style="left:${L.side + (L.sw - L.notchW) / 2}px;top:${L.top}px;width:${L.notchW}px;height:${L.notchH}px"><i></i></div>
    </div>
  </div>
  <div class="base" style="top:${L.lidH}px;width:${L.w}px;height:${L.baseH}px"><b></b></div>
</div>`;
}

// ---- Phone: iPhone 18 Pro, millimetres scaled to points (k = 402 / 66.57).
const k = 402 / 66.57;
const P = { cw: 71.85 * k, ch: 150.01 * k, sw: 402, sh: 874 };
P.ix = (P.cw - P.sw) / 2;
P.iy = (P.ch - P.sh) / 2;
P.caseR = 13 * k; // continuous corner with a 19.43 mm tangent, drawn as a circular radius: approximate
P.scrR = P.caseR - P.ix;
const buttons = [
  { side: "left", c: 34.28, len: 6.9 },
  { side: "left", c: 48.43, len: 11.2 },
  { side: "left", c: 62.63, len: 11.2 },
  { side: "right", c: 55.53, len: 17.7 },
];
// The page starts below a 54 pt safe area, as in a phone browser; the area takes the page's own top colour.
const SAFE = 54;
function phone(src, x, y, scale, bg = "#fbfcfc") {
  const btn = buttons.map((b) => `<span class="btn" style="${b.side}:${-0.45 * k}px;top:${(b.c - b.len / 2) * k}px;height:${b.len * k}px;width:${0.45 * k + 2}px"></span>`).join("");
  return `<div class="phone" style="left:${x}px;top:${y}px;width:${P.cw}px;height:${P.ch}px;transform:scale(${scale})">
  ${btn}
  <div class="pcase" style="border-radius:${P.caseR}px">
    <div class="pglass" style="inset:${0.9 * k}px;border-radius:${P.caseR - 0.9 * k}px"></div>
    <div class="screen" style="left:${P.ix}px;top:${P.iy}px;width:${P.sw}px;height:${P.sh}px;border-radius:${P.scrR}px;background:${bg}">
      <img src="${src}" style="margin-top:${SAFE}px;width:${P.sw}px;height:${P.sh - SAFE}px;object-fit:cover;object-position:top">
    </div>
    <div class="island" style="left:${35.925 * k - (15.66 * k) / 2}px;top:${7.99 * k - (6.07 * k) / 2}px;width:${15.66 * k}px;height:${6.07 * k}px"></div>
  </div>
</div>`;
}

// ---- Terminal window: a plain window around the real pty output rendered by xterm.js.
function terminal(src, w, h, x, y, title = "rolepick") {
  return `<div class="term" style="left:${x}px;top:${y}px;width:${w}px">
  <div class="bar"><i></i><i></i><i></i><span>${title}</span></div>
  <div class="tbody"><img src="${src}" style="width:${w - 48}px;height:${h}px;display:block"></div>
</div>`;
}

const css = `
*{box-sizing:border-box;margin:0}
html,body{background:transparent}
.stage{position:relative;overflow:hidden}
.laptop,.phone,.term{position:absolute;transform-origin:0 0}
.laptop{filter:drop-shadow(0 30px 40px rgba(16,24,22,.22)) drop-shadow(0 6px 12px rgba(16,24,22,.12))}
.lid{position:absolute;top:0;background:linear-gradient(180deg,#d6d9dc,#b9bdc1);box-shadow:inset 0 0 0 1px rgba(0,0,0,.18)}
.glass{position:absolute;background:#08090a;box-shadow:inset 0 0 0 1px #2a2c2f}
.screen{position:absolute;overflow:hidden;background:#fff}
.screen img{display:block}
.notch{position:absolute;background:#08090a;border-radius:0 0 10px 10px;display:flex;align-items:center;justify-content:center}
.notch i{width:3.5px;height:3.5px;border-radius:50%;background:#1d2733;box-shadow:0 0 0 1.5px #0f141a}
.base{position:absolute;left:0;border-radius:3px 3px 22px 22px/3px 3px 38px 38px;background:linear-gradient(180deg,#e9ecee 0,#d3d6d9 30%,#a8acb1 100%);box-shadow:inset 0 1px 0 rgba(255,255,255,.7),inset 0 -2px 3px rgba(0,0,0,.18)}
.base b{position:absolute;left:50%;top:0;width:220px;height:11px;margin-left:-110px;border-radius:0 0 12px 12px;background:linear-gradient(180deg,#b5b9bd,#cfd2d5)}
.phone{filter:drop-shadow(0 26px 34px rgba(16,24,22,.26)) drop-shadow(0 5px 10px rgba(16,24,22,.14))}
.pcase{position:absolute;inset:0;background:linear-gradient(135deg,#c9ccd0,#8f9499 45%,#b8bcc0);box-shadow:inset 0 0 0 1.5px rgba(255,255,255,.35),inset 0 0 0 3px rgba(0,0,0,.25)}
.pglass{position:absolute;background:#050506}
.island{position:absolute;background:#000;border-radius:999px}
.btn{position:absolute;background:linear-gradient(90deg,#8a8f94,#c3c7cb);border-radius:2px;z-index:-1}
.term{border-radius:12px;overflow:hidden;background:#101413;box-shadow:0 30px 60px rgba(16,24,22,.28),0 6px 14px rgba(16,24,22,.16),0 0 0 1px rgba(255,255,255,.06) inset}
.term .bar{height:38px;display:flex;align-items:center;gap:8px;padding:0 16px;background:#1a201f;border-bottom:1px solid #000}
.term .bar i{width:12px;height:12px;border-radius:50%;background:#3a4240}
.term .bar span{flex:1;text-align:center;margin-right:60px;font:500 13px -apple-system,system-ui,sans-serif;color:#8f9996}
.term .tbody{padding:18px 24px 22px}
`;

const browser = await launch();
async function render(name, w, h, dpr, body) {
  if (only && !only.includes(name)) return;
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body><div class="stage" style="width:${w}px;height:${h}px">${body}</div></body></html>`;
  const file = join(a.shots, `mock-${name}.html`);
  writeFileSync(file, html);
  const page = await browser.newPage();
  await page.setViewport({ width: w, height: h, deviceScaleFactor: dpr });
  await page.goto("file://" + file, { waitUntil: "load" });
  const broken = await page.$$eval("img", (imgs) => imgs.filter((i) => !i.complete || !i.naturalWidth).map((i) => i.src));
  if (broken.length) throw new Error(`${name}: images failed to load: ${broken.join(", ")}`);
  await page.screenshot({ path: join(a.out, `${name}.webp`), type: "webp", quality: 86, omitBackground: true });
  for (const bg of ["#ffffff", "#0d1117"]) {
    await page.evaluate((bg) => (document.body.style.background = bg), bg);
    await page.screenshot({ path: join(a.shots, `preview-${name}-${bg.slice(1)}.jpg`), type: "jpeg", quality: 70 });
  }
  await page.close();
}

await render("hero", 1760, 990, 1.15, laptop(SHOT("results-drawer"), 20, 30, 0.84) + phone(SHOT("phone-results"), 1372, 222, 0.82));
await render("search", 1500, 990, 1.1, laptop(SHOT("picker-roles"), 30, 20, 0.87));
await render("running", 1500, 990, 1.1, laptop(a.running, 30, 20, 0.87));
await render("phone", 1000, 860, 1.3, phone(SHOT("phone-results"), 60, 40, 0.84) + phone(SHOT("phone-drawer"), 530, 40, 0.84, "#c2c6c5"));
const tw = 116 * 7.83 + 48; // 116 columns of 13px SF Mono, plus padding
await render("terminal", 1080, 960, 1.6, terminal(a.terminal, Math.round(tw), 0, 60, 40).replace("height:0px", "height:auto"));
await browser.close();
console.log(`mockups in ${a.out}`);
