// The access link for the public address (service install --public-host). It carries a random key; opening it sets a
// cookie made from that key, so a new key cancels every link and cookie the old one gave out. The key is saved for the
// owner only and printed only by `rolepick service` in a terminal, never by the server, whose output is a log.

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { writePrivate } from "./keys.ts";

export const LOGIN_KEY_FILE = ".config/job-screener/login.key";

/** Browsers take a __Host- cookie only over https and only from this very host, so no sibling domain can set it. */
const COOKIE = "__Host-rolepick";
const YEAR = 365 * 24 * 60 * 60;

/** The saved key. Anything but a whole one is none, and then nobody gets in. */
export function loginKey(home = homedir()): string | undefined {
  try {
    const key = readFileSync(join(home, LOGIN_KEY_FILE), "utf8").trim();
    return /^[\w-]{43}$/.test(key) ? key : undefined;
  } catch {
    return undefined;
  }
}

/** Makes and saves a key, which cancels the one before it. */
export function newLoginKey(home = homedir()): string {
  const key = randomBytes(32).toString("base64url");
  writePrivate(join(home, LOGIN_KEY_FILE), key + "\n");
  return key;
}

export const loginLink = (host: string, key: string) => `https://${host}/login?key=${key}`;

/** Compares in the same time whatever differs, so an answer's timing tells nothing. Hashed first: the lengths must match. */
const same = (a: string, b: string) => timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest());

/** Made from the key, not the key itself: a cookie can't be turned back into the link. */
const cookieFor = (key: string) => `${COOKIE}=${createHmac("sha256", key).update("cookie").digest("hex")}`;

export const loggedIn = (req: Request, key: string | undefined): boolean => key !== undefined && (req.headers.get("cookie") ?? "").split(/; */).some((c) => same(c, cookieFor(key)));

/**
 * The link was opened: the cookie, and on to the page at an address without the key. SameSite is Lax because a Strict
 * cookie isn't sent on that first step when the link is opened from another site, like a web mail.
 */
export function login(given: string, key: string | undefined): Response {
  if (key === undefined || !same(given, key)) return refused("/login");
  return new Response(null, { status: 303, headers: { location: "/", "set-cookie": `${cookieFor(key)}; Path=/; Max-Age=${YEAR}; Secure; HttpOnly; SameSite=Lax`, ...PRIVATE } });
}

/** Kept by no cache, and the address (it may hold a key) is told to no other page. */
const PRIVATE = { "cache-control": "no-store", "referrer-policy": "no-referrer" };

/** The answer without the cookie. The page's calls read their errors as JSON. */
export function refused(path: string): Response {
  const error = "Open RolePick with its access link. To see the link, run this on the computer RolePick runs on: rolepick service link";
  return path.startsWith("/api/") ? Response.json({ error }, { status: 401, headers: PRIVATE }) : new Response(error, { status: 401, headers: { "content-type": "text/plain; charset=utf-8", ...PRIVATE } });
}
