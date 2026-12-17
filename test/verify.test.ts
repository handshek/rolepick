import { describe, expect, test } from "bun:test";
import { ground, urlKey, verifyClaims } from "../src/verify.ts";
import { decide as decideReasons, parsePayUsd, rank } from "../src/verdict.ts";
import { reasonText } from "../src/reasons.ts";
import type { VerifiedClaim, JobResult } from "../src/types.ts";

const page = { url: "https://jobs.example.com/a?gh_jid=1", title: "A", markdown: "We are **fully remote**. Candidates must be US citizens only. Apply now — we’re hiring!" };

describe("quote grounding", () => {
  test("verbatim quote on a read page is grounded, ignoring markdown and case", () => {
    expect(ground("we are fully remote", [page], []).grounding).toBe("grounded");
  });
  test("curly quotes and dashes match straight ones", () => {
    expect(ground("Apply now - we're hiring", [page], []).grounding).toBe("grounded");
  });
  test("short quotes can't ground anything", () => {
    expect(ground("remote", [page], []).grounding).toBe("too_short");
    expect(ground("US only", [page], []).grounding).toBe("too_short");
  });
  test("pay quotes can be a bare number range", () => {
    const pp = { url: "u", title: "", markdown: "Salary: $85,000–$100,000 per year" };
    expect(ground("$85,000–$100,000", [pp], [], "pay").grounding).toBe("grounded");
    expect(ground("$85,000–$100,000", [pp], [], "live").grounding).toBe("too_short");
  });
  test("an apply button's label is enough to show a job is open, and only that", () => {
    const pp = { url: "u", title: "", markdown: "Frontend Engineer\n[Apply Now](https://x.test/apply)\nAbout the job" };
    expect(ground("Apply Now", [pp], [], "live").grounding).toBe("grounded");
    expect(ground("Apply Now", [pp], [], "location").grounding).toBe("too_short");
    expect(ground("Now", [pp], [], "live").grounding).toBe("too_short");
    expect(ground("Apply", [{ ...pp, markdown: "[Apply](x)" }], [], "live").grounding).toBe("too_short"); // a bare "Apply" is on every board card
  });
  test("no partial-word matches", () => {
    expect(ground("e US citizens onl", [page], []).grounding).toBe("ungrounded");
  });
  test("quote only in a search snippet is weaker", () => {
    const hit = { title: "Job", url: "https://x.com", description: "Remote anywhere in the world" };
    expect(ground("remote anywhere in the world", [page], [hit]).grounding).toBe("snippet_only");
  });
  test("meets/conflicts without a found quote become unknown; quote found on another page re-points the url", () => {
    const [a, b] = verifyClaims(
      [
        { check: "location", status: "conflicts", quote: "must be US citizens only", url: "https://wrong.example.com", note: "" },
        { check: "live", status: "meets", quote: "this posting is open", note: "" },
      ],
      [page],
      [],
    );
    expect(a!.status).toBe("conflicts");
    expect(a!.url).toBe(page.url);
    expect(b!.status).toBe("unknown");
    expect(b!.modelStatus).toBe("meets");
  });
  test("cleanUrl shows a posting link without tracking (LinkedIn live run printed 200-character links)", async () => {
    const { cleanUrl } = await import("../src/verify.ts");
    expect(cleanUrl("https://in.linkedin.com/jobs/view/frontend-engineer-at-razorpay-4486837789?position=53&pageNum=0&refId=rf5HU%2BXNY&trackingId=pZNa%3D%3D")).toBe("https://in.linkedin.com/jobs/view/frontend-engineer-at-razorpay-4486837789");
    expect(cleanUrl("https://boards.greenhouse.io/acme/jobs?gh_jid=123&utm_source=x#apply")).toBe("https://boards.greenhouse.io/acme/jobs?gh_jid=123");
  });
  test("cleanUrl keeps ?position= outside LinkedIn (some careers sites use it as the posting id)", async () => {
    const { cleanUrl } = await import("../src/verify.ts");
    expect(cleanUrl("https://careers.acme.com/jobs?position=123&utm_source=x")).toBe("https://careers.acme.com/jobs?position=123");
  });
  test("urlKey keeps posting ids, drops tracking", () => {
    expect(urlKey("https://www.x.com/jobs/?gh_jid=1&utm_source=li#top")).toBe("x.com/jobs?gh_jid=1");
    expect(urlKey("https://x.com/jobs?gh_jid=1")).not.toBe(urlKey("https://x.com/jobs?gh_jid=2"));
  });
});

/** decide() with its reasons as the words a person reads, so these tests pin the text too. */
const decide = (...args: Parameters<typeof decideReasons>) => {
  const d = decideReasons(...args);
  return { ...d, reasons: d.reasons.map(reasonText) };
};
const vc = (check: VerifiedClaim["check"], status: VerifiedClaim["status"]): VerifiedClaim => ({ check, status, quote: "We hire from anywhere in the world.", note: "", grounding: "grounded", modelStatus: status });

describe("verdict", () => {
  test("apply needs remote and live both verified", () => {
    expect(decide([vc("location", "meets"), vc("live", "meets")]).bucket).toBe("apply");
    expect(decide([vc("location", "meets"), vc("live", "unknown")]).bucket).toBe("maybe");
  });
  test("a verified conflict skips", () => {
    expect(decide([vc("location", "conflicts"), vc("live", "meets")]).bucket).toBe("skip");
    expect(decide([vc("location", "meets"), vc("live", "conflicts")]).bucket).toBe("skip");
  });
  test("sources that disagree are maybe, not skip", () => {
    const r = decide([vc("location", "meets"), vc("location", "conflicts"), vc("live", "meets")]);
    expect(r.bucket).toBe("maybe");
    expect(r.reasons[0]).toContain("disagree");
  });
  test("an explicit sentence overrules a board tag, in both directions", () => {
    const tag = (s: VerifiedClaim["status"]) => ({ ...vc("location", s), kind: "tag" as const, quote: "Anywhere in the World" });
    const r = decide([tag("meets"), vc("location", "conflicts"), vc("live", "meets")]);
    expect(r.bucket).toBe("skip");
    expect(r.reasons.join(" ")).toContain("overrule a board tag");
    expect(decide([vc("location", "meets"), tag("conflicts"), vc("live", "meets")]).bucket).toBe("apply");
  });
  test("a short label can't make Apply even when the model calls it explicit (Wellfound rerun: same quote, Apply once and Maybe once)", () => {
    const label = { ...vc("location", "meets"), kind: "explicit" as const, quote: "Hires remotely in Everywhere" };
    expect(decide([label, vc("live", "meets")]).bucket).toBe("maybe");
    expect(decide([{ ...label, quote: "Remote only • Everywhere, all countries welcome" }, vc("live", "meets")]).bucket).toBe("maybe");
    // Live, Dec 11 (EQLand on Wellfound): two of its fields quoted as one run of 8 words, no separator, called explicit.
    expect(decide([{ ...label, quote: "Hires remotely in Everywhere Remote Work Policy Remote only" }, vc("live", "meets")]).bucket).toBe("maybe");
    expect(decide([{ ...label, quote: "Remote Work Policy Remote only Hires remotely in Everywhere" }, vc("live", "meets")]).bucket).toBe("maybe");
    expect(decide([{ ...label, quote: "We hire remotely from anywhere in the world, including India." }, vc("live", "meets")]).bucket).toBe("apply");
  });
  test("where a quote was found matters (interrogate review: board text alone could make Apply)", () => {
    const job = { company: "Acme", url: "https://weworkremotely.com/remote-jobs/acme-frontend", listingUrl: "https://weworkremotely.com/categories/remote-front-end-programming-jobs" };
    const remote = { ...vc("location", "meets"), url: "https://jobs.ashbyhq.com/acme/1" };
    const button = (url: string) => ({ ...vc("live", "meets"), quote: "Apply Now", url });
    // An apply button on the board's category page is some other job's button.
    expect(decide([remote, button(job.listingUrl)], job).bucket).toBe("maybe");
    expect(decide([remote, button(job.url)], job).bucket).toBe("apply");
    expect(decide([remote, button("https://jobs.ashbyhq.com/acme/1")], job).bucket).toBe("apply");
    // A remote "sentence" that is really the board's own badge text stays a tag, however long.
    const badge = { ...vc("location", "meets"), kind: "explicit" as const, quote: "Remote: Anywhere in the World", url: job.listingUrl };
    expect(decide([badge, vc("live", "meets")], job).bucket).toBe("maybe");
  });
  test("a label on some other site can't make a Skip (HN live run: Kaida skipped on jobleads.com's 'United States')", () => {
    const job = { company: "Kaida", url: "https://kaida.dev/blog/looking-for-founding-team-members", listingUrl: "https://news.ycombinator.com/item?id=1" };
    const open = { ...vc("live", "meets"), url: job.url };
    const label = { ...vc("location", "conflicts"), kind: "tag" as const, quote: "Founding Team Member | United States", url: "https://www.jobleads.com/us/job/founding-team-member" };
    const r = decide([label, open], job);
    expect(r.bucket).toBe("maybe");
    expect(r.reasons).toContain('only another site\'s label says no ("Founding Team Member | United States"); the company\'s own pages don\'t');
    // The same label on the company's own job system still decides.
    expect(decide([{ ...label, url: "https://jobs.ashbyhq.com/kaida/1" }, open], job).bucket).toBe("skip");
    // And a sentence stating a rule still decides, wherever it was copied from.
    expect(decide([{ ...label, kind: "explicit" as const, quote: "You must be authorized to work in the United States." }, open], job).bucket).toBe("skip");
  });
  test("a board tag alone is not enough for apply", () => {
    const r = decide([{ ...vc("location", "meets"), kind: "tag", quote: "Anywhere in the World" }, vc("live", "meets")]);
    expect(r.bucket).toBe("maybe");
    expect(r.reasons.join(" ")).toContain("only a board tag");
  });
  test("a bare 'Remote' tag proves nothing about working from abroad", () => {
    const bare = { ...vc("location", "meets"), kind: "tag" as const, quote: "San Francisco, CA · Remote" };
    const hybrid = { ...vc("location", "conflicts"), kind: "tag" as const, quote: "Location Type Hybrid" };
    // Before: the bare tag "disagreed" with the hybrid chip, so the job went to Maybe (Harvey, moaijobs run).
    expect(decide([bare, hybrid, vc("live", "meets")]).bucket).toBe("skip");
    expect(decide([bare, vc("live", "meets")]).reasons).toContain("location not confirmed: remote from India");
  });
  test("tag vs tag: the company's own page beats the board's badge", () => {
    const board = { ...vc("location", "meets"), kind: "tag" as const, quote: "Anywhere in the World", url: "https://weworkremotely.com/remote-jobs/acme-fe" };
    const ats = { ...vc("location", "conflicts"), kind: "tag" as const, quote: "Location: United States", url: "https://jobs.ashbyhq.com/acme/1" };
    const r = decide([board, ats, vc("live", "meets")], { company: "Acme" });
    expect(r.bucket).toBe("skip");
    expect(r.reasons.join(" ")).toContain("company's own page overrules");
    // The company's own site counts too; a random aggregator doesn't.
    const site = { ...ats, url: "https://careers.acme.io/jobs/1" };
    expect(decide([board, site, vc("live", "meets")], { company: "Acme Inc" }).bucket).toBe("skip");
    const aggregator = { ...ats, url: "https://builtin.com/job/acme-frontend/1" };
    expect(decide([board, aggregator, vc("live", "meets")], { company: "Acme" }).bucket).toBe("maybe");
  });
  test("the skip's basis is only the conflicts that survived (an overruled tag isn't rechecked)", () => {
    const remoteOk = vc("location", "meets"); // explicit: "hire anywhere, India included"
    const sfTag = { ...vc("location", "conflicts"), kind: "tag" as const, quote: "San Francisco, CA" };
    const closed = { ...vc("live", "conflicts"), quote: "no longer accepting applications" };
    const r = decide([remoteOk, sfTag, closed]);
    expect(r.bucket).toBe("skip");
    expect(r.basis).toEqual([closed]);
  });
  test("location words are word-bounded: Indiana isn't India, Global HQ isn't global", async () => {
    const { placeFits: saysAbroad, locationScore } = await import("../src/location.ts");
    expect(saysAbroad("Remote – Indiana")).toBe(false);
    expect(saysAbroad("Global HQ: Austin")).toBe(false);
    expect(saysAbroad("Remote (Global)")).toBe(true);
    expect(saysAbroad("Anywhere in the World")).toBe(true);
    expect(saysAbroad("Remote - India")).toBe(true);
    expect(locationScore("Indianapolis, IN")).toBe(0);
    expect(locationScore("Remote · New York")).toBe(2);
    expect(locationScore(undefined)).toBe(1);
  });
  test("'anywhere in <a region>' and look-alike words aren't open to India", async () => {
    const { placeFits: saysAbroad } = await import("../src/location.ts");
    const open = ["Join us based anywhere in the world", "Remote only · Everywhere", "Hires remotely in Everywhere", "Anywhere in the World", "Remote — anywhere", "Remote within India", "Worldwide", "Remote (Global, US hours)", "Asia-Pacific", "Work from anywhere in India"];
    const closed = ["Remote everywhere in the U.S.", "Everywhere in the United States", "Remote (Worldwide) - US citizens only", "Worldwide · LATAM only", "Anywhere in the U.S.", "Remote - Anywhere in the United States", "Work from anywhere in Europe", "International Falls, MN", "World Trade Center office", "Remote (US/Canada); global team", "Remote, US only", "Remote: Americas"];
    expect(open.filter((t) => !saysAbroad(t))).toEqual([]);
    expect(closed.filter((t) => saysAbroad(t))).toEqual([]);
  });
  test("role mismatch never skips, only demotes", () => {
    expect(decide([vc("location", "meets"), vc("live", "meets"), vc("role_fit", "conflicts")]).bucket).toBe("maybe");
  });
  test("pay parsing for ranking", () => {
    expect(parsePayUsd("$165K - $265K")).toBe(265000);
    expect(parsePayUsd("₹30L – ₹50L")).toBe(60000);
    expect(parsePayUsd("£140K - £355K")).toBe(461500);
    expect(parsePayUsd("competitive")).toBeUndefined();
  });
  test("hourly and monthly pay, as boards write it (from real runs), still sorts", () => {
    expect(parsePayUsd("$23-34/hr")).toBe(68000);
    expect(parsePayUsd("$80 - $100 an hour")).toBe(200000);
    expect(parsePayUsd("$90-155/h")).toBe(310000);
    expect(parsePayUsd("₹5000 - ₹10000 / mo")).toBe(1440);
    expect(parsePayUsd("2500 - 3000 USD/month")).toBe(36000);
    expect(parsePayUsd("$120,000 a year, 40 hours a week")).toBe(120000);
  });
  test("each Maybe says what to check, in plain words", async () => {
    const { toResult } = await import("../src/verdict.ts");
    const cand = { job: { title: "FE", company: "Acme", url: "https://acme.com/jobs/1", from: "page" }, fit: "strong", why: "" } as const;
    const out = (claims: VerifiedClaim[], pages = [{ url: "https://acme.com/jobs/1", title: "", markdown: "" }]) => ({ claims, summary: "", pages, stats: {} }) as never;
    const tag = { ...vc("location", "meets"), kind: "tag" as const, quote: "Anywhere in the World" };
    expect(toResult(cand, out([vc("live", "meets")])).toCheck).toBe("The posting never says whether you can work from India. Ask if they hire in India.");
    // Replay of the moaijobs run: no page could be opened, and it still said "never says where".
    const unopened = "The posting couldn't be opened, so only the board's listing was seen. Open the link and check that you can work from India and that it's still open.";
    expect(toResult(cand, out([], [])).toCheck).toBe(unopened);
    expect(toResult(cand, out([], [{ url: "https://board.example.com/jobs", title: "board listing", markdown: "AI engineer · Remote" }])).toCheck).toBe(unopened);
    expect(toResult(cand, out([tag, vc("live", "meets")])).toCheck).toBe('Only a location tag says you can work from India ("Anywhere in the World"); the posting\'s own text doesn\'t. Ask if they hire in India.');
    expect(toResult(cand, out([vc("location", "meets")])).toCheck).toBe("It's quoted that you can work from India, but not that the job is still open. Open the link and look for an apply button or a deadline.");
    expect(toResult(cand, out([tag])).toCheck).toBe('Only a location tag says you can work from India ("Anywhere in the World"); the posting\'s own text doesn\'t. Ask if they hire in India. Also check it\'s still open.');
    const disagree = [vc("location", "meets"), { ...vc("location", "conflicts"), quote: "Must live in the US." }, vc("live", "meets")];
    expect(toResult(cand, out(disagree)).toCheck).toBe('Two sources disagree on where you can work from ("We hire from anywhere in the world." vs "Must live in the US."). Ask which is right.');
    expect(toResult(cand, out([vc("location", "meets"), vc("live", "meets")]), { bucket: "maybe", reason: { code: "apply-quote-failed", doubts: [{ check: "location", why: "x" }] } }).toCheck).toBe('The quote saying you can work from India didn\'t hold up on a second look ("We hire from anywhere in the world."). Ask if they hire in India.');
    expect(toResult(cand, out([vc("location", "meets"), { ...vc("live", "meets"), quote: "Apply right here:" }]), { bucket: "maybe", reason: { code: "apply-quote-failed", doubts: [{ check: "live", why: "x" }] } }).toCheck).toBe('The quote for still open didn\'t hold up on a second look ("Apply right here:"). Open the link to check it\'s still taking applications.');
    expect(toResult(cand, out([vc("location", "meets"), vc("live", "meets")])).toCheck).toBe(undefined);
    // Saved HN run: Evaboot had "Telecommuting is OK" and "REMOTE worldwide"; show the one that says worldwide.
    const two = [{ ...tag, quote: "Telecommuting is OK" }, { ...tag, quote: "Agentic Python Engineer | REMOTE worldwide" }];
    expect(toResult(cand, out(two)).toCheck).toContain('("Agentic Python Engineer | REMOTE worldwide")');
    // Saved HN run: Fly.io was a Skip whose quote didn't clearly rule India out.
    const flyQuote = "We currently focus our hiring in Australia, Brazil, Canada";
    expect(toResult(cand, out([{ ...vc("location", "conflicts"), quote: flyQuote }]), { bucket: "maybe", reason: { code: "skip-quote-failed", doubts: [{ check: "location", why: "x" }] } }).toCheck).toBe(`It looked like a Skip, but this quote doesn't clearly rule you out: "${flyQuote}". Read it and decide.`);
  });

  test("Maybes closest to Apply come first: remote and open quoted, then one of them, then neither", () => {
    const c = (check: VerifiedClaim["check"], kind?: "tag") => ({ ...vc(check, "meets"), ...(kind ? { kind, quote: "Anywhere in the World" } : {}) });
    const mk = (title: string, claims: VerifiedClaim[]) => ({ bucket: "maybe", fit: "ok", claims, job: { title } }) as unknown as JobResult;
    const out = rank([mk("neither", []), mk("open only", [c("live")]), mk("both, remote is a badge", [c("location", "tag"), c("live")]), mk("remote only", [c("location")])]).map((r) => r.job.title);
    expect(out).toEqual(["both, remote is a badge", "remote only", "open only", "neither"]);
  });

  test("rank: bucket, then fit, then pay", () => {
    const mk = (bucket: JobResult["bucket"], fit: JobResult["fit"], payUsd?: number) => ({ bucket, fit, payUsd, claims: [], job: { title: `${bucket}-${fit}-${payUsd}` } }) as unknown as JobResult;
    const out = rank([mk("maybe", "strong"), mk("apply", "ok", 100), mk("apply", "strong", 50), mk("apply", "strong", 90)]).map((r) => r.job.title);
    expect(out).toEqual(["apply-strong-90", "apply-strong-50", "apply-ok-100", "maybe-strong-undefined"]);
  });
});

describe("verdict for other searches", () => {
  const quoted = (check: VerifiedClaim["check"], status: VerifiedClaim["status"], quote: string, kind?: "tag"): VerifiedClaim => ({ ...vc(check, status), quote, ...(kind ? { kind } : {}) });
  const onsiteUS = { workplaces: ["onsite" as const], regions: ["us" as const] };

  test("on-site in the US: an office quoted in a US city is as strong as remote-from-India", () => {
    const office = quoted("location", "meets", "This role is on-site in our San Francisco, CA office, five days a week.");
    const r = decide([office, vc("live", "meets")], {}, onsiteUS);
    expect(r).toMatchObject({ bucket: "apply", reasons: ["on-site in the US and still open, both quoted"] });
    // The same job for someone who wants remote from India.
    expect(decide([quoted("location", "conflicts", "This role is on-site in our San Francisco, CA office."), vc("live", "meets")]).reasons[0]).toBe('not remote from India: "This role is on-site in our San Francisco, CA office."');
  });

  test("a board tag counts only when it names a place the search accepts, and still can't make Apply", () => {
    const sf = quoted("location", "meets", "San Francisco, CA · On-site", "tag");
    expect(decide([sf, vc("live", "meets")], {}, onsiteUS).reasons).toContain("only a board tag says on-site in the US; the posting doesn't");
    expect(decide([sf, vc("live", "meets")]).reasons).toContain("location not confirmed: remote from India");
    const emea = quoted("location", "meets", "Remote, EMEA", "tag");
    expect(decide([emea, vc("live", "meets")], {}, { workplaces: ["remote"], regions: ["europe"] }).reasons).toContain("only a board tag says open to Europe; the posting doesn't");
    expect(decide([emea, vc("live", "meets")], {}, { workplaces: ["remote"], regions: ["anywhere"] }).reasons).toContain("location not confirmed: remote worldwide");
  });

  test("a Skip names the search", () => {
    const usOnly = quoted("location", "conflicts", "You must be based in the United States.");
    expect(decide([usOnly, vc("live", "meets")], {}, { workplaces: ["remote"], regions: ["europe"] }).reasons[0]).toBe('not remote from Europe: "You must be based in the United States."');
    expect(decide([usOnly], {}, { workplaces: ["hybrid", "onsite"], regions: ["india"] }).reasons[0]).toBe('office not in India: "You must be based in the United States."');
  });

  test("nothing ticked: no location check; still open alone decides, and a location quote can't skip", () => {
    const off = { workplaces: [], regions: [] };
    expect(decide([vc("live", "meets")], {}, off)).toMatchObject({ bucket: "apply", reasons: ["still open, quoted"] });
    expect(decide([quoted("location", "conflicts", "On-site in London, five days a week."), vc("live", "meets")], {}, off).bucket).toBe("apply");
    expect(decide([vc("live", "unknown")], {}, off)).toMatchObject({ bucket: "maybe", reasons: ["still-open not confirmed"] });
    expect(decide([quoted("live", "conflicts", "This job is no longer accepting applications.")], {}, off).bucket).toBe("skip");
  });

  test("each Maybe says what to check, for the search", async () => {
    const { toResult } = await import("../src/verdict.ts");
    const cand = { job: { title: "FE", company: "Acme", url: "https://acme.com/jobs/1", from: "page" }, fit: "strong", why: "" } as const;
    const out = (claims: VerifiedClaim[]) => ({ claims, summary: "", pages: [{ url: "https://acme.com/jobs/1", title: "", markdown: "" }], stats: {} }) as never;
    expect(toResult(cand, out([vc("live", "meets")]), undefined, { workplaces: ["remote"], regions: ["europe"] }).toCheck).toBe("The posting never says whether you can work from Europe. Ask if they hire in Europe.");
    expect(toResult(cand, out([vc("live", "meets")]), undefined, { workplaces: ["hybrid"], regions: ["us"] }).toCheck).toBe("The posting never says whether it's hybrid in the US. Ask if the office is in the US.");
    expect(toResult(cand, out([]), undefined, { workplaces: [], regions: [] }).toCheck).toBe("It's not confirmed the job is still open. Open the link and look for an apply button or a deadline.");
  });
});
