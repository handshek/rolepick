// Screen 3: what the run found. The jobs as cards grouped by result; Findings on a card opens the checks,
// the quotes behind them and Apply.

import { useMemo } from "react";
import type { RunView } from "../../src/api.ts";
import { cn } from "@/lib/quartz/utils";
import { Button } from "@/components/quartz/ui/button";
import { Panel, PanelBody, PanelHeader, PanelMeta, PanelTitle } from "@/components/quartz/ui/panel";
import { Alert, AlertDescription, AlertTitle } from "@/components/quartz/ui/alert";
import { PageHeader, PageHeaderActions, PageHeaderContent, PageHeaderDescription, PageHeaderRow, PageHeaderStat, PageHeaderStats, PageHeaderTitle } from "@/components/quartz/ui/page-header";
import { Icon, WarningAlt } from "@/components/quartz/icon";
import { boardParts, clock } from "./words.ts";
import type { Row } from "./results/shared.tsx";
import { CardsLayout } from "./results/CardsLayout.tsx";

/** "Himalayas · Open to India" → "Himalayas (Open to India)" inside a note. */
function plainBoards(text: string, names: string[]) {
  for (const n of names) {
    const { site, section } = boardParts(n);
    if (section && n.includes(" · ")) text = text.split(n).join(`${site} (${section})`);
  }
  return text;
}

export function Results({ run, onNew }: { run: RunView; onNew: () => void }) {
  const s = run.summary;
  const rows: Row[] = useMemo(() => (s?.rows ?? []).map((r, i) => ({ ...r, id: String(i) })), [s]);

  const title = !s ? "Results" : s.apply ? `${s.apply} job${s.apply === 1 ? "" : "s"} to apply to` : s.maybe ? `${s.maybe} job${s.maybe === 1 ? "" : "s"} to ask about` : "Nothing to apply to this time";

  return (
    <>
      <PageHeader>
        <PageHeaderRow>
          <PageHeaderContent>
            <PageHeaderTitle>{title}</PageHeaderTitle>
            {s && (
              <PageHeaderDescription>
                {run.roles?.length ? `Looked for ${run.roles.join(", ")}.` : "Looked for the roles in your profile."} Read {s.jobs} jobs on {s.boards} board{s.boards === 1 ? "" : "s"} and checked {s.checked}.
              </PageHeaderDescription>
            )}
          </PageHeaderContent>
          <PageHeaderActions>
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

      {rows.length > 0 && <CardsLayout rows={rows} />}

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
                  <li key={i} data-status={failed ? "fail" : undefined} className={cn("flex gap-2.5 px-3 py-2.5 rule-row type-body-sm text-text-2", failed && "text-fail-text")}>
                    {failed && <Icon icon={WarningAlt} className="mt-0.5" />}
                    <span>{plainBoards(n.text, run.boards)}</span>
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
