// Steps 4 + 5 for one job: the verdict (plain code), then a second look at the quotes it rests on.
// Shared by the real pipeline (run.ts) and the planted eval, so the eval tests the same path.

import type { LanguageModel } from "ai";
import type { Candidate, JobResult, TraceEvent } from "./types.ts";
import type { AgentOutput } from "./agent.ts";
import type { Usage } from "./llm.ts";
import { toResult } from "./verdict.ts";
import { quotesSupport } from "./quotecheck.ts";
import { contextAround } from "./verify.ts";

export async function judge(c: Candidate, out: AgentOutput, model: LanguageModel, usage: Usage, trace: (e: Omit<TraceEvent, "t">) => void = () => {}): Promise<JobResult> {
  const r = toResult(c, out);

  if (r.bucket === "apply") {
    trace({ job: c.job.url, kind: "quote_check_start" });
    const qc = await quotesSupport(r.claims, model, usage, "meets");
    trace({ job: c.job.url, kind: "quote_check", side: "meets", ...qc });
    return qc.ok ? r : toResult(c, out, { bucket: "maybe", reason: qc.problems.join("; ") });
  }

  if (r.bucket === "skip") {
    // The skip rests on remote conflicts if there are any, else on "closed".
    const check = r.claims.some((x) => x.check === "remote_abroad" && x.status === "conflicts") ? "remote_abroad" : "live";
    const basis = r.claims.filter((x) => x.check === check);
    trace({ job: c.job.url, kind: "quote_check_start" });
    const qc = await quotesSupport(basis, model, usage, "conflicts", (x) => contextAround(x.quote, out.pages));
    trace({ job: c.job.url, kind: "quote_check", side: "conflicts", ok: qc.supported.some(Boolean), problems: qc.problems, supported: qc.supported });
    if (!qc.supported.some(Boolean))
      return toResult(c, out, { bucket: "maybe", reason: `the quote behind Skip doesn't hold up: ${qc.problems.join("; ")}` });
  }
  return r;
}
