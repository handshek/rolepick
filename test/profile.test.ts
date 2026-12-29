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

describe("terminal profile search", () => {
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

  const countries = () => new MultiPick({ title: "Where", items: COUNTRY_ITEMS, noneLabel: "Any country" });
  const down = "\x1b[B";
  const up = "\x1b[A";
  const esc = "\x1b";
  const enter = "\r";
  const backspace = "\x7f";

  test("open with an input, keep the catalog behind Down and suggest at most five matches", () => {
    for (const [p, noun] of [[pick(), "role"], [countries(), "country"]] as const) {
      expect(p.rows()).toEqual([]);
      expect(p.render().join("\n")).toContain(`Type a ${noun}`);
      expect(p.render().join("\n")).toContain("↓ browse");
      expect(p.render().length).toBe(3);
      p.key("a");
      const choices = p.rows().filter((r) => "item" in r);
      expect(choices.length).toBe(5);
      keys(p, up, enter);
      expect(p.render().join("\n")).toContain(`Type another ${noun}`);
    }
  });

  test("abbreviations and common typos select the catalog role before offering a custom role", () => {
    for (const [q, label] of Object.entries({
      SRE: "Site reliability engineer", PM: "Product manager", SWE: "Software engineer", ML: "Machine learning engineer",
      fe: "Frontend engineer", be: "Backend engineer", fullstack: "Full-stack engineer", "front end": "Frontend engineer",
      frntend: "Frontend engineer", "prdouct eng": "Product engineer", product: "Product manager",
    })) {
      const p = pick();
      keys(p, ...q, enter);
      expect(p.ticked).toEqual([label]);
    }
  });

  test("short aliases do not match letters across unrelated words", () => {
    const p = pick();
    keys(p, ..."sre");
    expect(p.render().join("\n")).not.toContain("Sales representative");
  });

  test("every role and place can be selected by its full name", () => {
    for (const [items, create] of [[ROLE_ITEMS, pick], [COUNTRY_ITEMS, countries]] as const) {
      for (const item of items) {
        const p = create();
        keys(p, ...item.label, enter);
        expect(p.ticked).toEqual([item.id]);
      }
    }
  });

  test("place names, codes and aliases use stable ids, and a miss never adds a country", () => {
    const p = countries();
    for (const text of ["usa", "UK", "IN", "de", "newzealand", "latam", "euroep", "canadaa"]) keys(p, ...text, enter);
    expect(p.ticked).toEqual(["us", "gb", "india", "de", "nz", "latam", "europe", "ca"]);
    keys(p, ..."atlantis", enter);
    expect(p.render().join("\n")).toContain("No matches");
    expect(p.done).toBeUndefined();
    keys(p, esc, enter);
    expect(p.done).toEqual(p.ticked);
  });

  test("backspace edits text first, then removes the last selection", () => {
    for (const [p, a, b] of [[pick(), "pm", "sre"], [countries(), "uk", "us"]] as const) {
      keys(p, ...a, enter, ...b, enter, "x", backspace);
      expect(p.ticked).toHaveLength(2);
      const first = p.ticked[0]!;
      keys(p, backspace, enter);
      expect(p.done).toEqual([first]);
    }
  });

  test("browse groups, toggle several rows without moving them, or type to search across groups", () => {
    const p = pick();
    keys(p, down);
    expect(p.rows().map((r) => "group" in r && r.group)).toEqual(ROLE_GROUPS.map((g) => g.group));
    keys(p, enter, " ", down, " ");
    expect(p.ticked).toEqual(["Software engineer", "Frontend engineer"]);
    keys(p, " ", esc, down, enter);
    expect(p.render().join("\n")).toContain("AI and data");
    keys(p, esc);
    expect(p.cursor).toBe(1);
    keys(p, enter, ..."pm", enter, enter);
    expect(p.done).toEqual(["Software engineer", "Product manager"]);
  });

  test("browse regions, pick a country and distinguish Anywhere from no country filter", () => {
    const p = countries();
    keys(p, down, enter, down, enter);
    expect(p.ticked).toEqual(["ca"]);
    keys(p, backspace, down, up, enter, enter);
    expect(p.done).toEqual(["anywhere"]);
  });

  test("a small window always shows the highlighted choice and the most recent pick when idle", () => {
    const p = pick({ ticked: ROLE_ITEMS.slice(0, 12).map((i) => i.id) });
    expect(p.render(8).join("\n")).toContain(ROLE_ITEMS[11]!.label);
    keys(p, down, enter, up);
    expect(p.render(8).length).toBeLessThan(8);
    expect(p.render(8).join("\n")).toContain("❯ Database engineer");
    keys(p, esc, esc, ..."product", up);
    expect(p.render(8).join("\n")).toContain('❯ Add "product"');
  });

  test("a role the list doesn't have can be added as typed, spaces and all", () => {
    const p = pick();
    keys(p, ..."Developer advocate xyz");
    const last = p.rows().at(-1);
    expect(last).toEqual({ add: "Developer advocate xyz" });
    keys(p, "\x1b[A", "\r");
    expect(p.ticked).toEqual(["Developer advocate xyz"]);
    expect(p.render().join("\n")).toContain("✓ Developer advocate xyz");
  });

  test("finishing with nothing ticked is refused for roles and allowed for countries (any country)", () => {
    const roles = pick();
    keys(roles, "\r");
    expect(roles.done).toBeUndefined();
    expect(roles.render().join("\n")).toContain("Select at least one role.");
    const where = new MultiPick({ title: "Where", items: COUNTRY_ITEMS, noneLabel: "Any country" });
    expect(where.render().join("\n")).toContain("enter Any country");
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
    expect(p.render().join("\n")).toContain("✓ frontend / UI engineer (React)");
    keys(p, ..."frontend / UI", "\r");
    expect(p.ticked).toEqual([]);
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

test("a paste, arrow and Enter keys in one terminal read keep their order across prompts", async () => {
  const input = new PassThrough();
  const done = askProfile({ input, out: { write() {} } });
  input.write("\x1b[200~product\neng\x1b[201~\r\r\x1b[B\r\x1b[B\r\r");
  expect(await done).toEqual({ roles: ["Product engineer"], regions: ["ca"] });
});
