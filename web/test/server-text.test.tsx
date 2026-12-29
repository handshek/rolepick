// Text the server writes (warnings, notes, board names) reaches the page as data, where the lint can't see it.
// Board names carry " · " ("Himalayas · Open to India") and the notes are written for the terminal too, so this
// renders the Running and Results screens from what src/progress.ts and src/summary.ts really produce and reads
// the page's text. b2b3072 fixed a warning shown with its middle dot; 9a9f33a a note pointing to a report the page
// doesn't link. The fix for either is in web/app/words.ts (plainBoards) or Results.tsx (pageNote), not here.

import { expect, mock, test } from "bun:test";
import { renderToString } from "react-dom/server";
import type { RunView } from "../../src/api.ts";
import type { RunReport } from "../../src/run.ts";
import type { JobResult } from "../../src/types.ts";
import { newProgress, onEvent } from "../../src/progress.ts";
import { summarize } from "../../src/summary.ts";
import { Running } from "../app/Running.tsx";

// The saved-jobs store reads localStorage through useSyncExternalStore, which has no server render; the page has none.
const saved = await import("../lib/saved.ts");
mock.module("@/lib/saved.ts", () => ({ ...saved, useSavedJobs: () => [] }));
const { Results } = await import("../app/Results.tsx");

const HIMALAYAS = "Himalayas · Open to India";
const WWR = "We Work Remotely · Front-end";

/** What a person reads: the markup's text, entities decoded. */
const pageText = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

/** The words DESIGN.md bans on the page, each with where to fix it. */
function banned(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/.{0,40}(·|—).{0,40}/g)) out.push(`${m[1] === "·" ? "middle dot" : "em dash"}: "${m[0].trim()}" (show board names with plainBoards from web/app/words.ts)`);
  for (const m of text.matchAll(/.{0,40}\bthe report\b.{0,20}/g)) out.push(`points to the report, which the page doesn't link: "${m[0].trim()}" (cut it as pageNote in Results.tsx does)`);
  return out;
}

const view = (extra: Partial<RunView>): RunView => ({ id: 1, status: "running", startedAt: "2026-12-04T10:00:00.000Z", boards: [HIMALAYAS, WWR], roles: ["Frontend engineer"], progress: newProgress(), credits: 3, creditCap: 50, ...extra });

test("Running shows the server's warnings and board errors without a middle dot", () => {
  const p = newProgress();
  onEvent(p, { kind: "stage", stage: "board", boards: [HIMALAYAS, WWR] });
  onEvent(p, { kind: "board_start", board: WWR });
  onEvent(p, { kind: "board", board: WWR, jobs: 90 });
  onEvent(p, { kind: "board_error", board: HIMALAYAS, error: `${HIMALAYAS}: HTTP 503` });
  onEvent(p, { kind: "warning", message: `${WWR}: the board lists 263 jobs here; read 90.` });
  expect(p.warnings.join(" ")).toContain(" · "); // the data does carry the dot; the page must not show it

  const text = pageText(renderToString(<Running run={view({ progress: p })} onResumed={() => {}} />));
  expect(text).toContain("Couldn't read, Himalayas (Open to India): HTTP 503");
  expect(banned(text)).toEqual([]);
});

test("Results shows the server's notes without a middle dot or a pointer to the report", () => {
  const job = (bucket: JobResult["bucket"], title: string) =>
    ({ job: { title, company: "Acme", location: "🌏 Worldwide · Remote Office,", url: `https://acme.example.com/${title}`, from: "page", boards: [WWR] }, fit: "strong", bucket, reasons: [], claims: [], summary: "", pages: [], stats: { toolCalls: 0, modelCalls: 0, credits: 0, ms: 0, finished: true, challenged: false } }) as RunReport["results"][number];
  const report: RunReport = {
    board: `${HIMALAYAS}, ${WWR}`,
    boards: [
      { name: HIMALAYAS, url: "https://himalayas.app/jobs/countries/india", jobs: 0, strategy: [], error: "HTTP 503" },
      { name: "Older · Board", url: "https://example.org/older", jobs: 0, strategy: [], error: "not read: the credit cap (50) leaves room for 20 boards and the checks" },
      { name: "Backup · Jobs", url: "https://example.org/jobs", jobs: 0, strategy: [], reserved: true },
      { name: WWR, url: "https://weworkremotely.com/categories/remote-front-end-programming-jobs", jobs: 90, strategy: [] },
    ],
    startedAt: "2026-12-04T10:00:00.000Z", model: "m", strategy: [], jobsOnBoard: 90, skippedNote: "",
    seenBefore: [{ at: "2026-12-01T10:00:00.000Z", bucket: "apply", title: "Earlier", company: "Beta", url: "https://beta.example.com/1", reasons: [] }],
    results: [job("apply", "Frontend Engineer"), job("skip", "Designer"), job("maybe", "Pay Engineer")],
    creditsSpent: 3, creditCap: 50, usage: { calls: 0, input: 0, output: 0 }, ms: 61_000, violations: [],
  };
  // Wellfound's pay carries the dot too, from the board ("₹30,000 – ₹80,000 · No equity").
  report.results[2]!.job.pay = "₹30,000 – ₹80,000 · No equity";
  const summary = summarize(report, false, null); // as src/server.ts calls it for the page
  expect(summary.notes.map((n) => n.text).join(" ")).toMatch(/ · .*report|report.* · /); // the notes do carry both

  const text = pageText(renderToString(<Results run={view({ status: "done", summary })} onNew={() => {}} />));
  expect(text).toContain("1 board had trouble");
  expect(text).toContain("2 boards held in reserve");
  expect(text).toContain("Worldwide, Remote Office"); // a board's location text, its dot and emoji dropped in summary.ts
  expect(text).toContain("₹30,000–₹80,000, No equity"); // pay's dot made a comma in summary.ts, as the location's is
  expect(banned(text)).toEqual([]);
});

test("reserve boards stay outside progress and failures until promoted", () => {
  const p = newProgress();
  onEvent(p, { kind: "stage", stage: "board", boards: [HIMALAYAS], reserve: [WWR] });
  onEvent(p, { kind: "board", board: HIMALAYAS, jobs: 8 });
  const html = renderToString(<Running run={view({ progress: p })} onResumed={() => {}} />);
  expect(html).toContain('aria-expanded="false"');
  expect(pageText(html)).toContain("1 board in reserve");
  expect(pageText(html)).toContain("1 of 1 read");
  expect(pageText(html)).not.toContain("Couldn't read");
  expect(banned(pageText(html))).toEqual([]);
  onEvent(p, { kind: "stage", stage: "filter", considered: 8 });
  onEvent(p, { kind: "board_start", board: WWR });
  expect(p.step).toBe("boards");
  expect(p.reserve).toEqual([]);
  expect(p.boards[1]).toEqual({ name: WWR, status: "reading" });
  expect(p.warnings).toEqual([]);
  onEvent(p, { kind: "board_error", board: WWR, error: "HTTP 503" });
  const promoted = pageText(renderToString(<Running run={view({ progress: p })} onResumed={() => {}} />));
  expect(promoted).toContain("HTTP 503");
  expect(promoted).not.toContain("in reserve");
});
