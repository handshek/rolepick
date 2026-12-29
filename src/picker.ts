// The board checklist: what `rolepick` opens when it's typed with no link.
//
//   Same 2 boards as last time? …   → enter starts, e edits
//   the checklist                   → ↑↓ move, space ticks, enter starts, a adds your own, x removes it
//
// `Picker` is the screen as plain state (keys in, lines out), so tests can drive it without a
// terminal. `pickBoards` connects it to the real one.

import { createColors } from "picocolors";
import type { BoardRef, LastResult, OwnBoard } from "./boards.ts";
import { estimateCredits, lastLabel, nameFor } from "./boards.ts";
import { boardLimit, runCap } from "./estimate.ts";
import { cut } from "./format.ts";
import { urlKey } from "./verify.ts";
import { fit } from "./ui.ts";

type Row = BoardRef & { own: boolean; ticked: boolean };
type Mode = "reuse" | "list" | "input" | "trying" | "confirm-empty";
/** What adding a board found: its job count (0 means it found none), or why it couldn't be read. */
export type TryResult = { jobs: number } | { error: string };

export type PickerOptions = {
  boards: (BoardRef & { own: boolean })[];
  selection: string[];
  last: Record<string, LastResult>;
  maxJobs: number;
  maxCredits: number;
  capSet?: boolean;
  chooseLimits?: boolean;
  /** Reads a pasted link's first page once, to see that it lists jobs. */
  tryBoard: (url: string) => Promise<TryResult>;
  color?: boolean;
};

/** Boards added or removed count even when the person quits without starting. */
export type PickerDone = { boards: BoardRef[]; own: OwnBoard[]; removed: string[] } | { quit: true; own: OwnBoard[]; removed: string[] };

export class Picker {
  rows: Row[];
  cursor = 0;
  mode: Mode;
  input = "";
  message = "";
  done?: PickerDone;
  private pending?: { url: string; jobs: number };
  private added: OwnBoard[] = [];
  private removed: string[] = [];
  private c;

  constructor(private o: PickerOptions) {
    const ticked = new Set(o.selection.map(urlKey));
    this.rows = o.boards.map((b) => ({ ...b, ticked: ticked.has(urlKey(b.url)) }));
    // A last selection whose boards are all gone (removed, renamed) is no selection.
    this.mode = this.ticked().length ? "reuse" : "list";
    this.c = createColors(o.color ?? false);
  }

  ticked() {
    return this.rows.filter((r) => r.ticked);
  }
  /** The rows plus the "add your own" line at the end. */
  private get size() {
    return this.rows.length + 1;
  }

  async key(k: string): Promise<void> {
    if (this.done) return;
    if (k === "\x03") return this.quit(); // Ctrl+C anywhere
    this.message = "";

    if (this.mode === "reuse") {
      if (k === "\r" || k === "\n") return this.start();
      if (k === "e" || k === "E") this.mode = "list";
      else if (k === "q" || k === "\x1b") this.quit();
      return;
    }

    if (this.mode === "input") {
      if (k.startsWith("\x1b[")) return; // arrow keys while typing
      if (k === "\x1b") {
        this.mode = "list";
        this.input = "";
      } else if (k === "\x7f" || k === "\b") this.input = this.input.slice(0, -1);
      else if (k.includes("\r") || k.includes("\n")) {
        // A paste can arrive with its newline in the same chunk.
        this.input += k.replace(/[\r\n].*$/s, "");
        await this.submit();
      } else this.input += k.replace(/[\x00-\x1f\x7f]/g, "");
      return;
    }

    if (this.mode === "confirm-empty") {
      const p = this.pending!;
      this.pending = undefined;
      this.mode = "list";
      if (k === "y" || k === "Y") this.add(p.url, p.jobs);
      else this.message = "Not saved.";
      return;
    }

    if (this.mode === "trying") return; // keys wait while the link is read

    // the checklist
    const onAdd = this.cursor === this.rows.length;
    if (k === "\x1b[A" || k === "k") this.cursor = (this.cursor - 1 + this.size) % this.size;
    else if (k === "\x1b[B" || k === "j") this.cursor = (this.cursor + 1) % this.size;
    else if (k === " ") {
      if (onAdd) this.openInput();
      else this.rows[this.cursor]!.ticked = !this.rows[this.cursor]!.ticked;
    } else if (k === "\r" || k === "\n") {
      if (onAdd) this.openInput();
      else this.start();
    } else if (k === "a") this.openInput();
    else if (k === "x") {
      const r = this.rows[this.cursor];
      if (!r) return;
      if (!r.own) this.message = "Only your own boards can be removed. Untick it with space instead.";
      else {
        this.rows.splice(this.cursor, 1);
        this.cursor = Math.max(0, Math.min(this.cursor, this.rows.length - 1));
        this.removed.push(r.url);
        this.added = this.added.filter((b) => urlKey(b.url) !== urlKey(r.url));
        this.message = `Removed ${r.name}.`;
      }
    } else if (k === "q" || k === "\x1b") this.quit();
  }

  private openInput() {
    this.mode = "input";
    this.input = "";
  }

  private async submit() {
    const url = this.input.trim();
    if (!/^https?:\/\/[^\s/]+\.[^\s/]+/i.test(url)) {
      this.message = url ? `"${cut(url, 40)}" isn't a web link. Paste one starting with https://` : "";
      if (!url) this.mode = "list";
      return;
    }
    const dup = this.rows.find((r) => urlKey(r.url) === urlKey(url));
    if (dup) {
      dup.ticked = true;
      this.cursor = this.rows.indexOf(dup);
      this.mode = "list";
      this.message = `Already on the list as ${dup.name}; ticked it.`;
      return;
    }
    this.mode = "trying";
    this.input = url;
    const r = await this.o.tryBoard(url).catch((e) => ({ error: (e as Error).message }));
    this.input = "";
    if ("error" in r) {
      this.mode = "list";
      this.message = `Couldn't read that page (${cut(r.error.split("\n")[0]!, 70)}). Not saved.`;
    } else if (r.jobs === 0) {
      this.pending = { url, jobs: 0 };
      this.mode = "confirm-empty";
    } else {
      this.mode = "list";
      this.add(url, r.jobs);
    }
  }

  private add(url: string, jobs: number) {
    const b: OwnBoard = { name: nameFor(url), url, addedAt: new Date().toISOString(), jobsWhenAdded: jobs };
    this.added.push(b);
    this.rows.push({ ...b, own: true, ticked: true, note: jobs ? `${jobs} jobs when added` : "no jobs found when added" });
    this.cursor = this.rows.length - 1;
    this.message = jobs ? `Found ${jobs} jobs ✔  Saved as ${b.name}.` : `Saved ${b.name}.`;
  }

  private start() {
    const t = this.ticked();
    if (!t.length) {
      this.mode = "list";
      this.message = "Tick at least one board (space), then press enter.";
      return;
    }
    this.finish({ boards: t.map(({ name, url, note }) => ({ name, url, note })), own: this.added, removed: this.removed });
  }

  private quit() {
    this.finish({ quit: true, own: this.added, removed: this.removed });
  }

  private finish(d: PickerDone) {
    this.done = d;
  }

  private estimate() {
    const n = this.ticked().length;
    if (this.o.chooseLimits) return `${n} board${n === 1 ? "" : "s"} selected · choose search limits next`;
    const cap = runCap(this.o.maxCredits, !!this.o.capSet, n, this.o.maxJobs);
    const limit = boardLimit(cap, this.o.maxJobs);
    if (n > limit) return `${n} boards selected · only the first ${limit} fit the ${cap}-credit limit`;
    return `${n} board${n === 1 ? "" : "s"} · up to ${this.o.maxJobs} checks · about ${estimateCredits(n, this.o.maxJobs, cap)} credits (cap ${cap})`;
  }

  /**
   * The screen as lines, fitted to the width by the caller. `height`: the terminal's rows. The screen keeps under it,
   * so it can be redrawn in place: a list taller than the terminal shows the part around the cursor.
   */
  render(height = Infinity): string[] {
    const { c } = this;
    const room = Math.max(3, height - 1);
    if (this.mode === "reuse") {
      const t = this.ticked();
      const shown = t.length + 4 <= room ? t : t.slice(0, Math.max(1, room - 5));
      return [
        ` ${c.bold(`Same ${t.length === 1 ? "board" : `${t.length} boards`} as last time?`)}`,
        ...shown.map((r) => `   ${c.green("◉")} ${r.name}`),
        ...(shown.length < t.length ? [`   ${c.dim(`… and ${t.length - shown.length} more`)}`] : []),
        "",
        ` ${c.dim(this.estimate())}`,
        ` ${c.bold("enter")} ${this.o.chooseLimits ? "next" : "start"}   ${c.bold("e")} change boards   ${c.bold("q")} quit`,
      ];
    }
    const nameW = Math.min(36, Math.max(10, ...this.rows.map((r) => r.name.length)));
    const noteW = Math.min(26, Math.max(0, ...this.rows.map((r) => (r.note ?? "").length)));
    const line = (r: Row, i: number) => {
      const here = i === this.cursor;
      const box = r.ticked ? c.green("◉") : c.dim("◯");
      const name = cut(r.name, nameW).padEnd(nameW);
      const extra = `${cut(r.note ?? "", noteW).padEnd(noteW)}  ${lastLabel(this.o.last[urlKey(r.url)] ?? this.o.last[r.url])}`.trimEnd();
      return ` ${here ? c.cyan("❯") : " "} ${box} ${here ? c.bold(name) : name}  ${c.dim(extra)}`;
    };
    const picked = this.rows.map((r, i) => [r, i] as const).filter(([r]) => !r.own);
    const own = this.rows.map((r, i) => [r, i] as const).filter(([r]) => r.own);
    // The list between the title and the footer, and which of its lines holds the cursor.
    const body = picked.map(([r, i]) => line(r, i));
    let at = picked.findIndex(([, i]) => i === this.cursor);
    if (own.length) {
      body.push("", ` ${c.dim("Your boards")}`);
      const j = own.findIndex(([, i]) => i === this.cursor);
      if (j >= 0) at = body.length + j;
      body.push(...own.map(([r, i]) => line(r, i)));
    }
    const onAdd = this.cursor === this.rows.length;
    body.push("");
    if (onAdd) at = body.length;
    body.push(` ${onAdd ? c.cyan("❯") : " "} ${c.cyan("＋")} ${onAdd ? c.bold("Add your own board link…") : "Add your own board link…"}`);
    const out = [` ${c.bold("Which boards should I look at?")}`, "", ...this.window(body, at, room - 5)];
    out.push("");
    if (this.mode === "input") out.push(` Paste a board link: ${this.input}${c.inverse(" ")}`, ` ${this.message ? c.yellow(this.message) : c.dim("enter tests the link (up to 5 credits) · esc cancels")}`);
    else if (this.mode === "trying") out.push(` Reading ${cut(this.input, 60)} …`, "");
    else if (this.mode === "confirm-empty")
      out.push(` ${c.yellow("Found no jobs on this page.")} It may need a sign-in or build its list in the browser.`, ` Save it anyway? ${c.bold("y")}/${c.bold("N")}`);
    else {
      out.push(this.message ? ` ${this.message}` : ` ${c.dim(this.estimate())}`);
      out.push(` ${c.bold("↑↓")} move  ${c.bold("space")} tick  ${c.bold("enter")} ${this.o.chooseLimits ? "next" : "start"}  ${c.bold("a")} add a board  ${c.bold("x")} remove yours  ${c.bold("q")} quit`);
    }
    return out;
  }

  /** At most `n` of the lines, the cursor's among them, with a count of the lines cut above and below. */
  private window(lines: string[], at: number, n: number): string[] {
    if (lines.length <= n) return lines;
    const size = Math.max(3, n);
    const start = Math.max(0, Math.min(at - Math.floor(size / 2), lines.length - size));
    const shown = lines.slice(start, start + size);
    if (start > 0) shown[0] = `   ${this.c.dim(`↑ ${start + 1} more`)}`;
    const below = lines.length - start - size;
    if (below > 0) shown[size - 1] = `   ${this.c.dim(`↓ ${below + 1} more`)}`;
    return shown;
  }
}

/** Runs the checklist in the terminal. Draws on stderr, reads keys from stdin. */
export async function pickBoards(o: PickerOptions, io: { input: NodeJS.ReadStream; out: NodeJS.WriteStream } = { input: process.stdin, out: process.stderr }): Promise<PickerDone> {
  const p = new Picker({ ...o, color: o.color ?? !("NO_COLOR" in process.env) });
  let drawn = 0;
  const draw = () => {
    const width = Math.max(20, (io.out.columns || 100) - 1);
    const lines = p.render(io.out.rows || Infinity).map((l) => fit(l, width));
    io.out.write((drawn ? `\x1b[${drawn}A\r` : "") + "\x1b[J" + lines.join("\n") + "\n");
    drawn = lines.length;
  };
  io.out.write("\n\x1b[?25l");
  draw();
  io.input.setRawMode?.(true);
  io.input.resume();
  io.input.setEncoding("utf8");
  try {
    return await new Promise<PickerDone>((resolve) => {
      let busy = Promise.resolve();
      const onData = (chunk: string) => {
        // Arrow keys come as one escape sequence; a paste comes as one long chunk.
        const keys = /^\x1b\[[A-D]$/.test(chunk) || p.mode === "input" ? [chunk] : [...chunk];
        busy = busy.then(async () => {
          for (const k of keys) {
            const wait = p.key(k);
            draw(); // shows "Reading …" while a link is tried
            await wait;
          }
          draw();
          if (p.done) {
            io.input.off("data", onData);
            resolve(p.done);
          }
        });
      };
      io.input.on("data", onData);
    });
  } finally {
    io.input.setRawMode?.(false);
    io.input.pause();
    // The checklist gives way to one line naming the boards, so the run starts near the top.
    const d = p.done;
    const dim = createColors(o.color ?? !("NO_COLOR" in process.env)).dim;
    const chosen = d && "boards" in d ? fit(` ${dim("Boards:")} ${d.boards.map((b) => b.name).join(", ")}`, Math.max(20, (io.out.columns || 100) - 1)) + "\n" : "";
    io.out.write(`${drawn ? `\x1b[${drawn}A\r` : ""}\x1b[J${chosen}\x1b[?25h`);
  }
}
