// npx rolepick, Dec 16: someone who installed RolePick gets no one else's profile. The terminal asks for their roles
// and countries once, from the web page's own lists, and saves them in the data folder.

import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { askProfile, COUNTRY_ITEMS, MultiPick, ROLE_ITEMS, starterProfile, withAnswers } from "../src/profile.ts";
import { parseOptions } from "../src/options.ts";
import { ROLE_GROUPS } from "../src/role-list.ts";
import { REGIONS } from "../src/search.ts";
import { Quit } from "../src/keys.ts";

const nowhere = join(mkdtempSync(join(tmpdir(), "rolepick-data-")), "profile.json");

describe("no profile yet", () => {
  test("options start from one that says nothing about anyone, and the terminal is told to ask", () => {
    const r = parseOptions([], process.cwd(), nowhere);
    if (!r.ok) throw new Error("expected options");
    expect(r.opts.needsProfile).toBe(true);
    expect(r.opts.profile).toEqual(starterProfile());
    expect(JSON.stringify(r.opts.profile)).not.toMatch(/india|bengaluru|frontend/i);
    expect(r.opts.profile.where).toEqual({ workplaces: ["remote"], regions: [] });
  });

  test("--role is enough to run without asking", () => {
    const r = parseOptions(["--role", "Data engineer", "--country", "de"], process.cwd(), nowhere);
    if (!r.ok) throw new Error("expected options");
    expect(r.opts.needsProfile).toBe(false);
    expect(r.opts.profile.roles).toEqual(["Data engineer"]);
    expect(r.opts.profile.where).toEqual({ workplaces: ["remote"], regions: ["de"] });
  });

  test("a checkout's own profile.json keeps working", () => {
    const file = join(mkdtempSync(join(tmpdir(), "rolepick-profile-")), "profile.json");
    writeFileSync(file, JSON.stringify(starterProfile(["Data engineer"])));
    const r = parseOptions([], process.cwd(), file);
    if (!r.ok) throw new Error("expected options");
    expect(r.opts.needsProfile).toBe(false);
    expect(r.opts.profile.roles).toEqual(["Data engineer"]);
  });
});

test("the lists are the web page's: every role in the Role list, every place in the Country list", () => {
  expect(ROLE_ITEMS.map((r) => r.id)).toEqual(ROLE_GROUPS.flatMap((g) => g.roles));
  expect(COUNTRY_ITEMS.map((c) => c.id)).toEqual(REGIONS.map((r) => r.id));
});

describe("ticking from a list", () => {
  const pick = (o: Partial<ConstructorParameters<typeof MultiPick>[0]> = {}) => new MultiPick({ title: "Roles", items: ROLE_ITEMS, add: true, min: 1, ...o });
  const keys = (p: MultiPick, ...ks: string[]) => ks.forEach((k) => p.key(k));

  test("typing searches; enter ticks the row and clears the search; enter again finishes", () => {
    const p = pick();
    keys(p, ..."frontend", "\r");
    expect(p.ticked).toEqual(["Frontend engineer"]);
    expect(p.query).toBe("");
    keys(p, "\r");
    expect(p.done).toEqual(["Frontend engineer"]);
  });

  test("with no search, space ticks and unticks the row under the cursor, and ticked rows come first", () => {
    const p = pick();
    keys(p, "\x1b[B", " ");
    const second = ROLE_ITEMS[1]!.id;
    expect(p.ticked).toEqual([second]);
    expect(p.rows()[0]).toEqual({ item: ROLE_ITEMS[1]! });
    keys(p, "\x1b[A", "\x1b[B", "\x1b[A", " ");
    expect(p.ticked).toEqual([]);
  });

  test("a role the list doesn't have can be added as typed, spaces and all", () => {
    const p = pick();
    keys(p, ..."Developer advocate xyz");
    const last = p.rows().at(-1);
    expect(last).toEqual({ add: true, text: "Developer advocate xyz" });
    keys(p, "\x1b[A", "\r");
    expect(p.ticked).toEqual(["Developer advocate xyz"]);
    expect(p.render().join("\n")).toContain("Ticked: Developer advocate xyz");
  });

  test("finishing with nothing ticked is refused for roles and allowed for countries (any country)", () => {
    const roles = pick();
    keys(roles, "\r");
    expect(roles.done).toBeUndefined();
    expect(roles.render().join("\n")).toContain("Tick at least one.");
    const where = new MultiPick({ title: "Where", items: COUNTRY_ITEMS, noneLabel: "Any country" });
    expect(where.render().join("\n")).toContain("Ticked: Any country");
    keys(where, "\r");
    expect(where.done).toEqual([]);
  });

  test("countries are found by their other names, and esc clears the search", () => {
    const p = new MultiPick({ title: "Where", items: COUNTRY_ITEMS });
    keys(p, ..."uk");
    expect(p.rows()[0]).toEqual({ item: COUNTRY_ITEMS.find((c) => c.id === "gb")! });
    keys(p, "\x1b");
    expect(p.query).toBe("");
    expect(() => p.key("\x03")).toThrow(Quit);
  });

  test("saved roles the list doesn't have come back ticked", () => {
    const p = pick({ ticked: ["frontend / UI engineer (React)"] });
    expect(p.rows()[0]).toEqual({ item: { id: "frontend / UI engineer (React)", label: "frontend / UI engineer (React)" } });
  });
});

test("in a terminal: roles, then countries; the profile keeps everything else it had", async () => {
  const input = new PassThrough();
  const out = { text: "", write: (s: string) => (out.text += s) };
  const done = askProfile({ input, out }, { roles: [], regions: [] });
  for (const k of [..."product eng", "\r", "\r", ..."germ", "\r", ..."india", "\r", "\r"]) {
    await Bun.sleep(2);
    input.write(k);
  }
  const a = await done;
  expect(a).toEqual({ roles: ["Product engineer"], regions: ["de", "india"] });
  expect(out.text).toContain("Roles: Product engineer");
  expect(out.text).toContain("Remote from: Germany, India");
  const kept = withAnswers({ ...starterProfile(["x"]), pay: "Only above $100k", where: { workplaces: ["hybrid"], regions: [] } }, a);
  expect(kept).toMatchObject({ roles: ["Product engineer"], pay: "Only above $100k", where: { workplaces: ["hybrid"], regions: ["de", "india"] } });
});
