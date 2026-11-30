// A run's progress as plain data, built from the pipeline's events: what the web page shows while
// a run goes. (The terminal's LiveView reads the same events and draws its own block.)

import type { Bucket } from "./types.ts";
import { cleanTitle } from "./format.ts";

export type BoardProgress = { name: string; status: "waiting" | "reading" | "done" | "failed"; jobs?: number };
export type JobProgress = { url: string; company: string; role: string; status: "waiting" | "checking" | "done" | "failed"; activity: string; bucket?: Bucket };

export type Progress = {
  step: "boards" | "shortlist" | "checks" | "finished";
  boards: BoardProgress[];
  /** Jobs found across the boards, once all are read. */
  found?: number;
  /** The shortlist: how many titles it read, how many it picked, how many were checked before. */
  shortlist?: { considered: number; picked?: number; seen: number };
  jobs: JobProgress[];
  warnings: string[];
  error?: string;
};

type Ev = { kind: string; job?: string; [k: string]: unknown };

export const newProgress = (): Progress => ({ step: "boards", boards: [], jobs: [], warnings: [] });

const host = (u: unknown) => {
  try {
    return new URL(String(u)).hostname.replace(/^www\./, "");
  } catch {
    return "a page";
  }
};
const firstLine = (e: unknown) => String(e ?? "").split("\n")[0]!;

/** Folds one event into `p` (in place) and returns it. Events it doesn't know leave it as it was. */
export function onEvent(p: Progress, e: Ev): Progress {
  const job = e.job ? p.jobs.find((j) => j.url === e.job) : undefined;
  const board = e.board !== undefined ? p.boards.find((b) => b.name === String(e.board)) : undefined;
  switch (e.kind) {
    case "stage":
      if (e.stage === "board") p.boards = ((e.boards as string[] | undefined) ?? []).map((name) => ({ name, status: "waiting" }));
      if (e.stage === "filter") Object.assign(p, { step: "shortlist", shortlist: { considered: Number(e.considered) || 0, seen: Number(e.seen) || 0 } });
      break;
    case "board_start":
      if (board) board.status = "reading";
      break;
    case "board":
      if (board) Object.assign(board, { status: "done", jobs: Number(e.jobs) || 0 });
      break;
    case "board_error":
      if (board) board.status = "failed";
      p.warnings.push(`${e.board}: couldn't read it (${firstLine(e.error)}). The other boards carry on.`);
      break;
    case "boards":
      p.found = Number(e.jobs) || 0;
      break;
    case "filter": {
      const picked = (e.picked as { url: string; title: string; company: string }[] | undefined) ?? [];
      p.shortlist = { ...(p.shortlist ?? { considered: 0, seen: 0 }), picked: picked.length };
      p.jobs = picked.map((j) => ({ url: j.url, company: j.company.replace(/\s*\(YC [A-Z]\d+\)/i, "") || "?", role: j.company ? cleanTitle(j.title, j.company) : j.title, status: "waiting", activity: "" }));
      p.step = "checks";
      break;
    }
    case "job_start":
      if (job) Object.assign(job, { status: "checking", activity: "Starting" });
      break;
    case "thinking":
      if (job) job.activity = "Thinking";
      break;
    case "tool_start":
      if (job) job.activity = e.tool === "search" ? "Searching the web" : `Reading ${host(e.url)}`;
      break;
    case "challenge":
      if (job) job.activity = "Looking again";
      break;
    case "verified":
    case "quote_check_start":
      if (job) job.activity = "Checking quotes";
      break;
    case "job_done":
      if (job) Object.assign(job, { status: "done", activity: "", bucket: e.bucket as Bucket });
      break;
    case "dead_link":
      // Checked after every job is done: a dead posting becomes a Skip.
      if (job) job.bucket = "skip";
      break;
    case "job_error":
      if (job) Object.assign(job, { status: "failed", activity: firstLine(e.error) });
      break;
    case "warning":
      p.warnings.push(String(e.message));
      break;
    case "run_error":
      p.error = firstLine(e.error);
      break;
  }
  return p;
}
