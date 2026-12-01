// The jobs as cards, grouped by result under a heading that says what the group means. A card holds what you
// need to decide at a glance: board, pay, role, company, three checks and the one line that matters. Research
// opens a drawer with every check, the quote behind it, the checker's summary and Apply.

import { useState } from "react";
import { Card, CardFooter } from "@/components/quartz/ui/card";
import { Button } from "@/components/quartz/ui/button";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/quartz/ui/sheet";
import { Icon, Search } from "@/components/quartz/icon";
import { CheckChip } from "../marks.tsx";
import { ApplyLink, Boards, GroupTitle, JobDetail, groupsOf, whyLine, type Row } from "./shared.tsx";

export function CardsLayout({ rows }: { rows: Row[] }) {
  const [showSkipped, setShowSkipped] = useState(!rows.some((r) => r.bucket !== "skip"));
  const [openId, setOpenId] = useState<string>();
  const open = rows.find((r) => r.id === openId);
  return (
    <div className="flex flex-col gap-8">
      {groupsOf(rows).map((g) => (
        <section key={g.bucket} aria-label={g.title} className="flex flex-col gap-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 className="type-heading-sm">
              <GroupTitle bucket={g.bucket} title={g.title} count={g.rows.length} />
            </h2>
            <span className="type-body-sm text-text-3">{g.hint}</span>
          </div>
          {g.bucket === "skip" && !showSkipped ? (
            <Button variant="secondary" size="sm" className="self-start" onClick={() => setShowSkipped(true)}>
              Show {g.rows.length} skipped
            </Button>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {g.rows.map((r) => (
                <JobCard key={r.id} row={r} onResearch={() => setOpenId(r.id)} />
              ))}
            </div>
          )}
        </section>
      ))}

      <Sheet open={!!open} onOpenChange={(o) => !o && setOpenId(undefined)}>
        <SheetContent side="end" className="data-[side=right]:sm:w-160!">
          {open && (
            <>
              <SheetHeader>
                <SheetTitle>{open.role}</SheetTitle>
                <SheetDescription>
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span>{open.company}</span>
                    <Boards row={open} />
                    {open.pay && <span className="tabular-nums">{open.pay}</span>}
                  </span>
                </SheetDescription>
              </SheetHeader>
              <SheetBody>
                <JobDetail row={open} showApply={false} />
              </SheetBody>
              {open.bucket !== "skip" && (
                <SheetFooter>
                  <ApplyLink row={open} primary size="default" />
                </SheetFooter>
              )}
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function JobCard({ row: r, onResearch }: { row: Row; onResearch: () => void }) {
  return (
    <Card aria-label={`${r.role} at ${r.company}`} className="min-w-0">
      <div className="flex flex-1 flex-col gap-2.5 px-4 pt-3.5 pb-3">
        <div className="flex min-w-0 items-center justify-between gap-3 type-body-sm">
          <Boards row={r} />
          {r.pay && <span className="shrink-0 text-text-2 tabular-nums">{r.pay}</span>}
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
        <p className="line-clamp-2 type-body-sm text-text-1">{whyLine(r)}</p>
      </div>
      <CardFooter className="justify-between">
        <Button variant="ghost" size="sm" onClick={onResearch}>
          <Icon icon={Search} size={12} />
          Research
        </Button>
        <ApplyLink row={r} size="sm" />
      </CardFooter>
    </Card>
  );
}
