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
 * The end-of-run summary: Apply and Maybe get their key quotes and link, Skip gets one line.
 * Colors switch off on their own when the output isn't a terminal.
 */
export function terminal(r: RunReport, extra: { balance?: number; reportPath?: string; cacheOnly?: boolean } = {}): string {
  const c = createColors(!!process.stdout.isTTY && !("NO_COLOR" in process.env));
  const width = Math.max(60, (process.stdout.columns || 100) - 1);
  const para = (text: string) => " " + wrap(text, width, 1);
  const n = (b: string) => r.results.filter((x) => x.bucket === b).length;
  const name = (x: JobResult) => jobName(x.job);
  const lines = ["", ` ${c.bold("Results")}   ${c.green(`${n("apply")} apply`)}  ${c.yellow(`${n("maybe")} maybe`)}  ${c.dim(`${n("skip")} skip`)}`];
  // "0 apply 0 maybe 0 skip" alone reads like a failure; say what the filter saw instead.
  const considered = r.jobsOnBoard - r.seenBefore.length;
  if (r.movedTo) lines.push("", para(`Your link opened ${r.movedTo} instead (it may have moved, or be dead). The jobs below are from there.`));
  const quiet = !r.results.length && !r.error && !r.stopped;
  if (quiet && considered > 0) lines.push("", para(`None of the ${considered} new jobs fit, so none were checked. ${r.skippedNote}`.trimEnd()));
  if (quiet && considered === 0 && r.seenBefore.length)
    lines.push("", para(`All ${r.jobsOnBoard} jobs here were checked in an earlier run, so nothing new was checked. Add --fresh to check them again.`));
  if (!r.error && !r.stopped && r.jobsOnBoard === 0)
    lines.push("", para("No jobs were found on this page. It may need a sign-in, build its list in the browser, or not be a job list. Paste a page that lists jobs, like a category or a search."));
  if (r.shortfall) lines.push("", ` ${c.yellow("Not every job was read:")} ${wrap(r.shortfall, width, 1, 25)}`);

  for (const x of r.results.filter((x) => x.bucket !== "skip")) {
    lines.push("", ` ${badge(c, x.bucket)}${c.bold(name(x))}${x.job.pay ? c.dim(`   ${x.job.pay}`) : ""}`);
    // A replay only has the pages earlier runs saved; a posting it never saw isn't a broken link.
    const unsaved = extra.cacheOnly && x.toCheck?.startsWith("The posting couldn't be opened");
    const toCheck = unsaved ? "No earlier run saved this posting, so the replay couldn't read it. Run without --cache-only to check it." : (x.toCheck ?? shortReason(x.reasons[0] ?? ""));
    if (x.bucket === "maybe") lines.push(`        ${c.yellow("to check:")} ${wrap(toCheck, width, 18)}`);
    const shown = new Set<string>();
    // A label the verdict ignored ("Hires remotely in") isn't shown as a ✓: it proved nothing.
    for (const cl of x.claims.filter((cl) => cl.check in CHECK_LABEL && cl.status !== "unknown" && !isEmptyRemoteLabel(cl))) {
      const quote = plainQuote(cl.quote ?? "");
      const key = `${cl.check}|${cl.status}|${quote.toLowerCase()}`;
      if (shown.has(key)) continue; // the same sentence found on two pages
      shown.add(key);
      const mark = cl.status === "meets" ? c.green("✓") : c.red("✗");
      lines.push(`        ${mark} ${c.dim(CHECK_LABEL[cl.check]!.padEnd(7))}${cut(`"${quote}"`, width - 17)}`);
    }
    lines.push(`        ${c.dim(cleanUrl(x.job.url))}`);
  }

  const skips = r.results.filter((x) => x.bucket === "skip");
  if (skips.length) {
    lines.push("");
    const w = Math.min(40, Math.max(...skips.map((x) => name(x).length)));
    for (const x of skips) lines.push(` ${badge(c, "skip")}${cut(name(x), w).padEnd(w)}  ${c.dim(cutReason(shortReason(x.reasons[0] ?? ""), width - w - 10))}`);
  }

  // Jobs this board shares with an earlier run were skipped; the ones worth acting on are listed again.
  if (r.seenBefore.length) {
    const keep = r.seenBefore.filter((s) => s.bucket !== "skip").sort((a, b) => Number(b.bucket === "apply") - Number(a.bucket === "apply"));
    const skipped = r.seenBefore.length - keep.length;
    const jobs = (n: number) => `${n} job${n === 1 ? "" : "s"}`;
    if (!keep.length) lines.push("", ` ${c.dim(`${jobs(skipped)} here ${skipped === 1 ? "was" : "were"} checked in an earlier run and skipped (--fresh checks them again).`)}`);
    else {
      lines.push("", ` ${c.dim(wrap("Checked in an earlier run, so not checked again (--fresh checks them again):", width, 1))}`);
      const w = Math.min(50, Math.max(10, ...keep.map((s) => jobName(s).length)));
      const SHOW = 8; // a board screened many times would list them all; report.md has every one
      for (const s of keep.slice(0, SHOW)) lines.push(` ${badge(c, s.bucket)}${cut(jobName(s), w).padEnd(w)}  ${c.dim(day(s.at))}`, `        ${c.dim(cleanUrl(s.url))}`);
      const more = [keep.length > SHOW && `${keep.length - SHOW} more like these (all in report.md)`, skipped && `${jobs(skipped)} skipped then`].filter(Boolean);
      if (more.length) lines.push(` ${c.dim(`and ${more.join(", and ")}`)}`);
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
    `[posting](${x.job.url}) · fit: ${x.fit}${x.job.pay ? ` · board pay: ${x.job.pay}` : ""}${x.job.location ? ` · board location: ${x.job.location}` : ""}`,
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
    `**How the board was read:** ${r.strategy.join(" → ")}${r.unreadPages ? ` (${r.unreadPages} more pages not read)` : ""}`,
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
    .map((x) => ({ bucket: x.bucket, title: x.job.title, company: x.job.company, url: x.job.url, fit: x.fit, reasons: x.reasons, toCheck: x.toCheck, claims: x.claims.map(({ check, status, quote, url }) => ({ check, status, quote, url })) }));
  writeFileSync(join(dir, "shortlist.json"), JSON.stringify({ board: r.board, at: r.startedAt, jobs: shortlist }, null, 2));
  writeFileSync(join(dir, "run.json"), JSON.stringify({ ...r, results: r.results.map(({ pages, ...x }) => ({ ...x, pagesRead: pages.map((p) => p.url) })) }, null, 2));
}
