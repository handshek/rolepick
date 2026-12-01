// Screen 2: the run as it goes. Boards being read, the shortlist, each picked job's check.

import { useState } from "react";
import type { RunView } from "../../src/api.ts";
import type { JobProgress } from "../../src/progress.ts";
import { api } from "@/lib/api.ts";
import { Button } from "@/components/quartz/ui/button";
import { Panel, PanelBody, PanelHeader, PanelMeta, PanelTitle } from "@/components/quartz/ui/panel";
import { Item, ItemContent, ItemTitle } from "@/components/quartz/ui/item";
import { Status } from "@/components/quartz/ui/status";
import { DataTable, TableEmpty, type ColumnDef } from "@/components/quartz/ui/table";
import { Alert, AlertDescription, AlertTitle } from "@/components/quartz/ui/alert";
import { PageHeader, PageHeaderActions, PageHeaderContent, PageHeaderDescription, PageHeaderRow, PageHeaderStat, PageHeaderStats, PageHeaderTitle } from "@/components/quartz/ui/page-header";
import { boardParts, RESULT } from "./words.ts";
import { BoardIcon, ResultIcon } from "./marks.tsx";
import { useHost } from "./results/shared.tsx";
import { Icon, CheckmarkFilled, CloseOutline } from "@/components/quartz/icon";

const columns: ColumnDef<JobProgress, any>[] = [
  { accessorKey: "role", header: "Role", size: 220, cell: ({ getValue }) => <span className="truncate type-label">{getValue<string>()}</span> },
  { accessorKey: "company", header: "Company", size: 160, meta: { hideBelow: 560 }, cell: ({ getValue }) => <span className="truncate text-text-2">{getValue<string>()}</span> },
  { accessorKey: "activity", header: "Now", size: 200, meta: { hideBelow: 640 }, cell: ({ getValue }) => <span className="truncate text-text-2">{getValue<string>() || "None"}</span> },
  { id: "status", header: "Status", size: 120, enableSorting: false, cell: ({ row }) => <JobStatus job={row.original} /> },
];

function JobStatus({ job }: { job: JobProgress }) {
  if (job.status === "done" && job.bucket)
    return (
      <span className="inline-flex items-center gap-1.5">
        <ResultIcon bucket={job.bucket} />
        <span className={job.bucket === "skip" ? "text-text-3" : "text-text-1"}>{RESULT[job.bucket].word}</span>
      </span>
    );
  if (job.status === "checking") return <Status status="running">Checking</Status>;
  if (job.status === "failed")
    return (
      <span data-status="fail" className="inline-flex items-center gap-1.5 text-fail-text">
        <Icon icon={CloseOutline} />
        Failed
      </span>
    );
  return <Status status="queued">Waiting</Status>;
}

export function Running({ run }: { run: RunView }) {
  const p = run.progress;
  const [stopping, setStopping] = useState(false);
  const isStopping = stopping || !!run.stopping;
  const checked = p.jobs.filter((j) => j.status === "done" || j.status === "failed").length;
  const read = p.boards.filter((b) => b.status === "done" || b.status === "failed").length;

  return (
    <>
      <PageHeader>
        <PageHeaderRow>
          <PageHeaderContent>
            <PageHeaderTitle>
              Screening {run.boards.length} board{run.boards.length === 1 ? "" : "s"}
            </PageHeaderTitle>
            <PageHeaderDescription>{run.roles?.length ? `Looking for ${run.roles.join(", ")}.` : "Looking for the roles in your profile."} The results show here when the checks finish.</PageHeaderDescription>
          </PageHeaderContent>
          <PageHeaderActions>
            <Button
              variant="secondary"
              pending={isStopping}
              pendingLabel="Stopping"
              onClick={() => {
                setStopping(true);
                api.stop().catch(() => setStopping(false));
              }}
            >
              Stop run
            </Button>
          </PageHeaderActions>
        </PageHeaderRow>
        <PageHeaderStats aria-label="Progress">
          <PageHeaderStat label="Jobs found" value={p.found ?? p.boards.reduce((n, b) => n + (b.jobs ?? 0), 0)} detail={p.found === undefined ? `${read} of ${p.boards.length} boards read` : undefined} />
          <PageHeaderStat label="Picked to check" value={p.shortlist?.picked ?? 0} detail={p.shortlist?.picked === undefined ? "after the boards" : undefined} />
          <PageHeaderStat label="Checked" value={checked} detail={p.jobs.length ? `of ${p.jobs.length}` : undefined} />
          <PageHeaderStat label="Credits" value={run.credits} detail={`of ${run.creditCap}`} />
        </PageHeaderStats>
      </PageHeader>

      {isStopping && (
        <Alert>
          <AlertTitle>Stopping</AlertTitle>
          <AlertDescription>No new checks start. The jobs already checked are kept, and the results show when the running checks end.</AlertDescription>
        </Alert>
      )}
      {p.warnings.length > 0 && (
        <Alert status="warn">
          <AlertTitle>{p.warnings.length === 1 ? "One thing went wrong" : `${p.warnings.length} things went wrong`}</AlertTitle>
          <AlertDescription>
            <ul className="flex flex-col gap-1">
              {p.warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-[2fr_1fr]">
        <DataTable
          aria-label="Checks"
          title="Checks"
          live
          columns={columns}
          data={p.jobs}
          getRowId={(j) => j.url}
          enableRowSelection={false}
          enableColumnResizing={false}
          empty={<TableEmpty title={p.step === "boards" ? "Reading the boards" : "Picking the jobs to check"}>The jobs that fit your roles show here, then each one is checked.</TableEmpty>}
          className="min-w-0"
        />

        <div className="flex min-w-0 flex-col gap-3">
          <Panel aria-label="Boards">
            <PanelHeader>
              <PanelTitle>Boards</PanelTitle>
              <PanelMeta>
                {read} of {p.boards.length}
              </PanelMeta>
            </PanelHeader>
            <PanelBody>
              <ul aria-label="Boards">
                {p.boards.map((b) => (
                  <BoardRow key={b.name} b={b} />
                ))}
              </ul>
            </PanelBody>
          </Panel>

          <Panel aria-label="Shortlist">
            <PanelHeader>
              <PanelTitle>Shortlist</PanelTitle>
            </PanelHeader>
            <PanelBody>
              <p className="px-3 py-2.5 type-body-sm text-text-2">
                {!p.shortlist
                  ? "Starts when the boards are read."
                  : p.shortlist.picked === undefined
                    ? `Reading ${p.shortlist.considered} job titles for your roles.`
                    : `Read ${p.shortlist.considered} titles and picked ${p.shortlist.picked}.${p.shortlist.seen ? ` ${p.shortlist.seen} were checked in an earlier run.` : ""}`}
              </p>
            </PanelBody>
          </Panel>
        </div>
      </div>
    </>
  );
}

function BoardRow({ b }: { b: RunView["progress"]["boards"][number] }) {
  const { site, section } = boardParts(b.name);
  const host = useHost(b.name);
  return (
    <Item render={<li />}>
      <BoardIcon host={host} name={site} />
      <ItemContent>
        <ItemTitle>
          <span className="flex min-w-0 flex-wrap gap-x-2">
            <span>{site}</span>
            {section && <span className="text-text-3">{section}</span>}
          </span>
        </ItemTitle>
      </ItemContent>
      {b.status === "reading" ? (
        <Status status="running">Reading</Status>
      ) : b.status === "done" ? (
        <span className="inline-flex items-center gap-1.5 type-body-sm text-text-2">
          <Icon icon={CheckmarkFilled} className="mark-ok" />
          {b.jobs} jobs
        </span>
      ) : b.status === "failed" ? (
        <span data-status="fail" className="inline-flex items-center gap-1.5 type-body-sm text-fail-text">
          <Icon icon={CloseOutline} />
          Couldn't read
        </span>
      ) : (
        <Status status="queued">Waiting</Status>
      )}
    </Item>
  );
}
