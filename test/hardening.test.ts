// Inputs a person can get wrong, and files a crash can leave half-written (found by the break-it pass).

import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseOptions } from "../src/options.ts";
import { makeRunDir } from "../src/report.ts";
import { Seen } from "../src/seen.ts";
import { Budget, ContextWeb } from "../src/web.ts";
import { terminalView } from "./terminal-view.ts";
import { Usage } from "../src/llm.ts";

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
    expect(r.ok && [r.opts.maxJobs, r.opts.maxCredits, r.opts.pages, r.opts.concurrency, r.opts.board]).toEqual([10, 50, 5, 3, BOARD]);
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

  test("a flag with a missing or unwanted value, or an extra word, is named (interrogate review)", () => {
    expect(parseOptions([BOARD, "--profile", good, "--max-jobs"])).toEqual({ ok: false, error: "--max-jobs needs a value" });
    expect(parseOptions([BOARD, "--profile", good, "--fresh=1"])).toEqual({ ok: false, error: "--fresh doesn't take a value" });
    expect(parseOptions([BOARD, "5", "--profile", good])).toEqual({ ok: false, error: "one board link at a time, got 2 (\"5\"). To screen several, run rolepick screen with no link and tick them" });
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
    expect(parseOptions([BOARD, "--profile", noRoles])).toEqual({ ok: false, error: `the profile ${noRoles} needs "roles": a non-empty list of text` });
    // interrogate review: a profile without "levels" passed, paid for the board, then crashed in the shortlist
    const partial = profileFile(JSON.stringify({ roles: ["frontend"] }));
    expect(parseOptions([BOARD, "--profile", partial])).toEqual({ ok: false, error: `the profile ${partial} needs "levels": a list of text` });
  });

  test("no board opens the checklist (the CLI decides); --help shows the usage", () => {
    expect(parseOptions([])).toMatchObject({ ok: true, opts: { board: undefined, maxJobs: 10 } });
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

describe("live view in a small terminal", () => {
  // The view redraws by moving the cursor up one row per line it drew. A line wider than the
  // terminal wraps onto two rows, and a block taller than the screen can't be climbed back over:
  // either way the old frame stays on screen and the next one prints below it.
  function lastFrame(columns: number, rows: number, jobs: number) {
    let written = "";
    const out = { isTTY: true, columns, rows, write: (s: string) => ((written += s), true) };
    const view = terminalView({ board: "https://weworkremotely.com/categories/x", model: "m", maxJobs: jobs, budget: new Budget(50), usage: new Usage("m"), out });
    view.start();
    const picked = Array.from({ length: jobs }, (_, i) => ({ url: `https://x.test/${i}`, title: `Senior Frontend Engineer, Growth Platform ${i}`, company: "Cambridge Information Group Inc" }));
    view.on({ kind: "stage", stage: "board" });
    view.on({ kind: "board", jobs: 23, strategy: [] });
    view.on({ kind: "stage", stage: "filter", considered: 23, seen: 0 });
    view.on({ kind: "filter", picked });
    picked.forEach((p, i) => i < jobs - 2 && view.on({ kind: "job_done", job: p.url, bucket: "skip", reasons: ['not remote from India: "Fully remote within the United States."'], stats: { finished: true } }));
    view.on({ kind: "job_start", job: picked[jobs - 1]!.url });
    view.stop();
    // The last drawn frame: stop() draws it, then clears the block for the summary.
    const end = written.lastIndexOf("\x1b[J");
    const frame = written.slice(written.lastIndexOf("\x1b[J", end - 1) + 3, end).replace(/\x1b\[\d+A\r$/, "").replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");
    return frame.split("\n").slice(0, -1);
  }

  test("no line is wider than a 30-column terminal", () => {
    const wide = lastFrame(30, 40, 3).filter((l) => Bun.stringWidth(l) > 29);
    expect(wide).toEqual([]);
  });

  test("the block fits a 16-row terminal even with 12 jobs, and says how many it hid", () => {
    const frame = lastFrame(100, 16, 12);
    expect(frame.length).toBeLessThanOrEqual(15);
    expect(frame.some((l) => /\+\d+ more/.test(l))).toBe(true);
    expect(frame.filter((l) => l.includes("starting"))).toHaveLength(1); // the running job is never the one hidden
  });
});

describe("cache-only replays", () => {
  test("need no Context.dev key, since they never call it (interrogate review)", () => {
    // A fresh process: the key loader reads the home folder, which can't be swapped inside this one.
    const web = join(import.meta.dir, "../src/web.ts");
    const script = `import { Budget, ContextWeb } from ${JSON.stringify(web)};
      try { await new ContextWeb(new Budget(0), { cacheDir: ${JSON.stringify(tmp())}, cacheOnly: true }).scrape("https://example.com/jobs"); }
      catch (e) { console.log(e.message); }`;
    const env = { ...process.env, HOME: tmp() } as Record<string, string>;
    delete env.CONTEXT_DEV_API_KEY;
    const r = Bun.spawnSync(["bun", "-e", script], { env });
    expect(r.stdout.toString() + r.stderr.toString()).toContain("not in the local cache");
  });
});

describe("two runs at once", () => {
  test("two runs saving the seen-jobs file at once keep both runs' jobs", () => {
    const file = join(tmp(), "seen.json");
    const job = (n: number) => ({ job: { url: `https://x.test/job/${n}`, title: `Job ${n}`, company: "C" }, bucket: "skip", reasons: [] }) as never;
    const a = new Seen(file);
    const b = new Seen(file); // both loaded before either saved, like two terminals
    a.add(job(1));
    b.add(job(2));
    a.save();
    b.save();
    const after = new Seen(file);
    expect([after.get("https://x.test/job/1")?.title, after.get("https://x.test/job/2")?.title]).toEqual(["Job 1", "Job 2"]);
  });

  test("a save takes a lock, and a lock left by a crashed run is broken after 10 seconds", () => {
    const file = join(tmp(), "seen.json");
    writeFileSync(`${file}.lock`, "");
    utimesSync(`${file}.lock`, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
    const s = new Seen(file);
    s.add({ job: { url: "https://x.test/job/9", title: "Job 9", company: "C" }, bucket: "skip", reasons: [] } as never);
    s.save();
    expect([new Seen(file).get("https://x.test/job/9")?.title, existsSync(`${file}.lock`)]).toEqual(["Job 9", false]);
  });
});

test("two runs started in the same millisecond get their own folders (live run: YC's report overwrote the blog's)", () => {
  const root = tmp();
  const a = makeRunDir(root, new Date("2026-11-27T05:48:32.260Z"));
  const b = makeRunDir(root, new Date("2026-11-27T05:48:32.260Z"));
  expect([a, b].map((d) => d.slice(root.length + 1))).toEqual(["2026-11-27T05-48-32-260Z", "2026-11-27T05-48-32-260Z-2"]);
});

describe("easier to run", () => {
  test("the Anthropic key comes from the terminal, else a file saved once, else a one-line error", async () => {
    const { anthropicKey } = await import("../src/llm.ts");
    const home = tmp();
    expect(() => anthropicKey({}, home)).toThrow(`Set ANTHROPIC_API_KEY, or save the key once in ${home}/.config/job-screener/anthropic.key`);
    mkdirSync(join(home, ".config/job-screener"), { recursive: true });
    writeFileSync(join(home, ".config/job-screener/anthropic.key"), "sk-ant-from-file\n");
    expect(anthropicKey({}, home)).toBe("sk-ant-from-file");
    expect(anthropicKey({ ANTHROPIC_API_KEY: "sk-ant-from-env" }, home)).toBe("sk-ant-from-env");
  });

  test("a profile path is read from the folder you ran the command in", () => {
    const dir = tmp();
    writeFileSync(join(dir, "me.json"), readFileSync(good, "utf8"));
    const r = parseOptions([BOARD, "--profile", "me.json"], dir);
    expect(r.ok && r.opts.profile.roles).toEqual(["frontend"]);
  });
});
