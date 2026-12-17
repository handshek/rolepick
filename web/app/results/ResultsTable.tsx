// The jobs as one table, grouped under a header per verdict. A view of the verdicts, a search and a board narrow it;
// a row opens the job in the drawer.

import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import type { Bucket, CheckId } from "../../../src/types.ts";
import { cn } from "@/lib/quartz/utils";
import { Button } from "@/components/quartz/ui/button";
import { Input } from "@/components/quartz/ui/input";
import { SegmentedControl, SegmentedControlItem } from "@/components/quartz/ui/segmented-control";
import { Table, TableBody, TableCell, TableEmpty, TableHead, TableHeader, TableRow } from "@/components/quartz/ui/table";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/quartz/ui/dropdown-menu";
import { ChevronDown, Icon } from "@/components/quartz/icon";
import type { SavedFrom } from "@/lib/saved.ts";
import { BoardIcon, CheckAnswer, CheckChip } from "../marks.tsx";
import { boardParts } from "../words.ts";
import { ApplyLink, Boards, boardsOf, GroupTitle, GROUPS, JobSheet, SaveButton, useHost, type Row } from "./shared.tsx";

/** Which verdicts the table lists. "act" is every job with something to do: Apply and Ask first. */
export type View = "act" | Bucket;

const VIEWS: { view: View; label: string; buckets: Bucket[] }[] = [{ view: "act", label: "To act on", buckets: ["apply", "maybe"] }, ...GROUPS.map((g) => ({ view: g.bucket, label: g.title, buckets: [g.bucket] }))];

/** What a view with no jobs says when no search or board narrowed it. */
const NONE: Record<View, string> = { act: "No jobs to act on", apply: "No jobs to apply to", maybe: "No jobs to ask about", skip: "No skipped jobs" };

/** `board` is a board's full name ("We Work Remotely · Front-end"); null is every board. */
export type Filter = { view: View; query: string; board: string | null };

/** A Yes / No / Not sure column, one per check. Pay has its own column, with the figure. */
export type CheckColumn = { id: CheckId; title: string };

function matches(r: Row, f: Omit<Filter, "view">) {
  if (f.board !== null && !boardsOf(r).includes(f.board)) return false;
  const q = f.query.trim().toLowerCase();
  return !q || [r.role, r.company, r.location, r.board].some((s) => s?.toLowerCase().includes(q));
}

/** Opens with the jobs to act on, or with the skipped ones when there is nothing else. */
const firstFilter = (rows: Row[]): Filter => ({ view: rows.some((r) => r.bucket !== "skip") ? "act" : "skip", query: "", board: null });

/** `from` names the run the jobs came from, kept with a job when it is saved. */
export function ResultsTable({ rows, checks, from }: { rows: Row[]; checks: CheckColumn[]; from?: SavedFrom }) {
  const [filter, setFilter] = useState<Filter>(() => firstFilter(rows));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const viewsBox = useSidewaysFade<HTMLDivElement>();
  const selected = selectedId === null ? undefined : rows.find((r) => r.id === selectedId);

  const { view, query, board } = filter;
  const narrowed = useMemo(() => rows.filter((r) => matches(r, { query, board })), [rows, query, board]);
  const groupsFor = (v: View) => {
    const buckets = VIEWS.find((x) => x.view === v)!.buckets;
    return GROUPS.filter((g) => buckets.includes(g.bucket))
      .map((g) => ({ ...g, rows: narrowed.filter((r) => r.bucket === g.bucket) }))
      .filter((g) => g.rows.length);
  };
  // "To act on" holds every Apply and Ask first job, so it or Skipped is the tallest view. Hidden copies of those two
  // sit in the same grid cell as the table shown, so it keeps their height and the page doesn't jump between views.
  const sizers = (["act", "skip"] as const).filter((v) => v !== view);

  const boards = useMemo(() => [...new Set(rows.flatMap(boardsOf))].sort((a, b) => a.localeCompare(b)), [rows]);
  const pay = rows.some((r) => r.pay);
  const table = { checks, pay, from };
  const empty =
    query.trim() || board !== null ? (
      <TableEmpty
        title="No jobs match"
        query={query.trim() || undefined}
        action={
          <Button variant="secondary" size="sm" onClick={() => setFilter({ view, query: "", board: null })}>
            Clear filters
          </Button>
        }
      />
    ) : (
      <TableEmpty title={NONE[view]} />
    );

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        {/* On a phone the four views don't fit: they scroll sideways in their own box, faded where more is behind an edge. */}
        <div ref={viewsBox} className="fade-x max-sm:max-w-full max-sm:overflow-x-auto">
          <SegmentedControl aria-label="Verdict" value={filter.view} onValueChange={(v) => setFilter({ ...filter, view: v as View })} countMax={rows.length} className="max-w-none">
            {VIEWS.map((v) => (
              <SegmentedControlItem key={v.view} value={v.view} count={narrowed.filter((r) => v.buckets.includes(r.bucket)).length}>
                {v.label}
              </SegmentedControlItem>
            ))}
          </SegmentedControl>
        </div>
        <div className="flex w-full flex-wrap items-center gap-3 sm:ml-auto sm:w-auto">
          <Input mode="search" aria-label="Search jobs" placeholder="Search jobs" value={filter.query} onValueChange={(query: string) => setFilter({ ...filter, query })} className="min-w-0 flex-1 sm:w-72 sm:flex-none" />
          {boards.length > 1 && <BoardPicker boards={boards} board={filter.board} onBoard={(board) => setFilter({ ...filter, board })} />}
        </div>
      </div>

      {/* The frame shown stretches to the cell, so its edge stays put too, not only what's under it. */}
      <div className="grid *:col-start-1 *:row-start-1">
        <JobsTable {...table} fill groups={groupsFor(view)} empty={empty} selectedId={selectedId} onOpen={setSelectedId} />
        {sizers.map((v) => (
          <div key={v} data-sizer={v} aria-hidden="true" inert className="pointer-events-none invisible">
            <JobsTable {...table} groups={groupsFor(v)} empty={empty} selectedId={null} onOpen={() => {}} />
          </div>
        ))}
      </div>

      <JobSheet row={selected} from={from} onClose={() => setSelectedId(null)} />
    </div>
  );
}

type Group = (typeof GROUPS)[number] & { rows: Row[] };

/**
 * A column folded away below a width keeps its place in the table at no width, so the group rows' colSpan still
 * matches the columns (a hidden cell would leave the span reaching past them, and empty columns would take a share
 * of the width). Its content is hidden, never squeezed.
 */
const FOLD = { xl: "max-xl:w-0 max-xl:px-0 *:max-xl:hidden", md: "max-md:w-0 max-md:px-0 *:max-md:hidden" };

/**
 * One view's jobs. The layout is fixed and every column but Job has a width, so the table always fits the page
 * and Job takes what's left. Below xl, Board and Pay fold into the Job cell; below md, the checks do too.
 */
function JobsTable({ groups, checks, pay, from, empty, fill, selectedId, onOpen }: { groups: Group[]; checks: CheckColumn[]; pay: boolean; from?: SavedFrom; empty: ReactNode; fill?: boolean; selectedId: string | null; onOpen: (id: string) => void }) {
  const columns = 3 + checks.length + (pay ? 1 : 0);
  return (
    <Table aria-label="Jobs" className="table-fixed" frameClassName={fill ? "h-full" : undefined}>
      <TableHeader>
        <TableRow>
          <TableHead>Job</TableHead>
          <TableHead className={cn("w-44", FOLD.xl)}>
            <span>Board</span>
          </TableHead>
          {pay && (
            <TableHead className={cn("w-36", FOLD.xl)}>
              <span>Pay</span>
            </TableHead>
          )}
          {checks.map((c) => (
            // A place can be long ("Open to France, Germany or 3 more"), so the head wraps instead of widening.
            <TableHead key={c.id} className={cn("w-28 py-1.5 whitespace-normal", FOLD.md)}>
              <span>{c.title}</span>
            </TableHead>
          ))}
          <TableHead className="w-32">
            <span className="sr-only">Save and apply</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      {groups.map((g) => (
        <TableBody key={g.bucket}>
          <tr className="bg-well">
            <th colSpan={columns} scope="colgroup" className="h-(--row-sm) px-4 text-start type-label font-normal text-text-1">
              <GroupTitle bucket={g.bucket} title={g.title} count={g.rows.length} />
            </th>
          </tr>
          {g.rows.map((r) => (
            <JobRow key={r.id} row={r} checks={checks} pay={pay} from={from} open={r.id === selectedId} onOpen={() => onOpen(r.id)} />
          ))}
        </TableBody>
      ))}
      {!groups.length && (
        <TableBody>
          <tr>
            <td colSpan={columns}>{empty}</td>
          </tr>
        </TableBody>
      )}
    </Table>
  );
}

/** A click on the row opens the job, except on its own buttons and links. Enter and Space open it from the keyboard. */
function JobRow({ row: r, checks, pay, from, open, onOpen }: { row: Row; checks: CheckColumn[]; pay: boolean; from?: SavedFrom; open: boolean; onOpen: () => void }) {
  const onClick = (e: MouseEvent) => {
    if (!(e.target as HTMLElement).closest("button, a, input")) onOpen();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ") || e.repeat) return;
    e.preventDefault();
    onOpen();
  };
  return (
    <TableRow open={open} tabIndex={0} onClick={onClick} onKeyDown={onKeyDown} aria-label={`${r.role} at ${r.company}`} className="cursor-pointer focus-visible:focus-ring-inset">
      <TableCell className="py-2.5 whitespace-normal">
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="type-label wrap-break-word text-text-1">{r.role}</span>
          <span className="flex min-w-0 flex-wrap gap-x-3 type-body-sm text-text-2">
            <span className="min-w-0 truncate">{r.company}</span>
            {r.location && (
              <span title={r.location} className="max-w-full min-w-0 truncate text-text-3">
                {r.location}
              </span>
            )}
          </span>
          {/* Below xl the Board and Pay columns are hidden; they're here instead. */}
          <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 pt-0.5 type-body-sm xl:hidden">
            <Boards row={r} className="max-w-full text-text-2" />
            {r.pay && (
              <span title={r.pay} className="max-w-full min-w-0 truncate text-text-2 tabular-nums">
                {r.pay}
              </span>
            )}
          </span>
          {/* Below md the check columns are hidden too. */}
          <span className="flex flex-wrap gap-x-3 gap-y-1 pt-1 md:hidden">
            {checks.map((c) => {
              const check = r.checks.find((x) => x.id === c.id);
              return check && <CheckChip key={c.id} check={check} />;
            })}
          </span>
        </span>
      </TableCell>
      <TableCell className={cn("type-body-sm", FOLD.xl)}>
        <Boards row={r} className="flex max-w-full text-text-2" />
      </TableCell>
      {pay && (
        <TableCell className={cn("type-body-sm whitespace-normal text-text-2 tabular-nums", FOLD.xl)}>
          <span title={r.pay} className="line-clamp-2">
            {r.pay}
          </span>
        </TableCell>
      )}
      {checks.map((c) => {
        const check = r.checks.find((x) => x.id === c.id);
        return (
          <TableCell key={c.id} className={FOLD.md}>
            {check && <CheckAnswer status={check.status} />}
          </TableCell>
        );
      })}
      <TableCell>
        <span className="flex items-center justify-end gap-1">
          <SaveButton row={r} from={from} />
          <ApplyLink row={r} size="sm" />
        </span>
      </TableCell>
    </TableRow>
  );
}

function BoardPicker({ boards, board, onBoard }: { boards: string[]; board: string | null; onBoard: (b: string | null) => void }) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger render={<Button variant="secondary" className="max-w-64" />}>
        <span className="truncate">{board === null ? "All boards" : boardName(board)}</span>
        <Icon icon={ChevronDown} size={12} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuRadioGroup value={board ?? ""} onValueChange={(v: string) => onBoard(v || null)}>
          <DropdownMenuRadioItem value="">All boards</DropdownMenuRadioItem>
          {boards.map((b) => (
            <DropdownMenuRadioItem key={b} value={b}>
              <BoardOption name={b} />
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** "We Work Remotely · Front-end" → "We Work Remotely, Front-end", never with the dot. */
const boardName = (name: string) => {
  const { site, section } = boardParts(name);
  return section ? `${site}, ${section}` : site;
};

function BoardOption({ name }: { name: string }) {
  const { site, section } = boardParts(name);
  return (
    <span className="flex min-w-0 items-center gap-2">
      <BoardIcon host={useHost(name)} name={site} size={14} />
      <span className="truncate">{site}</span>
      {section && <span className="truncate text-text-3">{section}</span>}
    </span>
  );
}

/** Quartz's useScrollFade measures only up and down. This is the same for a box that scrolls sideways, for fade-x. */
function useSidewaysFade<E extends HTMLElement>() {
  const ref = useRef<E | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const start = el.scrollLeft > 1;
      const end = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      const fade = start && end ? "both" : start ? "start" : end ? "end" : "";
      if (fade) el.dataset.fade = fade;
      else delete el.dataset.fade;
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    for (const child of Array.from(el.children)) ro.observe(child);
    return () => {
      el.removeEventListener("scroll", update);
      ro.disconnect();
    };
  }, []);
  return ref;
}
