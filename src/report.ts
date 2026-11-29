// Output: a terminal table, report.md (for you), shortlist.json (for agent 2), trace.jsonl (written live by cli.ts).

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { RunReport } from "./run.ts";
import type { JobResult } from "./types.ts";
import { createColors } from "picocolors";
import { boxTable, cleanTitle, cut, plainQuote, shortReason, wrap, type Column } from "./format.ts";
import { cleanUrl } from "./verify.ts";
import { isEmptyRemoteLabel } from "./verdict.ts";

const CHECK_LABEL: Record<string, string> = { remote_abroad: "remote", live: "open" };

/**
 * The end-of-run summary: one table, one row per checked job, then the links by number.
 *
 *    #  Result  Company   Role                         Pay          Next step
 *    1  APPLY   Adfolks   Azure AI Engineer            $90-155/h    Apply
 *    2  MAYBE   OpenAI    Applied AI Engineer, HLS     $251K-278K   Ask if they hire in India
 *       skip    Clay      Machine Learning Engineer                 Not remote: "Hybrid"
 *
 * Rows to act on come first and are numbered; skips follow, dim. Every quote and reason is in
 * report.md. Colors switch off when not a terminal.
 */
export function terminal(r: RunReport, extra: { balance?: number; reportPath?: string; cacheOnly?: boolean } = {}): string {
  const c = createColors(!!process.stdout.isTTY && !("NO_COLOR" in process.env));
  const width = Math.max(60, (process.stdout.columns || 100) - 1);
  const para = (text: string) => " " + wrap(text, width, 1);
  const boards = r.boards ?? [];
  const many = boards.length > 1;
  const applies = r.results.filter((x) => x.bucket === "apply");
  const maybes = r.results.filter((x) => x.bucket === "maybe");
  // A board can list one opening twice; it shows once.
  const shownSkip = new Set<string>();
  const skips = r.results.filter((x) => x.bucket === "skip").filter((x) => {
    const k = `${x.job.company}|${x.job.title}`.toLowerCase();
    return !shownSkip.has(k) && !!shownSkip.add(k);
  });
  const plural = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
  const lines: string[] = process.stdout.isTTY ? [] : [""]; // in a terminal the live view's header already left a blank line

  // 1. One line: what's ready.
  const considered = Math.max(0, r.jobsOnBoard - r.seenBefore.length);
  const here = many ? "on these boards" : "here";
  if (r.error) lines.push(` ${c.red(`✖ ${r.error}`)}`);
  else if (r.stopped) lines.push(` ${c.yellow(`Stopped with Ctrl+C. Kept the ${plural(r.results.length, "job")} that finished.`)}`);
  if (r.results.length) {
    lines.push(` ${[c.bold(c.green(`${applies.length} to apply to`)), c.bold(c.yellow(`${maybes.length} to ask about`)), c.dim(`${skips.length} skipped`)].join(c.dim("  ·  "))}`);
  } else if (!r.error && !r.stopped) {
    if (r.jobsOnBoard === 0 && !many) lines.push(para("No jobs were found on this page. It may need a sign-in, build its list in the browser, or not be a job list. Paste a page that lists jobs, like a category or a search."));
    else if (!considered && r.seenBefore.length) lines.push(para(`Nothing new: all ${r.jobsOnBoard} jobs ${here} were checked in an earlier run. Add --fresh to check them again.`));
    else lines.push(para(`Nothing to apply to. None of the ${considered} new jobs fit your roles. ${firstSentence(r.skippedNote)}`.trimEnd()));
  }
  if (r.movedTo) lines.push("", para(`${c.yellow("!")} Your link opened ${r.movedTo} instead (it may have moved, or be dead). The jobs below are from there.`));

  // 2. The table: boxed, one row per job, long text wrapped in its cell.
  const rows = [...applies, ...maybes, ...skips];
  if (rows.length) {
    const company = (x: JobResult) => x.job.company.replace(/\s*\(YC [A-Z]\d+\)/i, "") || "?";
    const role = (x: JobResult) => (x.job.company ? cleanTitle(x.job.title, x.job.company) : x.job.title);
    const pay = (x: JobResult) => (x.job.pay ?? "").replace(/\s*[-–]\s*/g, "–").replace(/ per year| a year|\/year/i, "").replace(/\s*•.*$/, "");
    // The site: "moaijobs" from "moaijobs · Remote AI", "weworkremotely.com" from your own board's link name.
    const board = (x: JobResult) => [...new Set((x.job.boards ?? []).map((b) => b.split(" · ")[0]!.split("/")[0]!))].join(", ");
    const hasPay = rows.some((x) => pay(x));
    type Col = Column & { key: string; get: (x: JobResult, n: string) => string };
    const all: Col[] = [
      { key: "n", title: "#", min: 1, max: 2, give: 9, get: (_x, n) => n },
      { key: "result", title: "Result", min: 6, max: 6, give: 9, get: (x) => (x.bucket === "apply" ? "APPLY" : x.bucket === "maybe" ? "MAYBE" : "skip") },
      // Mins fit the usual content whole ("AccessOwl", "$251K–$278K", "Not remote from India"); Role wraps first.
      { key: "company", title: "Company", min: 9, max: 16, give: 2, lines: 2, get: company },
      { key: "role", title: "Role", min: 18, max: 44, give: 1, lines: 3, get: role },
      { key: "board", title: "Board", min: 11, max: 18, give: 0, lines: 2, get: board },
      { key: "pay", title: "Pay", min: 11, max: 13, give: 0, lines: 2, get: pay },
      // Apply and Maybe rows: a link you click to open the posting. Skip rows: why it was skipped.
      { key: "link", title: "Link", min: 9, max: 22, give: 3, lines: 2, get: (x) => (x.bucket === "skip" ? nextStep(x) : "Apply ↗") },
    ];
    // On a narrow screen Pay goes first, then Board (both are in report.md).
    const core = all.filter((c) => c.key !== "pay" && c.key !== "board");
    const tries = [
      all.filter((c) => (c.key !== "board" || many) && (c.key !== "pay" || hasPay)),
      all.filter((c) => c.key !== "pay" && (c.key !== "board" || many)),
      core,
      // A very narrow screen: everything may wrap more.
      core.map((c) => ({ ...c, min: Math.min(c.min, Math.max(c.title.length, 10)), give: ({ step: 0, company: 1, role: 2 } as Record<string, number>)[c.key] ?? 9, lines: 4 })),
    ];
    let k = 0;
    const nums = rows.map((x) => (x.bucket === "skip" ? "" : String(++k)));
    let table: string[] | undefined;
    for (const cols of tries) {
      table = boxTable(
        cols,
        rows.map((x, i) => {
          const act = x.bucket !== "skip";
          const tag = x.bucket === "apply" ? (s: string) => c.bold(c.green(s)) : x.bucket === "maybe" ? (s: string) => c.bold(c.yellow(s)) : c.dim;
          return {
            cells: cols.map((col) => col.get(x, nums[i]!)),
            paint: cols.map((col) => (col.key === "result" ? tag : !act ? c.dim : col.key === "link" ? (s: string) => link(cleanUrl(x.job.applyUrl ?? x.job.url), c.bold(c.cyan(s))) : col.key === "role" ? c.bold : col.key === "board" || col.key === "pay" ? c.dim : (s: string) => s)),
          };
        }),
        width - 1, // the table is indented by one space
        { border: c.dim, head: c.bold },
      );
      if (table) break;
    }
    lines.push("", ...(table ?? []).map((l) => " " + l));

    // 3. The same links in full, by row number: for a terminal where "Apply ↗" can't be clicked.
    const acted = [...applies, ...maybes];
    if (acted.length) {
      lines.push("");
      acted.forEach((x, i) => lines.push(` ${c.dim(String(i + 1).padStart(3))}  ${c.dim(cleanUrl(x.job.applyUrl ?? x.job.url))}`));
    }
  }

  // 4. The rest, one dim line each.
  const notes: string[] = [];
  // Few checked out of many: say why the rest weren't picked (the shortlist's own words).
  if (r.results.length && considered > r.results.length && r.skippedNote) notes.push(`Not picked (${considered - r.results.length} of ${considered}): ${firstSentence(r.skippedNote).replace(/^[A-Z]/, (ch) => ch.toLowerCase())}`);
  const trouble = boards.filter((b) => b.error || b.movedTo || (!b.jobs && many));
  if (many && trouble.length) notes.push(`${plural(trouble.length, "board")} had trouble: ${trouble.map((b) => `${b.name} (${b.error ? "couldn't read it" : b.movedTo ? "its link moved" : "no jobs found"})`).join(", ")}.`);
  const partial = many ? boards.filter((b) => b.shortfall).map((b) => b.name) : r.shortfall ? ["the board"] : [];
  if (partial.length) notes.push(`Not every job was read on ${partial.join(", ")}: a narrower link reaches more.`);
  const earlier = r.seenBefore.filter((s) => s.bucket !== "skip");
  if (earlier.length) {
    const ea = earlier.filter((s) => s.bucket === "apply").length;
    const parts = [ea && `${ea} to apply to`, earlier.length - ea && `${earlier.length - ea} to ask about`].filter(Boolean);
    notes.push(`From earlier runs: ${parts.join(", ")} (${[...new Set(earlier.map((s) => day(s.at)))].join(", ")}). They're in the report; --fresh checks them again.`);
  }
  if (r.violations.length) notes.push(c.red(`Rule checks failed: ${r.violations.join("; ")}`));
  if (notes.length) lines.push("", ...notes.map((n) => c.dim(` • ${wrap(n, width, 3, 3)}`)));

  // 5. The report and the cost.
  const cost = r.usage.dollars !== undefined ? `$${r.usage.dollars.toFixed(2)}` : "?";
  const balance = extra.balance !== undefined ? ` (${extra.balance.toLocaleString()} left)` : "";
  const spend = extra.cacheOnly ? "cache only, 0 credits" : `${r.creditsSpent}/${r.creditCap} credits${balance}`;
  lines.push("");
  if (extra.reportPath) lines.push(` ${c.dim("Quotes and reasons:")} ${extra.reportPath}`);
  lines.push(c.dim(para(`${r.jobsOnBoard} jobs${many ? ` on ${boards.length} boards` : ""} · ${r.results.length} checked · ${spend} · ${cost} · ${clock(r.ms)}`)));
  return lines.join("\n") + "\n";
}

/**
 * A clickable link where the terminal supports it (OSC 8: iTerm2, Ghostty, WezTerm, Kitty, VS Code
 * and others); elsewhere just the text. Off when the output isn't a terminal.
 */
function link(url: string, text: string): string {
  if (!process.stdout.isTTY || "NO_COLOR" in process.env) return text;
  return `\x1b]8;;${url}\x1b\\${text}\x1b]8;;\x1b\\`;
}

/** What to do about a job, in a few words. */
export function nextStep(x: Pick<JobResult, "bucket" | "toCheck" | "reasons">, cacheOnly = false): string {
  if (x.bucket === "apply") return "Apply";
  if (x.bucket === "skip") {
    // The quote behind it is in report.md; cut to fit here it read as noise.
    const r = x.reasons[0] ?? "";
    if (/^not remote/.test(r)) return "Not remote from India";
    if (/link is dead/.test(r)) return "Dead link";
    if (/^closed/.test(r)) return "Closed";
    return shortReason(r).replace(/ · ".*$/, "");
  }
  const t = `${x.toCheck ?? ""} ${x.reasons.join(" ")}`.toLowerCase();
  if (/couldn't be opened/.test(t)) return cacheOnly ? "Not in cache; run live" : "Open the link, check it";
  if (/doesn't clearly rule you out/.test(t)) return "Read its location, decide";
  const ask = /hire in india|work from india|where you can work|location tag|board's tag|another site/.test(t);
  const open = /still open|sources disagree on open/.test(t);
  if (ask && open) return "Ask about India + if open";
  if (ask) return "Ask if they hire in India";
  if (open) return "Check it's still open";
  return "Read the posting";
}

const firstSentence = (s: string) => s.match(/^.*?[.!?](\s|$)/)?.[0]?.trim() ?? s;
const clock = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms / 1000) % 60)).padStart(2, "0")}`;

/** "2026-11-27T…" → "Nov 27" */
const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });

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
      ? [`**Boards (${r.boards!.length}):**`, "", ...r.boards!.map((b) => `- [${b.name}](${b.url}): ${b.error ? `couldn't read it (${b.error.split("\n")[0]})` : `${b.jobs} jobs. ${b.strategy.join(" → ")}`}${b.shortfall ? ` Not every job was read: ${b.shortfall}` : ""}${b.movedTo ? ` The link opened ${b.movedTo} instead.` : ""}`)]
      : [`**How the board was read:** ${r.strategy.join(" → ")}${r.unreadPages ? ` (${r.unreadPages} more pages not read)` : ""}`]),
    ...(r.movedTo ? ["", `**Your link opened ${r.movedTo} instead** (it may have moved, or be dead). The jobs below are from there.`] : []),
    ...(r.shortfall ? ["", `**Not every job was read:** ${r.shortfall}`] : []),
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
  writeFileSync(join(dir, "run.json"), JSON.stringify({ ...r, results: r.results.map(({ pages, ...x }) => ({ ...x, pagesRead: pages.map((p) => p.url) })) }, null, 2));
}
