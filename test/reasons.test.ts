// The reasons a verdict gives (src/reasons.ts): each one's words read back as the same reason, so the code that reads
// a saved run (summary.ts, format.ts) can't drift from the code that wrote it (verdict.ts, judge.ts, run.ts).

import { describe, expect, test } from "bun:test";
import { readReason, reasonText, type Reason, type ReasonCode } from "../src/reasons.ts";
import { decide } from "../src/verdict.ts";
import { checksOf, nextStep } from "../src/summary.ts";
import { shortReason } from "../src/format.ts";
import { lc, phrases, type Where } from "../src/search.ts";
import type { Bucket, VerifiedClaim } from "../src/types.ts";

const WHERES: Where[] = [
  { workplaces: ["remote"], regions: ["india"] },
  { workplaces: ["remote"], regions: ["anywhere"] },
  { workplaces: ["onsite"], regions: ["us"] },
  { workplaces: ["hybrid", "onsite"], regions: ["india"] },
  { workplaces: ["remote", "hybrid"], regions: ["us", "de"] },
  { workplaces: [], regions: [] },
];
const INDIA = WHERES[0]!;
const quote = 'Must live in the US. "Really."\nNo exceptions; none';

/** One of every reason, for one search. A new reason must be added here, or this file won't typecheck. */
function oneOfEach(w: Where): Record<ReasonCode, Reason[]> {
  const p = phrases(w);
  return {
    apply: [{ code: "apply", place: lc(p.yes) }, { code: "apply" }],
    "role-mismatch": [{ code: "role-mismatch", place: lc(p.yes) }, { code: "role-mismatch" }],
    "location-rules-out": [{ code: "location-rules-out", rule: lc(p.skip), quote }],
    closed: [{ code: "closed", quote }],
    "dead-link": [{ code: "dead-link", status: 404 }],
    "only-board-tag": [{ code: "only-board-tag", place: lc(p.yes) }],
    "location-unconfirmed": [{ code: "location-unconfirmed", place: lc(p.fit) }],
    "open-unconfirmed": [{ code: "open-unconfirmed" }],
    "other-site-label": [{ code: "other-site-label", quote }],
    "sources-disagree": [{ code: "sources-disagree", check: "location" }, { code: "sources-disagree", check: "live" }],
    "posting-overrules-tag": [{ code: "posting-overrules-tag", check: "location", quote }, { code: "posting-overrules-tag", check: "live", quote }],
    "company-overrules-tag": [{ code: "company-overrules-tag", check: "live", quote }],
    "apply-quote-failed": [
      { code: "apply-quote-failed", doubts: [{ check: "location", why: "it says remote (not where)" }] },
      { code: "apply-quote-failed", doubts: [{ check: "location", why: "a; b" }, { check: "live", why: "no answer" }] },
      // The model's words can repeat the app's own; they still read back as one doubt.
      { code: "apply-quote-failed", doubts: [{ check: "live", why: "x; location: quote doesn't support it (y)" }] },
    ],
    "skip-quote-failed": [{ code: "skip-quote-failed", doubts: [{ check: "live", why: "it's open" }] }, { code: "skip-quote-failed", doubts: [] }],
  };
}

describe("a reason's words read back as the same reason", () => {
  test("every reason, for every kind of search", () => {
    for (const w of WHERES)
      for (const r of Object.values(oneOfEach(w)).flat()) {
        expect(readReason(reasonText(r))).toEqual(r);
      }
  });

  test("every reason decide() gives, over many mixes of quotes", () => {
    const claim = (check: VerifiedClaim["check"], status: VerifiedClaim["status"], q: string, kind?: "tag", url?: string): VerifiedClaim => ({ check, status, quote: q, kind, url, note: "", grounding: "grounded", modelStatus: status });
    const job = { company: "Acme", url: "https://acme.com/jobs/1", listingUrl: "https://board.example.com/jobs" };
    const location = [
      [],
      [claim("location", "meets", "We hire from anywhere in the world, India and the US included.")],
      [claim("location", "meets", "Anywhere in the World", "tag")],
      [claim("location", "meets", "Remote", "tag")],
      [claim("location", "conflicts", quote)],
      [claim("location", "conflicts", "Location: United States", "tag", "https://jobs.ashbyhq.com/acme/1")],
      [claim("location", "conflicts", "Founding Engineer | United States", "tag", "https://elsewhere.example.com/x")],
      [claim("location", "meets", "We hire from anywhere in the world."), claim("location", "conflicts", "Must live in the US.")],
      [claim("location", "meets", "Anywhere in the World", "tag"), claim("location", "conflicts", "Must live in the US.")],
      [claim("location", "meets", "Anywhere in the World", "tag", job.listingUrl), claim("location", "conflicts", "Location: United States", "tag", "https://jobs.ashbyhq.com/acme/1")],
    ];
    const live = [[], [claim("live", "meets", "Apply now", undefined, job.url)], [claim("live", "conflicts", "This job is closed.")], [claim("live", "meets", "Apply now", undefined, job.url), claim("live", "conflicts", "Closed", "tag")]];
    const fit = [[], [claim("role_fit", "conflicts", "We need a sales lead.")]];
    const seen = new Set<ReasonCode>();
    for (const w of WHERES)
      for (const a of location)
        for (const b of live)
          for (const c of fit)
            for (const r of decide([...a, ...b, ...c], job, w).reasons) {
              seen.add(r.code);
              expect(readReason(reasonText(r))).toEqual(r);
            }
    // The ones decide() gives; the rest come from the second look (judge.ts) and a dead link (run.ts).
    expect([...seen].sort()).toEqual(["apply", "company-overrules-tag", "location-rules-out", "location-unconfirmed", "only-board-tag", "open-unconfirmed", "other-site-label", "posting-overrules-tag", "role-mismatch", "sources-disagree", "closed"].sort() as ReasonCode[]);
  });
});

describe("a saved job's reason decides what the page shows", () => {
  // For a job whose only reason is this one, with no quotes and no hint: its bucket and the page's next step.
  // A new reason needs a row here, so someone decides what the page does with it.
  const SHOWS: Record<ReasonCode, { reason: Reason; bucket: Bucket; step: string }[]> = {
    apply: [{ reason: { code: "apply", place: "open to India" }, bucket: "apply", step: "Apply" }],
    "role-mismatch": [{ reason: { code: "role-mismatch", place: "open to India" }, bucket: "maybe", step: "Read the posting" }],
    "location-rules-out": [{ reason: { code: "location-rules-out", rule: "not remote from India", quote }, bucket: "skip", step: "Not remote from India" }],
    closed: [{ reason: { code: "closed", quote }, bucket: "skip", step: "Closed" }],
    "dead-link": [{ reason: { code: "dead-link", status: 410 }, bucket: "skip", step: "Dead link" }],
    "only-board-tag": [{ reason: { code: "only-board-tag", place: "open to India" }, bucket: "maybe", step: "Ask if they hire in India" }],
    "location-unconfirmed": [{ reason: { code: "location-unconfirmed", place: "remote from India" }, bucket: "maybe", step: "Ask if they hire in India" }],
    "open-unconfirmed": [{ reason: { code: "open-unconfirmed" }, bucket: "maybe", step: "Check it's still open" }],
    "other-site-label": [{ reason: { code: "other-site-label", quote }, bucket: "maybe", step: "Ask if they hire in India" }],
    "sources-disagree": [
      { reason: { code: "sources-disagree", check: "location" }, bucket: "maybe", step: "Ask if they hire in India" },
      { reason: { code: "sources-disagree", check: "live" }, bucket: "maybe", step: "Check it's still open" },
    ],
    "posting-overrules-tag": [{ reason: { code: "posting-overrules-tag", check: "live", quote }, bucket: "maybe", step: "Read the posting" }],
    "company-overrules-tag": [{ reason: { code: "company-overrules-tag", check: "location", quote }, bucket: "maybe", step: "Read the posting" }],
    "apply-quote-failed": [
      { reason: { code: "apply-quote-failed", doubts: [{ check: "location", why: "x" }] }, bucket: "maybe", step: "Ask if they hire in India" },
      { reason: { code: "apply-quote-failed", doubts: [{ check: "live", why: "x" }] }, bucket: "maybe", step: "Check it's still open" },
    ],
    // Its next step comes from the hint ("doesn't clearly rule you out"), which this job doesn't have.
    "skip-quote-failed": [{ reason: { code: "skip-quote-failed", doubts: [{ check: "location", why: "x" }] }, bucket: "maybe", step: "Read the posting" }],
  };

  test("the next step for each reason", () => {
    for (const { reason, bucket, step } of Object.values(SHOWS).flat()) {
      expect([reason.code, nextStep({ bucket, reasons: [reasonText(reason)] }, false, INDIA)]).toEqual([reason.code, step]);
    }
  });
});

describe("runs saved by older versions still read as they did", () => {
  // Wording from real runs in runs/, saved before the reasons had names. What they show was taken from the code
  // before this change, so a saved run looks the same today.
  const located = (status: VerifiedClaim["status"], q: string): VerifiedClaim => ({ check: "location", status, quote: q, note: "", grounding: "grounded", modelStatus: status });
  const open: VerifiedClaim = { check: "live", status: "meets", quote: "Apply now", note: "", grounding: "grounded", modelStatus: "meets" };
  const sentence = located("meets", "We hire from anywhere in the world.");
  const job = (bucket: Bucket, reasons: string[], claims: VerifiedClaim[] = [sentence, open]) => ({ bucket, reasons, claims });
  const status = (x: ReturnType<typeof job>) => checksOf(x, INDIA).map((c) => `${c.id}:${c.status}`).join(" ");

  test("wording the app no longer writes counts for nothing, as before", () => {
    for (const old of ["remote-from-India not confirmed", "remote_abroad: sources disagree", 'remote_abroad: the posting\'s own words overrule a board tag ("Anywhere")', "remote from India and live, both quoted", "remote_abroad: quote doesn't support it (says remote, not where); live: quote doesn't support it (no deadline) (was apply before this check)", "the quote behind Skip doesn't hold up: remote_abroad: quote doesn't support it (x) (was skip before this check)", ""]) {
      expect(readReason(old)).toBeUndefined();
      expect([old, nextStep(job("maybe", [old]), false, INDIA), status(job("maybe", [old]))]).toEqual([old, "Read the posting", "location:yes live:yes role_fit:unclear pay:unclear"]);
      expect(shortReason(old)).toBe(old);
    }
  });

  test("older wording the page did read still reads the same", () => {
    // "live" for still open, before it said "still open".
    expect(status(job("maybe", ["remote and live, but the role looks like a mismatch"]))).toBe("location:yes live:yes role_fit:no pay:unclear");
    // The second look before it said what the job was before.
    const noEnding = job("maybe", ["live: quote doesn't support it (no deadline)"]);
    expect([nextStep(noEnding, false, INDIA), status(noEnding)]).toEqual(["Check it's still open", "location:yes live:unclear role_fit:unclear pay:unclear"]);
    // "remote-from-India" with hyphens, the search's old name.
    const tagOnly = job("maybe", ["only a board tag says remote-from-India; the posting doesn't"], [located("meets", "Anywhere in the World")]);
    expect([nextStep(tagOnly, false, INDIA), shortReason(tagOnly.reasons[0]!)]).toEqual(["Ask if they hire in India", "only the board's tag says remote-from-India"]);
    // A quote over two lines.
    const twoLines = 'not remote from India: "Location Type\nHybrid"';
    const skip = job("skip", [twoLines], [located("conflicts", "Location Type\nHybrid")]);
    expect([nextStep(skip, false, INDIA), status(skip), shortReason(twoLines)]).toEqual(["Not remote from India", "location:no live:unclear role_fit:unclear pay:unclear", 'not remote from India · "Location Type\nHybrid"']);
    expect([nextStep(job("skip", ["closed: the posting's link is dead (HTTP 404)", twoLines]), false, INDIA), shortReason("closed: the posting's link is dead (HTTP 404)")]).toEqual(["Dead link", "closed · the posting's link is dead (HTTP 404)"]);
  });
});
