// Screen 3: what the run found. The jobs in one table grouped by verdict; a row opens the job in the drawer with its
// checks, the quotes behind them, Save and Apply. A Notes panel closes the page, with what the run cost in its header.

import { useMemo } from "react";
import type { RunView } from "../../src/api.ts";
import { DEFAULT_WHERE, phrases } from "../../src/search.ts";
import { cn } from "@/lib/quartz/utils";
import { Button } from "@/components/quartz/ui/button";
import { Alert, AlertDescription, AlertTitle } from "@/components/quartz/ui/alert";
import { PageHeader, PageHeaderActions, PageHeaderContent, PageHeaderRow, PageHeaderTitle } from "@/components/quartz/ui/page-header";
import { Add, Icon, WarningAlt } from "@/components/quartz/icon";
import { Panel, PanelBody, PanelHeader, PanelTitle } from "@/components/quartz/ui/panel";
import { Item } from "@/components/quartz/ui/item";
import { ReserveBoards } from "./ReserveBoards.tsx";
import { modelName, plainBoards } from "./words.ts";
import type { Row } from "./results/shared.tsx";
import { ResultsTable, type CheckColumn } from "./results/ResultsTable.tsx";
import { fromRun } from "@/lib/saved.ts";

/** The notes are the terminal's too; this one points to the report, which the page doesn't link. */
const pageNote = (text: string) => text.replace(/ They're in the report\.$/, "");

/** The check columns, the place one in the words of the run's search. With no place searched, every job fits, so it has none. */
function checkColumns(run: RunView): CheckColumn[] {
  const p = phrases(run.workplaces || run.regions ? { workplaces: run.workplaces ?? [], regions: run.regions ?? [] } : DEFAULT_WHERE);
  return [
    ...(p.off ? [] : [{ id: "location" as const, title: p.yes }]),
    { id: "live", title: "Still open" },
    { id: "role_fit", title: "Fits roles" },
  ];
}

export function Results({ run, onNew }: { run: RunView; onNew: () => void }) {
  const s = run.summary;
  const from = useMemo(() => fromRun(run), [run]);
  const rows: Row[] = useMemo(() => (s?.rows ?? []).map((r, i) => ({ ...r, id: String(i) })), [s]);
  const checks = useMemo(() => checkColumns(run), [run]);

  const failed = !!run.error || s?.lead?.tone === "error";
  const title = failed ? "The run failed" : !s ? "Results" : s.apply ? `${s.apply} job${s.apply === 1 ? "" : "s"} to apply to` : s.maybe ? `${s.maybe} job${s.maybe === 1 ? "" : "s"} to ask about` : "Nothing to apply to this time";

  return (
    <>
      <PageHeader size="sm">
        <PageHeaderRow>
          <PageHeaderContent>
            <PageHeaderTitle>{title}</PageHeaderTitle>
          </PageHeaderContent>
          <PageHeaderActions>
            <Button onClick={onNew}>
              <Icon icon={Add} />
              New run
            </Button>
          </PageHeaderActions>
        </PageHeaderRow>
      </PageHeader>

      {/* The headline says it failed; the alert says why, once. */}
      {failed && (
        <Alert status="fail">
          <AlertTitle>{run.error ?? s?.lead?.text}</AlertTitle>
        </Alert>
      )}
      {s?.lead && s.lead.tone !== "error" && (
        <Alert status={s.lead.tone === "warn" ? "warn" : "neutral"}>
          <AlertTitle>{s.lead.tone === "warn" ? "Stopped early" : "No jobs to show"}</AlertTitle>
          <AlertDescription>{s.lead.text}</AlertDescription>
        </Alert>
      )}
      {s?.movedTo && (
        <Alert status="warn">
          <AlertTitle>Your link moved</AlertTitle>
          <AlertDescription>It opened {s.movedTo} instead, so the jobs below are from there.</AlertDescription>
        </Alert>
      )}

      {rows.length > 0 && <ResultsTable rows={rows} checks={checks} from={from} />}

      {s && (
        <Panel aria-label="This run">
          <PanelHeader>
            <PanelTitle className="shrink-0">{s.notes.length ? "Notes" : "This run"}</PanelTitle>
            <span className="ml-auto flex min-w-0 flex-wrap justify-end gap-x-6 py-2 text-right type-body-sm text-text-2 tabular-nums">
              <span>{s.credits} Context.dev credits</span>
              {s.dollars !== undefined && <span>{`$${s.dollars.toFixed(2)} on ${run.model ? modelName(run.model) : "the model"}`}</span>}
            </span>
          </PanelHeader>
          {s.notes.length > 0 && (
            <PanelBody>
              <ul aria-label="Notes">
                {s.notes.map((n, i) => (
                  // A failed rule check is trouble; every other note is plain.
                  <Item key={i} render={<li />} data-status={n.bad ? "fail" : undefined} className={cn("type-body-sm text-text-2", n.bad && "text-fail-text")}>
                    {n.bad && <Icon icon={WarningAlt} />}
                    <span className="min-w-0 flex-1">{plainBoards(pageNote(n.text), run.boards)}</span>
                  </Item>
                ))}
              </ul>
            </PanelBody>
          )}
          <ReserveBoards names={s.reserve} creditCap={s.creditCap} finished />
        </Panel>
      )}
    </>
  );
}
