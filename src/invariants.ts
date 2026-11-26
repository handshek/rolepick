// Rules that must hold on EVERY run, checked automatically at the end of each one.
// They don't prove the answers are right; they catch the app breaking its own promises.

import type { JobResult, Page } from "./types.ts";
import { ground } from "./verify.ts";

export type RunFacts = { results: (JobResult & { pages: Page[] })[]; creditsSpent: number; creditCap: number; boardUrls: Set<string> };

export function checkRun(r: RunFacts): string[] {
  const bad: string[] = [];
  if (r.creditsSpent > r.creditCap) bad.push(`spent ${r.creditsSpent} credits, cap was ${r.creditCap}`);
  for (const x of r.results) {
    const name = `${x.job.title} @ ${x.job.company}`;
    if (!r.boardUrls.has(x.job.url)) bad.push(`${name}: job link was not on the board`);
    for (const c of x.claims) {
      if (c.status !== "unknown" && ground(c.quote, x.pages, [], c.check).grounding !== "grounded") bad.push(`${name}: ${c.check} is ${c.status} without a quote found on a page`);
    }
    if (x.bucket === "apply") {
      for (const check of ["remote_abroad", "live"] as const) {
        if (!x.claims.some((c) => c.check === check && c.status === "meets")) bad.push(`${name}: apply without a verified ${check}`);
      }
      if (!x.claims.some((c) => c.check === "remote_abroad" && c.status === "meets" && c.kind !== "tag")) bad.push(`${name}: apply on a board tag alone`);
      if (x.claims.some((c) => (c.check === "remote_abroad" || c.check === "live") && c.status === "conflicts" && c.kind !== "tag")) bad.push(`${name}: apply despite an explicit verified conflict`);
    }
  }
  return bad;
}
