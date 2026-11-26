// Step 4: the verdict. Plain code, not the model: the model only supplies claims, and only
// claims with a quote found on a real page count (see verify.ts).
//
//   skip  = a verified conflict on remote_abroad or live, with nothing verified on the other side
//   apply = remote_abroad AND live both verified "meets", and role_fit isn't a verified conflict
//   maybe = everything else: unknowns, or sources that disagree
//
// Inside each bucket: strong role fit first, then higher pay.

import type { Bucket, Candidate, JobResult, VerifiedClaim } from "./types.ts";
import type { AgentOutput } from "./agent.ts";

const get = (cs: VerifiedClaim[], check: VerifiedClaim["check"]) => cs.filter((c) => c.check === check);

export function decide(claims: VerifiedClaim[]): { bucket: Bucket; reasons: string[] } {
  const reasons: string[] = [];
  const remote = get(claims, "remote_abroad");
  const live = get(claims, "live");
  const fit = get(claims, "role_fit");
  const has = (cs: VerifiedClaim[], s: VerifiedClaim["status"]) => cs.some((c) => c.status === s);

  for (const [name, cs] of [["remote_abroad", remote], ["live", live]] as const) {
    if (has(cs, "conflicts") && has(cs, "meets")) reasons.push(`${name}: sources disagree`);
  }
  if (reasons.length) return { bucket: "maybe", reasons };

  if (has(remote, "conflicts")) return { bucket: "skip", reasons: [`not remote from India: "${remote.find((c) => c.status === "conflicts")?.quote}"`] };
  if (has(live, "conflicts")) return { bucket: "skip", reasons: [`closed: "${live.find((c) => c.status === "conflicts")?.quote}"`] };

  if (has(remote, "meets") && has(live, "meets")) {
    if (has(fit, "conflicts")) return { bucket: "maybe", reasons: ["remote and live, but the role looks like a mismatch"] };
    return { bucket: "apply", reasons: ["remote from India and live, both quoted"] };
  }
  if (!has(remote, "meets")) reasons.push("remote-from-India not confirmed");
  if (!has(live, "meets")) reasons.push("still-open not confirmed");
  return { bucket: "maybe", reasons };
}

export function toResult(c: Candidate, out: AgentOutput, override?: { bucket: Bucket; reason: string }): JobResult {
  const { bucket, reasons } = decide(out.claims);
  const payClaim = out.claims.find((x) => x.check === "pay" && x.status === "meets");
  return {
    job: c.job,
    fit: c.fit,
    bucket: override?.bucket ?? bucket,
    reasons: override ? [override.reason, ...reasons] : reasons,
    claims: out.claims,
    summary: out.summary,
    payUsd: parsePayUsd(payClaim?.quote ?? c.job.pay),
    stats: out.stats,
  };
}

const ORDER: Record<Bucket, number> = { apply: 0, maybe: 1, skip: 2 };

export function rank(rs: JobResult[]): JobResult[] {
  const fitScore = (r: JobResult) => (r.fit === "strong" ? 2 : 1) - (r.claims.some((c) => c.check === "role_fit" && c.status === "conflicts") ? 2 : 0);
  return [...rs].sort((a, b) => ORDER[a.bucket] - ORDER[b.bucket] || fitScore(b) - fitScore(a) || (b.payUsd ?? -1) - (a.payUsd ?? -1));
}

/** Rough USD per year, from the top of a stated range. Only for sorting, never for rejecting. */
const FX: Record<string, number> = { $: 1, usd: 1, "€": 1.1, eur: 1.1, "£": 1.3, gbp: 1.3, "ca$": 0.72, cad: 0.72, "₹": 0.012, inr: 0.012 };
export function parsePayUsd(text?: string): number | undefined {
  if (!text) return undefined;
  const t = text.toLowerCase().replace(/,/g, "");
  const cur = Object.keys(FX)
    .sort((a, b) => b.length - a.length)
    .find((k) => t.includes(k));
  if (!cur) return undefined;
  const nums = [...t.matchAll(/(\d+(?:\.\d+)?)\s*(k|l|lakh|lpa|m)?\b/g)].map(([, n, u]) => {
    const v = Number(n);
    return u === "k" ? v * 1e3 : u === "m" ? v * 1e6 : u && u.startsWith("l") ? v * 1e5 : v;
  });
  const top = Math.max(...nums.filter((n) => n >= 1000));
  if (!Number.isFinite(top)) return undefined;
  const perYear = /month|\/mo\b|monthly/.test(t) ? top * 12 : /hour|\/hr\b/.test(t) ? top * 2000 : top;
  return Math.round(perYear * FX[cur]!);
}
