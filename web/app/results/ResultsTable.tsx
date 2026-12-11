// The jobs as one table, grouped under a header per verdict. A view of the verdicts, a search and a board narrow it;
// a row opens the job in the drawer.

import { useMemo, useState, type KeyboardEvent, type MouseEvent } from "react";
import type { Bucket, CheckId } from "../../../src/types.ts";
import { Button } from "@/components/quartz/ui/button";
import { Input } from "@/components/quartz/ui/input";
import { SegmentedControl, SegmentedControlItem } from "@/components/quartz/ui/segmented-control";
import { Table, TableBody, TableCell, TableEmpty, TableHead, TableHeader, TableRow } from "@/components/quartz/ui/table";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/quartz/ui/dropdown-menu";
import { ChevronDown, Icon } from "@/components/quartz/icon";
import type { SavedFrom } from "@/lib/saved.ts";
import { BoardIcon, CheckAnswer } from "../marks.tsx";
import { boardParts } from "../words.ts";
import { ApplyLink, Boards, boardsOf, GroupTitle, GROUPS, JobSheet, SaveButton, useHost, type Row } from "./shared.tsx";

/** Which verdicts the table lists. "act" is every job with something to do: Apply and Ask first. */
export type View = "act" | Bucket;

const VIEWS: { view: View; label: string; buckets: Bucket[] }[] = [{ view: "act", label: "To act on", buckets: ["apply", "maybe"] }, ...GROUPS.map((g) => ({ view: g.bucket, label: g.title, buckets: [g.bucket] }))];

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
  const selected = selectedId === null ? undefined : rows.find((r) => r.id === selectedId);

  const { view, query, board } = filter;
  const narrowed = useMemo(() => rows.filter((r) => matches(r, { query, board })), [rows, query, board]);
  const buckets = VIEWS.find((v) => v.view === view)!.buckets;
  const groups = GROUPS.filter((g) => buckets.includes(g.bucket))
    .map((g) => ({ ...g, rows: narrowed.filter((r) => r.bucket === g.bucket) }))
    .filter((g) => g.rows.length);

  const boards = useMemo(() => [...new Set(rows.flatMap(boardsOf))].sort((a, b) => a.localeCompare(b)), [rows]);
  const pay = rows.some((r) => r.pay);
  const columns = 3 + checks.length + (pay ? 1 : 0);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        {/* On a phone the four views don't fit: they scroll sideways in their own box, as the table does. */}
        <div className="max-sm:max-w-full max-sm:overflow-x-auto">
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

      <Table aria-label="Jobs">
        <TableHeader>
          <TableRow>
            <TableHead>Job</TableHead>
            <TableHead>Board</TableHead>
            {pay && <TableHead>Pay</TableHead>}
            {checks.map((c) => (
              <TableHead key={c.id}>{c.title}</TableHead>
            ))}
            <TableHead>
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
              <JobRow key={r.id} row={r} checks={checks} pay={pay} from={from} open={r.id === selectedId} onOpen={() => setSelectedId(r.id)} />
            ))}
          </TableBody>
        ))}
        {!groups.length && (
          <TableBody>
            <tr>
              <td colSpan={columns}>
                <TableEmpty
                  title="No jobs match"
                  query={filter.query.trim() || undefined}
                  action={
                    <Button variant="secondary" size="sm" onClick={() => setFilter(firstFilter(rows))}>
                      Clear filters
                    </Button>
                  }
                />
              </td>
            </tr>
          </TableBody>
        )}
      </Table>

      <JobSheet row={selected} from={from} onClose={() => setSelectedId(null)} />
    </div>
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
      <TableCell className="min-w-60 py-2.5 whitespace-normal">
        <span className="flex flex-col gap-0.5">
          <span className="type-label text-text-1">{r.role}</span>
          <span className="flex flex-wrap gap-x-3 type-body-sm text-text-2">
            <span>{r.company}</span>
            {r.location && (
              <span title={r.location} className="max-w-60 truncate text-text-3">
                {r.location}
              </span>
            )}
          </span>
        </span>
      </TableCell>
      <TableCell className="type-body-sm">
        <Boards row={r} className="max-w-48 text-text-2" />
      </TableCell>
      {pay && <TableCell className="max-w-48 truncate type-body-sm text-text-2 tabular-nums">{r.pay}</TableCell>}
      {checks.map((c) => {
        const check = r.checks.find((x) => x.id === c.id);
        return <TableCell key={c.id}>{check && <CheckAnswer status={check.status} />}</TableCell>;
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
