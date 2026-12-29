// The live terminal view. It only listens: the pipeline emits events (the same ones written to
// trace.jsonl) and this turns them into a short status block.
//
// In a real terminal it redraws a block at the bottom and prints only warnings and errors above it.
// When piped or run by another program (not a TTY) it prints one plain line per event instead.
//
// Kept quiet on purpose: one line per stage, one line per job, one status word each. Counts,
// timings per call and the full reasons live in report.md and trace.jsonl, not here.

import { createColors } from "picocolors";
import type { Budget } from "./web.ts";
import type { Usage } from "./llm.ts";
import type { Bucket } from "./types.ts";
import { badge, cut, cutReason, jobName, noControls, shortReason, wrap, type Colors } from "./format.ts";
import { stringWidth } from "./runtime.ts";

/** Where the view draws: stderr, or a fake terminal in tests. */
type Out = { write(s: string): unknown; isTTY?: boolean; columns?: number; rows?: number };
type Ev = { kind: string; job?: string; [k: string]: unknown };
type Status = "pending" | "running" | "done" | "failed";
type Stage = { label: string; status: Status; detail: string; t0?: number; t1?: number };
type JobView = { title: string; company: string; status: "waiting" | "running" | "done" | "failed"; activity: string; bucket?: Bucket; reason?: string };

const SPIN = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

export class LiveView {
  private c;
  private tty: boolean;
  private out: Out;
  private t0 = Date.now();
  private frame = 0;
  private drawn = 0;
  private timer?: ReturnType<typeof setInterval>;
  private logs: string[] = [];
  private stages: Record<"board" | "filter" | "checks", Stage> = {
    board: { label: "Board", status: "pending", detail: "" },
    filter: { label: "Shortlist", status: "pending", detail: "" },
    checks: { label: "Checks", status: "pending", detail: "" },
  };
  private jobs = new Map<string, JobView>();
  /** One line per board, when the run has more than one. */
  private boards = new Map<string, { status: Status; detail: string }>();
  private reserve: string[] = [];
  private expanded = false;
  private offset = 0;
  private boardOffset = 0;
  private misses = 0;

  constructor(private o: { board: string; model: string; maxJobs: number; budget: Budget; usage: Usage; cacheOnly?: boolean; roles?: string[]; where?: string; out?: Out }) {
    this.out = o.out ?? process.stderr;
    this.tty = !!this.out.isTTY && process.env.TERM !== "dumb";
    this.c = createColors(this.tty && !("NO_COLOR" in process.env));
  }

  /** Two lines: what it reads, then what it looks for and what it may spend, so both can be checked before it spends. */
  start() {
    const { c } = this;
    const width = this.tty ? Math.max(1, (this.out.columns || 100) - 1) : Infinity;
    const search = [this.o.roles ? `role: ${this.o.roles.join(", ")}` : "", this.o.where ?? ""].filter(Boolean);
    const limits = [`up to ${this.o.maxJobs} checks`, this.o.cacheOnly ? "cache only, 0 credits" : `${this.o.budget.max} credits max`, this.o.model];
    const settings = [...search, ...limits].join(" · ");
    this.out.write(`\n${fit(` ${c.bold("RolePick")}  ${safeHost(this.o.board)}`, width)}\n${wrap(c.dim(settings), width, 1, 1).replace(/^/, " ")}\n\n`);
    if (!this.tty) return;
    this.out.write("\x1b[?25l"); // hide the cursor while redrawing
    process.once("exit", () => this.out.write("\x1b[?25h"));
    this.timer = setInterval(() => this.draw(), 80);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    if (this.tty) {
      // The progress block goes away: the summary below says what came of it, once.
      this.draw(true);
      this.out.write(`${this.drawn ? `\x1b[${this.drawn}A\r` : ""}\x1b[J\x1b[?25h`);
      this.drawn = 0;
    }
  }

  /** The drawer never changes the search or the order of the boards. */
  key(key: string) {
    if (this.reserve.length && (key === "r" || key === "R")) this.expanded = !this.expanded;
    else if (key === "\x1b") this.expanded = false;
    else if (key === "\x1b[B" || key === "\x1b[A") {
      const step = key === "\x1b[B" ? 1 : -1;
      if (this.expanded && this.reserve.length) this.offset = Math.max(0, this.offset + step);
      else this.boardOffset = Math.max(0, this.boardOffset + step);
    }
  }

  /** Every pipeline event comes through here. */
  on(e: Ev) {
    e = noControls(e); // titles, links and errors from the web
    const now = Date.now();
    const job = e.job ? this.jobs.get(e.job) : undefined;
    const b = this.stages.board;

    switch (e.kind) {
      case "stage":
        if (e.stage === "board") {
          Object.assign(b, { status: "running", t0: now, detail: "reading" });
          const names = (e.boards as string[] | undefined) ?? [];
          this.reserve = (e.reserve as string[] | undefined) ?? [];
          if (this.reserve.length) this.plain(`${this.reserve.length} boards in reserve`);
          if (names.length > 1 || this.reserve.length) {
            b.label = "Boards";
            b.detail = `0 of ${names.length}`;
            for (const n of names) this.boards.set(n, { status: "pending", detail: "" });
          }
        }
        if (e.stage === "filter")
          Object.assign(this.stages.filter, { status: "running", t0: now, detail: `reading ${e.considered} titles`, seen: Number(e.seen) });
        break;

      case "web_start":
        if (b.status === "running" && !this.boards.size) b.detail = e.call === "map" ? "listing job pages from the sitemap" : `reading ${host(String(e.key))}`;
        this.plain(`${e.call} ${short(String(e.key), 90)}`);
        break;
      case "web":
        if (e.call === "raw") {
          // Free peeks (feeds, page-2 guesses): most guesses miss, and that's expected, not a warning.
          this.plain(`  free fetch ${cut(String(e.key).replace(/^https?:\/\/(www\.)?/, "").split("|")[0]!, 90)}: ${e.cached ? "cached" : e.ok ? "ok" : "no"}`);
        } else if (e.ok === false && this.o.cacheOnly) {
          this.misses++; // expected in a replay: counted in the bottom line, not one warning each
          this.plain(`  not cached: ${short(String(e.key), 80)}`);
        } else if (e.ok === false) this.plain(`  couldn't ${e.call === "search" ? "search" : "read"} ${short(String(e.key), 60)}: ${firstLine(e.error)}`); // the job's result says what it couldn't confirm
        // A cached read had no line before it naming the page (web_start is for paid calls), so it names it here.
        else this.plain(e.cached ? `${e.call} ${short(String(e.key), 90)}: cached, 0 credits` : `  ${e.credits} credit${e.credits === 1 ? "" : "s"}, ${e.ms}ms`);
        break;
      case "extract_start":
        if (b.status === "running" && !this.boards.size) b.detail = "finding the jobs on the page";
        break;
      case "board_start": {
        if (this.reserve.length && this.reserve[0] === e.board) {
          this.reserve.shift();
          this.boardOffset = this.boards.size;
          this.boards.set(String(e.board), { status: "pending", detail: "" });
          b.status = "running";
          this.stages.filter.status = "pending";
          this.updateBoards();
        }
        const row = this.boards.get(String(e.board));
        if (row) Object.assign(row, { status: "running", detail: "reading" });
        break;
      }
      case "board_error": {
        const row = this.boards.get(String(e.board));
        if (row) Object.assign(row, { status: "failed", detail: "couldn't read it" });
        this.updateBoards();
        this.warn(`${e.board}: couldn't read it (${firstLine(e.error)}). The other boards carry on.`);
        this.plain(`board ${e.board}: failed`);
        break;
      }
      case "boards":
        if (this.boards.size) {
          const failed = Number(e.failed) || 0;
          Object.assign(b, { status: failed === this.boards.size ? "failed" : "done", t1: now, detail: `${e.jobs} job${e.jobs === 1 ? "" : "s"} from ${this.boards.size - failed} of ${this.boards.size} board${this.boards.size === 1 ? "" : "s"}` });
        }
        break;
      case "board": {
        const row = e.board !== undefined ? this.boards.get(String(e.board)) : undefined;
        if (row) {
          Object.assign(row, { status: "done", detail: `${e.jobs} job${e.jobs === 1 ? "" : "s"}` });
          if (!e.jobs) this.warn(`${e.board}: no job listings found`);
          this.updateBoards();
          this.plain(`board ${e.board}: ${((e.strategy as string[]) ?? []).join(" → ")}`);
          break;
        }
        const strat = (e.strategy as string[]) ?? [];
        const viaMap = strat.some((s) => s.startsWith("mapped the site"));
        const of = typeof e.statedTotal === "number" && e.statedTotal > Number(e.jobs) ? ` of the ${e.statedTotal} it lists` : "";
        const viaFeed = strat.some((s) => s.startsWith("read the board's feed"));
        Object.assign(b, { status: "done", t1: now, detail: `${e.jobs} jobs${of}${viaMap ? " (most from the sitemap)" : viaFeed ? " (with the board's feed)" : ""}` });
        for (const s of strat) if (/failed|had no jobs/.test(s)) this.warn(s);
        if (!e.jobs) this.warn(`no job listings found on ${short(this.o.board, 60)}. Paste a page that lists jobs, like a category or a search`);
        this.plain(`board: ${strat.join(" → ")}`);
        break;
      }

      case "filter": {
        const picked = (e.picked as { url: string; title: string; company: string }[]) ?? [];
        const seen = (this.stages.filter as Stage & { seen?: number }).seen ?? 0;
        Object.assign(this.stages.filter, { status: "done", t1: now, detail: `${picked.length} picked${seen ? `, ${seen} skipped as already checked` : ""}` });
        for (const p of picked) this.jobs.set(p.url, { title: p.title, company: p.company, status: "waiting", activity: "" });
        Object.assign(this.stages.checks, picked.length ? { status: "running", t0: now } : { status: "done", detail: "nothing to check" });
        this.updateChecks(now);
        this.plain(`shortlist: ${picked.map(name).join("; ") || "none"}`);
        break;
      }

      case "job_start":
        if (job) Object.assign(job, { status: "running", activity: "starting" });
        this.updateChecks(now);
        break;
      case "thinking":
        if (job) job.activity = "thinking";
        break;
      case "tool_start":
        if (job) job.activity = e.tool === "search" ? "searching the web" : `reading ${host(String(e.url))}`;
        if (job) this.plain(`${name(job)}: ${e.tool === "search" ? `search "${e.query}"` : `read ${short(String(e.url), 80)}`}`);
        break;
      case "tool":
        if (job && e.tool === "read_page" && e.free) job.activity = "reading further down";
        break;
      case "challenge":
        if (job) job.activity = "looking again (pushed back once)";
        if (job) this.plain(`${name(job)}: pushed back, still open: ${(e.open as string[]).join(", ")}`);
        break;
      case "tool_error":
        // Failed fetches already warn from the "web" event; this catches the rest (e.g. credit cap).
        if (job && /credit cap/.test(String(e.error))) this.warn(`${name(job)}: credit cap reached, finishing with what it has`);
        break;
      case "verified":
        if (job) job.activity = "checking quotes";
        break;
      case "quote_check_start":
        if (job) job.activity = "double-checking quotes";
        break;
      case "quote_check":
        if (job && !e.ok) this.plain(`${name(job)}: its quotes didn't hold up on a second look, so ${e.side === "conflicts" ? "Skip" : "Apply"} became Maybe`);
        break;
      case "job_done":
        if (job) {
          Object.assign(job, { status: "done", bucket: e.bucket, reason: shortReason(((e.reasons as string[]) ?? [])[0] ?? "") });
          if (!(e.stats as { finished?: boolean })?.finished) this.plain(`${name(job)}: ran out of turns before finishing`);
          this.plain(`${String(e.bucket).toUpperCase()} ${name(job)}: ${((e.reasons as string[]) ?? []).join("; ")}`);
        }
        this.updateChecks(now);
        break;
      case "job_error":
        if (job) Object.assign(job, { status: "failed", activity: "failed" });
        this.error(`${job ? name(job) : e.job}: ${firstLine(e.error)}`);
        this.updateChecks(now);
        break;
      case "warning":
        this.warn(String(e.message));
        break;
      case "run_error":
        for (const s of Object.values(this.stages)) if (s.status === "running") Object.assign(s, { status: "failed", t1: now });
        // In a terminal the summary says it next, once; a log gets it as it happens.
        if (this.tty) break;
        this.error(firstLine(e.error));
        break;
    }
  }

  private updateBoards() {
    const all = [...this.boards.values()];
    const jobs = all.reduce((n, r) => n + (Number(r.detail.match(/^(\d+) job/)?.[1]) || 0), 0);
    this.stages.board.detail = `${all.filter((r) => r.status === "done" || r.status === "failed").length} of ${all.length} · ${jobs} jobs`;
  }

  private updateChecks(now: number) {
    const all = [...this.jobs.values()];
    const done = all.filter((j) => j.status === "done" || j.status === "failed").length;
    const s = this.stages.checks;
    if (!all.length) return; // "nothing to check" stays
    s.detail = `${done} of ${all.length}`;
    if (all.length && done === all.length) Object.assign(s, { status: all.some((j) => j.status === "failed") ? "failed" : "done", t1: now });
  }

  // ---- output ----

  // In a terminal a warning wraps under itself instead of being cut at the edge: it stays on screen.
  private warn(msg: string) {
    this.log(` ${this.c.yellow("!")} ${this.tty ? this.wrapped(msg) : msg}`);
  }
  private error(msg: string) {
    this.log(` ${this.c.red("✖")} ${this.c.red(this.tty ? this.wrapped(msg) : msg)}`);
  }
  private wrapped(msg: string) {
    return wrap(msg, Math.max(1, (this.out.columns || 100) - 1), 3, 3);
  }
  /** Step-by-step detail, only when not in a terminal (logs, CI). The terminal view shows it as status words. */
  private plain(msg: string) {
    if (!this.tty) this.out.write(`${stamp(this.t0)} ${msg}\n`);
  }
  private log(msg: string) {
    if (this.tty) this.logs.push(msg);
    else this.out.write(`${stamp(this.t0)}${msg}\n`);
  }

  private draw(final = false) {
    this.frame++;
    const width = Math.max(1, (this.out.columns || 100) - 1);
    const lines = this.render(final).map((l) => fit(l, width));
    let s = this.drawn ? `\x1b[${this.drawn}A\r` : "";
    s += "\x1b[J";
    for (const l of this.logs) for (const part of l.split("\n")) s += fit(part, width) + "\n";
    this.logs = [];
    s += lines.join("\n") + "\n";
    this.drawn = lines.length;
    this.out.write(s);
  }

  private render(final: boolean): string[] {
    const { c } = this;
    const now = Date.now();
    const spin = c.cyan(SPIN[this.frame % SPIN.length]!);
    const icon = (s: Status) => (s === "running" ? spin : s === "done" ? c.green("✔") : s === "failed" ? c.red("✖") : c.dim("·"));

    const out: string[] = [];
    const room = Math.max(1, (this.out.rows || 40) - 6); // stages, footer, blank and cursor
    for (const [key, s] of Object.entries(this.stages)) {
      const time = s.t0 && s.status !== "running" ? c.dim(`  ${secs((s.t1 ?? now) - s.t0)}`) : "";
      out.push(` ${icon(s.status)} ${pad(s.status === "pending" ? c.dim(s.label) : s.label, 10)} ${s.status === "pending" ? "" : c.dim(s.detail)}${time}`);
      if (key === "board" && this.boards.size) {
        // The reserve folds separately. Even in a short terminal, keep the active list on screen.
        const available = Math.max(1, room - Number(!!this.reserve.length));
        const jobSlots = Math.min(this.jobs.size, Math.floor(available / 2));
        const slots = available - jobSlots;
        const rows = [...this.boards];
        const extra = this.expanded ? Math.min(this.reserve.length, Math.max(slots - rows.length, Math.floor(slots / 2))) : 0;
        const visible = Math.min(rows.length, slots - extra);
        this.boardOffset = Math.min(this.boardOffset, rows.length - visible);
        const w = Math.min(36, Math.max(...rows.map(([n]) => stringWidth(n))));
        for (const [n, r] of rows.slice(this.boardOffset, this.boardOffset + visible)) out.push(`     ${icon(r.status)} ${pad(cut(n, w), w)}  ${r.status === "failed" ? c.red(r.detail) : c.dim(r.detail)}`);
        if (visible < rows.length && !extra) out[0] += c.dim("  ↑↓ boards");
        if (extra) {
          this.offset = Math.min(this.offset, this.reserve.length - extra);
          out.push(c.dim(`   ▾ ${this.reserve.length} in reserve   r close${this.reserve.length > extra ? "   ↑↓ scroll" : ""}`));
          for (const n of this.reserve.slice(this.offset, this.offset + extra)) out.push(c.dim(`       ${n}`));
        } else if (this.reserve.length) out.push(c.dim(`   ▸ ${this.reserve.length} in reserve   r show`));
      }
      if (key !== "checks") continue;

      const jobs = [...this.jobs.values()];
      // The whole block must fit on screen to be redrawn in place: 3 stages, the jobs, "+N more", a blank and the footer.
      const jobRoom = Math.max(1, room - (out.length - 3));
      let shown = jobs;
      if (jobs.length > jobRoom) {
        const rank = (j: JobView) => (j.status === "running" ? 0 : j.status === "waiting" ? 2 : 1);
        const keep = new Set([...jobs].sort((a, b) => rank(a) - rank(b)).slice(0, jobRoom - 1));
        shown = jobs.filter((j) => keep.has(j));
      }
      // A narrow screen cuts the job's name before its step or reason ("reading boards.greenhouse.io", "Not remote…").
      const nameW = Math.max(10, Math.min(42, (this.out.columns || 100) - 1 - 15 - 24, Math.max(...shown.map((j) => stringWidth(name(j))))));
      for (const j of shown) {
        const label = cut(name(j), nameW).padEnd(nameW);
        if (j.status === "waiting") out.push(`   ${c.dim("·")}         ${c.dim(label)}`);
        else if (j.status === "running") out.push(`   ${spin}         ${label}  ${c.cyan(j.activity)}`);
        else if (j.status === "failed") out.push(`   ${c.red("✖")}         ${label}  ${c.red("failed")}`);
        else out.push(`   ${badge(c, j.bucket!)}  ${label}  ${c.dim(cutReason(j.reason ?? "", Math.max(10, (this.out.columns || 100) - 1 - nameW - 14)))}`);
      }
      if (jobs.length > shown.length) out.push(`             ${c.dim(`+${jobs.length - shown.length} more`)}`);
    }

    const b = this.o.budget;
    const cost = this.o.usage.dollars;
    const spend = this.o.cacheOnly ? `cache only, ${this.misses} not cached` : `${b.spent}/${b.max} credits`;
    const meter = this.o.cacheOnly ? "" : `${bar(c, b.spent, b.max)}  `;
    out.push("", `   ${meter}${c.dim(`${spend} · ${cost !== undefined ? `$${cost.toFixed(3)}` : "?"} · ${clock(now - this.t0)}`)}${final ? "" : c.dim("  ·  ctrl-c stops")}`);
    return out;
  }
}

// ---- small helpers ----

function bar(c: Colors, n: number, max: number, w = 10) {
  const f = Math.min(w, Math.round((n / Math.max(1, max)) * w));
  const col = n / max > 0.85 ? c.red : n / max > 0.6 ? c.yellow : c.green;
  return col("━".repeat(f)) + c.dim("━".repeat(w - f));
}

const name = jobName;
const secs = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
const clock = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms / 1000) % 60)).padStart(2, "0")}`;
const stamp = (t0: number) => `[${secs(Date.now() - t0).padStart(6)}]`;
const firstLine = (x: unknown) => String(x ?? "").split("\n")[0]!.slice(0, 120);

function safeHost(u: string) {
  try {
    const x = new URL(u);
    return x.hostname.replace(/^www\./, "") + (x.pathname.length > 1 ? x.pathname : "");
  } catch {
    return u;
  }
}
/** "https://jobs.ashbyhq.com/openai/…" → "jobs.ashbyhq.com" */
function host(u: string) {
  try {
    return new URL(u).hostname.replace(/^www\./, "");
  } catch {
    return cut(u, 40);
  }
}
/** "https://www.example.com/a/b?trk=x" → "example.com/a/b" */
export function short(u: string, n = 70) {
  return cut(/^https?:\/\//.test(u) ? safeHost(u) : u, n);
}

/** Pad by visible width (ignores color codes). */
function pad(s: string, w: number) {
  return s + " ".repeat(Math.max(0, w - stringWidth(s)));
}

/** Cut a colored line to the terminal width so a wrapped line can't break the redraw. */
export function fit(s: string, w: number) {
  if (stringWidth(s) <= w) return s;
  let out = "";
  let width = 0;
  for (let i = 0; i < s.length; ) {
    const esc = /^\x1b\[[0-9;?]*[A-Za-z]/.exec(s.slice(i));
    if (esc) {
      out += esc[0];
      i += esc[0].length;
      continue;
    }
    const ch = String.fromCodePoint(s.codePointAt(i)!);
    const cw = stringWidth(ch);
    if (width + cw > w - 1) break;
    out += ch;
    width += cw;
    i += ch.length;
  }
  return out + "…\x1b[0m";
}
