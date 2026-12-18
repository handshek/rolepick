// Remembers jobs already checked, so overlapping boards don't cost credits twice.
// A tiny first taste of persistence (agent 4 goes much further): one JSON file, keyed by job URL.

import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { dirname } from "node:path";
import type { Bucket, JobResult } from "./types.ts";
import { urlKey } from "./verify.ts";
import { writeAtomic } from "./write-atomic.ts";
import { sleepSync } from "./runtime.ts";

export type SeenEntry = { at: string; bucket: Bucket; title: string; company: string; url: string; reasons: string[] };

export class Seen {
  private data: Record<string, SeenEntry> = {};
  /**
   * ignorePast (--fresh): skip nothing this run, but still record what was checked.
   * dryRun (--cache-only): skip as usual, but don't record anything (a replay isn't a real check).
   */
  constructor(
    private file = "data/seen.json",
    private days = 14,
    private o: { ignorePast?: boolean; dryRun?: boolean } = {},
  ) {
    if (!existsSync(file)) return;
    try {
      this.data = JSON.parse(readFileSync(file, "utf8"));
    } catch {
      // A crash mid-save used to leave this file half-written, and every later run died on it.
      const aside = `${file}.broken-${Date.now()}`;
      renameSync(file, aside);
      this.warning = `data in ${file} was unreadable; moved it to ${aside} and started fresh`;
    }
  }
  /** Set when the file on disk couldn't be read. */
  warning?: string;
  get(url: string): SeenEntry | undefined {
    if (this.o.ignorePast) return undefined;
    const e = this.data[urlKey(url)];
    if (!e) return undefined;
    return Date.now() - Date.parse(e.at) < this.days * 864e5 ? e : undefined;
  }
  add(r: JobResult) {
    const e = { at: new Date().toISOString(), bucket: r.bucket, title: r.job.title, company: r.job.company, url: r.job.url, reasons: r.reasons };
    this.data[urlKey(r.job.url)] = this.added[urlKey(r.job.url)] = e;
  }
  /**
   * Writes this run's jobs on top of what's on disk NOW, so another run that saved meanwhile keeps
   * its jobs. The read-merge-write holds a lock file so two saves can't interleave.
   */
  save() {
    if (this.o.dryRun) return;
    const unlock = lock(`${this.file}.lock`);
    try {
      let onDisk: Record<string, SeenEntry> = {};
      try {
        onDisk = JSON.parse(readFileSync(this.file, "utf8"));
      } catch {} // no file yet (or one that broke mid-run): nothing of another run's to keep
      writeAtomic(this.file, JSON.stringify({ ...onDisk, ...this.added }, null, 1));
    } finally {
      unlock();
    }
  }
  private added: Record<string, SeenEntry> = {};
}

/** Exclusive-create a lock file; a lock older than 10 s was left by a crashed run and is taken over. */
export function lock(path: string): () => void {
  mkdirSync(dirname(path), { recursive: true });
  for (let tries = 0; ; tries++) {
    try {
      closeSync(openSync(path, "wx"));
      return () => rmSync(path, { force: true });
    } catch (e) {
      if ((e as { code?: string }).code !== "EEXIST") throw e;
      let age = 0;
      try {
        age = Date.now() - statSync(path).mtimeMs;
      } catch {
        continue; // released between the two calls
      }
      if (age > 10_000 || tries > 400) rmSync(path, { force: true });
      else sleepSync(25);
    }
  }
}
