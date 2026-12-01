// The Role picker's list (src/role-list.ts, built by scripts/role-list.ts on 2026-12-01).

import { describe, expect, test } from "bun:test";
import { ALL_ROLES, ROLE_GROUPS, findRole } from "../src/role-list.ts";

const lower = (s: string) => s.toLowerCase();
const SENIORITY = /\b(senior|sr|junior|jr|staff|principal|lead|head of|chief|intern|internship|entry[- ]level|mid[- ]level|associate|distinguished|new grad|founding|i{1,3}|iv)\b\.?/i;

describe("role list", () => {
  test("groups come in a fixed order", () => {
    expect(ROLE_GROUPS.map((g) => g.group)).toEqual(["Engineering", "AI and data", "Design", "Product and program", "Marketing and sales", "Operations and support", "People and finance", "Hardware"]);
    expect(ROLE_GROUPS.every((g) => g.roles.length > 0)).toBe(true);
  });

  test("no role is listed twice, ignoring case, within or across groups", () => {
    const grouped = ROLE_GROUPS.flatMap((g) => g.roles).map(lower);
    expect(new Set(grouped).size).toBe(grouped.length);
    expect(new Set(ALL_ROLES.map(lower)).size).toBe(ALL_ROLES.length);
  });

  test("ALL_ROLES holds exactly the grouped roles", () => {
    expect([...ALL_ROLES].sort()).toEqual(ROLE_GROUPS.flatMap((g) => g.roles).sort());
    expect(ALL_ROLES.length).toBeGreaterThanOrEqual(60);
    expect(ALL_ROLES.length).toBeLessThanOrEqual(150);
  });

  test("no seniority words in role names", () => {
    expect(ALL_ROLES.filter((r) => SENIORITY.test(r))).toEqual([]);
  });

  test("names are sentence case, with acronyms and brand casing kept", () => {
    // A word after the first is lowercase, or an acronym/brand with 2+ capitals ("AI", "MLOps", "iOS").
    const ok = (w: string) => w === w.toLowerCase() || (w.match(/[A-Z]/g) ?? []).length >= 2 || /^[a-z]+[A-Z]/.test(w);
    for (const r of ALL_ROLES) {
      expect(r).toBe(r.replace(/\s+/g, " ").trim());
      const [first, ...rest] = r.split(" ");
      expect(first![0] === first![0]!.toUpperCase() || ok(first!)).toBe(true); // "iOS engineer"
      expect(rest.filter((w) => !ok(w))).toEqual([]);
    }
    expect(ALL_ROLES).toContain("iOS engineer");
    expect(ALL_ROLES).toContain("DevOps engineer");
  });

  test("distinct jobs stay apart", () => {
    for (const r of ["Frontend engineer", "Full-stack engineer", "Backend engineer", "Data engineer", "Data scientist", "Machine learning engineer", "AI engineer", "Product designer", "Product manager"]) {
      expect(ALL_ROLES).toContain(r);
    }
  });

  test("findRole matches ignoring case, spaces and hyphens", () => {
    expect(findRole("Frontend engineer")).toBe("Frontend engineer");
    expect(findRole("  frontend ENGINEER ")).toBe("Frontend engineer");
    expect(findRole("front-end engineer")).toBe("Frontend engineer");
    expect(findRole("full stack engineer")).toBe("Full-stack engineer");
    expect(findRole("fullstack engineer")).toBe("Full-stack engineer");
    expect(findRole("ai engineer")).toBe("AI engineer");
  });

  test("findRole finds nothing for unknown or empty text", () => {
    expect(findRole("")).toBeUndefined();
    expect(findRole("   ")).toBeUndefined();
    expect(findRole("Dragon tamer")).toBeUndefined();
    expect(findRole("frontend")).toBeUndefined(); // exact match only, not a prefix
  });

  test("every listed role finds itself", () => {
    for (const r of ALL_ROLES) expect(findRole(r)).toBe(r);
  });
});
