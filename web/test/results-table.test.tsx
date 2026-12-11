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
/** The page a person sees: the hidden copies that only hold the table's height taken out (see "switching views"). */
const shown = (html: string) => html.replace(/<div[^>]*data-sizer[^>]*>[\s\S]*?<\/table>/g, "");
const cells = (html: string, tag: "th" | "tr") => [...html.matchAll(new RegExp(`<${tag}[^>]*>(.*?)</${tag}>`, "g"))].map((m) => text(m[1]!).trim());

test("the table groups the jobs to act on under Apply and Ask first, skipped ones behind their own view", () => {
  const html = shown(renderToString(<Results run={view([row("apply", "Frontend Engineer", "$60K–$85K"), row("maybe", "Product Engineer"), row("skip", "Designer")])} onNew={() => {}} />));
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
  const html = shown(renderToString(<Results run={view([row("skip", "Designer")])} onNew={() => {}} />));
  expect(cells(html, "th")).toEqual(["Job", "Board", "Open to India", "Still open", "Fits roles", "Save and apply", "Skipped 1"]);
  expect(text(html)).toContain("Designer");
});

// The owner saw the table scroll sideways at 1440 and on a phone, and the page jump when a view was shorter.
test("the table never scrolls sideways: fixed layout, a set width on every column but Job", () => {
  const html = shown(renderToString(<Results run={view([row("apply", "Frontend Engineer", "$60K–$85K"), row("maybe", "Product Engineer")])} onNew={() => {}} />));
  expect(html, "the table needs table-fixed, or a long cell widens it past the page").toMatch(/<table[^>]*class="[^"]*\btable-fixed\b/);
  const heads = [...html.matchAll(/<th[^>]*scope="col"[^>]*>/g)].map((m) => m[0]);
  expect(heads.length).toBe(7);
  for (const h of heads.slice(1)) expect(h, "give every column but Job a width (w-*) so Job takes what's left").toMatch(/class="[^"]*\bw-\d/);
});

test("Board and Pay fold under the job below xl, and the checks fold under it on a phone", () => {
  const html = shown(renderToString(<Results run={view([row("apply", "Frontend Engineer", "$60K–$85K")])} onNew={() => {}} />));
  const heads = [...html.matchAll(/<th[^>]*scope="col"[^>]*>(.*?)<\/th>/g)];
  const head = (name: string) => heads.find((m) => text(m[1]!).trim() === name)![0];
  // Folded columns keep their place at no width: a hidden cell would leave the group rows' colSpan reaching past the columns.
  for (const name of ["Board", "Pay"]) expect(head(name)).toMatch(/max-xl:w-0/);
  for (const name of ["Open to India", "Still open", "Fits roles"]) expect(head(name)).toMatch(/max-md:w-0/);
  expect(html).not.toMatch(/<t[hd][^>]*class="(?:[^"]* )?max-(xl|md):hidden/);
  const job = html.match(/<td[^>]*>(.*?)<\/td>/)![1]!;
  expect(job).toMatch(/xl:hidden.*RemoteOK.*\$60K–\$85K/);
  expect(job).toMatch(/md:hidden.*location.*live.*role_fit/);
});

test("switching views doesn't move the page: hidden copies of the tallest views hold the table's height", () => {
  const sizers = (html: string) => [...html.matchAll(/<div[^>]*data-sizer="([a-z]+)"[^>]*>/g)].map((m) => [m[1], m[0]] as const);
  const both = sizers(renderToString(<Results run={view([row("apply", "Frontend Engineer"), row("skip", "Designer")])} onNew={() => {}} />));
  // "To act on" holds every Apply and Ask first job, so it and Skipped are the tallest views; the one shown needs no copy.
  expect(both.map(([v]) => v)).toEqual(["skip"]);
  for (const [, tag] of both) expect(tag).toMatch(/aria-hidden="true".*inert|inert.*aria-hidden="true"/);
  expect(sizers(renderToString(<Results run={view([row("skip", "Designer")])} onNew={() => {}} />)).map(([v]) => v)).toEqual(["act"]);
  // The frame shown fills the cell, so its own edge doesn't move either (the owner saw the frame shrink).
  const html = shown(renderToString(<Results run={view([row("apply", "Frontend Engineer"), row("skip", "Designer")])} onNew={() => {}} />));
  expect(html).toMatch(/data-slot="table-frame"[^>]*class="[^"]*\bh-full\b/);
});

test("New run is the page's primary button", () => {
  const html = renderToString(<Results run={view([row("apply", "Frontend Engineer")])} onNew={() => {}} />);
  expect(html).toMatch(/<button[^>]*data-variant="primary"[^>]*>.*?New run<\/button>/);
});

test("the cost names what it paid for: Context.dev credits, and the model by name", () => {
  expect(["claude-haiku-5-5", "anthropic/claude-haiku-5.5", "openai/gpt-6-luna", "mistral/some-new-model"].map(modelName)).toEqual(["Claude Haiku 5.5", "Claude Haiku 5.5", "GPT-6 Luna", "some-new-model"]);
});
