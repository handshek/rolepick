// Opens the page in the person's browser, for `rolepick` when they choose the browser.
// BROWSER names another program to open it with, or "none" to leave it closed (scripts and tests).

import { spawn } from "./runtime.ts";

/** The command that opens `url` here, or undefined for BROWSER=none. */
export function openCommand(url: string, env: Record<string, string | undefined> = process.env, platform: string = process.platform): string[] | undefined {
  const browser = env.BROWSER?.trim();
  if (browser === "none") return undefined;
  if (browser) return [browser, url];
  if (platform === "darwin") return ["open", url];
  if (platform === "win32") return ["cmd", "/c", "start", "", url];
  return ["xdg-open", url];
}

/** Opens it and moves on: a browser that doesn't start leaves the address printed, which is enough. */
export function openBrowser(url: string): void {
  const cmd = openCommand(url);
  if (!cmd) return;
  try {
    spawn(cmd, { stdio: "ignore" }).unref();
  } catch {}
}
