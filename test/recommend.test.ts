import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { groupsOf, splitBoards, type Suitable } from "../src/recommend.ts";
import { ROLE_GROUPS } from "../src/role-list.ts";

const picked = JSON.parse(readFileSync("boards.json", "utf8")) as (Suitable & { name: string })[];
const names = (xs: { name: string }[]) => xs.map((b) => b.name);

describe("which boards suit a search", () => {
  test("no roles yet: nothing suits, so nothing is ticked", () => {
    expect(splitBoards(picked, [], []).first).toEqual([]);
  });

  test("roles from the list find their group; a typed role finds it from its words", () => {
    expect([...groupsOf(["Frontend engineer"])]).toEqual(["Engineering"]);
    expect([...groupsOf(["Product designer"])]).toEqual(["Design"]);
    expect([...groupsOf(["Senior Shopify developer"])]).toEqual(["Engineering"]);
    expect([...groupsOf(["Head of growth marketing"])]).toEqual(["Marketing and sales"]);
    expect([...groupsOf(["Senior technical recruiter"])]).toEqual(["People and finance"]);
    expect([...groupsOf(["Hardware engineer"])]).toEqual(["Hardware"]);
    expect([...groupsOf(["Embedded software engineer"])]).toEqual(["Engineering", "Hardware"]);
    expect([...groupsOf(["Chief vibes officer"])]).toEqual([]);
  });

  test("an engineer from India: engineering boards first, then India's, then the general ones; no design or sales boards", () => {
    const { first, rest } = splitBoards(picked, ["Frontend engineer"], ["india"]);
    expect(names(first).slice(0, 2)).toEqual(["We Work Remotely · Front-end", "We Work Remotely · Full-stack"]);
    expect(names(first)).toContain("Cutshort · Frontend");
    expect(names(first)).toContain("Wellfound · India");
    expect(names(first)).toContain("Remotive · Remote jobs");
    expect(names(first)).toContain("Himalayas · Worldwide"); // worldwide suits every region
    for (const n of ["We Work Remotely · Design", "We Work Remotely · Sales and marketing", "Himalayas · Europe", "Get on Board · Programming"]) expect(names(rest)).toContain(n);
    // Made for the role, then for the region, then general.
    expect(names(first).indexOf("Wellfound · India")).toBeGreaterThan(names(first).indexOf("Arc · Remote jobs"));
    expect(names(first).indexOf("Remotive · Remote jobs")).toBeGreaterThan(names(first).indexOf("Wellfound · India"));
  });

  test("a designer with no region: design boards first, every region board suits, engineering boards go below", () => {
    const { first, rest } = splitBoards(picked, ["Product designer"], []);
    expect(names(first).slice(0, 6)).toEqual(["We Work Remotely · Design", "Dribbble · Design jobs", "YC startups · Design", "Wellfound · Product designer", "Himalayas · Product designer", "Get on Board · Design"]);
    expect(names(first)).toContain("Himalayas · Europe");
    expect(names(rest)).toContain("We Work Remotely · Front-end");
  });

  test("a recruiter: people and finance boards first; a hardware engineer: hardware boards first, no software boards", () => {
    const recruiter = splitBoards(picked, ["Recruiter"], []);
    expect(names(recruiter.first).slice(0, 5)).toEqual(["Remotive · Human resources", "Remotive · Finance", "Himalayas · Recruiter", "Himalayas · Accountant", "We Work Remotely · Management and finance"]);
    const hardware = splitBoards(picked, ["Hardware engineer"], []);
    expect(names(hardware.first).slice(0, 4)).toEqual(["Wellfound · Hardware", "Himalayas · Hardware engineer", "Built In · Remote hardware", "Open Robotics · Jobs"]);
    expect(names(hardware.rest)).toContain("We Work Remotely · Front-end");
  });

  test("your own boards always come first", () => {
    const { first } = splitBoards([...picked, { name: "Mine", own: true }], ["Product designer"], ["us"]);
    expect(first[0]!.name).toBe("Mine");
  });

  test("every group a board names is a group in the role list, and every board is in one list or the other", () => {
    const groups = new Set(ROLE_GROUPS.map((g) => g.group));
    for (const b of picked) for (const f of b.fits ?? []) expect(groups.has(f)).toBe(true);
    const { first, rest } = splitBoards(picked, ["Frontend engineer"], ["us"]);
    expect(first.length + rest.length).toBe(picked.length);
  });
});
