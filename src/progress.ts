// A run's progress as plain data, built from the pipeline's events: what the web page shows while
// a run goes. (The terminal's LiveView reads the same events and draws its own block.)

import type { Bucket } from "./types.ts";
import { cleanTitle } from "./format.ts";

export type BoardProgress = { name: string } & ({ status: "waiting" | "reading" } | { status: "done"; jobs: number } | { status: "failed"; error: string });

/** A picked job. `board`: the first board that listed it (missing on a run of one board). */
export type JobProgress = { url: string; company: string; role: string; board?: string } & (
  | { status: "waiting" }
  | { status: "checking"; activity: string }
  /** `why`: the one line behind the verdict, usually the quote it rests on. `at`: when it finished. */
  | { status: "done"; bucket: Bucket; why: string; at: number }
  | { status: "failed"; error: string; at: number }
);

export type Progress = {
  step: "boards" | "shortlist" | "checks" | "finished";
  boards: BoardProgress[];
  reserve?: string[];
  /** Jobs found across the boards, once all are read. */
  found?: number;
  /** The shortlist: how many titles it read, how many it picked, how many were checked before. */
  shortlist?: { considered: number; picked?: number; seen: number };
  jobs: JobProgress[];
  /** When the checks began, and when they should end at the pace so far (ms since the epoch). */
  checksFrom?: number;
  endsAt?: number;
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
export function onEvent(p: Progress, e: Ev, now = Date.now()): Progress {
  const j = e.job ? p.jobs.findIndex((x) => x.url === e.job) : -1;
  const job = p.jobs[j];
  const setJob = (next: JobProgress) => (p.jobs[j] = next);
  const b = e.board !== undefined ? p.boards.findIndex((x) => x.name === String(e.board)) : -1;
  const setBoard = (next: BoardProgress) => b >= 0 && (p.boards[b] = next);
  const base = job && { url: job.url, company: job.company, role: job.role, board: job.board };
  // A late event for a finished job leaves its verdict as it is.
  const doing = (activity: string) => base && (job.status === "waiting" || job.status === "checking") && setJob({ ...base, status: "checking", activity });
  switch (e.kind) {
    case "stage":
      if (e.stage === "board") {
        p.step = "boards";
        p.boards = ((e.boards as string[] | undefined) ?? []).map((name) => ({ name, status: "waiting" }));
        p.reserve = [...((e.reserve as string[] | undefined) ?? [])];
      }
      if (e.stage === "filter") Object.assign(p, { step: "shortlist", shortlist: { considered: Number(e.considered) || 0, seen: Number(e.seen) || 0 } });
      break;
    case "board_start":
      if (p.reserve?.length && p.reserve[0] === e.board && b < 0) {
        p.step = "boards";
        p.boards.push({ name: p.reserve.shift()!, status: "reading" });
      } else setBoard({ name: String(e.board), status: "reading" });
      break;
    case "board":
      setBoard({ name: String(e.board), status: "done", jobs: Number(e.jobs) || 0 });
      break;
    case "board_error":
      setBoard({ name: String(e.board), status: "failed", error: firstLine(e.error) });
      break;
    case "boards":
      p.found = Number(e.jobs) || 0;
      break;
    case "filter": {
      const picked = (e.picked as { url: string; title: string; company: string; board?: string }[] | undefined) ?? [];
      p.shortlist = { ...(p.shortlist ?? { considered: 0, seen: 0 }), picked: picked.length };
      p.jobs = picked.map((x) => ({ url: x.url, company: x.company.replace(/\s*\(YC [A-Z]\d+\)/i, "") || "?", role: x.company ? cleanTitle(x.title, x.company) : x.title, board: x.board, status: "waiting" }));
      p.step = "checks";
      p.checksFrom = now;
      break;
    }
    case "job_start":
      doing("Starting");
      break;
    case "thinking":
      doing("Thinking");
      break;
    case "tool_start":
      doing(e.tool === "search" ? "Searching the web" : `Reading ${host(e.url)}`);
      break;
    case "challenge":
      doing("Looking again");
      break;
    case "verified":
    case "quote_check_start":
      doing("Checking quotes");
      break;
    case "job_done":
      if (base) setJob({ ...base, status: "done", bucket: e.bucket as Bucket, why: String(e.why ?? ""), at: now });
      paceFrom(p, now);
      break;
    case "dead_link":
      // Checked after every job is done: a dead posting becomes a Skip.
      if (base && job.status === "done") setJob({ ...base, status: "done", bucket: "skip", why: "Dead link", at: job.at });
      break;
    case "job_error":
      if (base) setJob({ ...base, status: "failed", error: firstLine(e.error), at: now });
      paceFrom(p, now);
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

/**
 * The end of the checks at the pace so far: the time per job finished since the checks began, over the jobs still to
 * finish. Jobs finished before a resume began are left out of the pace.
 */
function paceFrom(p: Progress, now: number) {
  const finished = p.jobs.filter((x) => x.status === "done" || x.status === "failed");
  const from = p.checksFrom;
  const paced = finished.filter((x) => from !== undefined && x.at >= from).length;
  if (from === undefined || !paced) return;
  p.endsAt = now + ((now - from) / paced) * (p.jobs.length - finished.length);
}
