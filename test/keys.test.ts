// npx rolepick, Dec 16: the keys asked for on the first run, where they're saved, and where they're sent.

import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { anthropicKey, defaultModel, DEFAULT_MODEL, DEFAULT_OPENROUTER_MODEL, openRouterKey } from "../src/llm.ts";
import { loadContextKey } from "../src/web.ts";
import { checkKey, KEYS, keySource, missingKeys, missingMessage, needFor, Quit, saveKey, setupKeys, type Checked, type KeyId } from "../src/keys.ts";
import { dataDir } from "../src/options.ts";
import { openCommand } from "../src/open.ts";

const home = () => mkdtempSync(join(tmpdir(), "rolepick-home-"));
const put = (h: string, file: string, text: string) => {
  mkdirSync(join(h, file, ".."), { recursive: true });
  writeFileSync(join(h, file), text);
};

describe("the key loaders", () => {
  test("the terminal's variable first, then the saved file; an empty file is no key", () => {
    const h = home();
    expect(() => loadContextKey({}, h)).toThrow("CONTEXT_DEV_API_KEY");
    put(h, KEYS.context.file, "  \n");
    expect(() => loadContextKey({}, h)).toThrow("rolepick keys");
    put(h, KEYS.context.file, "ctx_saved\n");
    expect(loadContextKey({}, h)).toBe("ctx_saved");
    expect(loadContextKey({ CONTEXT_DEV_API_KEY: "ctx_env" }, h)).toBe("ctx_env");

    put(h, KEYS.anthropic.file, "");
    expect(() => anthropicKey({}, h)).toThrow("ANTHROPIC_API_KEY");
    put(h, KEYS.openrouter.file, "sk-or-saved\n");
    expect(openRouterKey({}, h)).toBe("sk-or-saved");
    expect(keySource("openrouter", {}, h)).toBe("file");
    expect(keySource("openrouter", { OPENROUTER_API_KEY: "x" }, h)).toBe("env");
    expect(keySource("anthropic", {}, h)).toBeUndefined();
  });

  test("with only an OpenRouter key, the model runs on OpenRouter; the provider chosen wins when both are saved", () => {
    const h = home();
    expect(defaultModel({}, h)).toBe(DEFAULT_MODEL);
    put(h, KEYS.openrouter.file, "sk-or");
    expect(defaultModel({}, h)).toBe(DEFAULT_OPENROUTER_MODEL);
    put(h, KEYS.anthropic.file, "sk-ant");
    expect(defaultModel({}, h)).toBe(DEFAULT_MODEL);
    put(h, ".config/job-screener/provider", "openrouter\n");
    expect(defaultModel({}, h)).toBe(DEFAULT_OPENROUTER_MODEL);
    expect(defaultModel({ ANTHROPIC_API_KEY: "a" }, home())).toBe(DEFAULT_MODEL);
  });
});

describe("which keys a run is missing", () => {
  test("Context.dev unless it replays the cache; the model's own provider when --model names one, else either", () => {
    const h = home();
    expect(needFor({ cacheOnly: false, model: DEFAULT_MODEL, modelSet: false })).toEqual({ context: true, model: "either" });
    expect(needFor({ cacheOnly: true, model: "deepseek/deepseek-v4.1-flash", modelSet: true })).toEqual({ context: false, model: "openrouter" });
    expect(missingKeys({ context: true, model: "either" }, {}, h)).toEqual(["context", "model"]);
    expect(missingKeys({ context: true, model: "either" }, { CONTEXT_DEV_API_KEY: "c", OPENROUTER_API_KEY: "o" }, h)).toEqual([]);
    expect(missingKeys({ context: false, model: "anthropic" }, { OPENROUTER_API_KEY: "o" }, h)).toEqual(["anthropic"]);
  });

  test("a script gets the variables to set, by name", () => {
    expect(missingMessage(["context", "model"])).toBe("RolePick needs CONTEXT_DEV_API_KEY, and ANTHROPIC_API_KEY or OPENROUTER_API_KEY. Set them, or run rolepick keys in a terminal to save them on this computer.");
    expect(missingMessage(["openrouter"])).toContain("needs OPENROUTER_API_KEY. Set it,");
  });
});

describe("checking a key", () => {
  const answer = (status: number) => {
    const asked: { url: string; headers: Record<string, string> }[] = [];
    const f = (async (url: string, init: { headers: Record<string, string> }) => {
      asked.push({ url, headers: init.headers });
      return new Response("{}", { status });
    }) as unknown as typeof fetch;
    return { f, asked };
  };

  test("each key goes only to its own provider, in that provider's header", async () => {
    for (const [id, host, header] of [
      ["context", "https://api.context.dev/", "authorization"],
      ["anthropic", "https://api.anthropic.com/", "x-api-key"],
      ["openrouter", "https://openrouter.ai/", "authorization"],
    ] as const) {
      const { f, asked } = answer(200);
      expect(await checkKey(id, "k-123", {}, f)).toBe("ok");
      expect(asked).toHaveLength(1);
      expect(asked[0]!.url.startsWith(host)).toBe(true);
      expect(asked[0]!.headers[header]).toContain("k-123");
    }
  });

  test("only a 401 or 403 turns a key down; an outage or no network is 'couldn't check'", async () => {
    expect(await checkKey("context", "k", {}, answer(401).f)).toBe("rejected");
    expect(await checkKey("anthropic", "k", {}, answer(403).f)).toBe("rejected");
    expect(await checkKey("openrouter", "k", {}, answer(429).f)).toBe("ok");
    expect(await checkKey("openrouter", "k", {}, answer(503).f)).toBe("unreachable");
    const down = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    expect(await checkKey("context", "k", {}, down)).toBe("unreachable");
  });

  test("a base address set for the SDK is where the check goes too", async () => {
    const { f, asked } = answer(200);
    await checkKey("context", "k", { CONTEXT_DEV_BASE_URL: "http://127.0.0.1:9/v1" }, f);
    expect(asked[0]!.url).toBe("http://127.0.0.1:9/v1/monitors/limits");
  });
});

test("a saved key is readable only by you (600), in a folder only you can open (700), where its loader reads it", () => {
  const h = home();
  const file = saveKey("anthropic", "sk-ant-new", h);
  expect(file).toBe(join(h, ".config/job-screener/anthropic.key"));
  expect(statSync(file).mode & 0o777).toBe(0o600);
  expect(statSync(join(h, ".config/job-screener")).mode & 0o777).toBe(0o700);
  expect(anthropicKey({}, h)).toBe("sk-ant-new");
  saveKey("anthropic", "sk-ant-newer", h);
  expect(readFileSync(file, "utf8")).toBe("sk-ant-newer\n");
});

/** A terminal for setupKeys: keys typed one chunk at a time, and everything it wrote. */
function term() {
  const input = new PassThrough();
  const out = { text: "", write: (s: string) => (out.text += s) };
  const type = async (...chunks: string[]) => {
    for (const c of chunks) {
      await Bun.sleep(5);
      input.write(c);
    }
  };
  return { io: { input, out }, out, type };
}

describe("the first run asks for keys", () => {
  test("a key turned down is asked again; the accepted one is saved, and the screen never shows it", async () => {
    const h = home();
    const t = term();
    const checked: [KeyId, string][] = [];
    const check = async (id: KeyId, key: string): Promise<Checked> => {
      checked.push([id, key]);
      return key.endsWith("good") ? "ok" : "rejected";
    };
    const done = setupKeys({ need: { context: true, model: "either" }, io: t.io, env: {}, home: h, check });
    // Context.dev: a wrong key, then a pasted one with a typo fixed; then OpenRouter (↓, enter), pasted with its enter.
    await t.type("ctx_bad", "\r", "ctx_goox", "\x7f", "d", "\r", "\x1b[B", "\r", "sk-or-good\r");
    await done;
    expect(checked).toEqual([
      ["context", "ctx_bad"],
      ["context", "ctx_good"],
      ["openrouter", "sk-or-good"],
    ]);
    expect(loadContextKey({}, h)).toBe("ctx_good");
    expect(openRouterKey({}, h)).toBe("sk-or-good");
    expect(defaultModel({}, h)).toBe(DEFAULT_OPENROUTER_MODEL);
    expect(t.out.text).not.toContain("ctx_");
    expect(t.out.text).not.toContain("sk-or");
    expect(t.out.text).toContain("••••••••");
    expect(t.out.text).toContain("Context.dev didn't accept this key. Paste it again");
    expect(t.out.text).toContain(`Saved only on this computer at ~/.config/context-dev/account1.key (file mode 600) and sent only to Context.dev.`);
    expect(t.out.text).toContain("Create one at https://openrouter.ai/keys");
  });

  test("a key the terminal already has isn't asked for", async () => {
    const h = home();
    const t = term();
    const asked: KeyId[] = [];
    const done = setupKeys({ need: { context: true, model: "anthropic" }, io: t.io, env: { CONTEXT_DEV_API_KEY: "c" }, home: h, check: async (id) => (asked.push(id), "ok") });
    await t.type("sk-ant-x\r");
    await done;
    expect(asked).toEqual(["anthropic"]);
    expect(t.out.text).not.toContain("Context.dev key");
    expect(anthropicKey({}, h)).toBe("sk-ant-x");
  });

  test("a provider that can't be reached doesn't block: the key is saved, and the screen says it wasn't checked", async () => {
    const h = home();
    const t = term();
    const done = setupKeys({ need: { context: true, model: "openrouter" }, io: t.io, env: { OPENROUTER_API_KEY: "o" }, home: h, check: async () => "unreachable" });
    await t.type("ctx_offline\r");
    await done;
    expect(loadContextKey({}, h)).toBe("ctx_offline");
    expect(t.out.text).toContain("Couldn't reach Context.dev to check it. Saved it anyway.");
  });

  test("Ctrl+C stops, keeping only the keys already accepted", async () => {
    const h = home();
    const t = term();
    const done = setupKeys({ need: { context: true, model: "either" }, io: t.io, env: {}, home: h, check: async () => "ok" });
    const stopped = done.then(
      () => "finished",
      (e) => (e instanceof Quit ? "quit" : String(e)),
    );
    await t.type("ctx_1\r", "\x03");
    expect(await stopped).toBe("quit");
    expect(loadContextKey({}, h)).toBe("ctx_1");
    expect(keySource("anthropic", {}, h)).toBeUndefined();
  });

  test("rolepick keys asks for each again, and enter keeps the saved one", async () => {
    const h = home();
    put(h, KEYS.context.file, "ctx_old\n");
    put(h, KEYS.anthropic.file, "sk-ant-old\n");
    const t = term();
    const done = setupKeys({ need: { context: true, model: "either" }, io: t.io, env: {}, home: h, check: async () => "ok", change: true });
    await t.type("\r", "\r", "sk-ant-new\r");
    await done;
    expect(loadContextKey({}, h)).toBe("ctx_old");
    expect(anthropicKey({}, h)).toBe("sk-ant-new");
    expect(t.out.text).toContain("enter keeps the saved key");
    expect(t.out.text).toContain("Kept the saved key.");
  });
});

describe("an installed RolePick", () => {
  test("writes in ~/.rolepick, a checkout writes in itself, and ROLEPICK_HOME names another folder", () => {
    const checkout = home();
    mkdirSync(join(checkout, ".git"));
    const installed = home();
    expect(dataDir({}, checkout, "/home/me")).toBe(checkout);
    expect(dataDir({}, installed, "/home/me")).toBe("/home/me/.rolepick");
    expect(dataDir({ ROLEPICK_HOME: "/tmp/rp" }, checkout, "/home/me")).toBe("/tmp/rp");
  });

  test("opens the page in the browser, or with BROWSER's program, or not at all for BROWSER=none", () => {
    const url = "http://localhost:4318";
    expect(openCommand(url, {}, "darwin")).toEqual(["open", url]);
    expect(openCommand(url, {}, "linux")).toEqual(["xdg-open", url]);
    expect(openCommand(url, { BROWSER: "firefox" }, "linux")).toEqual(["firefox", url]);
    expect(openCommand(url, { BROWSER: "none" }, "darwin")).toBeUndefined();
  });
});
