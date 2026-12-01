// Replays a run's boards from the cache (0 credits) and shows what the shortlist picks for given roles.
//   bun eval/role-replay.ts runs/<time> "product developer" ["another role" ...]
// Prints every title that contains a role word, then the picks with and without the roles.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Budget, ContextWeb } from "../src/web.ts";
import { makeModel, Usage } from "../src/llm.ts";
import { readBoard } from "../src/board.ts";
import { pickJobs } from "../src/filter.ts";
import { parseOptions, REPO } from "../src/options.ts";
import type { Job } from "../src/types.ts";
import { whereOf } from "../src/summary.ts";

const [dir, ...roles] = Bun.argv.slice(2);
if (!dir || !roles.length) throw new Error("usage: bun eval/role-replay.ts runs/<time> <role> [role...]");
process.chdir(REPO);
const run = JSON.parse(readFileSync(join(dir, "run.json"), "utf8"));
const parsed = parseOptions([]);
if (!parsed.ok) throw new Error("profile");
// The run's own place (runs saved before it was recorded were remote from India).
const profile = { ...parsed.opts.profile, where: whereOf(run) };
const model = makeModel();
const usage = new Usage("claude-haiku-5-5");
const web = new ContextWeb(new Budget(0), { cacheOnly: true });

const jobs: Job[] = [];
for (const b of run.boards) {
  const r = await readBoard(b.url, { web, model, usage, profile, maxPages: 5, trace: () => {} });
  console.log(`${b.name}: ${r.jobs.length} jobs from the cache (run had ${b.jobs})`);
  jobs.push(...r.jobs);
}
const words = roles.flatMap((r) => r.toLowerCase().split(/\W+/)).filter((w) => w.length > 3 && !["engineer", "developer"].includes(w));
const hits = jobs.filter((j) => words.some((w) => j.title.toLowerCase().includes(w)));
console.log(`\n${hits.length} titles with ${words.join("/")}:`);
for (const j of hits.slice(0, 40)) console.log(`  ${j.title} | ${j.company} | ${j.location ?? ""}`);

for (const [label, p] of [["with roles " + roles.join(", "), { ...profile, roles }], ["profile roles", profile]] as const) {
  const { picks } = await pickJobs(jobs, p, model, usage, 10);
  console.log(`\n== picks, ${label}:`);
  for (const c of picks) console.log(`  ${c.fit} | ${c.job.title} | ${c.job.company} | ${c.why}`);
}
console.log(`\nmodel cost ≈ $${usage.dollars?.toFixed(3)}`);
