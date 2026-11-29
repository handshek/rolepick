// Output: a terminal table, report.md (for you), shortlist.json (for agent 2), trace.jsonl (written live by cli.ts).

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { RunReport } from "./run.ts";
import type { JobResult } from "./types.ts";
import { createColors } from "picocolors";
import { badge, cut, cutReason, jobName, plainQuote, shortReason, wrap } from "./format.ts";
import { cleanUrl } from "./verify.ts";
import { isEmptyRemoteLabel } from "./verdict.ts";

const CHECK_LABEL: Record<string, string> = { remote_abroad: "remote", live: "open" };

/**
 * The end-of-run summary, as cards grouped under APPLY, MAYBE and SKIP. Apply and Maybe cards
 * carry their key quotes and link; a Skip is one line. Colors switch off when not a terminal.
 */
export function terminal(r: RunReport, extra: { balance?: number; reportPath?: string; cacheOnly?: boolean } = {}): string {
  const c = createColors(!!process.stdout.isTTY && !("NO_COLOR" in process.env));
  const width = Math.max(60, (process.stdout.columns || 100) - 1);
  const para = (text: string) => " " + wrap(text, width, 1);
  const n = (b: string) => r.results.filter((x) => x.bucket === b).length;
  const name = (x: JobResult) => jobName(x.job);
  const boards = r.boards ?? [];
  const many = boards.length > 1;
  const heading = (label: string, count: number, color: (s: string) => string) => {
    const head = ` ── ${label} (${count}) `;
    return color(head + "─".repeat(Math.max(3, Math.min(60, width) - head.length)));
  };
  const from = many ? c.dim(`   from ${boards.length - boards.filter((b) => b.error).length} boards, ${r.jobsOnBoard} jobs`) : "";
  const lines = ["", ` ${c.bold("Results")}   ${c.green(`${n("apply")} apply`)} · ${c.yellow(`${n("maybe")} maybe`)} · ${c.dim(`${n("skip")} skip`)}${from}`];

  // What the run couldn't do comes first: a board that failed, moved or was only partly read.
  if (many) {
    const notes = boards
      .flatMap((b) => [
        b.error && `${c.red("✖")} ${b.name}: couldn't read it (${b.error.split("\n")[0]})`,
        b.movedTo && `${c.yellow("!")} ${b.name}: the link opened ${b.movedTo} instead (it may have moved, or be dead)`,
        !b.error && !b.jobs && `${c.yellow("!")} ${b.name}: no jobs found (it may need a sign-in or build its list in the browser)`,
        b.shortfall && `${c.yellow("!")} ${b.name}: not every job was read; ${b.shortfall}`,
      ])
      .filter((x): x is string => !!x);
    if (notes.length) lines.push("", ...notes.map((x) => " " + wrap(x, width, 4, 1)));
  }
  // "0 apply 0 maybe 0 skip" alone reads like a failure; say what the filter saw instead.
  const considered = r.jobsOnBoard - r.seenBefore.length;
  const here = many ? "on these boards" : "here";
  if (r.movedTo) lines.push("", para(`Your link opened ${r.movedTo} instead (it may have moved, or be dead). The jobs below are from there.`));
  const quiet = !r.results.length && !r.error && !r.stopped;
  if (quiet && considered > 0) lines.push("", para(`None of the ${considered} new jobs fit, so none were checked. ${r.skippedNote}`.trimEnd()));
  if (quiet && considered === 0 && r.seenBefore.length)
    lines.push("", para(`All ${r.jobsOnBoard} jobs ${here} were checked in an earlier run, so nothing new was checked. Add --fresh to check them again.`));
  if (!r.error && !r.stopped && r.jobsOnBoard === 0 && !many)
    lines.push("", para("No jobs were found on this page. It may need a sign-in, build its list in the browser, or not be a job list. Paste a page that lists jobs, like a category or a search."));
  if (r.shortfall) lines.push("", ` ${c.yellow("Not every job was read:")} ${wrap(r.shortfall, width, 1, 25)}`);

  const card = (x: JobResult) => {
    // Under the name: which board listed it (in a run of several) and the pay.
    const sub = [many && x.job.boards?.join(", "), x.job.pay].filter(Boolean).join(" · ");
    lines.push("", `   ${c.bold(name(x))}`);
    if (sub) lines.push(`   ${c.dim(cut(sub, width - 4))}`);
    // A replay only has the pages earlier runs saved; a posting it never saw isn't a broken link.
    const unsaved = extra.cacheOnly && x.toCheck?.startsWith("The posting couldn't be opened");
    const toCheck = unsaved ? "No earlier run saved this posting, so the replay couldn't read it. Run without --cache-only to check it." : (x.toCheck ?? shortReason(x.reasons[0] ?? ""));
    if (x.bucket === "maybe") lines.push(`     ${c.yellow("?")} ${wrap(toCheck, width, 7)}`);
    const shown = new Set<string>();
    // A label the verdict ignored ("Hires remotely in") isn't shown as a ✓: it proved nothing.
    for (const cl of x.claims.filter((cl) => cl.check in CHECK_LABEL && cl.status !== "unknown" && !isEmptyRemoteLabel(cl))) {
      const quote = plainQuote(cl.quote ?? "");
      const key = `${cl.check}|${cl.status}|${quote.toLowerCase()}`;
      if (shown.has(key)) continue; // the same sentence found on two pages
      shown.add(key);
      const mark = cl.status === "meets" ? c.green("✓") : c.red("✗");
      lines.push(`     ${mark} ${c.dim(CHECK_LABEL[cl.check]!.padEnd(7))}${cut(`"${quote}"`, width - 15)}`);
    }
    lines.push(`     ${c.dim("→")} ${cleanUrl(x.job.url)}`);
  };

  const applies = r.results.filter((x) => x.bucket === "apply");
  const maybes = r.results.filter((x) => x.bucket === "maybe");
  const skips = r.results.filter((x) => x.bucket === "skip");
  if (applies.length) {
    lines.push("", heading("APPLY", applies.length, (s) => c.bold(c.green(s))));
    applies.forEach(card);
  }
  if (maybes.length) {
    lines.push("", heading("MAYBE", maybes.length, (s) => c.bold(c.yellow(s))));
    maybes.forEach(card);
  }
  if (skips.length) {
    lines.push("", heading("SKIP", skips.length, c.dim), "");
    const w = Math.min(40, Math.max(...skips.map((x) => name(x).length)));
    for (const x of skips) lines.push(`   ${cut(name(x), w).padEnd(w)}  ${c.dim(cutReason(shortReason(x.reasons[0] ?? ""), width - w - 6))}`);
  }

  // Jobs shared with an earlier run were skipped; the ones worth acting on are listed again.
  if (r.seenBefore.length) {
    const keep = r.seenBefore.filter((s) => s.bucket !== "skip").sort((a, b) => Number(b.bucket === "apply") - Number(a.bucket === "apply"));
    const skipped = r.seenBefore.length - keep.length;
    const jobs = (n: number) => `${n} job${n === 1 ? "" : "s"}`;
    if (!keep.length) lines.push("", ` ${c.dim(`${jobs(skipped)} ${here} ${skipped === 1 ? "was" : "were"} checked in an earlier run and skipped (--fresh checks them again).`)}`);
    else {
      lines.push("", heading("CHECKED EARLIER", keep.length, c.dim), ` ${c.dim(wrap("Not checked again this run (--fresh checks them again).", width, 1))}`, "");
      const w = Math.min(50, Math.max(10, ...keep.map((s) => jobName(s).length)));
      const SHOW = 8; // a board screened many times would list them all; report.md has every one
      for (const s of keep.slice(0, SHOW)) lines.push(`   ${badge(c, s.bucket)}${cut(jobName(s), w).padEnd(w)}  ${c.dim(day(s.at))}`, `          ${c.dim(cleanUrl(s.url))}`);
      const more = [keep.length > SHOW && `${keep.length - SHOW} more like these (all in report.md)`, skipped && `${jobs(skipped)} skipped then`].filter(Boolean);
      if (more.length) lines.push(`   ${c.dim(`and ${more.join(", and ")}`)}`);
    }
  }

  lines.push("");
  if (r.stopped) lines.push(` ${c.yellow(`Stopped with Ctrl+C: kept the ${r.results.length} job${r.results.length === 1 ? "" : "s"} that finished.`)}`);
  if (r.error) lines.push(` ${c.red(`✖ ${r.error}`)}`);
  if (r.violations.length) lines.push(` ${c.red("✖ rule checks failed")}`, ...r.violations.map((v) => `   ${c.red("-")} ${v}`));
  const cost = r.usage.dollars !== undefined ? `$${r.usage.dollars.toFixed(3)}` : "?";
  const balance = extra.balance !== undefined ? ` (${extra.balance.toLocaleString()} left)` : "";
  const spend = extra.cacheOnly ? "cache only, 0 credits" : `${r.creditsSpent}/${r.creditCap} credits${balance}`;
  lines.push(` ${r.violations.length || r.error ? "" : `${c.green("✔")} rule checks passed  `}${c.dim(`${spend} · ${cost} · ${(r.ms / 1000).toFixed(0)}s`)}`);
  if (extra.reportPath) lines.push(`   ${c.dim(`full report: ${extra.reportPath}`)}`);
  return lines.join("\n") + "\n";
}

/** "2026-11-27T…" → "Nov 27" */
const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });

const footer = (r: RunReport) =>
  `  ${r.creditsSpent} Context.dev credits (cap ${r.creditCap}) · ${r.usage.calls} model calls, ${r.usage.input.toLocaleString()} in / ${r.usage.output.toLocaleString()} out tokens${r.usage.dollars !== undefined ? ` ≈ $${r.usage.dollars.toFixed(3)}` : ""} · ${(r.ms / 1000).toFixed(0)}s · ${r.model}`;

function jobSection(x: JobResult): string {
  const rows = x.claims.map((c) => `| ${c.check} | ${c.status}${c.modelStatus !== c.status ? ` (model said ${c.modelStatus})` : ""} | ${c.quote ? `"${c.quote.replace(/\|/g, "/").replace(/\n/g, " ")}"` : ""} | ${c.url ? `[source](${c.url})` : ""} | ${c.note.replace(/\|/g, "/")} |`);
  return [
    `### ${x.job.title} @ ${x.job.company || "?"}`,
    `[posting](${x.job.url}) · fit: ${x.fit}${x.job.pay ? ` · board pay: ${x.job.pay}` : ""}${x.job.location ? ` · board location: ${x.job.location}` : ""}${x.job.boards?.length ? ` · listed on: ${x.job.boards.join(", ")}` : ""}`,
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
    .map((x) => ({ bucket: x.bucket, title: x.job.title, company: x.job.company, url: x.job.url, boards: x.job.boards, fit: x.fit, reasons: x.reasons, toCheck: x.toCheck, claims: x.claims.map(({ check, status, quote, url }) => ({ check, status, quote, url })) }));
  writeFileSync(join(dir, "shortlist.json"), JSON.stringify({ board: r.board, at: r.startedAt, jobs: shortlist }, null, 2));
  writeFileSync(join(dir, "run.json"), JSON.stringify({ ...r, results: r.results.map(({ pages, ...x }) => ({ ...x, pagesRead: pages.map((p) => p.url) })) }, null, 2));
}
