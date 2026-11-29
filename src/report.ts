// Output: a terminal table, report.md (for you), shortlist.json (for agent 2), trace.jsonl (written live by cli.ts).

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { RunReport } from "./run.ts";
import type { JobResult } from "./types.ts";
import { createColors } from "picocolors";
import { cut, jobName, plainQuote, shortReason, wrap } from "./format.ts";
import { cleanUrl } from "./verify.ts";
import { isEmptyRemoteLabel } from "./verdict.ts";

const CHECK_LABEL: Record<string, string> = { remote_abroad: "remote", live: "open" };

/**
 * The end-of-run summary. It answers "what do I do now?" and nothing else:
 *   - one line saying what's ready (apply to N, ask about M), or why nothing is
 *   - the Apply and Maybe jobs, numbered, each with one line of why and its link
 *   - one line each for what was skipped, boards that had trouble, earlier runs, and the report
 * Every quote, Skip reason and board detail is in report.md. Colors switch off when not a terminal.
 */
export function terminal(r: RunReport, extra: { balance?: number; reportPath?: string; cacheOnly?: boolean } = {}): string {
  const c = createColors(!!process.stdout.isTTY && !("NO_COLOR" in process.env));
  const width = Math.max(60, (process.stdout.columns || 100) - 1);
  const para = (text: string, indent = 1) => " ".repeat(indent) + wrap(text, width, indent);
  const boards = r.boards ?? [];
  const many = boards.length > 1;
  const applies = r.results.filter((x) => x.bucket === "apply");
  const maybes = r.results.filter((x) => x.bucket === "maybe");
  const skips = r.results.filter((x) => x.bucket === "skip");
  const plural = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
  const lines: string[] = [""];

  // 1. What's ready.
  const considered = Math.max(0, r.jobsOnBoard - r.seenBefore.length);
  const here = many ? "on these boards" : "here";
  if (r.error) lines.push(` ${c.red(`✖ ${r.error}`)}`);
  else if (r.stopped) lines.push(` ${c.yellow(`Stopped with Ctrl+C. Kept the ${plural(r.results.length, "job")} that finished.`)}`);
  if (applies.length || maybes.length) {
    const what = [applies.length && c.bold(c.green(`${plural(applies.length, "job")} to apply to`)), maybes.length && c.bold(c.yellow(`${plural(maybes.length, "job")} to ask about first`))].filter(Boolean);
    lines.push(` ${what.join(c.dim("  ·  "))}`);
  } else if (!r.error && !r.stopped) {
    if (r.jobsOnBoard === 0 && !many) lines.push(para("No jobs were found on this page. It may need a sign-in, build its list in the browser, or not be a job list. Paste a page that lists jobs, like a category or a search."));
    else if (!considered && r.seenBefore.length) lines.push(para(`Nothing new: all ${r.jobsOnBoard} jobs ${here} were checked in an earlier run. Add --fresh to check them again.`));
    else if (!r.results.length) lines.push(para(`Nothing to apply to. None of the ${considered} new jobs fit your roles. ${firstSentence(r.skippedNote)}`.trimEnd()));
    else lines.push(` ${c.bold("Nothing to apply to this time.")}`);
  }
  if (r.movedTo) lines.push("", para(`${c.yellow("!")} Your link opened ${r.movedTo} instead (it may have moved, or be dead). The jobs below are from there.`));

  // 2. The jobs to act on: numbered, one line of why, the link.
  let i = 0;
  const item = (x: JobResult) => {
    i++;
    const tag = x.bucket === "apply" ? c.bold(c.green("APPLY")) : c.bold(c.yellow("MAYBE"));
    const sub = [many && x.job.boards?.join(", "), x.job.pay].filter(Boolean).join(" · ");
    lines.push("", ` ${tag}  ${c.bold(`${i}. ${jobName(x.job)}`)}`);
    const pad = "        ";
    if (x.bucket === "apply") {
      // The one quote that makes it an Apply: where you can work from.
      // (A cut-off label like "Hires remotely in" proved nothing and isn't shown.)
      const said = x.claims.filter((cl) => cl.check === "remote_abroad" && cl.status === "meets" && cl.quote && !isEmptyRemoteLabel(cl));
      const proof = said.find((cl) => cl.kind !== "tag") ?? said[0];
      if (proof) lines.push(`${pad}${c.green("✓")} ${cut(`"${plainQuote(proof.quote!)}"`, width - pad.length - 2)}`);
    } else {
      // A replay only has the pages earlier runs saved; a posting it never saw isn't a broken link.
      const unsaved = extra.cacheOnly && x.toCheck?.startsWith("The posting couldn't be opened");
      const ask = unsaved ? "No earlier run saved this posting, so the replay couldn't read it. Run without --cache-only to check it." : (x.toCheck ?? shortReason(x.reasons[0] ?? ""));
      lines.push(`${pad}${wrap(ask, width, pad.length)}`);
    }
    if (sub) lines.push(`${pad}${c.dim(cut(sub, width - pad.length))}`);
    lines.push(`${pad}${c.cyan(cleanUrl(x.job.url))}`);
  };
  applies.forEach(item);
  maybes.forEach(item);

  // 3. The rest, one line each.
  const notes: string[] = [];
  if (skips.length) {
    const why = new Map<string, number>();
    for (const x of skips) {
      const k = /^not remote/.test(x.reasons[0] ?? "") ? "not remote from India" : /^closed/.test(x.reasons[0] ?? "") ? "closed" : "other reasons";
      why.set(k, (why.get(k) ?? 0) + 1);
    }
    notes.push(`Skipped ${skips.length}: ${[...why].map(([k, n]) => `${n} ${k}`).join(", ")}.`);
  }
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
  if (notes.length) lines.push("", ...notes.map((n) => c.dim(para(n))));

  // 4. The report and the cost.
  const cost = r.usage.dollars !== undefined ? `$${r.usage.dollars.toFixed(2)}` : "?";
  const balance = extra.balance !== undefined ? ` (${extra.balance.toLocaleString()} left)` : "";
  const spend = extra.cacheOnly ? "cache only, 0 credits" : `${r.creditsSpent}/${r.creditCap} credits${balance}`;
  lines.push("");
  if (extra.reportPath) lines.push(` ${c.dim("Every quote and reason:")} ${extra.reportPath}`);
  lines.push(c.dim(` ${r.jobsOnBoard} jobs${many ? ` on ${boards.length} boards` : ""} · ${r.results.length} checked · ${spend} · ${cost} · ${clock(r.ms)}`));
  return lines.join("\n") + "\n";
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
