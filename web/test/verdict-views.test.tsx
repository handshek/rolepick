// On a phone the four verdict views are wider than the page and scroll sideways in their own box. The box fades at
// each edge that has more behind it, so a view past the edge reads as "more here", not as a label cut short.

import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, expect, mock, test } from "bun:test";
import type { RunView } from "../../src/api.ts";
import type { SummaryRow } from "../../src/summary.ts";
import { newProgress } from "../../src/progress.ts";

// Before react-dom loads: it checks once, on import, which events the page supports.
GlobalRegistrator.register();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterAll(() => GlobalRegistrator.unregister());

const saved = await import("../lib/saved.ts");
mock.module("@/lib/saved.ts", () => ({ ...saved, useSavedJobs: () => [] }));
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { Results } = await import("../app/Results.tsx");

const row: SummaryRow = {
  bucket: "apply", n: "", company: "Acme", role: "Frontend Engineer", location: "Remote", board: "RemoteOK", boards: ["RemoteOK · Frontend"], pay: "",
  url: "https://acme.example.com/1", step: "", reasons: [], about: "", checks: [],
};
const run: RunView = {
  id: 1, status: "done", startedAt: "2026-12-04T10:00:00.000Z", boards: ["RemoteOK · Frontend"], workplaces: ["remote"], regions: ["india"], model: "m", progress: newProgress(), credits: 1, creditCap: 5,
  summary: { apply: 1, maybe: 0, skip: 0, rows: [row], notes: [], many: false, jobs: 1, boards: 1, checked: 1, credits: 1, creditCap: 5, ms: 1 },
};

test("views wider than a phone fade at the edge that has more behind it", async () => {
  const page = document.body.appendChild(document.createElement("div"));
  const root = createRoot(page);
  await act(async () => root.render(<Results run={run} onNew={() => {}} />));
  // happy-dom has no layout: the box is given the widths Chrome measures at 390px.
  const box = page.querySelector('[aria-label="Verdict"]')!.parentElement!;
  Object.defineProperties(box, { scrollWidth: { value: 402 }, clientWidth: { value: 342 } });
  const scrollTo = (x: number) => act(async () => {
    box.scrollLeft = x;
    box.dispatchEvent(new Event("scroll"));
  });

  expect(box.classList.contains("fade-x"), "Quartz's fade-x draws the fade that data-fade names").toBe(true);
  await scrollTo(0);
  expect(box.dataset.fade).toBe("end");
  await scrollTo(30);
  expect(box.dataset.fade).toBe("both");
  await scrollTo(60);
  expect(box.dataset.fade).toBe("start");
  act(() => root.unmount());
});
