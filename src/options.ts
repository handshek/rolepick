// The command line, checked once at the edge. Everything past here trusts these values,
// so a typo can't become a NaN credit cap or zero workers.

import { parseArgs } from "node:util";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { homedir } from "node:os";
import type { Profile } from "./types.ts";
import { DEFAULT_MODEL } from "./llm.ts";
import { cleanWhere, findRegion, type Region } from "./search.ts";

export type Options = {
  /** A pasted link; none means "open the board checklist". */
  board?: string;
  maxJobs: number;
  maxCredits: number;
  /** --max-credits was given. Without it the cap grows with the number of boards (see runCap). */
  capSet: boolean;
  pages: number;
  toolsPerJob: number;
  stepsPerJob: number;
  concurrency: number;
  model: string;
  profile: Profile;
  fresh: boolean;
  cacheOnly: boolean;
  /** Set when --role chose the roles for this run. */
  roles?: string[];
};

export type Parsed = { ok: true; opts: Options } | { ok: false; error: string } | { ok: false; usage: true; exitCode: 0 | 1 };

/** The repo folder: runs, data, the page cache and the default profile live here, wherever you run from. */
export const REPO = resolve(import.meta.dir, "..");

/** A path under the home folder written from ~, as a person would type it. */
const home = (path: string) => (path.startsWith(homedir() + "/") ? "~" + path.slice(homedir().length) : path);

export const USAGE = `RolePick reads job boards, shortlists the jobs that fit your profile, checks
each posting, and sorts them into Apply, Maybe and Skip, with quotes.

Usage: job-screener                 pick boards from a checklist (remembered)
       job-screener <board-link>    screen one board you paste
       job-screener resume          pick up a run cut off by a closed terminal,
                                    a crash, or Ctrl+C twice
       job-screener web             the same in a page at http://localhost:4317
       job-screener service         keep that page running from login
                                    (job-screener service --help)

Examples:
  job-screener
  job-screener https://himalayas.app/jobs/countries/india --max-jobs 5
  job-screener --role "AI engineer" --country de
  job-screener <board-link> --cache-only --model anthropic/claude-haiku-5.5

Options:
  --role "AI engineer"  look only for this role this run (repeat for more);
                        levels, place and pay stay the profile's
  --country de          remote from this place this run (repeat for more): a
                        country (us, ca, gb, de, india… or its name), a whole
                        area (europe, latam) or anywhere. Default: the
                        profile's, or India
  --max-jobs 10         jobs to check in depth (a few credits each)
  --max-credits 50      Context.dev credit cap for the whole run
  --pages 5             listing pages to read per board at most
  --fresh               check again jobs checked in the last 14 days
  --cache-only          replay pages saved by earlier runs: 0 credits
  --profile FILE        who you are and what you want (default: profile.json)
  --model ID            default ${DEFAULT_MODEL}; an id with a slash, like
                        anthropic/claude-haiku-5.5, runs on OpenRouter
  -h, --help            this text

Jobs checked in the last 14 days and postings older than 60 days are left out.
Each run is saved in a folder of its own (report.md has every quote and link):
  ${home(REPO)}/runs/

Keys: ANTHROPIC_API_KEY, or ~/.config/job-screener/anthropic.key
      OPENROUTER_API_KEY, or ~/.config/job-screener/openrouter.key
      CONTEXT_DEV_API_KEY, or ~/.config/context-dev/account1.key`;


const COUNTS = { "max-jobs": "10", "max-credits": "50", pages: "5", "tools-per-job": "6", "steps-per-job": "10", concurrency: "3" } as const;

/** Every field the prompts use, so a typo fails here and not after the board was paid for. */
function profileProblem(p: unknown): string | undefined {
  const o = (p ?? {}) as Record<string, unknown>;
  const list = (v: unknown) => Array.isArray(v) && v.every((x) => typeof x === "string");
  const text = (v: unknown) => typeof v === "string" && v.trim() !== "";
  if (!list(o.roles) || !(o.roles as string[]).length) return `"roles": a non-empty list of text`;
  if (!list(o.levels)) return `"levels": a list of text`;
  if (!list(o.notLevels)) return `"notLevels": a list of text`;
  if (o.location !== undefined && typeof o.location !== "string") return `"location" to be text`;
  if (!text(o.pay)) return `"pay": text saying how to treat pay`;
  if (o.about !== undefined && typeof o.about !== "string") return `"about" to be text`;
  return undefined;
}

/** `cwd` is where the command was run, for a relative --profile; the default profile is the repo's. */
export function parseOptions(argv: string[], cwd = process.cwd()): Parsed {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        ...Object.fromEntries(Object.entries(COUNTS).map(([k, d]) => [k, { type: "string" as const, default: d }])),
        model: { type: "string", default: DEFAULT_MODEL },
        profile: { type: "string" },
        role: { type: "string", multiple: true },
        country: { type: "string", multiple: true },
        fresh: { type: "boolean", default: false },
        "cache-only": { type: "boolean", default: false },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch (e) {
    const msg = (e as Error).message;
    const flag = msg.match(/'(--?[\w-]+)[ ']/)?.[1] ?? "";
    if ((e as { code?: string }).code === "ERR_PARSE_ARGS_UNKNOWN_OPTION") return { ok: false, error: `unknown option ${flag} (see --help)` };
    if (/does not take an argument/.test(msg)) return { ok: false, error: `${flag} doesn't take a value` };
    return { ok: false, error: flag ? `${flag} needs a value` : msg.split("\n")[0]! };
  }
  const { values: v, positionals } = parsed;
  if (v.help) return { ok: false, usage: true, exitCode: 0 };
  const board = positionals[0];
  if (board === "help" && positionals.length === 1) return { ok: false, usage: true, exitCode: 0 };
  if (positionals.length > 1) return { ok: false, error: `one board link at a time, got ${positionals.length} ("${positionals.slice(1).join('", "')}"). To screen several, run job-screener with no link and tick them` };
  if (board !== undefined && !/^https?:\/\/[^\s/]+/i.test(board)) return { ok: false, error: `the board must be a web link starting with http:// or https://, got "${board}"` };

  const n: Record<string, number> = {};
  for (const k of Object.keys(COUNTS)) {
    const raw = String(v[k as keyof typeof v]);
    if (!/^[1-9]\d*$/.test(raw)) return { ok: false, error: `--${k} must be a whole number from 1, got "${raw}"` };
    n[k] = Number(raw);
  }

  const file = v.profile ? resolve(cwd, v.profile as string) : join(REPO, "profile.json");
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return { ok: false, error: `can't read the profile ${file}` };
  }
  let profile: Profile;
  try {
    profile = JSON.parse(text);
  } catch {
    return { ok: false, error: `the profile ${file} isn't valid JSON` };
  }
  // --role replaces the profile's roles for this run only; levels, place and pay stay.
  const roles = ((v.role as string[] | undefined) ?? []).map((r) => r.trim()).filter(Boolean);
  if (v.role && !roles.length) return { ok: false, error: `--role needs a role, like --role "AI engineer"` };
  if (roles.length) profile = { ...profile, roles };
  // A place from the profile ("where", old ids like "india" included) is cleaned; --country replaces its places.
  if (profile && typeof profile === "object" && "where" in profile) profile = { ...profile, where: cleanWhere(profile.where ?? {}) };
  const typed = ((v.country as string[] | undefined) ?? []).flatMap((c) => c.split(",")).map((c) => c.trim()).filter(Boolean);
  if (v.country && !typed.length) return { ok: false, error: `--country needs a place, like --country de or --country europe` };
  if (typed.length) {
    const regions: Region[] = [];
    for (const t of typed) {
      const r = findRegion(t);
      if (!r) return { ok: false, error: `--country: "${t}" isn't a place on the list. Use an id or a name, like us, gb, de, india, europe, latam or anywhere` };
      regions.push(r);
    }
    profile = { ...profile, where: cleanWhere({ workplaces: profile.where?.workplaces.length ? profile.where.workplaces : ["remote"], regions }) };
  }
  const bad = profileProblem(profile);
  if (bad) return { ok: false, error: `the profile ${file} needs ${bad}` };

  return {
    ok: true,
    opts: {
      board,
      maxJobs: n["max-jobs"]!,
      maxCredits: n["max-credits"]!,
      capSet: argv.some((a) => /^--max-credits(=|$)/.test(a)),
      pages: n.pages!,
      toolsPerJob: n["tools-per-job"]!,
      stepsPerJob: n["steps-per-job"]!,
      concurrency: n.concurrency!,
      model: v.model as string,
      profile,
      fresh: !!v.fresh,
      cacheOnly: !!v["cache-only"],
      roles: roles.length ? roles : undefined,
    },
  };
}
