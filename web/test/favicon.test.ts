// web/favicon.svg is RolePick's mark from web/app/brand.tsx, written out by scripts/favicon.tsx.

import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { FAVICON, faviconSvg } from "../../scripts/favicon.tsx";

test("the favicon is the mark the top bar draws", () => {
  const stale = readFileSync(FAVICON, "utf8") === faviconSvg() ? "" : "web/favicon.svg differs from Mark in web/app/brand.tsx: run bun scripts/favicon.tsx";
  expect(stale).toBe("");
});
