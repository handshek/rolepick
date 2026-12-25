// rolepick forget: `npx rolepick` run once and thrown away leaves nothing behind but what the person keeps.

import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { forget, leftovers, npxFolder } from "../src/forget.ts";
import { KEYS } from "../src/keys.ts";
import { PROVIDER_FILE } from "../src/llm.ts";
import { LOGIN_KEY_FILE } from "../src/login.ts";

const put = (file: string, text = "x\n") => {
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, text);
};
const home = () => mkdtempSync(join(tmpdir(), "rolepick-forget-"));
const saveKeys = (h: string) => {
  for (const f of [KEYS.context.file, KEYS.anthropic.file, KEYS.openrouter.file, PROVIDER_FILE, LOGIN_KEY_FILE]) put(join(h, f));
};

describe("rolepick forget", () => {
  test("an installed RolePick: every key, the whole ~/.rolepick and npx's copy go; a file someone else saved stays", () => {
    const h = home();
    saveKeys(h);
    const other = join(h, ".config/context-dev/account1-new.key");
    put(other);
    const data = join(h, ".rolepick");
    put(join(data, "runs/2026-12-21/report.md"));
    put(join(data, "something-new.json"));
    const repo = join(h, ".npm/_npx/abc123/node_modules/rolepick");
    put(join(repo, "package.json"));
    const where = { data, repo, home: h };

    const paths = leftovers(where);
    expect(paths).toContain(data);
    expect(paths).toContain(join(h, ".npm/_npx/abc123"));
    forget(paths, where);

    expect(leftovers(where)).toEqual([]);
    expect(existsSync(data)).toBe(false);
    expect(existsSync(join(h, ".config/job-screener"))).toBe(false);
    expect(existsSync(other)).toBe(true);
  });

  test("a checkout loses only its keys: forget never deletes a repo", () => {
    const h = home();
    saveKeys(h);
    const repo = join(h, "job-screener");
    put(join(repo, "runs/2026-12-21/report.md"));
    const where = { data: repo, repo, home: h };
    forget(leftovers(where), where);
    expect(existsSync(join(repo, "runs/2026-12-21/report.md"))).toBe(true);
    expect(existsSync(join(h, KEYS.anthropic.file))).toBe(false);
  });

  test("a folder named by ROLEPICK_HOME loses only what RolePick writes in it", () => {
    const h = home();
    const data = join(h, "Documents");
    put(join(data, "profile.json"));
    put(join(data, "data/seen.json"));
    put(join(data, "taxes.pdf"));
    const where = { data, repo: join(h, "repo"), home: h };
    forget(leftovers(where), where);
    expect(existsSync(join(data, "taxes.pdf"))).toBe(true);
    expect(existsSync(join(data, "profile.json"))).toBe(false);
    expect(existsSync(join(data, "data"))).toBe(false);
  });

  test("npx's folder is found only where npx puts a package", () => {
    expect(npxFolder("/Users/a/.npm/_npx/abc123/node_modules/rolepick")).toBe("/Users/a/.npm/_npx/abc123");
    expect(npxFolder("/Users/a/project/node_modules/rolepick")).toBeUndefined();
    expect(npxFolder("/usr/local/lib/node_modules/rolepick")).toBeUndefined();
  });

  test("a script has to say --yes", () => {
    const h = home();
    saveKeys(h);
    const env = { ...process.env, HOME: h, ROLEPICK_HOME: join(h, ".rolepick"), CONTEXT_DEV_API_KEY: "", ANTHROPIC_API_KEY: "", OPENROUTER_API_KEY: "" };
    const cli = join(import.meta.dir, "../src/cli.ts");
    const asked = Bun.spawnSync(["bun", cli, "forget"], { env, stdin: "ignore" });
    expect(asked.exitCode).toBe(2);
    expect(asked.stderr.toString()).toContain("rolepick forget --yes");
    expect(existsSync(join(h, KEYS.anthropic.file))).toBe(true);

    const done = Bun.spawnSync(["bun", cli, "forget", "--yes"], { env, stdin: "ignore" });
    expect(done.exitCode).toBe(0);
    expect(existsSync(join(h, KEYS.anthropic.file))).toBe(false);
  });
});
