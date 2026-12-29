// Output: a terminal table, report.md (for you), shortlist.json, trace.jsonl (written live by cli.ts).

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import type { RunReport } from "./run.ts";
import type { JobResult } from "./types.ts";
import { createColors } from "picocolors";
import { boxTable, noControls, wrap, type Column } from "./format.ts";
import { clock, summarize, type SummaryRow } from "./summary.ts";
import { cleanUrl } from "./verify.ts";
import { whereOf } from "./summary.ts";
import { phrases } from "./search.ts";
import { levelsLabel } from "./levels.ts";

/**
 * The end-of-run summary: one table, one row per checked job, then the links by number.
 *
 *    #  Result  Company   Role                         Pay          Link
 *    1  APPLY   Adfolks   Azure AI Engineer            $90-155/h    Apply ↗
 *    2  MAYBE   OpenAI    Applied AI Engineer, HLS     $251K-278K   Ask if they hire in India ↗
 *       skip    Clay      Machine Learning Engineer                 Not remote from India
 *
 * Rows to act on come first and are numbered; skips follow, dim. Every quote and reason is in
 * report.md. Colors switch off when not a terminal.
 */
export function terminal(r: RunReport, extra: { balance?: number; reportPath?: string; cacheOnly?: boolean } = {}): string {
  r = noControls(r); // its text is from the web
  const c = createColors(!!process.stdout.isTTY && !("NO_COLOR" in process.env));
  const width = Math.max(60, (process.stdout.columns || 100) - 1);
  const para = (text: string) => " " + wrap(text, width, 1);
  const s = summarize(r, extra.cacheOnly);
  const lines: string[] = process.stdout.isTTY ? [] : [""]; // in a terminal the live view's header already left a blank line

  // 1. One line: what's ready.
  if (s.lead?.tone === "error") lines.push(` ${c.red(`✖ ${s.lead.text}`)}`, ...(r.paused ? [" To check the rest later: rolepick resume"] : []));
  else if (r.stopped) lines.push(` ${c.yellow(s.lead!.text.replace("Stopped early.", "Stopped with Ctrl+C."))}`);
  if (s.rows.length) {
    lines.push(` ${[c.bold(c.green(`${s.apply} to apply to`)), c.bold(c.yellow(`${s.maybe} to ask about`)), c.dim(`${s.skip} skipped`)].join(c.dim("  ·  "))}`);
  } else if (s.lead?.tone === "plain") lines.push(para(s.lead.text));
  if (s.movedTo) lines.push("", para(`${c.yellow("!")} Your link opened ${s.movedTo} instead (it may have moved, or be dead). The jobs below are from there.`));

  // 2. The table: boxed, one row per job, long text wrapped in its cell.
  const rows = s.rows;
  if (rows.length) {
    const hasPay = rows.some((x) => x.pay);
    type Col = Column & { key: string; get: (x: SummaryRow) => string };
    const all: Col[] = [
      { key: "n", title: "#", min: 1, max: 2, give: 9, get: (x) => x.n },
      { key: "result", title: "Result", min: 6, max: 6, give: 9, get: (x) => (x.bucket === "apply" ? "APPLY" : x.bucket === "maybe" ? "MAYBE" : "skip") },
      // Mins fit the usual content whole ("AccessOwl", "$251K–$278K", "Not remote from India"); Role wraps first.
      { key: "company", title: "Company", min: 9, max: 16, give: 2, lines: 2, get: (x) => x.company },
      { key: "role", title: "Role", min: 18, max: 44, give: 1, lines: 3, get: (x) => x.role },
      { key: "board", title: "Board", min: 11, max: 18, give: 0, lines: 2, get: (x) => x.board },
      { key: "pay", title: "Pay", min: 12, max: 14, give: 0, lines: 2, get: (x) => x.pay },
      // Apply and Maybe rows: a link you click to open the posting. Skip rows: why it was skipped.
      // Maybe rows say what to find out first ("Ask if they hire in India ↗"), as the page does under the job.
      { key: "link", title: "Link", min: 9, max: 28, give: 3, lines: 3, get: (x) => (x.bucket === "skip" ? x.step : x.bucket === "maybe" ? `${x.step} ↗` : "Apply ↗") },
    ];
    // On a narrow screen Pay goes first, then Board (both are in report.md).
    const core = all.filter((c) => c.key !== "pay" && c.key !== "board");
    const tries = [
      all.filter((c) => (c.key !== "board" || s.many) && (c.key !== "pay" || hasPay)),
      all.filter((c) => c.key !== "pay" && (c.key !== "board" || s.many)),
      core,
      // A very narrow screen: everything may wrap more.
      core.map((c) => ({ ...c, min: Math.min(c.min, Math.max(c.title.length, 10)), give: ({ step: 0, company: 1, role: 2 } as Record<string, number>)[c.key] ?? 9, lines: 4 })),
    ];
    let table: string[] | undefined;
    for (const cols of tries) {
      table = boxTable(
        cols,
        rows.map((x) => {
          const act = x.bucket !== "skip";
          const tag = x.bucket === "apply" ? (s: string) => c.bold(c.green(s)) : x.bucket === "maybe" ? (s: string) => c.bold(c.yellow(s)) : c.dim;
          return {
            cells: cols.map((col) => col.get(x)),
            paint: cols.map((col) => (col.key === "result" ? tag : !act ? c.dim : col.key === "link" ? (s: string) => link(x.url, c.bold(c.cyan(s))) : col.key === "role" ? c.bold : col.key === "board" || col.key === "pay" ? c.dim : (s: string) => s)),
          };
        }),
        width - 1, // the table is indented by one space
        { border: c.dim, head: c.bold },
      );
      if (table) break;
    }
    lines.push("", ...(table ?? []).map((l) => " " + l));

    // 3. The same links in full, by row number: for a terminal where "Apply ↗" can't be clicked.
    const acted = rows.filter((x) => x.bucket !== "skip");
    if (acted.length) {
      lines.push("");
      for (const x of acted) lines.push(` ${c.dim(x.n.padStart(3))}  ${c.dim(x.url)}`);
    }
  }

  // 4. The rest, one dim line each.
  if (s.notes.length) lines.push("", ...s.notes.map((n) => c.dim(` • ${wrap(n.bad ? c.red(n.text) : n.text, width, 3, 3)}`)));

  if (s.reserve?.length) lines.push(c.dim(para(`${s.reserve.length} board${s.reserve.length === 1 ? "" : "s"} held in reserve`)));

  // 5. The report and the cost.
  const cost = s.dollars !== undefined ? `$${s.dollars.toFixed(2)}` : "?";
  const balance = extra.balance !== undefined ? ` (${extra.balance.toLocaleString()} left)` : "";
  const spend = extra.cacheOnly ? "cache only, 0 credits" : `${s.credits}/${s.creditCap} credits${balance}`;
  lines.push("");
  // Nothing was checked, so there's nothing to quote: the line would only send you to an empty report.
  if (extra.reportPath && r.results.length) lines.push(` ${c.dim("Quotes and reasons:")} ${tilde(extra.reportPath)}`);
  lines.push(c.dim(para(`${s.jobs} jobs${s.many ? ` on ${s.boards} boards` : ""} · ${s.checked} checked · ${spend} · ${cost} · ${clock(s.ms)}`)));
  return lines.join("\n") + "\n";
}

/** "/Users/me/dev/job-screener/runs/…" → "~/dev/job-screener/runs/…": shorter, so it wraps less. */
function tilde(path: string): string {
  const home = homedir();
  return path.startsWith(home + "/") ? "~" + path.slice(home.length) : path;
}

/**
 * A clickable link where the terminal supports it (OSC 8: iTerm2, Ghostty, WezTerm, Kitty, VS Code
 * and others); elsewhere just the text. Off when the output isn't a terminal.
 */
function link(url: string, text: string): string {
  if (!process.stdout.isTTY || "NO_COLOR" in process.env) return text;
  return `\x1b]8;;${url}\x1b\\${text}\x1b]8;;\x1b\\`;
}

// Kept here too: tests and older callers import it from the report.
export { nextStep } from "./summary.ts";

const footer = (r: RunReport) =>
  `  ${r.creditsSpent} Context.dev credits (cap ${r.creditCap}) · ${r.usage.calls} model calls, ${r.usage.input.toLocaleString()} in / ${r.usage.output.toLocaleString()} out tokens${r.usage.dollars !== undefined ? ` ≈ $${r.usage.dollars.toFixed(3)}` : ""} · ${(r.ms / 1000).toFixed(0)}s · ${r.model}`;

function jobSection(x: JobResult): string {
  const rows = x.claims.map((c) => `| ${c.check} | ${c.status}${c.modelStatus !== c.status ? ` (model said ${c.modelStatus})` : ""} | ${c.quote ? `"${c.quote.replace(/\|/g, "/").replace(/\n/g, " ")}"` : ""} | ${c.url ? `[source](${c.url})` : ""} | ${c.note.replace(/\|/g, "/")} |`);
  return [
    `### ${x.job.title} @ ${x.job.company || "?"}`,
    `${x.job.applyUrl ? `[apply](${x.job.applyUrl}) · ` : ""}[posting](${x.job.url}) · fit: ${x.fit}${x.job.pay ? ` · board pay: ${x.job.pay}` : ""}${x.job.location ? ` · board location: ${x.job.location}` : ""}${x.job.boards?.length ? ` · listed on: ${x.job.boards.join(", ")}` : ""}`,
    "",
    `**Why ${x.bucket}:** ${x.reasons.join("; ")}`,
    ...(x.toCheck ? ["", `**To check:** ${x.toCheck}`] : []),
    "",
    x.summary,
    "",
    "| check | result | quote | source | note |",
    "|---|---|---|---|---|",
    ...rows,
    "",
    `<sub>${x.stats.toolCalls} paid calls, ${x.stats.credits} credits, ${x.stats.modelCalls} model calls, ${(x.stats.ms / 1000).toFixed(0)}s${x.stats.challenged ? ", pushed back once" : ""}${x.stats.finished ? "" : ", did not finish"}</sub>`,
  ].join("\n");
}

export function markdown(r: RunReport): string {
  r = noControls(r); // its text is from the web, and the file may be read in a terminal
  const sec = (b: JobResult["bucket"], title: string) => {
    const xs = r.results.filter((x) => x.bucket === b);
    return xs.length ? [`## ${title} (${xs.length})`, ...xs.map(jobSection)].join("\n\n") : "";
  };
  return [
    `# Job screen: ${r.board}`,
    `${r.startedAt} · ${footer(r).trim()}`,
    "",
    "**Read the quotes before you apply.** A quote is checked to exist on the page; for Apply jobs a second check asked whether it supports the claim. Neither replaces reading it.",
    "",
    ...(r.stopped ? [`**Stopped early (Ctrl+C).** Only the ${r.results.length} job${r.results.length === 1 ? "" : "s"} that finished ${r.results.length === 1 ? "is" : "are"} below.`, ""] : []),
    ...((r.boards?.length ?? 0) > 1
      ? [`**Boards (${r.boards!.length}):**`, "", ...r.boards!.map((b) => `- [${b.name}](${b.url}): ${b.reserved ? "held in reserve" : b.error ? `couldn't read it (${b.error.split("\n")[0]})` : `${b.jobs} jobs. ${b.strategy.join(" → ")}`}${b.shortfall ? ` Not every job was read: ${b.shortfall}` : ""}${b.movedTo ? ` The link opened ${b.movedTo} instead.` : ""}`)]
      : [`**How the board was read:** ${r.strategy.join(" → ")}${r.unreadPages ? ` (${r.unreadPages} more pages not read)` : ""}`]),
    ...(r.movedTo ? ["", `**Your link opened ${r.movedTo} instead** (it may have moved, or be dead). The jobs below are from there.`] : []),
    ...(r.shortfall ? ["", `**Not every job was read:** ${r.shortfall}`] : []),
    "",
    ...(r.roles?.length ? [`**Roles looked for:** ${r.roles.join("; ")}`, ""] : []),
    `**Where:** ${phrases(whereOf(r)).fit}${r.levels ? ` · **Level:** ${levelsLabel(r.levels)}` : ""}`,
    "",
    `**Filter:** ${r.jobsOnBoard} jobs on the board, ${r.seenBefore.length} skipped as seen before, ${r.results.length} picked. ${r.skippedNote}`,
    "",
    sec("apply", "Apply"),
    sec("maybe", "Maybe"),
    sec("skip", "Skip"),
    r.seenBefore.length ? `## Seen before\n\n${r.seenBefore.map((s) => `- ${s.bucket}: [${s.title} @ ${s.company}](${s.url}) (${s.at.slice(0, 10)})`).join("\n")}` : "",
    r.violations.length ? `## Rule check failed\n\n${r.violations.map((v) => `- ${v}`).join("\n")}` : "",
    r.error ? `## Error\n\n${r.error}` : "",
  ]
    .filter((s) => s !== "")
    .join("\n\n");
}

/** runs/<time>, or runs/<time>-2, -3… when another run started in the same millisecond. */
export function makeRunDir(root = "runs", now = new Date()): string {
  mkdirSync(root, { recursive: true });
  const base = join(root, now.toISOString().replace(/[:.]/g, "-"));
  for (let i = 1; ; i++) {
    const dir = i === 1 ? base : `${base}-${i}`;
    try {
      mkdirSync(dir); // not recursive: fails if it exists, so two runs can't both claim it
      return dir;
    } catch (e) {
      if ((e as { code?: string }).code !== "EEXIST") throw e;
    }
  }
}

export function writeOutputs(dir: string, r: RunReport) {
  writeFileSync(join(dir, "report.md"), markdown(r));
  const shortlist = r.results
    .filter((x) => x.bucket !== "skip")
    .map((x) => ({ bucket: x.bucket, title: x.job.title, company: x.job.company, url: x.job.url, applyUrl: x.job.applyUrl, boards: x.job.boards, fit: x.fit, reasons: x.reasons, toCheck: x.toCheck, claims: x.claims.map(({ check, status, quote, url }) => ({ check, status, quote, url })) }));
  writeFileSync(join(dir, "shortlist.json"), JSON.stringify({ board: r.board, at: r.startedAt, jobs: shortlist }, null, 2));
  // run.json closes a run (run-record.ts); a paused one stays open for Resume.
  if (!r.paused) writeFileSync(join(dir, "run.json"), JSON.stringify({ ...r, results: r.results.map(({ pages, ...x }) => ({ ...x, pagesRead: pages.map((p) => p.url) })) }, null, 2));
}
