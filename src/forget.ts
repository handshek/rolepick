// rolepick forget: deletes what RolePick saved on this computer, so `npx rolepick` can be run once and thrown away.
// That is the saved keys, the data folder (profile, runs, reports, the page cache) and npx's copy of the package.
// A checkout keeps its data in itself, so there only the keys go: forget never deletes a repo.

import { existsSync, readdirSync, rmdirSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { KEYS } from "./keys.ts";
import { PROVIDER_FILE } from "./llm.ts";
import { LOGIN_KEY_FILE } from "./login.ts";

/** What a data folder holds. The default ~/.rolepick goes whole; a folder named by ROLEPICK_HOME loses only these. */
const DATA_ENTRIES = ["profile.json", "runs", "data"];

/** npx runs a package from ~/.npm/_npx/<hash>/node_modules/<name>: that <hash> folder, when `repo` is in one. */
export function npxFolder(repo: string): string | undefined {
  const hash = dirname(dirname(repo));
  return basename(dirname(repo)) === "node_modules" && basename(dirname(hash)) === "_npx" ? hash : undefined;
}

/** Every path forget would delete that exists now, keys first. */
export function leftovers(o: { data: string; repo: string; home: string }): string[] {
  const keys = [KEYS.context.file, KEYS.anthropic.file, KEYS.openrouter.file, PROVIDER_FILE, LOGIN_KEY_FILE].map((f) => join(o.home, f));
  const data = o.data === o.repo ? [] : o.data === join(o.home, ".rolepick") ? [o.data] : DATA_ENTRIES.map((e) => join(o.data, e));
  const npx = npxFolder(o.repo);
  return [...keys, ...data, ...(npx ? [npx] : [])].filter((p) => existsSync(p));
}

/** Deletes `paths`, then the key folders and the data folder if that left them empty. */
export function forget(paths: string[], o: { data: string; repo: string; home: string }): void {
  for (const p of paths) rmSync(p, { recursive: true, force: true });
  const folders = [...new Set([KEYS.context.file, KEYS.anthropic.file, PROVIDER_FILE].map((f) => dirname(join(o.home, f))))];
  if (o.data !== o.repo) folders.push(o.data);
  for (const f of folders) {
    try {
      if (readdirSync(f).length === 0) rmdirSync(f);
    } catch {
      // gone already, or not ours to empty
    }
  }
}
