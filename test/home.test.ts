// The home page's search: the Level choice, recent searches read back from runs/, and the resume upload's checks.
// No model calls here: readResume's request is tried live by hand; these cover what the app does around it.

import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LEVELS, isLevel, levelLabel, withLevel } from "../src/levels.ts";
import { recentSearches } from "../src/recent.ts";
import { cleanRead, resumeFile } from "../src/resume.ts";
import type { Profile } from "../src/types.ts";

const profile: Profile = { about: "a", roles: ["frontend engineer"], levels: ["mid"], notLevels: ["senior"], location: "India", pay: "any" };

describe("level", () => {
  test("Your levels keeps the profile; a preset replaces levels and notLevels only", () => {
    expect(withLevel(profile, "profile")).toBe(profile);
    expect(withLevel(profile, undefined)).toBe(profile);
    const senior = withLevel(profile, "senior");
    expect(senior.levels).toContain("senior");
    expect(senior.notLevels).not.toContain("senior");
    expect(senior.roles).toEqual(profile.roles);
    expect(senior.location).toBe(profile.location);
  });

  test("no preset both wants and refuses the same level", () => {
    for (const l of LEVELS) for (const want of l.levels ?? []) expect(l.notLevels ?? []).not.toContain(want);
  });

  test("labels and ids", () => {
    expect(isLevel("staff")).toBe(true);
    expect(isLevel("vp")).toBe(false);
    expect(levelLabel("mid")).toBe("Mid-level");
    expect(levelLabel(undefined)).toBe("Your levels");
  });
});

describe("recent searches", () => {
  const run = (root: string, dir: string, d: Record<string, unknown>) => {
    mkdirSync(join(root, dir), { recursive: true });
    writeFileSync(join(root, dir, "run.json"), typeof d === "string" ? d : JSON.stringify(d));
  };
  const boards = [{ name: "A · x", url: "https://a.example.com/x" }];

  test("newest first, one per distinct search, broken and stopped runs left out", () => {
    const root = mkdtempSync(join(tmpdir(), "recent-"));
    run(root, "2026-12-01T01", { startedAt: "2026-12-01T01:00:00Z", roles: ["AI engineer"], boards, results: [{ bucket: "apply" }, { bucket: "maybe" }, { bucket: "skip" }] });
    run(root, "2026-12-01T02", { startedAt: "2026-12-01T02:00:00Z", roles: ["ai engineer"], boards, results: [] });
    run(root, "2026-12-01T03", { startedAt: "2026-12-01T03:00:00Z", roles: ["Designer"], level: "senior", boards, results: [], stopped: true });
    run(root, "2026-12-01T04", { startedAt: "2026-12-01T04:00:00Z", roles: ["Designer"], level: "senior", boards, results: [{ bucket: "apply" }] });
    run(root, "2026-12-01T05", { startedAt: "2026-12-01T05:00:00Z", boards, results: [] });
    mkdirSync(join(root, "2026-12-01T06"));
    writeFileSync(join(root, "2026-12-01T06", "run.json"), "{ not json");

    const r = recentSearches(root);
    expect(r.map((x) => x.roles[0])).toEqual(["Designer", "ai engineer"]);
    expect(r[0]).toMatchObject({ level: "senior", apply: 1, maybe: 0 });
    expect(r[1]!.level).toBeUndefined();
  });

  test("a first visit has none", () => {
    expect(recentSearches(join(tmpdir(), "no-such-runs-dir"))).toEqual([]);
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
