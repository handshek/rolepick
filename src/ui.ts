// The live terminal view. It only listens: the pipeline emits events (the same ones written to
// trace.jsonl) and this turns them into stages, per-job spinners and warnings.
//
// In a real terminal it redraws a block at the bottom ("live region") and prints warnings above it.
// When piped or run by another program (not a TTY) it prints one plain line per event instead.

import { createColors } from "picocolors";
import type { Budget } from "./web.ts";
import type { Usage } from "./llm.ts";

type Ev = { kind: string; job?: string; [k: string]: unknown };
type Status = "pending" | "running" | "done" | "failed";
type Stage = { label: string; status: Status; detail: string; t0?: number; t1?: number };
type JobView = {
  title: string;
  company: string;
  status: "waiting" | "running" | "done" | "failed";
  activity: string;
  reads: number;
  turns: number;
  bucket?: "apply" | "maybe" | "skip";
  reason?: string;
  credits?: number;
  t0?: number;
  t1?: number;
};

const SPIN = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

export class LiveView {
  private c;
  private tty: boolean;
  private out = process.stderr;
  private t0 = Date.now();
  private frame = 0;
  private drawn = 0;
  private timer?: ReturnType<typeof setInterval>;
  private logs: string[] = [];
  private stages: Record<"board" | "filter" | "checks", Stage> = {
    board: { label: "Read the board", status: "pending", detail: "" },
    filter: { label: "Shortlist", status: "pending", detail: "" },
    checks: { label: "Deep checks", status: "pending", detail: "" },
  };
  private jobs = new Map<string, JobView>();
  private boardCredits = 0;

  constructor(
    private o: { board: string; model: string; maxJobs: number; budget: Budget; usage: Usage },
  ) {
    this.tty = !!this.out.isTTY && process.env.TERM !== "dumb";
    this.c = createColors(this.tty && !("NO_COLOR" in process.env));
  }

  start() {
    const { c } = this;
    const host = safeHost(this.o.board);
    this.print(
      `\n ${c.bold(c.cyan("job-screener"))} ${c.dim("·")} ${host} ${c.dim("·")} ${this.o.model} ${c.dim("·")} up to ${this.o.maxJobs} jobs ${c.dim("·")} ${this.o.budget.max} credits max\n`,
    );
    if (!this.tty) return;
    this.out.write("\x1b[?25l"); // hide the cursor while redrawing
    const restore = () => this.out.write("\x1b[?25h");
    process.once("exit", restore);
    process.once("SIGINT", () => {
      this.stop();
      this.out.write(this.c.yellow("\n Stopped. Nothing after this point was saved.\n"));
      process.exit(130);
    });
    this.timer = setInterval(() => this.draw(), 80);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    if (this.tty) {
      this.draw(true);
      this.out.write("\x1b[?25h");
    }
  }

  /** Every pipeline event comes through here. */
  on(e: Ev) {
    const { c } = this;
    const now = Date.now();
    const job = e.job ? this.jobs.get(e.job) : undefined;
    const b = this.stages.board;

    switch (e.kind) {
      case "stage":
        if (e.stage === "board") Object.assign(b, { status: "running", t0: now, detail: "starting" });
        if (e.stage === "filter") {
          Object.assign(this.stages.filter, { status: "running", t0: now, detail: `${this.o.model} reads ${e.considered} titles` });
          if (Number(e.seen) > 0) this.info(`${e.seen} jobs skipped: already checked in the last 14 days (use --fresh to recheck)`);
        }
        break;

      case "web_start": {
        const what = e.call === "map" ? `listing every job page from the site's public sitemap` : e.call === "search" ? `searching "${e.key}"` : `fetching ${short(String(e.key))}`;
        if (b.status === "running") b.detail = what;
        this.line(`  ${c.dim("→")} ${e.call} ${short(String(e.key), 90)}`);
        break;
      }
      case "web":
        if (b.status === "running" && !e.cached) this.boardCredits += Number(e.credits ?? 0);
        if (e.cached) this.line(`  ${c.dim(`↺ cached, 0 credits: ${e.call} ${short(String(e.key), 80)}`)}`);
        else if (e.ok === false) this.warn(`${e.call} failed (${e.credits} credit): ${short(String(e.key), 60)}: ${String(e.error).slice(0, 120)}`);
        else this.line(`  ${c.dim(`✓ ${e.call} ${short(String(e.key), 80)} · ${e.credits} credit${e.credits === 1 ? "" : "s"} · ${e.ms}ms`)}`);
        break;
      case "extract_start":
        if (b.status === "running") b.detail = `${this.o.model} is pulling the job list out of ${short(String(e.url), 40)}${Number(e.chunks) > 1 ? ` (${e.chunks} chunks)` : ""}`;
        break;
      case "board_extract":
        if (Number(e.droppedLinksNotOnPage) > 0) this.info(`dropped ${e.droppedLinksNotOnPage} job link(s) the model listed but that aren't on ${short(String(e.url), 40)}`);
        this.line(`  ${c.dim(`found ${e.jobs} jobs on ${short(String(e.url), 60)}`)}`);
        break;
      case "board": {
        const strat = (e.strategy as string[]) ?? [];
        Object.assign(b, { status: "done", t1: now, detail: `${e.jobs} jobs · ${strat.map(plainStep).join(", ")}` });
        for (const s of strat) if (/failed|had no jobs/.test(s)) this.warn(s);
        this.line(` ${c.green("✔")} board: ${b.detail}`);
        break;
      }

      case "filter": {
        const picked = (e.picked as { url: string; title: string; company: string; fit: string }[]) ?? [];
        Object.assign(this.stages.filter, { status: "done", t1: now, detail: `${picked.length} of ${e.considered} picked for a deep check` });
        for (const p of picked) this.jobs.set(p.url, { title: p.title, company: p.company, status: "waiting", activity: "waiting", reads: 0, turns: 0 });
        Object.assign(this.stages.checks, picked.length ? { status: "running", t0: now } : { status: "done", detail: "nothing to check" });
        this.line(` ${c.green("✔")} shortlist: ${this.stages.filter.detail}`);
        break;
      }

      case "job_start":
        if (job) Object.assign(job, { status: "running", activity: "starting", t0: now });
        this.updateChecks(now);
        break;
      case "thinking":
        if (job) Object.assign(job, { activity: Number(e.step) === 0 ? "planning" : "deciding what to do next", turns: Number(e.step) + 1 });
        break;
      case "tool_start":
        if (job) {
          job.reads++;
          job.activity = e.tool === "search" ? `searching "${e.query}"` : `reading ${short(String(e.url), 60)}`;
        }
        break;
      case "tool":
        if (job && e.tool === "read_page" && e.free) job.activity = `paging further down the page (free, from memory)`;
        break;
      case "challenge":
        if (job) {
          const open = (e.open as string[]).map((x) => (x === "remote_abroad" ? "remote" : x)).join(" and ");
          job.activity = `pushed back: still unsure about ${open}`;
          this.info(`${name(job)}: tried to finish while ${open} was still unproven, so the app pushed back once`);
        }
        break;
      case "tool_error":
        if (job) this.warn(`${name(job)}: ${e.tool} failed: ${String(e.error).slice(0, 140)}`);
        break;
      case "verified":
        if (job) job.activity = "checking quotes against the pages read";
        break;
      case "quote_check_start":
        if (job) job.activity = "second check: do the Apply quotes really say that?";
        break;
      case "quote_check":
        if (job && !e.ok) this.warn(`${name(job)}: second check failed, Apply → Maybe: ${(e.problems as string[]).join("; ").slice(0, 160)}`);
        break;
      case "job_done":
        if (job) {
          const st = e.stats as { credits: number; finished: boolean };
          Object.assign(job, { status: "done", t1: now, bucket: e.bucket, reason: ((e.reasons as string[]) ?? [])[0] ?? "", credits: st?.credits });
          if (st && !st.finished) this.warn(`${name(job)}: ran out of turns before finishing; unknown checks count against it`);
          this.line(` ${badge(c, job.bucket!)} ${name(job)}: ${job.reason}`);
        }
        this.updateChecks(now);
        break;
      case "job_error":
        if (job) Object.assign(job, { status: "failed", t1: now, activity: String(e.error).slice(0, 100) });
        this.error(`${job ? name(job) : e.job}: ${e.error}`);
        this.updateChecks(now);
        break;
      case "run_error":
        for (const s of Object.values(this.stages)) if (s.status === "running") Object.assign(s, { status: "failed", t1: now });
        this.error(String(e.error));
        break;
    }
  }

  private updateChecks(now: number) {
    const all = [...this.jobs.values()];
    const done = all.filter((j) => j.status === "done" || j.status === "failed").length;
    const s = this.stages.checks;
    const running = all.filter((j) => j.status === "running").length;
    s.detail = `${done} of ${all.length} done${running && done < all.length ? `, ${running} running at once` : ""}`;
    if (done === all.length) Object.assign(s, { status: all.some((j) => j.status === "failed") ? "failed" : "done", t1: now });
  }

  // ---- output ----

  private info(msg: string) {
    this.log(` ${this.c.blue("ℹ")} ${msg}`);
  }
  private warn(msg: string) {
    this.log(` ${this.c.yellow("!")} ${this.c.yellow(msg)}`);
  }
  private error(msg: string) {
    this.log(` ${this.c.red("✖")} ${this.c.red(msg)}`);
  }
  /** Detail lines only in plain mode; the live region already shows them in a terminal. */
  private line(msg: string) {
    if (!this.tty) this.out.write(`${stamp(this.t0)} ${msg}\n`);
  }
  private log(msg: string) {
    if (this.tty) this.logs.push(msg);
    else this.out.write(`${stamp(this.t0)} ${msg}\n`);
  }
  private print(msg: string) {
    this.out.write(msg);
  }

  private draw(final = false) {
    this.frame++;
    const width = Math.max(40, (this.out.columns ?? 100) - 1);
    const lines = this.render(final).map((l) => fit(l, width));
    let s = this.drawn ? `\x1b[${this.drawn}A\r` : "";
    s += "\x1b[J";
    for (const l of this.logs) s += fit(l, width) + "\n";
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
    const took = (s: { t0?: number; t1?: number }) => (s.t0 ? c.dim(secs((s.t1 ?? now) - s.t0)) : "");

    const out: string[] = [];
    for (const [key, s] of Object.entries(this.stages)) {
      const credits = key === "board" && this.boardCredits ? c.dim(` · ${this.boardCredits} cr`) : "";
      const detail = s.status === "running" ? c.white(s.detail) : c.dim(s.detail);
      out.push(` ${icon(s.status)} ${pad(s.status === "pending" ? c.dim(s.label) : c.bold(s.label), 16)} ${detail}${credits} ${took(s)}`);
      if (key !== "checks") continue;

      const rows = this.out.rows ?? 40;
      const jobs = [...this.jobs.values()];
      const room = Math.max(3, rows - 12);
      const shown = jobs.length > room ? jobs.filter((j) => j.status !== "waiting").concat(jobs.filter((j) => j.status === "waiting").slice(0, 1)) : jobs;
      for (const j of shown) {
        const label = pad(c.white(cut(name(j), 44)), 45);
        if (j.status === "waiting") out.push(`     ${c.dim("·")} ${c.dim(cut(name(j), 44).padEnd(45))} ${c.dim("waiting")}`);
        else if (j.status === "running") out.push(`     ${spin} ${label} ${c.cyan(j.activity)} ${c.dim(`· turn ${j.turns} · ${j.reads} fetch${j.reads === 1 ? "" : "es"}`)} ${took(j)}`);
        else if (j.status === "failed") out.push(`     ${c.red("✖")} ${label} ${c.red(j.activity)}`);
        else out.push(`     ${badge(c, j.bucket!)} ${label} ${pad(c.dim(`${j.credits ?? 0} cr ${secs((j.t1 ?? now) - (j.t0 ?? now))}`), 11)} ${c.dim(j.reason ?? "")}`);
      }
      const hidden = jobs.length - shown.length;
      if (hidden > 0) out.push(`     ${c.dim(`… ${hidden} more waiting`)}`);
    }

    const b = this.o.budget;
    const cost = this.o.usage.dollars;
    out.push("");
    out.push(
      ` ${c.dim("credits")} ${bar(c, b.spent, b.max)} ${b.spent}/${b.max} ${c.dim("·")} ${c.dim("model")} ${cost !== undefined ? `$${cost.toFixed(3)}` : "?"} ${c.dim(`(${this.o.usage.calls} calls)`)} ${c.dim("·")} ${clock(now - this.t0)}${final ? "" : c.dim("   ctrl-c to stop")}`,
    );
    return out;
  }
}

// ---- small helpers ----

type C = ReturnType<typeof createColors>;

export const badge = (c: C, b: "apply" | "maybe" | "skip") =>
  b === "apply" ? c.bold(c.bgGreen(c.black(" APPLY "))) : b === "maybe" ? c.bold(c.bgYellow(c.black(" MAYBE "))) : c.dim(c.inverse(" SKIP  "));

function bar(c: C, n: number, max: number, w = 12) {
  const f = Math.min(w, Math.round((n / Math.max(1, max)) * w));
  const col = n / max > 0.85 ? c.red : n / max > 0.6 ? c.yellow : c.green;
  return col("▰".repeat(f)) + c.dim("▱".repeat(w - f));
}

const name = (j: { title: string; company: string }) => (j.company ? `${j.company} · ${j.title}` : j.title);
const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const secs = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
const clock = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms / 1000) % 60)).padStart(2, "0")}`;
const stamp = (t0: number) => `[${secs(Date.now() - t0).padStart(6)}]`;

function safeHost(u: string) {
  try {
    const x = new URL(u);
    return x.hostname.replace(/^www\./, "") + (x.pathname.length > 1 ? x.pathname : "");
  } catch {
    return u;
  }
}
/** "https://www.example.com/a/b?trk=x" → "example.com/a/b" */
export function short(u: string, n = 70) {
  return cut(/^https?:\/\//.test(u) ? safeHost(u) : u, n);
}

/** Board strategy lines, shortened for one line of the live view. */
function plainStep(s: string) {
  return s
    .replace(/^read (\S+): (\d+) jobs$/, (_, u, n) => `${n} from ${short(u, 40)}`)
    .replace(/^mapped the site: \+(\d+) job links.*/, "+$1 from the sitemap")
    .replace(/^used the board's filter (\S+): (\d+) jobs$/, (_, u, n) => `${n} from its filter ${short(u, 40)}`);
}

/** Pad by visible width (ignores color codes). */
function pad(s: string, w: number) {
  return s + " ".repeat(Math.max(0, w - Bun.stringWidth(s)));
}

/** Cut a colored line to the terminal width so a wrapped line can't break the redraw. */
export function fit(s: string, w: number) {
  if (Bun.stringWidth(s) <= w) return s;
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
    const cw = Bun.stringWidth(ch);
    if (width + cw > w - 1) break;
    out += ch;
    width += cw;
    i += ch.length;
  }
  return out + "…\x1b[0m";
}
