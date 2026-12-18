// Steps 4 + 5 for one job: the verdict (plain code), then a second look at the quotes it rests on.
// Shared by the real pipeline (run.ts) and the planted eval, so the eval tests the same path.

import type { LanguageModel } from "ai";
import type { Candidate, JobResult, TraceEvent } from "./types.ts";
import type { AgentOutput } from "./agent.ts";
import type { Usage } from "./llm.ts";
import { decide, toResult } from "./verdict.ts";
import { quotesSupport } from "./quotecheck.ts";
import { doubtText } from "./reasons.ts";
import { contextAround } from "./verify.ts";
import { DEFAULT_WHERE, type Where } from "./search.ts";

export async function judge(c: Candidate, out: AgentOutput, model: LanguageModel, usage: Usage, trace: (e: Omit<TraceEvent, "t">) => void = () => {}, where: Where = DEFAULT_WHERE): Promise<JobResult> {
  // `basis` holds only the quotes the bucket rests on: not a tag, a board's apply button or a conflict the rules set aside.
  const { bucket, basis } = decide(out.claims, c.job, where);

  if (bucket === "apply") {
    trace({ job: c.job.url, kind: "quote_check_start" });
    const qc = await quotesSupport(basis, model, usage, "meets", undefined, where);
    trace({ job: c.job.url, kind: "quote_check", side: "meets", ok: qc.ok, problems: qc.doubts.map(doubtText), supported: qc.supported });
    if (!qc.ok) return toResult(c, out, { bucket: "maybe", reason: { code: "apply-quote-failed", doubts: qc.doubts } }, where);
  }

  if (bucket === "skip") {
    trace({ job: c.job.url, kind: "quote_check_start" });
    const qc = await quotesSupport(basis, model, usage, "conflicts", (x) => contextAround(x.quote, out.pages), where);
    trace({ job: c.job.url, kind: "quote_check", side: "conflicts", ok: qc.supported.some(Boolean), problems: qc.doubts.map(doubtText), supported: qc.supported });
    if (!qc.supported.some(Boolean)) return toResult(c, out, { bucket: "maybe", reason: { code: "skip-quote-failed", doubts: qc.doubts } }, where);
  }
  return toResult(c, out, undefined, where);
}
