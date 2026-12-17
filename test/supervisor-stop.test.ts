// `rolepick web` is a supervisor and a worker. Stopping the supervisor must stop the worker too, or the worker keeps
// the port and the next start can't have it.

import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const cli = join(import.meta.dir, "../src/cli.ts");
const alive = (pid: number) => Bun.spawnSync(["kill", "-0", String(pid)]).exitCode === 0;

test.each(["SIGTERM", "SIGHUP", "SIGKILL"] as const)(
  "%s to the supervisor stops the worker and frees the port",
  async (signal) => {
    const probe = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
    const port = probe.port!;
    probe.stop(true);
    const env = { ...process.env, ROLEPICK_HOME: mkdtempSync(join(tmpdir(), "supervisor-")), CONTEXT_DEV_API_KEY: "x", ANTHROPIC_API_KEY: "x", BROWSER: "none", JOB_SCREENER_PORT: String(port) };
    const supervisor = Bun.spawn(["bun", cli, "web", "--cache-only"], { env, stdout: "ignore", stderr: "ignore" });
    const answers = () => fetch(`http://127.0.0.1:${port}/api/state`).then((r) => r.ok, () => false);
    let worker: number | undefined;
    try {
      for (let i = 0; i < 200 && !(await answers()); i++) await Bun.sleep(100);
      expect(await answers()).toBe(true);
      worker = Number(Bun.spawnSync(["pgrep", "-P", String(supervisor.pid)]).stdout.toString().trim());
      expect(worker).toBeGreaterThan(0);

      process.kill(supervisor.pid, signal);
      await supervisor.exited;
      for (let i = 0; i < 50 && alive(worker); i++) await Bun.sleep(100);
      expect(alive(worker)).toBe(false);
      expect(await answers()).toBe(false);
    } finally {
      if (worker && alive(worker)) process.kill(worker, "SIGKILL");
      supervisor.kill("SIGKILL");
    }
  },
  60_000,
);
