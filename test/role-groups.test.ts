// The Role picker's group order (web/app/role-groups.ts): "Selected" heads the list with the roles ticked when the
// menu opened, and those roles leave their own group until it closes.

import { describe, expect, test } from "bun:test";
import { ADD, SELECTED, YOURS, roleGroups, shownGroups } from "../web/app/role-groups.ts";
import { ROLE_GROUPS } from "../src/role-list.ts";

const names = (groups: { value: string }[]) => groups.map((g) => g.value);
const items = (groups: { value: string; items: string[] }[], name: string) => groups.find((g) => g.value === name)?.items ?? [];

describe("role groups", () => {
  test("nothing ticked: no Selected group, the role list's groups, then Add", () => {
    const groups = roleGroups([], [], []);
    expect(names(groups)).toEqual([...ROLE_GROUPS.map((g) => g.group), ADD]);
  });

  test("the ticked roles head the list in the order they were ticked, above Yours, and aren't repeated below", () => {
    const value = ["Product designer", "My odd role", "Frontend engineer"];
    const groups = roleGroups(["Prompt wrangler"], value, value);
    expect(names(groups).slice(0, 2)).toEqual([SELECTED, YOURS]);
    expect(items(groups, SELECTED)).toEqual(value);
    expect(items(groups, YOURS)).toEqual(["Prompt wrangler"]);
    const rest = groups.slice(1).flatMap((g) => g.items);
    for (const r of value) expect(rest).not.toContain(r);
  });

  test("Selected is a snapshot: a role ticked while open stays in its group, an unticked one stays in Selected", () => {
    const opened = ["Frontend engineer"];
    const groups = roleGroups([], ["Backend engineer"], opened);
    expect(items(groups, SELECTED)).toEqual(["Frontend engineer"]);
    expect(items(groups, "Engineering")).toContain("Backend engineer");
    expect(items(groups, "Engineering")).not.toContain("Frontend engineer");
  });

  test("a role matched by case or spacing isn't shown twice", () => {
    const groups = roleGroups([], ["frontend  engineer"], ["frontend  engineer"]);
    expect(items(groups, SELECTED)).toEqual(["frontend  engineer"]);
    expect(items(groups, "Engineering")).not.toContain("Frontend engineer");
    expect(items(groups, YOURS)).toEqual([]);
  });

  test("typing keeps matching selected roles at the top", () => {
    const value = ["Frontend engineer", "Product designer"];
    const groups = roleGroups([], value, value);
    const shown = shownGroups(groups, "engineer", [], value);
    expect(shown[0]).toEqual({ value: SELECTED, items: ["Frontend engineer"] });
    expect(shown.flatMap((g) => g.items).filter((r) => r === "Frontend engineer")).toHaveLength(1);
    expect(names(shownGroups(groups, "designer", [], value))[0]).toBe(SELECTED);
    expect(names(shownGroups(groups, "zzz unknown", [], value))).toEqual([ADD]);
  });
});
