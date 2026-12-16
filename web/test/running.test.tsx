// The running page: the stage strip, the live stream of checks and the boards, rendered from the progress
// src/progress.ts builds out of the pipeline's events.

import { expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import type { RunView } from "../../src/api.ts";
import { newProgress, onEvent, type Progress } from "../../src/progress.ts";
import { feedOf, Running, stagesOf, timeLeft } from "../app/Running.tsx";

const WWR = "We Work Remotely · Front-end";
const HIMALAYAS = "Himalayas · Open to India";

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ");
const view = (progress: Progress): RunView => ({ id: 1, status: "running", startedAt: "2026-12-11T10:00:00.000Z", boards: [WWR, HIMALAYAS], progress, credits: 14, creditCap: 50 });

/** A run four jobs into the checks: one being read, an Apply, a Skip and a failure, and two waiting, one with no company. */
function midRun(): Progress {
  const p = newProgress();
  onEvent(p, { kind: "stage", stage: "board", boards: [WWR, HIMALAYAS] });
  onEvent(p, { kind: "board", board: WWR, jobs: 24 });
  onEvent(p, { kind: "board_error", board: HIMALAYAS, error: "HTTP 503" });
  onEvent(p, { kind: "boards", jobs: 24 });
  onEvent(p, { kind: "stage", stage: "filter", considered: 24, seen: 0 });
  const pick = (url: string, title: string, company: string) => ({ url, title, company, board: WWR });
  onEvent(p, { kind: "filter", picked: [pick("a", "AI Engineer", "Brightseed"), pick("b", "Senior Frontend Engineer", "Kestrel Labs"), pick("c", "Full-stack Engineer", "Orbitform"), pick("d", "Design Engineer", "Quillstack"), pick("e", "Product Engineer", "Lumen Health"), pick("f", "ai engineer cerebras", "")] }, 0);
  for (const j of ["a", "b", "c", "d"]) onEvent(p, { kind: "job_start", job: j });
  onEvent(p, { kind: "tool_start", job: "a", tool: "read_page", url: "https://careers.brightseed.ai/1" });
  onEvent(p, { kind: "job_done", job: "b", bucket: "apply", why: "“Remote across India, any state.”" }, 30_000);
  onEvent(p, { kind: "job_done", job: "c", bucket: "skip", why: "Not open to India: “Must be based in the US or Canada.”" }, 40_000);
  onEvent(p, { kind: "job_error", job: "d", error: "The page took too long to load" }, 60_000);
  return p;
}

test("the stages read as one strip: boards and shortlist done, checks under way", () => {
  expect(stagesOf(midRun()).map((s) => [s.label, s.state, s.word, s.done, s.total])).toEqual([
    ["Boards", "done", "24 jobs", 2, 2],
    ["Shortlist", "done", "6 picked", 1, 1],
    ["Checks", "running", "3 of 6", 3, 6],
  ]);
  const early = newProgress();
  onEvent(early, { kind: "stage", stage: "board", boards: [WWR, HIMALAYAS] });
  onEvent(early, { kind: "board", board: WWR, jobs: 24 });
  expect(stagesOf(early).map((s) => [s.state, s.word])).toEqual([["running", "1 of 2"], ["waiting", ""], ["waiting", ""]]);
});

test("time left comes from the pace of the finished checks", () => {
  const p = midRun(); // 3 of 6 done in 60s, 20s each: the last 3 end at 120s
  expect(timeLeft(p, 80_000)).toBe("Under a minute left");
  expect(timeLeft(p, -60_000)).toBe("About 3 min left");
  expect(timeLeft(newProgress(), 0)).toBeUndefined();
});

test("the stream puts the job being checked first, then the finished ones newest first; waiting jobs stay apart", () => {
  const { rows, waiting } = feedOf(midRun().jobs);
  expect(rows.map((j) => [j.company, j.status])).toEqual([["Brightseed", "checking"], ["Quillstack", "failed"], ["Orbitform", "done"], ["Kestrel Labs", "done"]]);
  expect(waiting.map((j) => j.company)).toEqual(["Lumen Health", "?"]);
});

test("the page shows each check's verdict with its quote, what a check is doing, who waits, and the failed board in its row", () => {
  const page = text(renderToString(<Running run={view(midRun())} onResumed={() => {}} />));
  expect(page).toContain("Checking 6 jobs");
  expect(page).toContain("14 of 50 Context.dev credits");
  expect(page).toContain("Checking AI Engineer Brightseed Reading careers.brightseed.ai");
  expect(page).toContain("Apply Senior Frontend Engineer Kestrel Labs “Remote across India, any state.”");
  expect(page).toContain("Skipped Full-stack Engineer Orbitform Not open to India: “Must be based in the US or Canada.”");
  expect(page).toContain("Failed Design Engineer Quillstack The page took too long to load");
  expect(page).toContain("2 waiting Product Engineer at Lumen Health ai engineer cerebras ");
  expect(page).toContain("1 to apply 1 skipped");
  expect(page).toContain("Himalayas Open to India Couldn't read, HTTP 503");
  expect(page).not.toContain("went wrong"); // a failed board is its own row, not an alert
});

test("a board that couldn't be read keeps its name whole: the error wraps under it, never squeezes it to initials", () => {
  const html = renderToString(<Running run={view(midRun())} onResumed={() => {}} />);
  const rows = [...html.matchAll(/<li[^>]*>(.*?)<\/li>/g)].map((m) => m[1]!).filter((r) => r.includes("Himalayas") || r.includes("We Work Remotely"));
  const failed = rows.find((r) => r.includes("Couldn&#x27;t read"))!;
  const read = rows.find((r) => r.includes("24 jobs"))!;
  const content = (row: string) => row.match(/data-slot="item-content" class="([^"]*)"/)?.[1]?.split(" ") ?? [];
  // flex-1 is a 0 basis: beside a long error the name shrank to "W B." (README shots, Dec 16). Basis auto, no shrink.
  const why = "the failed board's name needs flex-auto shrink-0 in BoardRow (Running.tsx)";
  expect(content(failed), why).toContain("flex-auto");
  expect(content(failed), why).toContain("shrink-0");
  expect(content(failed), why).not.toContain("flex-1");
  expect(failed).toMatch(/data-status="fail" class="[^"]*\bmin-w-0\b[^"]*\bmax-w-full\b|data-status="fail" class="[^"]*\bmax-w-full\b[^"]*\bmin-w-0\b/);
  expect(content(read), "a board that was read keeps the usual row: the name takes the room left").toContain("flex-1");
});

test("before anything is picked the page shows the boards being read and no empty stream", () => {
  const p = newProgress();
  onEvent(p, { kind: "stage", stage: "board", boards: [WWR, HIMALAYAS] });
  onEvent(p, { kind: "board_start", board: WWR });
  const html = renderToString(<Running run={view(p)} onResumed={() => {}} />);
  expect(text(html)).toContain("Reading 2 boards");
  expect(text(html)).toContain("We Work Remotely Front-end Reading");
  expect(text(html)).toContain("Himalayas Open to India Waiting");
  expect(html).not.toContain('<ul aria-label="Checks"');
});

test("an interrupted run shows where it stopped, with Resume and no Stop", () => {
  const html = renderToString(<Running run={{ ...view(midRun()), status: "interrupted", dir: "2026-12-11T10-00-00-000Z" }} onResumed={() => {}} />);
  expect(text(html)).toContain("3 of 6 jobs checked");
  expect(text(html)).toContain("Run interrupted Resume");
  expect(text(html)).not.toContain("Stop run");
});

test("after a resume, time left is paced by the checks done since, not the ones kept from before", () => {
  const p = newProgress();
  onEvent(p, { kind: "filter", picked: ["a", "b", "c", "d"].map((url) => ({ url, title: "Engineer", company: "Acme" })) }, 100_000);
  onEvent(p, { kind: "job_done", job: "a", bucket: "maybe", why: "" }, 0);
  onEvent(p, { kind: "job_done", job: "b", bucket: "maybe", why: "" }, 0);
  expect(p.endsAt).toBeUndefined();
  onEvent(p, { kind: "job_done", job: "c", bucket: "maybe", why: "" }, 160_000);
  expect(p.endsAt).toBe(220_000);
});
