// The Country picker's group order (web/app/country-groups.ts): Selected heads the list with the places ticked when it
// opened, then Anywhere, then each area's countries with its whole area first.

import { describe, expect, test } from "bun:test";
import { SELECTED, WORLDWIDE, countryGroups, shownCountryGroups } from "../web/app/country-groups.ts";

const names = (groups: { value: string }[]) => groups.map((g) => g.value);
const items = (groups: { value: string; items: string[] }[], name: string) => groups.find((g) => g.value === name)?.items ?? [];

describe("country groups", () => {
  test("nothing ticked: Anywhere, then the areas, a whole area first", () => {
    const groups = countryGroups([]);
    expect(names(groups)).toEqual([WORLDWIDE, "North America", "Latin America", "Europe", "Asia-Pacific", "Middle East and Africa"]);
    expect(items(groups, "Europe")[0]).toBe("europe");
    expect(items(groups, "Latin America")[0]).toBe("latam");
    expect(items(groups, "North America")).toEqual(["us", "ca"]);
  });

  test("the places ticked when it opened head the list and aren't repeated below", () => {
    const groups = countryGroups(["de", "anywhere", "us"]);
    expect(names(groups)[0]).toBe(SELECTED);
    expect(items(groups, SELECTED)).toEqual(["anywhere", "us", "de"]);
    expect(names(groups)).not.toContain(WORLDWIDE);
    expect(items(groups, "Europe")).not.toContain("de");
    expect(items(groups, "North America")).toEqual(["ca"]);
  });

  test("typing filters by name or another word for it; an area's name shows its whole group", () => {
    const all = countryGroups([]);
    expect(shownCountryGroups(all, "ger").flatMap((g) => g.items)).toEqual(["de"]);
    expect(shownCountryGroups(all, "uk").flatMap((g) => g.items)).toEqual(["ua", "gb"]);
    expect(shownCountryGroups(all, "kingdom").flatMap((g) => g.items)).toEqual(["gb"]);
    expect(shownCountryGroups(all, "Europe").find((g) => g.value === "Europe")?.items.length).toBe(14);
    expect(shownCountryGroups(all, "zzz")).toEqual([]);
    expect(shownCountryGroups(countryGroups(["de"]), "ger").map((g) => g.value)).toEqual([SELECTED]);
  });
});
