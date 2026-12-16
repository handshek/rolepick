// Replays a pseudo-terminal log (terminal.exp) in xterm.js inside headless Chrome and screenshots the terminal at
// each @@MARK:<name>@@. The last frame, checklist-ticked, grows to show the whole session, scrollback included.
// usage: node render-term.mjs --log <raw.log> --out <dir> --xterm <node_modules/@xterm/xterm> [--cols 116] [--rows 15]
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { args, launch } from "./browser.mjs";

const a = args(["log", "out", "xterm"]);
const COLS = Number(a.cols ?? 116);
const ROWS = Number(a.rows ?? 15);
mkdirSync(a.out, { recursive: true });
const parts = readFileSync(a.log).toString("latin1").split(/@@MARK:([a-z-]+)@@/);
const browser = await launch();
const page = await browser.newPage();
await page.setViewport({ width: 1400, height: 1200, deviceScaleFactor: 2 });
await page.setContent(`<html><head><style>${readFileSync(join(a.xterm, "css/xterm.css"), "utf8")} body{margin:0} #t{display:inline-block}</style></head><body><div id="t"></div></body></html>`);
await page.addScriptTag({ path: join(a.xterm, "lib/xterm.js") });
await page.evaluate(
  (cols, rows) => {
    window.term = new Terminal({
      cols,
      rows,
      fontFamily: "'SF Mono', Menlo, monospace",
      fontSize: 13,
      lineHeight: 1.25,
      cursorBlink: false,
      theme: { background: "#101413", foreground: "#e3e8e5", cursor: "#101413", cyan: "#7fc8c0", brightCyan: "#9ad8d0", green: "#8bc79a", brightGreen: "#a3d8b0", red: "#e08a80", yellow: "#e2c07a", brightBlack: "#7b8582", white: "#e3e8e5" },
    });
    term.open(document.getElementById("t"));
  },
  COLS,
  ROWS,
);
const write = (s) => page.evaluate((b) => new Promise((r) => term.write(Uint8Array.from(atob(b), (c) => c.charCodeAt(0)), r)), Buffer.from(s, "latin1").toString("base64"));
// The command as typed; the log starts with the program's own output.
await write("\x1b[38;2;123;133;130m~\x1b[0m $ npx rolepick\r\n");
await write(parts[0]);
for (let i = 1; i < parts.length; i += 2) {
  const name = parts[i];
  if (name === "checklist-ticked")
    await page.evaluate(() => {
      const b = term.buffer.active;
      let last = b.length - 1;
      while (last > 0 && !b.getLine(last).translateToString(true).trim()) last--;
      term.resize(term.cols, last + 2);
    });
  await new Promise((r) => setTimeout(r, 300));
  await (await page.$("#t")).screenshot({ path: join(a.out, `${name}.png`) });
  const text = await page.evaluate(() => {
    const b = term.buffer.active;
    return Array.from({ length: b.length }, (_, y) => b.getLine(y).translateToString(true)).join("\n");
  });
  writeFileSync(join(a.out, `${name}.txt`), text);
  await write(parts[i + 1] ?? "");
}
await browser.close();
console.log(`terminal frames in ${a.out}`);
