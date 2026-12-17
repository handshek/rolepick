// An empty view of the results says why it is empty. Only a search or a board can be cleared, and clearing them
// keeps the view the person chose.

import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, expect, mock, test } from "bun:test";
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

const row = (bucket: SummaryRow["bucket"], role: string): SummaryRow => ({
  bucket, n: "", company: "Acme", role, location: "Remote", board: "RemoteOK", boards: ["RemoteOK · Frontend"], pay: "",
  url: `https://acme.example.com/${role}`, step: "", reasons: [], about: "", checks: [],
});
const run = (rows: SummaryRow[]): RunView => ({
  id: 1, status: "done", startedAt: "2026-12-04T10:00:00.000Z", boards: ["RemoteOK · Frontend"], workplaces: ["remote"], regions: ["india"], model: "m", progress: newProgress(), credits: 1, creditCap: 5,
  summary: { apply: 1, maybe: 0, skip: 1, rows, notes: [], many: false, jobs: 2, boards: 1, checked: 2, credits: 1, creditCap: 5, ms: 1 },
});

let page: HTMLElement;
let unmount = () => {};
async function open(rows: SummaryRow[]) {
  page = document.body.appendChild(document.createElement("div"));
  const root = createRoot(page);
  await act(async () => root.render(<Results run={run(rows)} onNew={() => {}} />));
  unmount = () => act(() => root.unmount());
}
afterEach(() => {
  unmount();
  page.remove();
});

const views = () => [...page.querySelectorAll<HTMLElement>("[role=radio]")];
const chosenView = () => views().find((v) => v.getAttribute("aria-checked") === "true")!.textContent!.replace(/\d+$/, "");
const choose = (label: string) => act(async () => views().find((v) => v.textContent!.startsWith(label))!.click());
/** The table a person sees, not the hidden copies that hold its height. */
const table = () => [...page.querySelectorAll("table")].find((t) => !t.closest("[data-sizer]"))!.textContent!;
const clearButton = () => [...page.querySelectorAll("button")].find((b) => b.textContent === "Clear filters" && !b.closest("[data-sizer]"));
async function search(text: string) {
  const input = page.querySelector<HTMLInputElement>('input[aria-label="Search jobs"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

test("a view with no jobs and no search says so, with nothing to clear", async () => {
  await open([row("apply", "Frontend Engineer")]);
  await choose("Skipped");
  expect(table()).toContain("No skipped jobs");
  expect(table()).not.toContain("No jobs match");
  expect(clearButton()).toBeUndefined();
});

test("a search that empties a view offers to clear it, and clearing keeps the view", async () => {
  await open([row("apply", "Frontend Engineer"), row("skip", "Designer")]);
  await choose("Skipped");
  await search("nothing like this");
  expect(table()).toContain("No jobs match");
  await act(async () => clearButton()!.click());
  expect(chosenView()).toBe("Skipped");
  expect(table()).toContain("Designer");
});
