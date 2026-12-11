// What outlives a run: the jobs you saved (/saved, kept in this browser) and every past run (/runs, read from runs/ on
// disk). The top bar's menus (Nav.tsx) show the newest of each and link here.

import { useMemo, useState } from "react";
import type { RunEntry } from "../../src/api.ts";
import { levelsLabel } from "../../src/levels.ts";
import { WORKPLACES, regionsLabel } from "../../src/search.ts";
import { Button } from "@/components/quartz/ui/button";
import { Empty, EmptyContent, EmptyHeader, EmptyTitle } from "@/components/quartz/ui/empty-state";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemLink, ItemMeta, ItemTitle } from "@/components/quartz/ui/item";
import { PageHeader, PageHeaderContent, PageHeaderRow, PageHeaderTitle } from "@/components/quartz/ui/page-header";
import { linkTo, navigate, runPath } from "@/lib/route.ts";
import { useSavedJobs } from "@/lib/saved.ts";
import { pickSummary } from "./search-bar.tsx";
import { CardsLayout } from "./results/CardsLayout.tsx";
import type { Row } from "./results/shared.tsx";

/** "Dec 4, 15:51" */
export const when = (at: string) => new Date(at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** A run's roles, or what a terminal run without any searched. */
export const runRoles = (r: RunEntry) => (r.roles.length ? r.roles.join(", ") : "Your profile's roles");

/** What it found, in a few words. A run still going or interrupted says so first. */
export const runResult = (r: RunEntry) => (r.status === "running" ? "Running" : r.status === "interrupted" ? `Interrupted, ${runFound(r).toLowerCase()}` : r.failed ? "Failed" : runFound(r));

/** Where a run opens: a run still going is the home page's. */
export const runLink = (r: RunEntry) => (r.status === "running" ? "/" : runPath(r.dir));

const runFound = (r: RunEntry) => [r.apply && `${r.apply} to apply`, r.maybe && `${r.maybe} to ask`].filter(Boolean).join(", ") || "Nothing to apply to";

export function SavedPage() {
  const saved = useSavedJobs();
  const rows: Row[] = useMemo(() => saved.map((j) => ({ ...j.job, id: j.url })), [saved]);
  const from = useMemo(() => new Map(saved.map((j) => [j.url, j.from])), [saved]);
  return (
    <>
      <PageHeader size="sm">
        <PageHeaderRow>
          <PageHeaderContent>
            <PageHeaderTitle>Saved jobs</PageHeaderTitle>
          </PageHeaderContent>
        </PageHeaderRow>
      </PageHeader>
      {rows.length ? (
        <CardsLayout rows={rows} fromOf={(r) => from.get(r.url)} />
      ) : (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>No saved jobs</EmptyTitle>
          </EmptyHeader>
          <EmptyContent>
            <Button variant="secondary" nativeButton={false} render={<a {...linkTo("/")} />}>
              Find jobs
            </Button>
          </EmptyContent>
        </Empty>
      )}
    </>
  );
}

/** `onAgain` fills the home page's search with a run's roles, level, place and boards. */
/** The page opens on the newest runs; one button shows the rest. */
const FIRST = 20;

export function RunsPage({ runs, onAgain }: { runs?: RunEntry[]; onAgain: (r: RunEntry) => void }) {
  const [all, setAll] = useState(false);
  const shown = runs && !all ? runs.slice(0, FIRST) : runs;
  return (
    <>
      <PageHeader size="sm">
        <PageHeaderRow>
          <PageHeaderContent>
            <PageHeaderTitle>Past runs</PageHeaderTitle>
          </PageHeaderContent>
        </PageHeaderRow>
      </PageHeader>
      {!runs ? (
        <p className="type-body text-text-3">Loading the runs.</p>
      ) : runs.length ? (
        <div className="flex flex-col items-start gap-4">
          <ItemGroup aria-label="Past runs" className="w-full">
            {shown!.map((r) => (
              <RunRow key={r.dir} run={r} onAgain={() => onAgain(r)} />
            ))}
          </ItemGroup>
          {shown!.length < runs.length && (
            <Button variant="secondary" onClick={() => setAll(true)}>
              Show all runs
            </Button>
          )}
        </div>
      ) : (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>No runs yet</EmptyTitle>
          </EmptyHeader>
          <EmptyContent>
            <Button variant="secondary" onClick={() => navigate("/")}>
              Find jobs
            </Button>
          </EmptyContent>
        </Empty>
      )}
    </>
  );
}

function RunRow({ run: r, onAgain }: { run: RunEntry; onAgain: () => void }) {
  return (
    <Item>
      <ItemContent>
        <ItemTitle>
          <ItemLink {...linkTo(runLink(r))}>{runRoles(r)}</ItemLink>
        </ItemTitle>
        <ItemDescription>
          <span className="flex flex-wrap gap-x-4">
            <span>{levelsLabel(r.levels)}</span>
            <span>{pickSummary(r.workplaces, WORKPLACES, "Any workplace", "workplaces")}</span>
            <span>{regionsLabel(r.regions)}</span>
            {/* Runs from before the boards were kept have none to count. */}
            {r.boards.length > 0 && (
              <span className="tabular-nums">
                {r.boards.length} board{r.boards.length === 1 ? "" : "s"}
              </span>
            )}
            <span>{r.stopped && !r.failed ? `Stopped early, ${runResult(r).toLowerCase()}` : runResult(r)}</span>
            {/* The row drops its time column when it is narrow (a phone); the time moves here. */}
            <span className="tabular-nums @xl/item:hidden">{when(r.at)}</span>
          </span>
        </ItemDescription>
      </ItemContent>
      <ItemMeta className="tabular-nums">{when(r.at)}</ItemMeta>
      {/* A terminal run that used the profile's roles has no search to fill in. */}
      {r.roles.length > 0 && r.boards.length > 0 && (
        <ItemActions>
          <Button variant="ghost" size="sm" onClick={onAgain}>
            Search again
          </Button>
        </ItemActions>
      )}
    </Item>
  );
}
