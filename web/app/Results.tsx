// Screen 3: what the run found. A table of jobs with Apply on each one worth it; a row opens why.

import { useMemo, useState } from "react";
import type { RunView } from "../../src/api.ts";
import type { SummaryRow } from "../../src/summary.ts";
import { cn } from "@/lib/quartz/utils";
import { Button } from "@/components/quartz/ui/button";
import { DataTable, TableEmpty, type ColumnDef } from "@/components/quartz/ui/table";
import { SegmentedControl, SegmentedControlItem } from "@/components/quartz/ui/segmented-control";
import { Panel, PanelBody, PanelHeader, PanelMeta, PanelTitle } from "@/components/quartz/ui/panel";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetField, SheetFooter, SheetHeader, SheetSection, SheetTitle } from "@/components/quartz/ui/sheet";
import { Alert, AlertDescription, AlertTitle } from "@/components/quartz/ui/alert";
import { PageHeader, PageHeaderActions, PageHeaderContent, PageHeaderDescription, PageHeaderRow, PageHeaderStat, PageHeaderStats, PageHeaderTitle } from "@/components/quartz/ui/page-header";
import { boardParts, clock, RESULT, sentence } from "./words.ts";

/** "Himalayas · Open to India" → "Himalayas (Open to India)" inside a note. */
function plainBoards(text: string, names: string[]) {
  for (const n of names) {
    const { site, section } = boardParts(n);
    if (section && n.includes(" · ")) text = text.split(n).join(`${site} (${section})`);
  }
  return text;
}

const CHECK_WORDS: Record<string, string> = { remote_abroad: "Remote from India", live: "Still open", role_fit: "Role fit", pay: "Pay" };
/** "remote_abroad: quote doesn't support it (…) (was apply before this check)" → "Remote from India: quote doesn't support it (…)" */
function plainReason(r: string) {
  return r.replace(/^(remote_abroad|live|role_fit|pay):/, (_m, id: string) => `${CHECK_WORDS[id]}:`).replace(/\s*\(was \w+ before this check\)/, "");
}

type Row = SummaryRow & { id: string };

function ResultWord({ bucket }: { bucket: Row["bucket"] }) {
  const cls = bucket === "apply" ? "type-label font-semibold text-text-1" : bucket === "maybe" ? "type-label text-text-1" : "type-label text-text-3";
  return <span className={cls}>{RESULT[bucket].word}</span>;
}

function ApplyButton({ row }: { row: Row }) {
  if (row.bucket === "skip") return null;
  return (
    <Button size="xs" variant="secondary" nativeButton={false} render={<a href={row.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} />}>
      Apply
    </Button>
  );
}

export function Results({ run, onNew }: { run: RunView; onNew: () => void }) {
  const s = run.summary;
  const rows: Row[] = useMemo(() => (s?.rows ?? []).map((r, i) => ({ ...r, id: String(i) })), [s]);
  const act = rows.filter((r) => r.bucket !== "skip");
  const [view, setView] = useState<"act" | "all">(act.length ? "act" : "all");
  const [openId, setOpenId] = useState<string>();
  const open = rows.find((r) => r.id === openId);
  const shown = view === "act" ? act : rows;
  const hasPay = rows.some((r) => r.pay);

  const columns = useMemo<ColumnDef<Row, any>[]>(
    () => [
      {
        id: "result",
        header: "Result",
        size: 84,
        accessorFn: (r) => RESULT[r.bucket].rank,
        // A result, not a run state: the word, strongest for Apply and quietest for Skipped.
        cell: ({ row }) => <ResultWord bucket={row.original.bucket} />,
      },
      { accessorKey: "role", header: "Role", size: 170, cell: ({ getValue }) => <span className="truncate type-label">{getValue<string>()}</span> },
      { accessorKey: "company", header: "Company", size: 130, meta: { hideBelow: 560 }, cell: ({ getValue }) => <span className="truncate text-text-2">{getValue<string>()}</span> },
      { accessorKey: "step", header: "Next step", size: 160, meta: { hideBelow: 768 }, cell: ({ getValue }) => <span className="truncate text-text-2">{getValue<string>()}</span> },
      ...(s?.many ? [{ accessorKey: "board", header: "Board", size: 110, meta: { hideBelow: 1024 }, cell: ({ getValue }: { getValue: <T>() => T }) => <span className="truncate text-text-2">{getValue<string>()}</span> } as ColumnDef<Row, any>] : []),
      ...(hasPay ? [{ accessorKey: "pay", header: "Pay", size: 100, meta: { hideBelow: 1024, numeric: true }, cell: ({ getValue }: { getValue: <T>() => T }) => <span className="truncate text-text-2">{getValue<string>() || "Not listed"}</span> } as ColumnDef<Row, any>] : []),
      { id: "apply", header: () => <span className="sr-only">Apply</span>, size: 88, enableSorting: false, cell: ({ row }) => <ApplyButton row={row.original} /> },
    ],
    [s?.many, hasPay],
  );

  const title = !s ? "Results" : s.apply ? `${s.apply} job${s.apply === 1 ? "" : "s"} to apply to` : s.maybe ? `${s.maybe} job${s.maybe === 1 ? "" : "s"} to ask about` : "Nothing to apply to this time";

  return (
    <>
      <PageHeader>
        <PageHeaderRow>
          <PageHeaderContent>
            <PageHeaderTitle>{title}</PageHeaderTitle>
            {s && (
              <PageHeaderDescription>
                {run.roles?.length ? `Looked for ${run.roles.join(", ")}.` : "Looked for the roles in your profile."} Read {s.jobs} jobs on {s.boards} board{s.boards === 1 ? "" : "s"} and checked {s.checked}. Open a row to see why it landed there.
              </PageHeaderDescription>
            )}
          </PageHeaderContent>
          <PageHeaderActions>
            {run.reportPath && (
              <Button variant="secondary" nativeButton={false} render={<a href="/api/run/report" target="_blank" rel="noreferrer" />}>
                Open the full report
              </Button>
            )}
            <Button variant="secondary" onClick={onNew}>New run</Button>
          </PageHeaderActions>
        </PageHeaderRow>
        {s && (
          <PageHeaderStats aria-label="This run">
            <PageHeaderStat label="To apply to" value={s.apply} />
            <PageHeaderStat label="To ask about first" value={s.maybe} />
            <PageHeaderStat label="Skipped" value={s.skip} />
            <PageHeaderStat label="Credits" value={s.credits} detail={s.dollars !== undefined ? `$${s.dollars.toFixed(2)} model` : undefined} />
            <PageHeaderStat label="Took" value={clock(s.ms)} />
          </PageHeaderStats>
        )}
      </PageHeader>

      {run.error && (
        <Alert status="fail">
          <AlertTitle>The run failed</AlertTitle>
          <AlertDescription>{run.error}</AlertDescription>
        </Alert>
      )}
      {s?.lead && (
        <Alert status={s.lead.tone === "error" ? "fail" : s.lead.tone === "warn" ? "warn" : "neutral"}>
          <AlertTitle>{s.lead.tone === "error" ? "The run failed" : s.lead.tone === "warn" ? "Stopped early" : "No jobs to show"}</AlertTitle>
          <AlertDescription>{s.lead.text}</AlertDescription>
        </Alert>
      )}
      {s?.movedTo && (
        <Alert status="warn">
          <AlertTitle>Your link moved</AlertTitle>
          <AlertDescription>It opened {s.movedTo} instead, so the jobs below are from there.</AlertDescription>
        </Alert>
      )}

      {rows.length > 0 && (
        <div className="@container flex flex-wrap items-start gap-4">
          <DataTable
            aria-label="Jobs"
            title="Jobs"
            columns={columns}
            data={shown}
            getRowId={(r) => r.id}
            enableRowSelection={false}
            enableColumnResizing={false}
            onRowClick={(r) => setOpenId((id) => (id === r.id ? undefined : r.id))}
            activeRowId={openId}
            toolbar={() => (
              <SegmentedControl size="xs" aria-label="Show" value={view} onValueChange={(v) => setView(v as "act" | "all")}>
                <SegmentedControlItem value="act" count={act.length}>
                  Worth a look
                </SegmentedControlItem>
                <SegmentedControlItem value="all" count={rows.length}>
                  All checked
                </SegmentedControlItem>
              </SegmentedControl>
            )}
            empty={<TableEmpty title="Nothing worth a look">Every checked job was skipped. All checked shows them with the reason.</TableEmpty>}
            className="min-w-0 flex-1 basis-144"
          />
          <Sheet modal={false} open={!!open} onOpenChange={(o) => !o && setOpenId(undefined)}>
            <SheetContent stackBelow="3xl" side="end">
              {open && <Details row={open} />}
            </SheetContent>
          </Sheet>
        </div>
      )}

      {s && s.notes.length > 0 && (
        <Panel aria-label="Notes">
          <PanelHeader>
            <PanelTitle>Notes</PanelTitle>
            <PanelMeta>{s.notes.length}</PanelMeta>
          </PanelHeader>
          <PanelBody>
            <ul aria-label="Notes">
              {s.notes.map((n, i) => {
                // A failed rule check is trouble; every other note is plain.
                const failed = !!n.bad;
                return (
                  <li key={i} data-status={failed ? "fail" : undefined} className={cn("px-3 py-2.5 rule-row type-body-sm text-text-2", failed && "text-fail-text")}>
                    {plainBoards(n.text, run.boards)}
                  </li>
                );
              })}
            </ul>
          </PanelBody>
        </Panel>
      )}
    </>
  );
}

function Details({ row }: { row: Row }) {
  return (
    <>
      <SheetHeader>
        <SheetTitle>{row.role}</SheetTitle>
        <SheetDescription>{row.company}</SheetDescription>
      </SheetHeader>
      <SheetBody className="flex flex-col gap-5">
        <SheetSection title="Why">
          <ul className="flex flex-col gap-2 py-1.5 type-body-sm text-text-1">
            {row.toCheck && <li>{sentence(row.toCheck)}</li>}
            {row.reasons.map((r, i) => (
              <li key={i} className={row.toCheck ? "text-text-2" : undefined}>
                {sentence(plainReason(r))}
              </li>
            ))}
          </ul>
        </SheetSection>
        <SheetSection title="Details">
          <SheetField label="Result">
            <ResultWord bucket={row.bucket} />
          </SheetField>
          <SheetField label="Next step">{row.step}</SheetField>
          {row.board && <SheetField label="Listed on">{row.board}</SheetField>}
          <SheetField label="Pay">{row.pay || "Not listed"}</SheetField>
          <SheetField label="Link" mono>
            {row.url}
          </SheetField>
        </SheetSection>
      </SheetBody>
      {row.bucket !== "skip" && (
        <SheetFooter>
          <Button nativeButton={false} render={<a href={row.url} target="_blank" rel="noreferrer" />}>
            Apply at {row.company}
          </Button>
        </SheetFooter>
      )}
    </>
  );
}
