// What every results layout shares: the row type, the groups, the Apply link and one job's full detail.

import { createContext, useContext } from "react";
import type { SummaryRow } from "../../../src/summary.ts";
import type { Bucket } from "../../../src/types.ts";
import { cn } from "@/lib/quartz/utils";
import { Button } from "@/components/quartz/ui/button";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/quartz/ui/sheet";
import { Bookmark, Icon } from "@/components/quartz/icon";
import { BoardIcon, CheckIcon, ResultIcon } from "../marks.tsx";
import { boardParts, RESULT } from "../words.ts";
import { isSaved, saveJob, unsaveJob, useSavedJobs, type SavedFrom } from "@/lib/saved.ts";

export type Row = SummaryRow & { id: string };

/** Board name ("We Work Remotely · Front-end") → host ("weworkremotely.com"), for favicons. */
export const HostsContext = createContext<Map<string, string>>(new Map());
export const useHost = (boardName: string) => useContext(HostsContext).get(boardName);

/** Save or drop the job. One label in both states; the filled mark and aria-pressed say which. `from` is the run it's in. */
export function SaveButton({ row, from, size = "icon-sm", className }: { row: Row; from?: SavedFrom; size?: "icon-sm" | "sm" | "default"; className?: string }) {
  const on = isSaved(useSavedJobs(), row.url);
  const mark = <SaveMark on={on} size={size === "icon-sm" ? 16 : 12} />;
  const props = {
    variant: size === "icon-sm" ? "ghost" : "secondary",
    size,
    "aria-pressed": on,
    className,
    onClick: () => (on ? unsaveJob(row.url) : saveJob(row, from)),
  } as const;
  if (size === "icon-sm")
    return (
      <Button {...props} aria-label="Save job">
        {mark}
      </Button>
    );
  return (
    <Button {...props}>
      {mark}
      Save
    </Button>
  );
}

/** A bookmark, filled when saved, drawn as an outline of the same glyph when not. */
function SaveMark({ on, size }: { on: boolean; size: 12 | 16 }) {
  if (on) return <Icon icon={Bookmark} size={size} className="text-text-1" />;
  return <Icon icon={Bookmark} size={size} fill="none" stroke="currentColor" strokeWidth={44} strokeLinejoin="round" className="text-text-2" />;
}

/** One job's findings in a drawer: every check, the quote behind it, the checker's summary, Save and Apply. */
export function JobSheet({ row: open, from, onClose }: { row?: Row; from?: SavedFrom; onClose: () => void }) {
  return (
    <Sheet open={!!open} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="end" className="data-[side=right]:sm:w-160!">
        {open && (
          <>
            <SheetHeader>
              <SheetTitle>{open.role}</SheetTitle>
              <SheetDescription>
                <span className="flex flex-wrap items-center gap-x-3 gap-y-1 wrap-anywhere">
                  <span>{open.company}</span>
                  <Boards row={open} />
                  {open.pay && <span className="tabular-nums">{open.pay}</span>}
                </span>
              </SheetDescription>
            </SheetHeader>
            <SheetBody>
              <JobDetail row={open} showApply={false} />
            </SheetBody>
            {/* One row whatever the company is called: Save keeps its size, Apply takes what is left. */}
            <SheetFooter className="flex-nowrap">
              <SaveButton row={open} from={from} size="default" className="shrink-0" />
              <ApplyLink row={open} primary size="default" className="min-w-0 shrink" />
            </SheetFooter>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

export const GROUPS: { bucket: Bucket; title: string }[] = (["apply", "maybe", "skip"] as const).map((bucket) => ({ bucket, title: RESULT[bucket].word }));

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

/** The boards' full names; a row saved before they were kept has only the site. */
export const boardsOf = (r: Row) => (r.boards.length ? r.boards : r.board ? [r.board] : []);

/** The board(s) that listed it, each with its favicon. */
export function Boards({ row, className }: { row: Row; className?: string }) {
  const names = boardsOf(row);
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

export function ApplyLink({ row, primary, size = "xs", stop, className }: { row: Row; primary?: boolean; size?: "xs" | "sm" | "default"; stop?: boolean; className?: string }) {
  if (row.bucket === "skip") return null;
  return (
    <Button size={size} variant={primary ? "primary" : "secondary"} className={className} nativeButton={false} render={<a href={row.url} target="_blank" rel="noreferrer" onClick={stop ? (e) => e.stopPropagation() : undefined} />}>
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
    <div className="flex flex-col gap-5 wrap-anywhere">
      <div className="flex flex-col gap-1.5">
        <span className="inline-flex items-center gap-2 type-label">
          <ResultIcon bucket={row.bucket} />
          {RESULT[row.bucket].word}
        </span>
        {row.toCheck && <p className="type-body text-text-1">{row.toCheck}</p>}
      </div>
      <ul aria-label="Checks" className="flex flex-col gap-5">
        {row.checks.map((c) => (
          <li key={c.id} className="flex gap-3">
            <CheckIcon status={c.status} className="mt-0.5" />
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <span className="type-label">{c.label}</span>
              {c.quote && c.id !== "pay" && <blockquote className="rounded-inner bg-well px-3 py-2 type-body-sm text-text-1">{c.quote}</blockquote>}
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
