// A posting's age, from what the board shows ("5 days ago", "3mo", "4 years ago", a date). Board pages keep
// listings up long after the job is gone: a live run on Dec 11 shortlisted Wellfound jobs posted 1 and 4 years
// earlier, and they used two of the ten checks. Postings older than MAX_AGE_DAYS are left out before the shortlist.

import { describe, expect, test } from "bun:test";
import { ageDays, MAX_AGE_DAYS, tooOld } from "../src/posted.ts";
import type { Job } from "../src/types.ts";

const NOW = new Date("2026-12-11T12:00:00Z");

describe("ageDays", () => {
  test("reads the ways boards say it (each seen in a saved run)", () => {
    const cases: [string, number][] = [
      ["28 mins ago", 0], ["12 hours ago", 0], ["6h", 0], ["today", 0], ["New", 0], ["yesterday", 1], ["1 day ago", 1],
      ["5 days ago", 5], ["3d", 3], ["20d", 20], ["2 weeks ago", 14], ["1 week ago", 7], ["30+ days ago", 30], ["Posted 3 days ago", 3],
      ["1 month ago", 30], ["3mo", 90], ["5 months ago", 150], ["1 year ago", 365], ["4 years ago", 1460],
      ["2026-12-01T08:53:34.275+00:00", 10], ["2023-10-11T13:32:38-04:00", 1156], ["4 Nov 2025", 402], ["20 Nov 2026", 21],
    ];
    for (const [text, days] of cases) expect([text, ageDays(text, NOW)]).toEqual([text, days]);
  });

  test("anything it can't read is unknown, so the job stays", () => {
    for (const text of ["", "?", "Nov 3", "Featured", "Recently", "2026-13-45"]) expect([text, ageDays(text, NOW)]).toEqual([text, undefined]);
  });
});

describe("tooOld", () => {
  const job = (posted: string | undefined, from: Job["from"] = "page"): Job => ({ title: "FE", company: "C", url: "https://c.example.com/1", from, posted });
  test(`a board's posting older than ${MAX_AGE_DAYS} days is left out; a newer or undated one stays`, () => {
    expect(tooOld(job("4 years ago"), NOW)).toBe(true);
    expect(tooOld(job("3mo"), NOW)).toBe(true);
    expect(tooOld(job("58 days ago"), NOW)).toBe(false);
    expect(tooOld(job(undefined), NOW)).toBe(false);
    expect(tooOld(job("4 years ago", "feed"), NOW)).toBe(true);
  });
  test("a company's own job system lists only open jobs, so an old date there doesn't mean gone", () => {
    expect(tooOld(job("2023-10-11T13:32:38-04:00", "api"), NOW)).toBe(false);
  });
});
