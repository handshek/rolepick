// The command line, checked once at the edge. Everything past here trusts these values,
// so a typo can't become a NaN credit cap or zero workers.

import { parseArgs } from "node:util";
import { readFileSync } from "node:fs";
import type { Profile } from "./types.ts";
import { DEFAULT_MODEL } from "./llm.ts";

export type Options = {
  board: string;
  maxJobs: number;
  maxCredits: number;
  pages: number;
  toolsPerJob: number;
  stepsPerJob: number;
  concurrency: number;
  model: string;
  profile: Profile;
  fresh: boolean;
  cacheOnly: boolean;
};

export type Parsed = { ok: true; opts: Options } | { ok: false; error: string } | { ok: false; usage: true; exitCode: 0 | 1 };

export const USAGE = `Usage: bun run screen <job-board-url> [options]
  --max-jobs 10      jobs to check in depth
  --max-credits 50   Context.dev credit cap for the whole run
  --pages 3          listing pages to read at most
  --model ${DEFAULT_MODEL}
  --fresh            recheck jobs checked in the last 14 days
  --cache-only       replay pages saved in .cache/web; makes no Context.dev calls (0 credits)
  --profile profile.json`;

const COUNTS = { "max-jobs": "10", "max-credits": "50", pages: "3", "tools-per-job": "6", "steps-per-job": "10", concurrency: "3" } as const;

export function parseOptions(argv: string[]): Parsed {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        ...Object.fromEntries(Object.entries(COUNTS).map(([k, d]) => [k, { type: "string" as const, default: d }])),
        model: { type: "string", default: DEFAULT_MODEL },
        profile: { type: "string", default: "profile.json" },
        fresh: { type: "boolean", default: false },
        "cache-only": { type: "boolean", default: false },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch (e) {
    const msg = (e as Error).message;
    const flag = msg.match(/'(--?[\w-]+)'/)?.[1] ?? "";
    if ((e as { code?: string }).code === "ERR_PARSE_ARGS_UNKNOWN_OPTION") return { ok: false, error: `unknown option ${flag} (see --help)` };
    return { ok: false, error: flag ? `${flag} needs a value` : msg.split("\n")[0]! };
  }
  const { values: v, positionals } = parsed;
  if (v.help) return { ok: false, usage: true, exitCode: 0 };
  const board = positionals[0];
  if (!board) return { ok: false, usage: true, exitCode: 1 };
  if (!/^https?:\/\/[^\s/]+/i.test(board)) return { ok: false, error: `the board must be a web link starting with http:// or https://, got "${board}"` };

  const n: Record<string, number> = {};
  for (const k of Object.keys(COUNTS)) {
    const raw = String(v[k as keyof typeof v]);
    if (!/^[1-9]\d*$/.test(raw)) return { ok: false, error: `--${k} must be a whole number from 1, got "${raw}"` };
    n[k] = Number(raw);
  }

  const file = v.profile as string;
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
  if (!Array.isArray(profile?.roles) || !profile.roles.length) return { ok: false, error: `the profile ${file} needs a non-empty "roles" list` };

  return {
    ok: true,
    opts: {
      board,
      maxJobs: n["max-jobs"]!,
      maxCredits: n["max-credits"]!,
      pages: n.pages!,
      toolsPerJob: n["tools-per-job"]!,
      stepsPerJob: n["steps-per-job"]!,
      concurrency: n.concurrency!,
      model: v.model as string,
      profile,
      fresh: !!v.fresh,
      cacheOnly: !!v["cache-only"],
    },
  };
}
