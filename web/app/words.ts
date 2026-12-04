// Small wording helpers shared by the screens. Board names in prose go through plainBoards.

import type { LastResult } from "../../src/boards.ts";
import type { Bucket } from "../../src/types.ts";

/** "We Work Remotely · Front-end" → the site and the section, shown as two pieces rather than joined by a dot. */
export function boardParts(name: string): { site: string; section?: string } {
  const [site, ...rest] = name.split(" · ");
  if (rest.length) return { site: site!, section: rest.join(" ") };
  // Your own board's name is its link: "weworkremotely.com/categories/remote-design-jobs".
  const [host, ...path] = name.split("/");
  return { site: host!, section: path.at(-1)?.replace(/[-_]+/g, " ") || undefined };
}

/** "Himalayas · Open to India" → "Himalayas (Open to India)" inside a note. */
export function plainBoards(text: string, names: string[]): string {
  for (const n of names) {
    const { site, section } = boardParts(n);
    if (section && n.includes(" · ")) text = text.split(n).join(`${site} (${section})`);
  }
  return text;
}

/** "Last run Nov 27: 2 to apply, 1 to ask" */
export function lastText(l: LastResult | undefined): string | undefined {
  if (!l) return undefined;
  const day = new Date(l.at).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const parts = [l.apply && `${l.apply} to apply`, l.maybe && `${l.maybe} to ask`].filter(Boolean);
  return `Last run ${day}: ${parts.length ? parts.join(", ") : "nothing to apply to"}`;
}

/** The status word for a result. Apply is the good outcome; Ask first waits on you; Skipped is done with. */
export const RESULT: Record<Bucket, { status: "ok" | "waiting" | "idle"; word: string; rank: number }> = {
  apply: { status: "ok", word: "Apply", rank: 2 },
  maybe: { status: "waiting", word: "Ask first", rank: 1 },
  skip: { status: "idle", word: "Skipped", rank: 0 },
};

export const clock = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms / 1000) % 60)).padStart(2, "0")}`;

/** Capitalised and ended with a period. */
export const sentence = (s: string) => {
  const t = s.charAt(0).toUpperCase() + s.slice(1);
  return /[.!?"]$/.test(t) ? t : `${t}.`;
};
