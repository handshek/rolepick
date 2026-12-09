// The jobs as cards, grouped by result under a heading per result. A card holds what you
// need to decide at a glance: board, pay, role, company, three checks and the one line that matters. Findings
// opens a drawer with every check, the quote behind it, the checker's summary, Save and Apply.

import { useState } from "react";
import { Card, CardFooter } from "@/components/quartz/ui/card";
import { Button } from "@/components/quartz/ui/button";
import { Icon, Search } from "@/components/quartz/icon";
import { CheckChip } from "../marks.tsx";
import type { SavedFrom } from "@/lib/saved.ts";
import { ApplyLink, Boards, GroupTitle, JobSheet, SaveButton, groupsOf, whyLine, type Row } from "./shared.tsx";

/** `fromOf` names the run each job came from, kept with it when saved. */
export function CardsLayout({ rows, fromOf }: { rows: Row[]; fromOf: (r: Row) => SavedFrom | undefined }) {
  const [showSkipped, setShowSkipped] = useState(!rows.some((r) => r.bucket !== "skip"));
  const [openId, setOpenId] = useState<string>();
  const open = rows.find((r) => r.id === openId);
  return (
    <div className="flex flex-col gap-8">
      {groupsOf(rows).map((g) => (
        <section key={g.bucket} aria-label={g.title} className="flex flex-col gap-3">
          <h2 className="type-heading-sm">
            <GroupTitle bucket={g.bucket} title={g.title} count={g.rows.length} />
          </h2>
          {g.bucket === "skip" && !showSkipped ? (
            <Button variant="secondary" size="sm" className="self-start" onClick={() => setShowSkipped(true)}>
              Show {g.rows.length} skipped
            </Button>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {g.rows.map((r) => (
                <JobCard key={r.id} row={r} from={fromOf(r)} onFindings={() => setOpenId(r.id)} />
              ))}
            </div>
          )}
        </section>
      ))}

      <JobSheet row={open} from={open && fromOf(open)} onClose={() => setOpenId(undefined)} />
    </div>
  );
}

function JobCard({ row: r, from, onFindings }: { row: Row; from?: SavedFrom; onFindings: () => void }) {
  return (
    <Card aria-label={`${r.role} at ${r.company}`} className="min-w-0">
      <div className="flex flex-1 flex-col gap-2.5 px-4 pt-3.5 pb-3">
        <div className="flex min-w-0 items-center justify-between gap-3 type-body-sm">
          <Boards row={r} />
          {/* Board and pay share the line and both give way; the drawer has all of each. */}
          {r.pay && <span className="min-w-0 truncate text-text-2 tabular-nums">{r.pay}</span>}
        </div>
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="line-clamp-2 type-heading-xs">{r.role}</span>
          <span className="truncate type-body-sm text-text-2">{r.company}</span>
        </div>
        <div className="flex flex-wrap gap-x-3 gap-y-1">
          {r.checks
            .filter((c) => c.id !== "pay")
            .map((c) => (
              <CheckChip key={c.id} check={c} />
            ))}
        </div>
        <p className="line-clamp-2 type-body-sm wrap-anywhere text-text-1">{whyLine(r)}</p>
      </div>
      <CardFooter className="justify-between">
        <Button variant="ghost" size="sm" onClick={onFindings}>
          <Icon icon={Search} size={12} />
          Findings
        </Button>
        <span className="flex items-center gap-1">
          <SaveButton row={r} from={from} />
          <ApplyLink row={r} size="sm" />
        </span>
      </CardFooter>
    </Card>
  );
}
