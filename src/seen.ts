// Remembers jobs already checked, so overlapping boards don't cost credits twice.
// A tiny first taste of persistence (agent 4 goes much further): one JSON file, keyed by job URL.

import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { Bucket, JobResult } from "./types.ts";
import { urlKey } from "./verify.ts";

export type SeenEntry = { at: string; bucket: Bucket; title: string; company: string; url: string; reasons: string[] };

export class Seen {
  private data: Record<string, SeenEntry> = {};
  constructor(private file = "data/seen.json", private days = 14) {
    if (existsSync(file)) this.data = JSON.parse(readFileSync(file, "utf8"));
  }
  get(url: string): SeenEntry | undefined {
    const e = this.data[urlKey(url)];
    if (!e) return undefined;
    return Date.now() - Date.parse(e.at) < this.days * 864e5 ? e : undefined;
  }
  add(r: JobResult) {
    this.data[urlKey(r.job.url)] = { at: new Date().toISOString(), bucket: r.bucket, title: r.job.title, company: r.job.company, url: r.job.url, reasons: r.reasons };
  }
  save() {
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(this.file, JSON.stringify(this.data, null, 1));
  }
}
