// The results page renders the run as one table under verdict headers, opening on the jobs to act on.

import { expect, mock, test } from "bun:test";
import { renderToString } from "react-dom/server";
import type { RunView } from "../../src/api.ts";
import type { Summary, SummaryRow } from "../../src/summary.ts";
import { newProgress } from "../../src/progress.ts";
import { modelName } from "../app/words.ts";

const saved = await import("../lib/saved.ts");
mock.module("@/lib/saved.ts", () => ({ ...saved, useSavedJobs: () => [] }));
const { Results } = await import("../app/Results.tsx");

const check = (id: SummaryRow["checks"][number]["id"], status: "yes" | "no" | "unclear") => ({ id, status, label: id, note: "" });
const row = (bucket: SummaryRow["bucket"], role: string, pay = ""): SummaryRow => ({
  bucket, n: "", company: "Acme", role, location: "Remote, India", board: "RemoteOK", boards: ["RemoteOK · Frontend"], pay,
  url: `https://acme.example.com/${role}`, step: "", reasons: [], about: "",
  checks: [check("location", bucket === "maybe" ? "unclear" : "yes"), check("live", "yes"), check("role_fit", bucket === "skip" ? "no" : "yes"), check("pay", "unclear")],
});
const summary = (rows: SummaryRow[]): Summary => ({
  apply: rows.filter((r) => r.bucket === "apply").length, maybe: rows.filter((r) => r.bucket === "maybe").length, skip: rows.filter((r) => r.bucket === "skip").length,
  rows, notes: [{ text: "Not picked (3 of 5): senior roles." }], many: true, jobs: 5, boards: 1, checked: 3, credits: 29, creditCap: 50, dollars: 0.52, ms: 1000,
});
const view = (rows: SummaryRow[]): RunView => ({ id: 1, status: "done", startedAt: "2026-12-04T10:00:00.000Z", boards: ["RemoteOK · Frontend"], workplaces: ["remote"], regions: ["india"], model: "anthropic/claude-haiku-5.5", progress: newProgress(), credits: 29, creditCap: 50, summary: summary(rows) });
const text = (html: string) => html.replace(/<!-- -->/g, "").replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const cells = (html: string, tag: "th" | "tr") => [...html.matchAll(new RegExp(`<${tag}[^>]*>(.*?)</${tag}>`, "g"))].map((m) => text(m[1]!).trim());

test("the table groups the jobs to act on under Apply and Ask first, skipped ones behind their own view", () => {
  const html = renderToString(<Results run={view([row("apply", "Frontend Engineer", "$60K–$85K"), row("maybe", "Product Engineer"), row("skip", "Designer")])} onNew={() => {}} />);
  expect(cells(html, "th")).toEqual(["Job", "Board", "Pay", "Open to India", "Still open", "Fits roles", "Save and apply", "Apply 1", "Ask first 1"]);
  const page = text(html);
  expect(page).toContain("Frontend Engineer Acme Remote, India");
  expect(page).toContain("$60K–$85K");
  expect(page).not.toContain("Designer");
  // Each count sits beside the widest count (3, reserved and invisible) so the segments never move.
  expect(page).toContain("To act on 3 2 Apply 3 1 Ask first 3 1 Skipped 3 1");
  expect(page).toContain("Notes 29 Context.dev credits $0.52 on Claude Haiku 5.5 Not picked (3 of 5): senior roles.");
});

test("a run with only skipped jobs opens on Skipped, and no Pay column when no job has pay", () => {
  const html = renderToString(<Results run={view([row("skip", "Designer")])} onNew={() => {}} />);
  expect(cells(html, "th")).toEqual(["Job", "Board", "Open to India", "Still open", "Fits roles", "Save and apply", "Skipped 1"]);
  expect(text(html)).toContain("Designer");
});

test("New run is the page's primary button", () => {
  const html = renderToString(<Results run={view([row("apply", "Frontend Engineer")])} onNew={() => {}} />);
  expect(html).toMatch(/<button[^>]*data-variant="primary"[^>]*>.*?New run<\/button>/);
});

test("the cost names what it paid for: Context.dev credits, and the model by name", () => {
  expect(["claude-haiku-5-5", "anthropic/claude-haiku-5.5", "openai/gpt-6-luna", "mistral/some-new-model"].map(modelName)).toEqual(["Claude Haiku 5.5", "Claude Haiku 5.5", "GPT-6 Luna", "some-new-model"]);
});
