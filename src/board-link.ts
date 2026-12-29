import { isIP } from "node:net";
import { isPrivateIp } from "./public-fetch.ts";

export const NO_LISTINGS = "No jobs found. Try a page that lists open positions.";
const INVALID = "Paste a public board link starting with http:// or https://";

/** Static checks only. Direct requests still check DNS and every redirect in publicFetch. */
export function publicWebLink(u: URL): boolean {
  if ((u.protocol !== "https:" && u.protocol !== "http:") || u.username || u.password || u.port) return false;
  const host = u.hostname.replace(/\.$/, "").replace(/^\[|\]$/g, "");
  if (isIP(host)) return !isPrivateIp(host);
  return host.includes(".") && !/(^|\.)(localhost|local|internal|home\.arpa)$/.test(host)
    && host.split(".").every((label) => /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label));
}

/** Keep credentials out of the saved board list, provider calls and run logs. */
export function boardLink(value: unknown): { url: string } | { error: string } {
  const text = typeof value === "string" ? value.trim() : "";
  if (text.length > 4096 || !/^https?:\/\/[^/]/i.test(text) || /[\s\\\x00-\x1f\x7f]/.test(text)) return { error: INVALID };
  const u = URL.parse(text);
  if (!u || !publicWebLink(u)) return { error: INVALID };
  if (/(^|\.)(youtube\.com|youtu\.be)\.?$/.test(u.hostname)) return { error: "This is a YouTube link. Paste a page that lists open positions." };
  if ([...u.searchParams.keys()].some((key) => /^(access_token|token|api[_-]?key|password|signature|x-amz-signature)$/i.test(key))) return { error: INVALID };
  u.hash = "";
  return { url: u.href };
}
