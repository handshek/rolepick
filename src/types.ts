// Shared shapes. Read this file first: every other file passes these around.

import type { Where } from "./search.ts";

export type Profile = {
  about: string;
  roles: string[];
  levels: string[];
  notLevels: string[];
  /** Free text about where they can work. Not read by the checks: `where` is (search.ts). */
  location?: string;
  pay: string;
  /** Where they want to work: Workplace × Country (search.ts). Missing = remote from India (DEFAULT_WHERE). */
  where?: Where;
};

/** One job as it appears on a board. `listing` is verbatim board text for this job; `listingUrl` is the board page it came from. */
export type Job = {
  title: string;
  company: string;
  location?: string;
  pay?: string;
  posted?: string;
  url: string;
  listing?: string;
  listingUrl?: string;
  /** page: read off the board page; feed: the board's RSS/Atom feed; api: the company's job system (Greenhouse, Lever…); map: a sitemap link (title only). */
  from: "page" | "map" | "feed" | "api";
  /** The boards (by name) that listed this job, in a run of several boards. */
  boards?: string[];
  /** Where you apply, when the posting links to the company's own application page (Ashby, Greenhouse…). */
  applyUrl?: string;
};

export type Candidate = { job: Job; fit: "strong" | "ok"; why: string };

/** The four things the deep check answers. `location`: the job fits where the person wants to work (their search). */
export const CHECKS = ["location", "live", "role_fit", "pay"] as const;
export type CheckId = (typeof CHECKS)[number];

export type Claim = {
  check: CheckId;
  status: "meets" | "conflicts" | "unknown";
  quote?: string;
  url?: string;
  /** explicit = a sentence stating a rule ("You must reside in the US"); tag = a label or badge ("Anywhere in the World"). */
  kind?: "explicit" | "tag";
  note: string;
};

/**
 * Did the quote really appear on a page the agent read?
 * grounded: yes, verbatim. snippet_only: only in a search-result snippet (weaker).
 * ungrounded: not found anywhere. too_short: under 3 words / 12 chars, can't prove much.
 */
export type Grounding = "grounded" | "snippet_only" | "ungrounded" | "too_short" | "no_quote";
export type VerifiedClaim = Claim & { grounding: Grounding; modelStatus: Claim["status"] };

export type Page = { url: string; title: string; markdown: string };
/** The title given to the board's own text when it's handed to the agent as evidence: not a page that was opened. */
export const BOARD_LISTING = "board listing";
export type SearchHit = { title: string; url: string; description: string };

export type Bucket = "apply" | "maybe" | "skip";

export type JobResult = {
  job: Job;
  fit: Candidate["fit"];
  bucket: Bucket;
  reasons: string[];
  claims: VerifiedClaim[];
  summary: string;
  payUsd?: number;
  /** For a Maybe: one plain line saying what to check before applying. */
  toCheck?: string;
  stats: { toolCalls: number; modelCalls: number; credits: number; ms: number; finished: boolean; challenged: boolean };
};

/** One line of the run's trace.jsonl: everything the agent and the app did, in order. */
export type TraceEvent = { t: number; job?: string; kind: string; [k: string]: unknown };
