// Two servers can press Resume on the same interrupted run at the same moment. Only one may take it over, or both
// check the same jobs and spend twice.

import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test(
  "of several servers taking over one interrupted run at once, exactly one gets it",
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "takeover-"));
    const gone = { pid: 4_000_000, started: "a process long gone" };
    writeFileSync(join(dir, "record.json"), JSON.stringify({ startedAt: "2026-12-12T10:00:00Z", boards: [], where: { workplaces: [], regions: [] }, fresh: false, model: "m", creditCap: 5, cacheOnly: true, ...gone }));
    const go = join(dir, "go");
    const takers = Array.from({ length: 4 }, () => Bun.spawn([process.execPath, join(import.meta.dir, "takeover-child.ts"), dir, go], { stdout: "pipe", stderr: "inherit" }));
    try {
      await Bun.sleep(500);
      writeFileSync(go, "");
      const said = await Promise.all(takers.map((t) => firstLine(t.stdout)));
      expect(said.sort()).toEqual(["refused", "refused", "refused", "took"]);
    } finally {
      for (const t of takers) t.kill("SIGKILL");
    }
  },
  30_000,
);

/** The child's answer. It stays alive after it, so its output never ends. */
async function firstLine(out: ReadableStream<Uint8Array>): Promise<string> {
  const reader = out.getReader();
  let text = "";
  while (!text.includes("\n")) {
    const { value, done } = await reader.read();
    if (done) break;
    text += new TextDecoder().decode(value);
  }
  return text.trim();
}
