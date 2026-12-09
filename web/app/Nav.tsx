// The top bar's two menus, their buttons joined in one button group: saved jobs (the briefcase) and past runs (the clock).
// Each lists the newest few and ends in a link to its page, /saved or /runs.

import type { RunEntry } from "../../src/api.ts";
import { Button } from "@/components/quartz/ui/button";
import { ButtonGroup } from "@/components/quartz/ui/button-group";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuLinkItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/quartz/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/quartz/ui/tooltip";
import { Briefcase, Icon, Time } from "@/components/quartz/icon";
import { linkTo, runPath } from "@/lib/route.ts";
import { useSavedJobs, type SavedJob } from "@/lib/saved.ts";
import { ResultIcon } from "./marks.tsx";
import { runResult, runRoles, when } from "./History.tsx";

const SHOWN = 8;

export function NavMenus({ runs, onRuns, onJob }: { runs?: RunEntry[]; onRuns: () => void; onJob: (j: SavedJob) => void }) {
  return (
    <TooltipProvider>
      <ButtonGroup aria-label="Saved jobs and past runs">
        <SavedMenu onJob={onJob} />
        <RunsMenu runs={runs} onOpen={onRuns} />
      </ButtonGroup>
    </TooltipProvider>
  );
}

/** The menu's icon button, named by its tooltip. A cell of the group, so it renders straight into it, 36px wide. */
function MenuButton({ icon, label }: { icon: typeof Time; label: string }) {
  return (
    <Tooltip>
      <TooltipTrigger render={<DropdownMenuTrigger render={<Button variant="secondary" size="icon-sm" className="w-9" />} />}>
        <Icon icon={icon} />
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}

const twoLines = "flex-col items-start gap-0.5";

function SavedMenu({ onJob }: { onJob: (j: SavedJob) => void }) {
  const saved = useSavedJobs();
  return (
    <DropdownMenu modal={false}>
      <MenuButton icon={Briefcase} label="Show saved jobs" />
      <DropdownMenuContent align="end" className="w-80">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Saved jobs</DropdownMenuLabel>
          {saved.length ? (
            saved.slice(0, SHOWN).map((j) => (
              <DropdownMenuItem key={j.url} onClick={() => onJob(j)} className="items-start">
                <ResultIcon bucket={j.job.bucket} className="mt-0.5" />
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="truncate">{j.job.role}</span>
                  <span className="truncate type-body-sm text-text-2">{j.job.company}</span>
                </span>
              </DropdownMenuItem>
            ))
          ) : (
            <DropdownMenuItem disabled>No saved jobs</DropdownMenuItem>
          )}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuLinkItem closeOnClick {...linkTo("/saved")}>View all saved jobs{saved.length > SHOWN ? ` (${saved.length})` : ""}</DropdownMenuLinkItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function RunsMenu({ runs, onOpen }: { runs?: RunEntry[]; onOpen: () => void }) {
  return (
    <DropdownMenu modal={false} onOpenChange={(open) => open && onOpen()}>
      <MenuButton icon={Time} label="Show past runs" />
      <DropdownMenuContent align="end" className="w-80">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Past runs</DropdownMenuLabel>
          {!runs ? (
            <DropdownMenuItem disabled>Loading the runs</DropdownMenuItem>
          ) : runs.length ? (
            runs.slice(0, SHOWN).map((r) => (
              <DropdownMenuLinkItem closeOnClick key={r.dir} {...linkTo(runPath(r.dir))} className={twoLines}>
                <span className="w-full truncate">{runRoles(r)}</span>
                <span className="flex w-full justify-between gap-3 type-body-sm text-text-2">
                  <span className="truncate">{runResult(r)}</span>
                  <span className="shrink-0 tabular-nums">{when(r.at)}</span>
                </span>
              </DropdownMenuLinkItem>
            ))
          ) : (
            <DropdownMenuItem disabled>No runs yet</DropdownMenuItem>
          )}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuLinkItem closeOnClick {...linkTo("/runs")}>View all runs{runs && runs.length > SHOWN ? ` (${runs.length})` : ""}</DropdownMenuLinkItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
