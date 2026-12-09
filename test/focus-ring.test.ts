// Quartz draws a focus ring on every control at :focus-visible; a keyboard user loses their place without it
// (quartz-keyboard). Quartz's lint stops outline-none in class names, but not in web/app's own CSS, where 85fc257
// turned the ring off. This reads that CSS and fails on any :focus rule that turns the ring off without a dated reason.

import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const APP = join(import.meta.dir, "../web/app");
const OFF = /(?:^|;)\s*(?:outline(?:-style|-width)?\s*:\s*(?:none|0)\b|outline-color\s*:\s*transparent\b|box-shadow\s*:\s*none\b)/;

/** Rules in this CSS whose selector is about focus and whose body turns the ring off, without an allow-focus-off comment. */
function focusOff(css: string, file: string): string[] {
  const out: string[] = [];
  for (const m of css.matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
    const comments = (m[1]!.match(/\/\*[\s\S]*?\*\//g) ?? []).join(" ");
    const selector = m[1]!.replace(/\/\*[\s\S]*?\*\//g, "").trim();
    if (!/:focus/.test(selector) || !OFF.test(m[2]!) || /allow-focus-off: \S/.test(comments)) continue;
    const line = css.slice(0, m.index! + m[1]!.lastIndexOf(selector)).split("\n").length;
    out.push(`${file}:${line} "${selector}" turns Quartz's focus ring off. Leave it on (restyle it with --line-focus if it must look different); a kept exception says "allow-focus-off: <reason>; until YYYY-MM-DD" in the comment above the rule.`);
  }
  return out;
}

test("web/app's CSS never turns Quartz's focus ring off", () => {
  const bad = (readdirSync(APP, { recursive: true }) as string[]).filter((f) => f.endsWith(".css")).flatMap((f) => focusOff(readFileSync(join(APP, f), "utf8"), `web/app/${f}`));
  expect(bad).toEqual([]);
});

test("85fc257: the Role popup's search row without its focus edge", () => {
  const before = `/* The search row in the Role popup is focused whenever the popup is open, so Quartz's ink focus edge would sit there
   for good, square inside a rounded popup. The open popup already says where typing goes: keep only the row's rule. */
body.quartz .role-popup .search-row:has([data-control]:focus-visible) { box-shadow: none; }`;
  expect(focusOff(before, "app.css")).toHaveLength(1);
  expect(focusOff("@media (hover: hover) { .x:focus-visible { color: red; outline: 0 } }", "a.css")).toHaveLength(1);
  // Not about focus, or not turning anything off: fine.
  expect(focusOff(".role-positioner { outline: none; } .a:focus-visible { box-shadow: 0 0 0 2px var(--line-focus); }", "a.css")).toEqual([]);
});
