// The home page's search: levels, workplace by region, and the resume upload's checks.
// No model calls here: readResume's request is tried live by hand; these cover what the app does around it.

import { describe, expect, test } from "bun:test";
import { LEVELS, isLevel, levelsLabel, withLevels } from "../src/levels.ts";
import { cleanRead, resumeFile } from "../src/resume.ts";
import { cleanSearch, defaultSearch, findRegion, isRegion, isWorkplace, phrases, REGIONS, ruleOf, WORKPLACES, type Where } from "../src/search.ts";
import { locationScore, placeFits } from "../src/location.ts";
import type { Profile } from "../src/types.ts";

const profile: Profile = { about: "a", roles: ["frontend engineer"], levels: ["mid"], notLevels: ["senior"], location: "India", pay: "any" };

describe("level", () => {
  test("none ticked is any level: no levels to match, none refused", () => {
    const any = withLevels(profile, []);
    expect(any.notLevels).toEqual([]);
    expect(any.levels).toEqual(["any level"]);
    expect(any.roles).toEqual(profile.roles);
  });

  test("one level replaces levels and notLevels only", () => {
    const senior = withLevels(profile, ["senior"]);
    expect(senior.levels).toContain("senior");
    expect(senior.notLevels).not.toContain("senior");
    expect(senior.roles).toEqual(profile.roles);
    expect(senior.location).toBe(profile.location);
  });

  test("several levels: the union of their levels, and their refusals minus anything a ticked level wants", () => {
    const midSenior = withLevels(profile, ["mid", "senior"]);
    expect(midSenior.levels).toEqual(["mid-level (plain 'Engineer', 'Engineer II')", "founding engineer", "senior"]);
    // Mid-level refuses "senior" and Senior wants it; Senior refuses "junior", which no ticked level wants.
    expect(midSenior.notLevels).not.toContain("senior");
    expect(midSenior.notLevels).toContain("junior");
    expect(midSenior.notLevels).toContain("staff");
    const juniorStaff = withLevels(profile, ["staff", "junior"]);
    expect(juniorStaff.notLevels).not.toContain("junior");
    expect(juniorStaff.notLevels).not.toContain("staff");
    expect(juniorStaff.notLevels).not.toContain("new grad");
    expect(juniorStaff.notLevels).toContain("manager");
    expect(withLevels(profile, ["junior", "mid", "senior", "staff"]).notLevels).toEqual(["intern", "manager", "director", "head of"]);
  });

  test("no preset both wants and refuses the same level", () => {
    for (const l of LEVELS) for (const want of l.levels) expect(l.notLevels).not.toContain(want);
  });

  test("labels and ids", () => {
    expect(LEVELS.map((l) => l.id)).toEqual(["junior", "mid", "senior", "staff"]);
    expect(isLevel("staff")).toBe(true);
    expect(isLevel("profile")).toBe(false);
    expect(isLevel("vp")).toBe(false);
    expect(levelsLabel([])).toBe("Any level");
    expect(levelsLabel(["mid"])).toBe("Mid-level");
    expect(levelsLabel(["mid", "senior", "staff"])).toBe("3 levels");
  });
});

describe("search: workplace by region", () => {
  const w = (workplaces: Where["workplaces"], regions: Where["regions"]): Where => ({ workplaces, regions });

  test("the lists, their order and their guards", () => {
    expect(WORKPLACES.map((x) => x.label)).toEqual(["Remote", "Hybrid", "On-site"]);
    expect(REGIONS.slice(0, 4).map((x) => x.label)).toEqual(["Anywhere", "United States", "Canada", "All of Latin America"]);
    expect(REGIONS.length).toBe(38); // Anywhere, All of Europe, All of Latin America and 35 countries
    // The ids from before countries keep their meaning.
    for (const [id, label] of [["us", "United States"], ["europe", "All of Europe"], ["latam", "All of Latin America"], ["india", "India"], ["anywhere", "Anywhere"]]) expect(REGIONS.find((r) => r.id === id)?.label).toBe(label);
    expect(isWorkplace("onsite")).toBe(true);
    expect(isWorkplace("office")).toBe(false);
    expect(isRegion("latam")).toBe(true);
    expect(isRegion("de")).toBe(true);
    expect(isRegion("asia")).toBe(false);
    expect(cleanSearch({ roles: [" AI engineer ", "ai engineer", ""], levels: ["profile", "mid"], workplaces: ["remote", "moon"], regions: ["india", "us", 3] })).toEqual({ roles: ["AI engineer"], levels: ["mid"], workplaces: ["remote"], regions: ["us", "india"] });
    expect(cleanSearch(null)).toEqual({ roles: [], levels: [], workplaces: [], regions: [] });
  });

  test("the terminal's search is the profile's roles, remote from India", () => {
    expect(defaultSearch(profile)).toEqual({ roles: ["frontend engineer"], levels: [], workplaces: ["remote"], regions: ["india"] });
    expect(phrases(defaultSearch(profile)).skip).toBe("Not remote from India");
  });

  test("remote + Europe: a remote job open to Europe; worldwide counts; another region's doesn't", () => {
    const eu = w(["remote"], ["europe"]);
    expect(placeFits("Remote, EMEA", eu)).toBe(true);
    expect(placeFits("Remote · Berlin, Germany", eu)).toBe(true);
    expect(placeFits("Anywhere in the World", eu)).toBe(true);
    expect(placeFits("Remote, US only", eu)).toBe(false);
    expect(placeFits("Remote (US/Canada)", eu)).toBe(false);
    expect(placeFits("Anywhere in the U.S.", eu)).toBe(false);
    expect(placeFits("Remote", eu)).toBe(false);
  });

  test("on-site + US: the office is in the US", () => {
    const us = w(["onsite"], ["us"]);
    expect(placeFits("On-site in our San Francisco, CA office", us)).toBe(true);
    expect(placeFits("Austin, TX", us)).toBe(true);
    expect(placeFits("New York, NY · In-office", us)).toBe(true);
    expect(placeFits("London, UK · On-site", us)).toBe(false);
    // A remote job isn't an office job, even one open to the US.
    expect(placeFits("Remote, US", us)).toBe(false);
    // Hybrid ticked too: the office still has to be in the US.
    expect(placeFits("Hybrid · Seattle", w(["hybrid", "onsite"], ["us"]))).toBe(true);
  });

  test("anywhere is remote worldwide only; it doesn't pair with hybrid or on-site", () => {
    const anywhere = w(["remote"], ["anywhere"]);
    expect(placeFits("Anywhere in the World", anywhere)).toBe(true);
    expect(placeFits("Remote (Worldwide)", anywhere)).toBe(true);
    expect(placeFits("Remote - India", anywhere)).toBe(false);
    expect(placeFits("Remote, EMEA", anywhere)).toBe(false);
    expect(placeFits("Worldwide · LATAM only", anywhere)).toBe(false);
    // Remote + Hybrid with only "anywhere": no hybrid pair is formed.
    expect(ruleOf(w(["remote", "hybrid"], ["anywhere"]))).toEqual({ off: false, remote: ["anywhere"] });
    // No workplace ticked + anywhere: remote worldwide.
    expect(ruleOf(w([], ["anywhere"]))).toEqual({ off: false, remote: ["anywhere"] });
    // Only hybrid/on-site with "anywhere": no pair at all, so the arrangement alone has to hold.
    expect(ruleOf(w(["hybrid"], ["anywhere"]))).toEqual({ off: false, office: { workplaces: ["hybrid"], regions: "any" } });
  });

  test("any ticked pair is enough", () => {
    const mix = w(["remote", "hybrid"], ["us", "india"]);
    expect(placeFits("Remote - India", mix)).toBe(true);
    expect(placeFits("Hybrid · Boston, MA", mix)).toBe(true);
    expect(placeFits("Hybrid · Paris", mix)).toBe(false);
    expect(placeFits("Remote, LATAM", mix)).toBe(false);
  });

  test("no workplace = any arrangement; no region = the arrangement alone; neither = no check", () => {
    expect(placeFits("On-site, Bengaluru", w([], ["india"]))).toBe(true);
    expect(placeFits("Remote - APAC", w([], ["india"]))).toBe(true);
    expect(placeFits("On-site, London", w([], ["india"]))).toBe(false);
    expect(placeFits("Remote", w(["remote"], []))).toBe(true);
    expect(placeFits("On-site, London", w(["remote"], []))).toBe(false);
    expect(placeFits("Hybrid, London", w(["hybrid"], []))).toBe(true);
    expect(ruleOf(w([], []))).toEqual({ off: true });
    expect(placeFits("On-site, Mars", w([], []))).toBe(true);
    expect(locationScore("On-site, Mars", w([], []))).toBe(1);
    expect(locationScore("Remote, US only", w(["remote"], ["us"]))).toBe(3);
    expect(locationScore("Remote, US only", w(["remote"], ["india"]))).toBe(2);
    expect(locationScore("On-site, London", w(["remote"], ["india"]))).toBe(0);
  });

  test("every sentence names the choice", () => {
    const say = (ws: Where["workplaces"], rs: Where["regions"]) => {
      const p = phrases(w(ws, rs));
      return [p.yes, p.no, p.unclear, p.skip, p.ask];
    };
    expect(say(["remote"], ["india"])).toEqual(["Open to India", "Not open to India", "India not confirmed", "Not remote from India", "Ask if they hire in India"]);
    expect(say(["remote"], ["us", "europe"])).toEqual(["Open to the US or Europe", "Not open to the US or Europe", "US or Europe not confirmed", "Not remote from the US or Europe", "Ask if they hire in the US or Europe"]);
    expect(say(["remote"], ["anywhere"])).toEqual(["Open worldwide", "Not open worldwide", "Worldwide not confirmed", "Not remote worldwide", "Ask if they hire worldwide"]);
    expect(say(["hybrid"], ["us"])).toEqual(["Hybrid in the US", "Not hybrid in the US", "Office not confirmed", "Not hybrid in the US", "Ask if the office is in the US"]);
    expect(say(["hybrid", "onsite"], ["india"])).toEqual(["Hybrid or on-site in India", "Office not in India", "Office not confirmed", "Office not in India", "Ask if the office is in India"]);
    expect(say([], ["india"])).toEqual(["Open to India", "Not open to India", "India not confirmed", "Not open to India", "Ask if they hire in India"]);
    expect(say(["remote", "hybrid"], ["europe"])).toEqual(["Open to Europe", "Not remote or hybrid in Europe", "Europe not confirmed", "Not remote or hybrid in Europe", "Ask if they hire in Europe"]);
    expect(say(["remote"], [])).toEqual(["Remote", "Not remote", "Remote not confirmed", "Not remote", "Ask if it's remote"]);
    expect(phrases(w([], [])).off).toBe(true);
  });
});

describe("resume upload", () => {
  const b64 = (s: string) => Buffer.from(s).toString("base64");

  test("takes a PDF or a text file", () => {
    const pdf = resumeFile({ name: "cv.pdf", type: "application/pdf", data: b64("%PDF-1.4 rest") });
    expect(typeof pdf === "object" && pdf.type).toBe("application/pdf");
    const md = resumeFile({ name: "cv.md", type: "", data: b64("# Me") });
    expect(typeof md === "object" && md.type).toBe("text/plain");
  });

  test("says what's wrong with anything else", () => {
    expect(resumeFile({ name: "cv.docx", type: "application/vnd.openxmlformats", data: b64("x") })).toBe("Upload your resume as a PDF or a text file.");
    expect(resumeFile({ name: "cv.pdf", type: "application/pdf", data: "" })).toBe("That file is empty.");
    expect(resumeFile({ name: "cv.pdf", type: "application/pdf", data: b64("<html>") })).toBe("That file isn't a PDF.");
    expect(resumeFile({ name: "cv.txt", type: "text/plain", data: "A".repeat(7_000_000) })).toMatch(/over 5 MB/);
  });

  test("what the model sends back is cleaned: three short titles at most, no repeats, a known level", () => {
    const r = cleanRead({ roles: [" Frontend   engineer ", "frontend engineer", "AI engineer", "Design engineer", "Extra"], level: "vp", domain: " Fintech " });
    expect(r).toEqual({ roles: ["Frontend engineer", "AI engineer", "Design engineer"], level: "mid", domain: "Fintech" });
    expect(cleanRead({ roles: "nope", level: "senior", domain: "" })).toEqual({ roles: [], level: "senior" });
  });
});

describe("search: countries and their areas", () => {
  const w = (workplaces: Where["workplaces"], regions: Where["regions"]): Where => ({ workplaces, regions });

  test("remote + a country: open to it, to its whole area, or worldwide; another country of the area isn't", () => {
    const de = w(["remote"], ["de"]);
    expect(placeFits("Remote, EU", de)).toBe(true);
    expect(placeFits("Remote (EMEA)", de)).toBe(true);
    expect(placeFits("Remote · Berlin", de)).toBe(true);
    expect(placeFits("Anywhere in the World", de)).toBe(true);
    expect(placeFits("Remote (France)", de)).toBe(false);
    expect(placeFits("Remote, US only", de)).toBe(false);
    expect(placeFits("Anywhere - Germany only", w(["remote"], ["anywhere"]))).toBe(false);
    const ca = w(["remote"], ["ca"]);
    expect(placeFits("Remote, North America", ca)).toBe(true);
    expect(placeFits("Remote · Toronto", ca)).toBe(true);
    expect(placeFits("Remote, US", ca)).toBe(false);
    expect(placeFits("Remote, LATAM", w(["remote"], ["mx"]))).toBe(true);
    expect(placeFits("Remote, Bogotá", w(["remote"], ["co"]))).toBe(true);
    expect(placeFits("Remote, Brazil", w(["remote"], ["co"]))).toBe(false);
  });

  test("All of Europe takes any European country and Europe-wide postings, nothing outside it", () => {
    const eu = w(["remote"], ["europe"]);
    for (const t of ["Remote (Germany only)", "Remote, Poland", "Remote, EU", "Lisbon, Portugal (remote)", "Remote, UK"]) expect(placeFits(t, eu)).toBe(true);
    for (const t of ["Remote, Canada", "Remote, LATAM", "Remote, India"]) expect(placeFits(t, eu)).toBe(false);
  });

  test("an office in a country is named by the country, not by its area", () => {
    expect(placeFits("Hybrid · Munich", w(["hybrid"], ["de"]))).toBe(true);
    expect(placeFits("Hybrid · EU", w(["hybrid"], ["de"]))).toBe(false);
    expect(placeFits("Hybrid · Madrid", w(["hybrid"], ["de"]))).toBe(false);
    expect(placeFits("Hybrid · Madrid", w(["hybrid"], ["europe"]))).toBe(true);
  });

  test("every sentence names the country", () => {
    const de = phrases(w(["remote"], ["de"]));
    expect([de.yes, de.skip, de.ask, de.unclear, de.claim]).toEqual(["Open to Germany", "Not remote from Germany", "Ask if they hire in Germany", "Germany not confirmed", "you can work from Germany"]);
    expect(phrases(w(["remote"], ["ca"])).ask).toBe("Ask if they hire in Canada");
    expect(phrases(w(["hybrid", "onsite"], ["gb"])).skip).toBe("Office not in the UK");
    expect(phrases(w(["remote"], ["nl", "ph"])).fit).toBe("remote from the Netherlands or the Philippines");
    // Past three, the page names two and counts the rest; the model is still told every one.
    const five = phrases(w(["remote"], ["de", "fr", "es", "pt", "pl"]));
    expect(five.skip).toBe("Not remote from France, Germany or 3 more");
    expect(five.wants[0]).toContain("someone living in France, Germany, Poland, Portugal or Spain may take");
    expect(five.rulesOut).toContain("include none of France, Germany, Poland, Portugal and Spain");
  });

  test("a typed place is found by id, name or another word for it", () => {
    expect(["de", "Germany", " germany ", "Deutschland"].map(findRegion)).toEqual(["de", "de", "de", "de"]);
    expect(["UK", "United Kingdom", "the UK", "LATAM", "All of Europe", "worldwide", "india", "USA"].map(findRegion)).toEqual(["gb", "gb", "gb", "latam", "europe", "anywhere", "india", "us"]);
    expect(findRegion("Atlantis")).toBeUndefined();
  });
});
