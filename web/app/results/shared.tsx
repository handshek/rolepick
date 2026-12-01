// What every results layout shares: the row type, the groups, the Apply link and one job's full detail.

import { createContext, useContext } from "react";
import type { SummaryRow } from "../../../src/summary.ts";
import type { Bucket } from "../../../src/types.ts";
import { cn } from "@/lib/quartz/utils";
import { Button } from "@/components/quartz/ui/button";
import { BoardIcon, CheckIcon, ResultIcon } from "../marks.tsx";
import { boardParts } from "../words.ts";

export type Row = SummaryRow & { id: string };

/** Board name ("We Work Remotely · Front-end") → host ("weworkremotely.com"), for favicons. */
export const HostsContext = createContext<Map<string, string>>(new Map());
export const useHost = (boardName: string) => useContext(HostsContext).get(boardName);

export const GROUPS: { bucket: Bucket; title: string; hint: string }[] = [
  { bucket: "apply", title: "Apply", hint: "Fits where you want to work and still taking applications, both quoted." },
  { bucket: "maybe", title: "Ask first", hint: "Worth it if one thing checks out. Each says what to ask." },
  { bucket: "skip", title: "Skipped", hint: "Ruled out. Each shows the line that ruled it out." },
];

export const groupsOf = (rows: Row[]) => GROUPS.map((g) => ({ ...g, rows: rows.filter((r) => r.bucket === g.bucket) })).filter((g) => g.rows.length);

export function GroupTitle({ bucket, title, count }: { bucket: Bucket; title: string; count?: number }) {
  return (
    <span className="inline-flex items-center gap-2">
      <ResultIcon bucket={bucket} />
      <span>{title}</span>
      {count !== undefined && <span className="text-text-3 tabular-nums">{count}</span>}
    </span>
  );
}

/** The board(s) that listed it, each with its favicon. */
export function Boards({ row, className }: { row: Row; className?: string }) {
  const names = row.boards.length ? row.boards : row.board ? [row.board] : [];
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1.5 text-text-3", className)}>
      {names.slice(0, 3).map((n) => (
        <BoardMark key={n} name={n} />
      ))}
      <span className="truncate">{row.board}</span>
    </span>
  );
}

function BoardMark({ name }: { name: string }) {
  return <BoardIcon host={useHost(name)} name={boardParts(name).site} size={14} />;
}

export function ApplyLink({ row, primary, size = "xs", stop }: { row: Row; primary?: boolean; size?: "xs" | "sm" | "default"; stop?: boolean }) {
  if (row.bucket === "skip") return null;
  return (
    <Button size={size} variant={primary ? "primary" : "secondary"} nativeButton={false} render={<a href={row.url} target="_blank" rel="noreferrer" onClick={stop ? (e) => e.stopPropagation() : undefined} />}>
      {primary ? `Apply at ${row.company}` : "Apply"}
    </Button>
  );
}

/** The one line that says why a job landed where it did. */
export function whyLine(r: Row): string {
  if (r.bucket === "maybe" && r.toCheck) return r.toCheck.replace(/\s*\(".*?"\)/g, "").replace(/; the posting's own text doesn't\./, ", not the posting.");
  if (r.bucket === "skip") {
    const no = r.checks.find((c) => c.status === "no");
    if (no?.quote) return `${no.label}: “${no.quote}”`;
    return r.step;
  }
  const yes = r.checks.find((c) => c.id === "location");
  return yes?.quote ? `“${yes.quote}”` : "Fits where you want to work and still open, both quoted.";
}

/** One job, all of it: what it is, the checks with the quotes behind them, the checker's summary, Apply. */
export function JobDetail({ row, showApply = true }: { row: Row; showApply?: boolean }) {
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1.5">
        <span className="inline-flex items-center gap-2 type-label">
          <ResultIcon bucket={row.bucket} />
          {row.bucket === "apply" ? "Apply" : row.bucket === "maybe" ? "Ask first" : "Skipped"}
        </span>
        {row.toCheck && <p className="type-body text-text-1">{row.toCheck}</p>}
      </div>
      <ul aria-label="Checks" className="flex flex-col">
        {row.checks.map((c) => (
          <li key={c.id} className="flex gap-3 py-2.5 rule-row first:pt-0 last:shadow-none">
            <CheckIcon status={c.status} className="mt-0.5" />
            <div className="flex min-w-0 flex-col gap-1">
              <span className="type-label">{c.label}</span>
              {c.quote && c.id !== "pay" && <q className="type-body-sm text-text-1 italic">{c.quote}</q>}
              {c.note && <span className="type-body-sm text-text-2">{c.note}</span>}
            </div>
          </li>
        ))}
      </ul>
      {row.about && (
        <div className="flex flex-col gap-1.5">
          <span className="type-label text-text-2">In short</span>
          <p className="type-body-sm text-text-1">{row.about}</p>
        </div>
      )}
      {showApply && row.bucket !== "skip" && (
        <div>
          <ApplyLink row={row} primary size="default" />
        </div>
      )}
    </div>
  );
}
