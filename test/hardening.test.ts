// Inputs a person can get wrong, and files a crash can leave half-written (found by the break-it pass).

import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseOptions } from "../src/options.ts";
import { Seen } from "../src/seen.ts";
import { Budget, ContextWeb } from "../src/web.ts";

const tmp = () => mkdtempSync(join(tmpdir(), "js-hard-"));
const profileFile = (body: string) => {
  const f = join(tmp(), "profile.json");
  writeFileSync(f, body);
  return f;
};
const good = profileFile(JSON.stringify({ about: "", roles: ["frontend"], levels: [], notLevels: [], location: "x", pay: "x" }));
const BOARD = "https://weworkremotely.com/categories/remote-front-end-programming-jobs";

describe("command-line options", () => {
  test("defaults parse into numbers", () => {
    const r = parseOptions([BOARD, "--profile", good]);
    expect(r.ok && [r.opts.maxJobs, r.opts.maxCredits, r.opts.pages, r.opts.concurrency, r.opts.board]).toEqual([10, 50, 3, 3, BOARD]);
  });

  test.each([
    ["--max-credits", "abc", "--max-credits must be a whole number from 1, got \"abc\""],
    ["--max-credits", "0", "--max-credits must be a whole number from 1, got \"0\""],
    ["--max-jobs", "abc", "--max-jobs must be a whole number from 1, got \"abc\""],
    ["--concurrency", "0", "--concurrency must be a whole number from 1, got \"0\""],
    ["--pages", "2.5", "--pages must be a whole number from 1, got \"2.5\""],
    ["--max-jobs", "-3", "--max-jobs must be a whole number from 1, got \"-3\""],
  ])("%s %s is refused before anything runs", (flag, value, error) => {
    expect(parseOptions([BOARD, "--profile", good, `${flag}=${value}`])).toEqual({ ok: false, error });
  });

  test("an unknown flag names itself, without a stack trace", () => {
    expect(parseOptions([BOARD, "--maxjobs", "3"])).toEqual({ ok: false, error: "unknown option --maxjobs (see --help)" });
  });

  test("the board must be a web link", () => {
    expect(parseOptions(["not-a-url", "--profile", good])).toEqual({ ok: false, error: "the board must be a web link starting with http:// or https://, got \"not-a-url\"" });
    expect(parseOptions(["ftp://example.com/jobs", "--profile", good])).toEqual({ ok: false, error: "the board must be a web link starting with http:// or https://, got \"ftp://example.com/jobs\"" });
  });

  test("a missing or broken profile is a one-line error", () => {
    expect(parseOptions([BOARD, "--profile", "/nope/profile.json"])).toEqual({ ok: false, error: "can't read the profile /nope/profile.json" });
    const broken = profileFile("{ roles: ");
    expect(parseOptions([BOARD, "--profile", broken])).toEqual({ ok: false, error: `the profile ${broken} isn't valid JSON` });
    const noRoles = profileFile(JSON.stringify({ roles: [] }));
    expect(parseOptions([BOARD, "--profile", noRoles])).toEqual({ ok: false, error: `the profile ${noRoles} needs a non-empty "roles" list` });
  });

  test("no board, or --help, shows the usage", () => {
    expect(parseOptions([])).toMatchObject({ ok: false, usage: true, exitCode: 1 });
    expect(parseOptions(["--help"])).toMatchObject({ ok: false, usage: true, exitCode: 0 });
  });
});

describe("credit cap", () => {
  test("a cap that isn't a number can't turn into 'no limit'", () => {
    expect(() => new Budget(NaN)).toThrow("credit cap must be a whole number of 0 or more");
    expect(() => new Budget(-1)).toThrow("credit cap must be a whole number of 0 or more");
  });
});

describe("half-written files", () => {
  test("a broken page in the cache counts as not cached, instead of failing every run", async () => {
    const cacheDir = tmp();
    const web = new ContextWeb(new Budget(0), { cacheDir, cacheOnly: true, apiKey: "unused" });
    const url = "https://example.com/jobs";
    const name = new Bun.CryptoHasher("sha1").update(`scrape|${url}`).digest("hex");
    writeFileSync(join(cacheDir, `${name}.json`), '{"at": 1, "value": {"url": "https://exa');
    await expect(web.scrape(url)).rejects.toThrow("not in the local cache");
  });

  test("a broken seen-jobs file is set aside with a warning, not a crash", () => {
    const dir = tmp();
    const file = join(dir, "seen.json");
    writeFileSync(file, '{"broken": ');
    const seen = new Seen(file);
    expect(seen.get("https://example.com/job/1")).toBe(undefined);
    expect(seen.warning).toMatch(/^data in .*seen\.json was unreadable; moved it to .*seen\.json\.broken-\d+ and started fresh$/);
    const aside = readdirSync(dir).find((f) => f.startsWith("seen.json.broken-"))!;
    expect(readFileSync(join(dir, aside), "utf8")).toBe('{"broken": ');
  });
});
