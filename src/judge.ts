// Steps 4 + 5 for one job: the verdict (plain code), then a second look at the quotes it rests on.
// Shared by the real pipeline (run.ts) and the planted eval, so the eval tests the same path.

import type { LanguageModel } from "ai";
import type { Candidate, JobResult, TraceEvent } from "./types.ts";
import type { AgentOutput } from "./agent.ts";
import type { Usage } from "./llm.ts";
import { decide, toResult } from "./verdict.ts";
import { quotesSupport } from "./quotecheck.ts";
import { contextAround } from "./verify.ts";
import { DEFAULT_WHERE, type Where } from "./search.ts";

export async function judge(c: Candidate, out: AgentOutput, model: LanguageModel, usage: Usage, trace: (e: Omit<TraceEvent, "t">) => void = () => {}, where: Where = DEFAULT_WHERE): Promise<JobResult> {
  const r = toResult(c, out, undefined, where);

  if (r.bucket === "apply") {
    // Only the quotes the apply rests on: not a tag or a board's apply button the rules set aside.
    const { basis } = decide(out.claims, c.job, where);
    trace({ job: c.job.url, kind: "quote_check_start" });
    const qc = await quotesSupport(basis, model, usage, "meets", undefined, where);
    trace({ job: c.job.url, kind: "quote_check", side: "meets", ...qc });
    return qc.ok ? r : toResult(c, out, { bucket: "maybe", reason: qc.problems.join("; ") }, where);
  }

  if (r.bucket === "skip") {
    // Only the conflicts the skip actually rests on, not ones the rules already overruled.
    const { basis } = decide(out.claims, c.job, where);
    trace({ job: c.job.url, kind: "quote_check_start" });
    const qc = await quotesSupport(basis, model, usage, "conflicts", (x) => contextAround(x.quote, out.pages), where);
    trace({ job: c.job.url, kind: "quote_check", side: "conflicts", ok: qc.supported.some(Boolean), problems: qc.problems, supported: qc.supported });
    if (!qc.supported.some(Boolean))
      return toResult(c, out, { bucket: "maybe", reason: `the quote behind Skip doesn't hold up: ${qc.problems.join("; ")}` }, where);
  }
  return r;
}
