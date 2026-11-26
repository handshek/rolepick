// Output: a terminal table, report.md (for you), shortlist.json (for agent 2), trace.jsonl (written live by cli.ts).

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { RunReport } from "./run.ts";
import type { JobResult } from "./types.ts";
import { createColors } from "picocolors";
import { badge } from "./ui.ts";

const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const CHECK_LABEL: Record<string, string> = { remote_abroad: "remote", live: "live", role_fit: "role", pay: "pay" };

/** The end-of-run summary. Colors switch off on their own when the output isn't a terminal. */
export function terminal(r: RunReport, extra: { balance?: number; reportPath?: string } = {}): string {
  const c = createColors(!!process.stdout.isTTY && !("NO_COLOR" in process.env));
  const width = Math.max(60, (process.stdout.columns ?? 100) - 1);
  const n = (b: string) => r.results.filter((x) => x.bucket === b).length;
  const lines = [
    "",
    ` ${c.bold("Results")}  ${c.green(`${n("apply")} apply`)} ${c.dim("·")} ${c.yellow(`${n("maybe")} maybe`)} ${c.dim("·")} ${c.dim(`${n("skip")} skip`)}   ${c.dim(`${r.jobsOnBoard} jobs on the board, ${r.seenBefore.length} seen before, ${r.results.length} checked`)}`,
  ];
  for (const x of r.results) {
    const pay = x.job.pay ? c.dim(` · ${x.job.pay}`) : "";
    lines.push("", ` ${badge(c, x.bucket)} ${c.bold(x.job.company ? `${x.job.company} · ${x.job.title}` : x.job.title)}${pay}`);
    if (x.bucket === "skip") {
      lines.push(`         ${c.dim(cut(x.reasons.join("; "), width - 10))}`);
    } else {
      lines.push(`         ${cut(x.reasons.join("; "), width - 10)}`);
      for (const cl of x.claims) {
        const mark = cl.status === "meets" ? c.green("✓") : cl.status === "conflicts" ? c.red("✗") : c.yellow("?");
        const quote = cl.quote && cl.grounding === "grounded" ? `"${cl.quote.replace(/\s+/g, " ")}"` : c.dim(cl.note || "no quote found");
        lines.push(`         ${mark} ${c.dim((CHECK_LABEL[cl.check] ?? cl.check).padEnd(7))}${cut(quote, width - 20)}`);
      }
    }
    lines.push(`         ${c.dim(c.underline(x.job.url))}`);
  }
  lines.push("");
  if (r.violations.length) lines.push(` ${c.red("✖ Rule checks failed:")}`, ...r.violations.map((v) => `   ${c.red("-")} ${v}`));
  else lines.push(` ${c.green("✔")} Rule checks passed ${c.dim("(no Apply without checked quotes, under the credit cap, every link was on the board)")}`);
  if (r.error) lines.push(` ${c.red(`✖ Error: ${r.error}`)}`);
  const cost = r.usage.dollars !== undefined ? `$${r.usage.dollars.toFixed(3)}` : "?";
  lines.push(
    ` ${c.dim("Spent")}   ${r.creditsSpent} of ${r.creditCap} credits${extra.balance !== undefined ? c.dim(` (balance ${extra.balance.toLocaleString()})`) : ""} ${c.dim("·")} ${r.usage.calls} model calls, ${cost} ${c.dim("·")} ${(r.ms / 1000).toFixed(0)}s`,
  );
  if (extra.reportPath) lines.push(` ${c.dim("Report")}  ${extra.reportPath}`);
  return lines.join("\n") + "\n";
}

const footer = (r: RunReport) =>
  `  ${r.creditsSpent} Context.dev credits (cap ${r.creditCap}) · ${r.usage.calls} model calls, ${r.usage.input.toLocaleString()} in / ${r.usage.output.toLocaleString()} out tokens${r.usage.dollars !== undefined ? ` ≈ $${r.usage.dollars.toFixed(3)}` : ""} · ${(r.ms / 1000).toFixed(0)}s · ${r.model}`;

function jobSection(x: JobResult): string {
  const rows = x.claims.map((c) => `| ${c.check} | ${c.status}${c.modelStatus !== c.status ? ` (model said ${c.modelStatus})` : ""} | ${c.quote ? `"${c.quote.replace(/\|/g, "/").replace(/\n/g, " ")}"` : ""} | ${c.url ? `[source](${c.url})` : ""} | ${c.note.replace(/\|/g, "/")} |`);
  return [
    `### ${x.job.title} @ ${x.job.company || "?"}`,
    `[posting](${x.job.url}) · fit: ${x.fit}${x.job.pay ? ` · board pay: ${x.job.pay}` : ""}${x.job.location ? ` · board location: ${x.job.location}` : ""}`,
    "",
    `**Why ${x.bucket}:** ${x.reasons.join("; ")}`,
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
    `**How the board was read:** ${r.strategy.join(" → ")}${r.unreadPages ? ` (${r.unreadPages} more pages not read)` : ""}`,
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

export function writeOutputs(dir: string, r: RunReport) {
  writeFileSync(join(dir, "report.md"), markdown(r));
  const shortlist = r.results
    .filter((x) => x.bucket !== "skip")
    .map((x) => ({ bucket: x.bucket, title: x.job.title, company: x.job.company, url: x.job.url, fit: x.fit, reasons: x.reasons, claims: x.claims.map(({ check, status, quote, url }) => ({ check, status, quote, url })) }));
  writeFileSync(join(dir, "shortlist.json"), JSON.stringify({ board: r.board, at: r.startedAt, jobs: shortlist }, null, 2));
  writeFileSync(join(dir, "run.json"), JSON.stringify({ ...r, results: r.results.map(({ pages, ...x }) => ({ ...x, pagesRead: pages.map((p) => p.url) })) }, null, 2));
}
