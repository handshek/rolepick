// The shapes the web page and the local server (server.ts) pass each other. Types only, so the
// page can import them without pulling in server code.

import type { Progress } from "./progress.ts";
import type { Summary } from "./summary.ts";
import type { LastResult } from "./boards.ts";
import type { LevelId } from "./levels.ts";
import type { RunEntry } from "./past-runs.ts";
import type { Region, Search, Workplace } from "./search.ts";
import type { BoardRegion } from "./recommend.ts";

export type { LevelId, Region, RunEntry, Search, Workplace };
export type { SummaryRow } from "./summary.ts";
export type { ResumeRead } from "./resume.ts";

export type BoardRow = {
  name: string;
  url: string;
  note?: string;
  /** Added by you, not one of the picked boards: it can be removed. */
  own: boolean;
  /** The role groups and regions it is for; none means any (src/recommend.ts). */
  fits?: string[];
  regions?: BoardRegion[];
  /** Ticked last time. */
  selected: boolean;
  /** How its jobs came out in the last run that read it. */
  last?: LastResult;
};

export type RunView = {
  id: number;
  /** interrupted: the server stopped mid-run (a crash, a restart), and the run can be resumed. */
  status: "running" | "done" | "interrupted";
  startedAt: string;
  boards: string[];
  roles?: string[];
  /** The rest of the search it ran (missing on runs from before they were kept). */
  levels?: LevelId[];
  workplaces?: Workplace[];
  regions?: Region[];
  model?: string;
  stopping?: boolean;
  progress: Progress;
  credits: number;
  creditCap: number;
  dollars?: number;
  /** Set when the run is done. */
  summary?: Summary;
  /** Where report.md was written, once done. */
  reportPath?: string;
  /** A failure outside the pipeline (a key, a crash). */
  error?: string;
  /** Its folder under runs/, once it has one. */
  dir?: string;
  /** An earlier run opened from the home page, not the one this server ran. */
  past?: boolean;
};

export type State = {
  boards: BoardRow[];
  /** The profile's roles, used when a run names none. */
  roles: string[];
  /** The last search, remembered in data/boards.json. A first visit has every list empty. */
  search: { roles: string[]; levels: LevelId[]; workplaces: Workplace[]; regions: Region[] };
  /** The boards were last ticked by hand; otherwise the page ticks the ones that suit the search. */
  selectionByHand: boolean;
  /** Roles the person added themselves, kept for next time (data/boards.json). */
  ownRoles: string[];
  settings: { maxJobs: number; maxCredits: number; model: string; cacheOnly: boolean };
  run?: RunView;
};

export type TryResult = { name: string; url: string; jobs: number };
