// The keys RolePick needs, asked for in the terminal the first time (and by `rolepick keys`).
//
//   Context.dev key       reads the job pages
//   a model key           Anthropic or OpenRouter, sorts the jobs
//
// A key set in the terminal (CONTEXT_DEV_API_KEY…) or already saved is never asked for. A new one is
// checked with a free call to its own provider, saved under ~/.config with file mode 600 where the
// loaders in llm.ts and web.ts read it, and sent nowhere else. Without a terminal nothing is asked:
// the error names the variables to set.

import { chmodSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { createColors } from "picocolors";
import { ANTHROPIC_KEY_FILE, OPENROUTER_KEY_FILE, PROVIDER_FILE, savedKey, viaOpenRouter } from "./llm.ts";
import { CONTEXT_KEY_FILE } from "./web.ts";

export type KeyId = "context" | "anthropic" | "openrouter";
export type ModelProvider = "anthropic" | "openrouter";
type Env = Record<string, string | undefined>;

export const KEYS: Record<KeyId, { name: string; env: string; file: string; create: string; check: (key: string, env: Env) => { url: string; headers: Record<string, string> } }> = {
  context: {
    name: "Context.dev",
    env: "CONTEXT_DEV_API_KEY",
    file: CONTEXT_KEY_FILE,
    create: "https://context.dev/dashboard",
    // Reads the plan's monitor limits: 0 credits. The SDK's own base address, if one is set.
    check: (key, env) => ({ url: `${env.CONTEXT_DEV_BASE_URL ?? "https://api.context.dev/v1"}/monitors/limits`, headers: { authorization: `Bearer ${key}` } }),
  },
  anthropic: {
    name: "Anthropic",
    env: "ANTHROPIC_API_KEY",
    file: ANTHROPIC_KEY_FILE,
    create: "https://platform.claude.com/settings/keys",
    // Lists one model: free.
    check: (key, env) => ({ url: `${env.ANTHROPIC_BASE_URL ?? "https://api.anthropic.com/v1"}/models?limit=1`, headers: { "x-api-key": key, "anthropic-version": "2023-06-01" } }),
  },
  openrouter: {
    name: "OpenRouter",
    env: "OPENROUTER_API_KEY",
    file: OPENROUTER_KEY_FILE,
    create: "https://openrouter.ai/keys",
    // Describes the key itself: free.
    check: (key) => ({ url: "https://openrouter.ai/api/v1/key", headers: { authorization: `Bearer ${key}` } }),
  },
};

/** Where a key comes from: the terminal's variable, the saved file, or nowhere yet. */
export function keySource(id: KeyId, env: Env = process.env, home = homedir()): "env" | "file" | undefined {
  const k = KEYS[id];
  if (env[k.env]) return "env";
  return savedKey({}, k.env, home, k.file) ? "file" : undefined;
}

/** What a run needs: Context.dev unless it replays the cache, and the model's key ("either" when --model wasn't given). */
export type Need = { context: boolean; model: ModelProvider | "either" };

/** What a run would start with: the model and Context.dev, unless --cache-only. */
export const needFor = (o: { cacheOnly: boolean; model: string; modelSet: boolean }): Need => ({ context: !o.cacheOnly, model: o.modelSet ? (viaOpenRouter(o.model) ? "openrouter" : "anthropic") : "either" });

/** The keys still missing for `need`; empty when it can start. */
export function missingKeys(need: Need, env: Env = process.env, home = homedir()): (KeyId | "model")[] {
  const out: (KeyId | "model")[] = [];
  if (need.context && !keySource("context", env, home)) out.push("context");
  if (need.model === "either") {
    if (!keySource("anthropic", env, home) && !keySource("openrouter", env, home)) out.push("model");
  } else if (!keySource(need.model, env, home)) out.push(need.model);
  return out;
}

/** The first line of the first run: what each missing key is for. */
export function introFor(missing: (KeyId | "model")[]): string {
  const parts = missing.map((m) => (m === "context" ? "a Context.dev key to read job pages" : m === "model" ? "a model key to sort the jobs" : `an ${KEYS[m].name} key to sort the jobs`));
  return `RolePick needs ${parts.join(" and ")}.`;
}

/** The one line a script gets when keys are missing and there's no one to ask. */
export function missingMessage(missing: (KeyId | "model")[]): string {
  const names = missing.map((m) => (m === "model" ? `${KEYS.anthropic.env} or ${KEYS.openrouter.env}` : KEYS[m].env));
  return `RolePick needs ${names.join(", and ")}. Set ${missing.length > 1 ? "them" : "it"}, or run rolepick keys in a terminal to save ${missing.length > 1 ? "them" : "it"} on this computer.`;
}

export type Checked = "ok" | "rejected" | "unreachable";

/** Asks the key's own provider whether it takes the key, with a free call. Only a 401 or 403 is a no. */
export async function checkKey(id: KeyId, key: string, env: Env = process.env, fetcher: typeof fetch = fetch): Promise<Checked> {
  const { url, headers } = KEYS[id].check(key, env);
  try {
    const r = await fetcher(url, { headers, signal: AbortSignal.timeout(15_000) });
    if (r.status === 401 || r.status === 403) return "rejected";
    return r.status >= 500 ? "unreachable" : "ok";
  } catch {
    return "unreachable";
  }
}

/** Saves a key where its loader reads it: a folder only you can open, a file only you can read (600). */
export function saveKey(id: KeyId, key: string, home = homedir()): string {
  const file = join(home, KEYS[id].file);
  writePrivate(file, key + "\n");
  return file;
}

/** Remembers which model provider was chosen, so a second saved key doesn't change the model (see defaultModel). */
export function saveProvider(p: ModelProvider, home = homedir()) {
  writePrivate(join(home, PROVIDER_FILE), p + "\n");
}

export function writePrivate(file: string, text: string) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, text, { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, file); // never a moment with the key in a file others can read
}

/** "~/.config/…" for a path under the home folder. */
const tilde = (path: string, home: string) => (path.startsWith(home + "/") ? "~" + path.slice(home.length) : path);

// ——— The terminal ———

export type KeyIO = {
  input: NodeJS.ReadableStream & { setRawMode?: (on: boolean) => unknown; isTTY?: boolean };
  out: { write(s: string): unknown };
};

/** Thrown when the person presses Ctrl+C. */
export class Quit extends Error {}

/** Keys pressed, one chunk at a time (a paste is one chunk). */
export class KeyReader {
  private chunks: string[] = [];
  private waiting?: (s: string) => void;
  private onData = (d: Buffer | string) => {
    const s = String(d);
    if (this.waiting) {
      const w = this.waiting;
      this.waiting = undefined;
      w(s);
    } else this.chunks.push(s);
  };
  constructor(private io: KeyIO) {
    io.input.setRawMode?.(true);
    io.input.setEncoding?.("utf8");
    io.input.on("data", this.onData);
    io.input.resume();
  }
  /** Puts back what's left of a chunk after the key that ended a prompt, for the next one. */
  unread(rest: string) {
    if (rest) this.chunks.unshift(rest);
  }
  next(): Promise<string> {
    const c = this.chunks.shift();
    return c !== undefined ? Promise.resolve(c) : new Promise((r) => (this.waiting = r));
  }
  close() {
    this.io.input.off("data", this.onData);
    this.io.input.setRawMode?.(false);
    this.io.input.pause();
  }
}

/** A line read with every character shown as •. Enter ends it; a paste with a newline in it ends at the newline. */
export async function readSecret(keys: KeyReader, out: KeyIO["out"], prompt: string, placeholder = ""): Promise<string> {
  let text = "";
  const draw = () => out.write(`\r\x1b[K${prompt}${text ? "•".repeat(Math.min(text.length, 40)) : placeholder}`);
  draw();
  for (;;) {
    let chunk = await keys.next();
    if (chunk.includes("\x03")) {
      out.write("\n");
      throw new Quit();
    }
    chunk = chunk.replace(/\x1b\[20[01]~/g, ""); // a bracketed paste's markers
    if (chunk.startsWith("\x1b")) continue; // arrows and other keys that aren't text
    const chars = [...chunk];
    for (const [i, ch] of chars.entries()) {
      if (ch === "\r" || ch === "\n") {
        keys.unread(chars.slice(i + 1).join("").replace(/^\n/, ""));
        out.write("\n");
        return text.trim();
      }
      if (ch === "\x7f" || ch === "\b") text = text.slice(0, -1);
      else if (ch === "\x15") text = ""; // Ctrl+U
      else if (ch >= " ") text += ch;
    }
    draw();
  }
}

/** One of a few lines, chosen with ↑↓ (or its number) and enter. Leaves one line naming the choice. */
export async function choose<T extends string>(keys: KeyReader, out: KeyIO["out"], o: { question: string; options: { id: T; label: string }[]; initial?: T; color?: boolean; quit?: boolean }): Promise<T> {
  const c = createColors(o.color ?? false);
  let at = Math.max(0, o.options.findIndex((x) => x.id === o.initial));
  const hint = ` ${c.bold("↑↓")} move  ${c.bold("enter")} choose${o.quit ? `  ${c.bold("q")} quit` : ""}`;
  const lines = () => [` ${c.bold(o.question)}`, ...o.options.map((x, i) => (i === at ? ` ${c.cyan("❯")} ${c.bold(x.label)}` : `   ${x.label}`)), hint];
  let drawn = 0;
  const draw = (ls: string[]) => {
    out.write((drawn ? `\x1b[${drawn}A\r` : "") + "\x1b[J" + ls.join("\n") + "\n");
    drawn = ls.length;
  };
  out.write("\x1b[?25l");
  draw(lines());
  try {
    for (;;) {
      const chunk = await keys.next();
      // An arrow is one escape sequence; anything else may be several keys at once.
      const pressed = chunk.startsWith("\x1b") ? [chunk] : [...chunk];
      for (const [i, k] of pressed.entries()) {
        if (k === "\x03" || (o.quit && (k === "q" || k === "\x1b"))) throw new Quit();
        if (k === "\x1b[A" || k === "k") at = (at + o.options.length - 1) % o.options.length;
        else if (k === "\x1b[B" || k === "j" || k === "\t") at = (at + 1) % o.options.length;
        else if (/^[1-9]$/.test(k) && Number(k) <= o.options.length) at = Number(k) - 1;
        else if (k === "\r" || k === "\n") {
          keys.unread(pressed.slice(i + 1).join("").replace(/^\n/, ""));
          draw([` ${c.bold(o.question)} ${o.options[at]!.label}`]);
          return o.options[at]!.id;
        }
      }
      draw(lines());
    }
  } finally {
    out.write("\x1b[?25h");
  }
}

export type SetupOptions = {
  need: Need;
  io: KeyIO;
  env?: Env;
  home?: string;
  /** `rolepick keys`: ask for every key, enter keeps a saved one. */
  change?: boolean;
  check?: (id: KeyId, key: string) => Promise<Checked>;
  color?: boolean;
};

/**
 * Asks for the keys `need` is missing (all of them with `change`), checks each and saves it. Throws Quit on Ctrl+C,
 * with the keys already accepted saved.
 */
export async function setupKeys(o: SetupOptions): Promise<void> {
  const env = o.env ?? process.env;
  const home = o.home ?? homedir();
  const c = createColors(o.color ?? false);
  const check = o.check ?? ((id, key) => checkKey(id, key, env));
  const out = o.io.out;
  const keys = new KeyReader(o.io);

  const ask = async (id: KeyId) => {
    const k = KEYS[id];
    const source = keySource(id, env, home);
    out.write(`\n ${c.bold(`${k.name} key`)}\n`);
    if (source === "env") {
      out.write(` ${c.green("✔")} ${k.env} is set in this terminal and is used.\n`);
      return;
    }
    out.write(` Create one at ${c.cyan(k.create)}\n`);
    out.write(` ${c.dim(`Saved only on this computer at ${tilde(join(home, k.file), home)} (file mode 600) and sent only to ${k.name}.`)}\n`);
    for (;;) {
      const key = await readSecret(keys, out, ` ${c.cyan("›")} `, source ? c.dim("enter keeps the saved key") : "");
      if (!key) {
        if (source) return out.write(` ${c.dim("Kept the saved key.")}\n`);
        continue;
      }
      out.write(` ${c.dim(`Checking with ${k.name}…`)}`);
      const said = await check(id, key);
      out.write("\r\x1b[K");
      if (said === "rejected") {
        out.write(` ${c.red("✖")} ${k.name} didn't accept this key. Paste it again, or Ctrl+C to stop.\n`);
        continue;
      }
      saveKey(id, key, home);
      out.write(said === "ok" ? ` ${c.green("✔")} ${k.name} accepted it.\n` : ` ${c.yellow("!")} Couldn't reach ${k.name} to check it. Saved it anyway.\n`);
      return;
    }
  };

  try {
    const missing = missingKeys(o.need, env, home);
    if (o.change || missing.includes("context")) await ask("context");
    const model = o.need.model;
    if (model !== "either") {
      if (o.change || missing.includes(model)) await ask(model);
    } else if (o.change || missing.includes("model")) {
      const has = (p: ModelProvider) => !!keySource(p, env, home);
      out.write("\n");
      const p = await choose<ModelProvider>(keys, out, {
        question: "Model key:",
        options: [
          { id: "anthropic", label: "Anthropic" },
          { id: "openrouter", label: "OpenRouter" },
        ],
        initial: savedProvider(env, home) ?? (has("anthropic") || !has("openrouter") ? "anthropic" : "openrouter"),
        color: o.color,
      });
      await ask(p);
      saveProvider(p, home);
    }
  } finally {
    keys.close();
  }
}

/** The provider saved by the last choice, when its key is still there. */
function savedProvider(env: Env, home: string): ModelProvider | undefined {
  const p = savedKey({}, "", home, PROVIDER_FILE);
  return p === "anthropic" || p === "openrouter" ? (keySource(p, env, home) ? p : undefined) : undefined;
}
