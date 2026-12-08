// The last run, carried across the restart the supervisor (cli.ts) does after a server-code edit:
// the page must keep showing the same results, credits and folder.

import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { App } from "../src/server.ts";
import type { Session } from "../src/session.ts";
import type { RunView } from "../src/api.ts";
import { parseOptions } from "../src/options.ts";
import { newProgress } from "../src/progress.ts";

const parsed = parseOptions(["--cache-only"]);
if (!parsed.ok) throw new Error("options");
const o = parsed.opts;
// The new process's own session has spent nothing yet.
const fresh = () => ({ budget: { spent: 0 }, usage: { dollars: 0 } }) as unknown as Session;
const dir = () => mkdtempSync(join(tmpdir(), "restart-"));

const done: RunView = {
  id: 7,
  status: "done",
  startedAt: "2026-12-04T10:21:44.883Z",
  boards: ["YC startups · Remote software"],
  roles: ["Frontend engineer"],
  levels: ["mid"],
  workplaces: ["remote"],
  regions: ["india"],
  model: "claude-haiku-5-5",
  progress: newProgress(),
  credits: 29,
  creditCap: 70,
  dollars: 0.21,
  reportPath: "/repo/runs/2026-12-04T10-21-44-883Z/report.md",
  dir: "2026-12-04T10-21-44-883Z",
  summary: { apply: 1, maybe: 2, skip: 3, rows: [], notes: [], many: false, jobs: 30, boards: 1, checked: 6, credits: 29, creditCap: 70, ms: 1000 },
};

describe("the run carried across a restart", () => {
  test("the new process shows the same run: its credits and cost, not its own zero", () => {
    const file = join(dir(), "kept.json");
    const before = new App(o, fresh());
    before.run.restore((writeFileSync(file, JSON.stringify(done)), file));
    before.run.keep(file);
    const after = new App(o, fresh());
    after.run.restore(file);
    const run = after.state().run!;
    expect(run).toMatchObject({ id: 7, status: "done", credits: 29, dollars: 0.21, dir: done.dir, reportPath: done.reportPath, summary: done.summary, roles: done.roles, workplaces: ["remote"], regions: ["india"] });
    expect(after.run.running()).toBe(false);
    // Read once: a later restart doesn't bring an old run back.
    expect(existsSync(file)).toBe(false);
  });

  test("a run kept before RunView had its folder finds it from the report's path", () => {
    const file = join(dir(), "kept.json");
    const { dir: _, ...old } = done;
    writeFileSync(file, JSON.stringify(old));
    const app = new App(o, fresh());
    app.run.restore(file);
    expect(app.state().run?.dir).toBe("2026-12-04T10-21-44-883Z");
  });

  test("a broken kept file starts with no run and is removed", () => {
    const file = join(dir(), "kept.json");
    writeFileSync(file, "{ half a fi");
    const app = new App(o, fresh());
    app.run.restore(file);
    expect(app.state().run).toBeUndefined();
    expect(existsSync(file)).toBe(false);
  });

  test("nothing to keep when no run happened", () => {
    const file = join(dir(), "kept.json");
    new App(o, fresh()).run.keep(file);
    expect(existsSync(file)).toBe(false);
  });
});
