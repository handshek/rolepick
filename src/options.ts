// The command line, checked once at the edge. Everything past here trusts these values,
// so a typo can't become a NaN credit cap or zero workers.

import { parseArgs } from "node:util";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";
import type { Profile } from "./types.ts";
import { DEFAULT_MODEL, defaultModel } from "./llm.ts";
import { cleanWhere, findRegion, type Region } from "./search.ts";
import { boardLink } from "./board-link.ts";
import { starterProfile } from "./profile.ts";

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
  /** --model was given. Without it the model follows the keys saved (see defaultModel). */
  modelSet: boolean;
  /** No profile yet (an installed RolePick before its first terminal run) and no --role: the terminal asks first. */
  needsProfile: boolean;
  profile: Profile;
  fresh: boolean;
  cacheOnly: boolean;
  /** Set when --role chose the roles for this run. */
  roles?: string[];
};

export type Parsed = { ok: true; opts: Options } | { ok: false; error: string } | { ok: false; usage: true; exitCode: 0 | 1 };

/** The app's own folder: boards.json, the default profile and the built page ship here. */
export const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** The script the command runs: src/cli.ts in a checkout, the one-file bundle in the package (scripts/build.ts). */
export const ENTRY = existsSync(join(REPO, "src/cli.ts")) ? join(REPO, "src/cli.ts") : join(REPO, "dist/cli.js");

/**
 * Where runs, data/ and the page cache are written, wherever you run from. A checkout writes in itself, as it always
 * has. An installed package (npx rolepick, bunx rolepick) has no .git and writes in ~/.rolepick, never in its own
 * folder. ROLEPICK_HOME names another folder.
 */
export function dataDir(env: Record<string, string | undefined> = process.env, repo = REPO, home = homedir()): string {
  if (env.ROLEPICK_HOME) return resolve(env.ROLEPICK_HOME);
  return existsSync(join(repo, ".git")) ? repo : join(home, ".rolepick");
}
export const DATA = dataDir();

/** The profile used without --profile: the data folder's, else a checkout's own. An installed package ships none. */
export const profileFile = (data = DATA, repo = REPO) => (existsSync(join(data, "profile.json")) ? join(data, "profile.json") : join(repo, "profile.json"));

/** A path under the home folder written from ~, as a person would type it. */
const home = (path: string) => (path.startsWith(homedir() + "/") ? "~" + path.slice(homedir().length) : path);

export const USAGE = `RolePick reads job boards, shortlists the jobs that fit your profile, checks
each posting, and sorts them into Apply, Maybe and Skip, with quotes.

Usage: rolepick                     choose the terminal or the browser
       rolepick screen              pick boards from a checklist (remembered)
       rolepick <board-link>        screen one board you paste
       rolepick resume              pick up a run cut off by a closed terminal,
                                    a crash, or Ctrl+C twice
       rolepick web                 the same in a page at http://localhost:4317
       rolepick keys                change the keys saved on this computer
       rolepick profile             change the roles and countries to look for
       rolepick forget              delete the keys, runs and profile saved here
       rolepick service             keep that page running from login
                                    (rolepick service --help)

Choose job and Context credit limits before choosing the terminal or browser.
The limits apply to each search. Model usage is billed separately.
Set --max-jobs, --max-credits, --pages or --cache-only to skip this question.

Examples:
  rolepick screen
  rolepick https://himalayas.app/jobs/countries/india --max-jobs 5
  rolepick --role "AI engineer" --country de
  rolepick <board-link> --cache-only --model anthropic/claude-haiku-5.5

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
  --profile FILE        who you are and what you want (default: profile.json
                        in the folder that holds runs/, below)
  --model ID            default ${DEFAULT_MODEL}; an id with a slash, like
                        anthropic/claude-haiku-5.5, runs on OpenRouter
  -h, --help            this text

Jobs checked in the last 14 days and postings older than 60 days are left out.
Each run is saved in a folder of its own (report.md has every quote and link):
  ${home(DATA)}/runs/

Keys: CONTEXT_DEV_API_KEY, or ~/.config/context-dev/account1.key
      ANTHROPIC_API_KEY, or ~/.config/job-screener/anthropic.key
      OPENROUTER_API_KEY, or ~/.config/job-screener/openrouter.key
      rolepick keys saves them there.`;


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

/** `cwd` is where the command was run, for a relative --profile; the default profile is profileFile()'s. */
export function parseOptions(argv: string[], cwd = process.cwd(), defaultProfile = profileFile()): Parsed {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        ...Object.fromEntries(Object.entries(COUNTS).map(([k, d]) => [k, { type: "string" as const, default: d }])),
        model: { type: "string" },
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
  let board = positionals[0];
  if (board === "help" && positionals.length === 1) return { ok: false, usage: true, exitCode: 0 };
  if (positionals.length > 1) return { ok: false, error: `one board link at a time, got ${positionals.length} ("${positionals.slice(1).join('", "')}"). To screen several, run rolepick screen with no link and tick them` };
  if (board !== undefined) {
    const parsedBoard = boardLink(board);
    if ("error" in parsedBoard) return { ok: false, error: parsedBoard.error };
    board = parsedBoard.url;
  }

  const n: Record<string, number> = {};
  for (const k of Object.keys(COUNTS)) {
    const raw = String(v[k as keyof typeof v]);
    if (!/^[1-9]\d*$/.test(raw)) return { ok: false, error: `--${k} must be a whole number from 1, got "${raw}"` };
    n[k] = Number(raw);
  }

  const file = v.profile ? resolve(cwd, v.profile as string) : defaultProfile;
  // An installed RolePick has no profile until its first terminal run asks (profile.ts): until then, one that says
  // nothing about the person, and the terminal asks before it runs.
  const none = !v.profile && !existsSync(file);
  let profile: Profile;
  if (none) profile = starterProfile();
  else {
    let text: string;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      return { ok: false, error: `can't read the profile ${file}` };
    }
    try {
      profile = JSON.parse(text);
    } catch {
      return { ok: false, error: `the profile ${file} isn't valid JSON` };
    }
  }
  // --role replaces the profile's roles for this run only; levels, place and pay stay.
  const roles = ((v.role as string[] | undefined) ?? []).map((r) => r.trim()).filter(Boolean);
  if (v.role && !roles.length) return { ok: false, error: `--role needs a role, like --role "AI engineer"` };
  if (roles.length) profile = { ...profile, roles };
  const needsProfile = none && !roles.length;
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
  const bad = needsProfile ? undefined : profileProblem(profile);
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
      model: (v.model as string | undefined) ?? defaultModel(),
      modelSet: v.model !== undefined,
      needsProfile,
      profile,
      fresh: !!v.fresh,
      cacheOnly: !!v["cache-only"],
      roles: roles.length ? roles : undefined,
    },
  };
}
