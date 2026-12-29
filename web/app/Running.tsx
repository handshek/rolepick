// Screen 2: the run as it goes, on the same container as the top bar. The three stages on one strip, then each picked job as it is checked, then the boards.
// A run the server stopped mid-way (a crash, a restart) shows here too, where it stopped, with Resume.

import { useState } from "react";
import type { RunView, State } from "../../src/api.ts";
import type { BoardProgress, JobProgress, Progress as RunProgress } from "../../src/progress.ts";
import { api } from "@/lib/api.ts";
import { Button } from "@/components/quartz/ui/button";
import { Panel, PanelBody, PanelHeader, PanelMeta, PanelTitle } from "@/components/quartz/ui/panel";
import { Item, ItemContent, ItemDescription } from "@/components/quartz/ui/item";
import { Status } from "@/components/quartz/ui/status";
import { Progress } from "@/components/quartz/ui/progress";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/quartz/ui/alert";
import { PageHeader, PageHeaderActions, PageHeaderContent, PageHeaderRow, PageHeaderTitle } from "@/components/quartz/ui/page-header";
import { ReserveBoards } from "./ReserveBoards.tsx";
import { boardParts, plainBoards, RESULT } from "./words.ts";
import { BoardIcon, ResultIcon } from "./marks.tsx";
import { useHost } from "./results/shared.tsx";
import { Icon, CheckmarkFilled, CloseOutline } from "@/components/quartz/icon";
import type { Bucket } from "../../src/types.ts";

/** "12,847" */
const count = (n: number) => n.toLocaleString("en-US");
const plural = (n: number, one: string, more = `${one}s`) => `${count(n)} ${n === 1 ? one : more}`;

const STEPS: RunProgress["step"][] = ["boards", "shortlist", "checks", "finished"];

type StageId = "boards" | "shortlist" | "checks";
/** One step of the run on the strip. `total` null: no count yet, the bar slides. */
export type Stage = { id: StageId; label: string; done: number; total: number | null; state: "waiting" | "running" | "done"; word: string };

/** progress.ts writes "?" for a job whose board gave no company. */
const companyOf = (j: JobProgress) => (j.company === "?" ? "" : j.company);
const finished = (j: JobProgress) => j.status === "done" || j.status === "failed";
const read = (b: BoardProgress) => b.status === "done" || b.status === "failed";

export function stagesOf(p: RunProgress): Stage[] {
  const at = STEPS.indexOf(p.step);
  const state = (id: StageId): Stage["state"] => (STEPS.indexOf(id) < at ? "done" : STEPS.indexOf(id) === at ? "running" : "waiting");
  const boards = state("boards");
  const shortlist = state("shortlist");
  const checks = state("checks");
  const boardsRead = p.boards.filter(read).length;
  const checked = p.jobs.filter(finished).length;
  return [
    { id: "boards", label: "Boards", done: boardsRead, total: p.boards.length, state: boards, word: boards === "done" ? plural(p.found ?? 0, "job") : `${boardsRead} of ${p.boards.length}` },
    { id: "shortlist", label: "Shortlist", done: shortlist === "done" ? 1 : 0, total: shortlist === "running" ? null : 1, state: shortlist, word: shortlist === "done" ? `${p.shortlist?.picked ?? 0} picked` : shortlist === "running" ? "Picking" : "" },
    { id: "checks", label: "Checks", done: checked, total: p.jobs.length, state: checks, word: checks === "waiting" ? "" : `${checked} of ${p.jobs.length}` },
  ];
}

/** "About 2 min left", once a check has finished and set the pace. */
export function timeLeft(p: RunProgress, now: number): string | undefined {
  if (p.step !== "checks" || p.endsAt === undefined || p.jobs.every(finished)) return undefined;
  const ms = p.endsAt - now;
  return ms < 60_000 ? "Under a minute left" : `About ${Math.round(ms / 60_000)} min left`;
}

/** The stream: jobs being checked first, then the finished ones newest first. Waiting jobs come apart, for one row. */
export function feedOf(jobs: JobProgress[]) {
  const checking = jobs.filter((j) => j.status === "checking");
  const done = jobs.filter(finished).sort((a, b) => ("at" in b ? b.at : 0) - ("at" in a ? a.at : 0));
  return { rows: [...checking, ...done], waiting: jobs.filter((j) => j.status === "waiting") };
}

function title(run: RunView): string {
  const p = run.progress;
  if (run.status === "interrupted")
    return p.step === "checks" ? `${count(p.jobs.filter(finished).length)} of ${plural(p.jobs.length, "job")} checked` : `${count(p.boards.filter(read).length)} of ${plural(p.boards.length || run.boards.length, "board")} read`;
  if (p.step === "boards") return `Reading ${plural(p.boards.length || run.boards.length, "board")}`;
  if (p.step === "shortlist") return `Reading ${plural(p.shortlist?.considered ?? 0, "title")}`;
  return `Checking ${plural(p.jobs.length, "job")}`;
}

export function Running({ run, onResumed }: { run: RunView; onResumed: (s: State) => void }) {
  const p = run.progress;
  const [stopping, setStopping] = useState(false);
  const isStopping = stopping || !!run.stopping;
  const interrupted = run.status === "interrupted";

  return (
    <div className="flex flex-col gap-6">
      <PageHeader size="sm">
        <PageHeaderRow>
          <PageHeaderContent>
            <PageHeaderTitle>{title(run)}</PageHeaderTitle>
          </PageHeaderContent>
          {!interrupted && (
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
          )}
        </PageHeaderRow>
      </PageHeader>

      {interrupted && run.dir && <Interrupted dir={run.dir} onResumed={onResumed} />}

      <StageStrip run={run} />

      {p.warnings.length > 0 && (
        <Alert status="warn">
          <AlertTitle>{p.warnings.length === 1 ? "One thing went wrong" : `${p.warnings.length} things went wrong`}</AlertTitle>
          <AlertDescription>
            <ul className="flex flex-col gap-1">
              {p.warnings.map((w, i) => (
                <li key={i}>{plainBoards(w, run.boards)}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}

      {p.jobs.length > 0 && <Checks jobs={p.jobs} boards={run.boards} />}
      <Boards boards={p.boards} reserve={p.reserve} creditCap={run.creditCap} />
    </div>
  );
}

function Interrupted({ dir, onResumed }: { dir: string; onResumed: (s: State) => void }) {
  const [resuming, setResuming] = useState(false);
  const [error, setError] = useState<string>();
  return (
    <Alert status="warn">
      <AlertTitle>Run interrupted</AlertTitle>
      {error && <AlertDescription>{error}</AlertDescription>}
      <AlertAction>
        <Button
          pending={resuming}
          pendingLabel="Resuming"
          onClick={() => {
            setResuming(true);
            setError(undefined);
            api.resumeRun(dir).then(onResumed, (e: Error) => {
              setResuming(false);
              setError(e.message);
            });
          }}
        >
          Resume
        </Button>
      </AlertAction>
    </Alert>
  );
}

function StageStrip({ run }: { run: RunView }) {
  const still = run.status === "interrupted";
  const left = timeLeft(run.progress, Date.now());
  return (
    <section aria-label="Progress" className="grid grid-cols-1 gap-px bg-line-row frame sm:grid-cols-[1fr_1fr_1.3fr_auto]">
      {stagesOf(run.progress).map((s) => (
        <div key={s.id} className="flex min-w-0 flex-col justify-center gap-3 bg-page px-4 py-3.5">
          <div className="flex items-center justify-between gap-3">
            <span className="type-label">{s.label}</span>
            <StageWord stage={s} still={still} />
          </div>
          <Progress aria-label={s.label} value={s.total === null ? (still ? 0 : null) : s.done} max={s.total || 1} className={s.state === "done" ? "[--accent-line:var(--hue-5-line)]" : undefined} />
        </div>
      ))}
      <div className="flex min-w-0 flex-col justify-center gap-1 bg-page px-4 py-3 type-body-sm data sm:min-w-40">
        {left && <span>{left}</span>}
        <span className="text-text-2">
          {run.credits} of {run.creditCap} Context.dev credits
        </span>
      </div>
    </section>
  );
}

/** `still`: the run isn't going, so the stage it stopped in doesn't animate. */
function StageWord({ stage, still }: { stage: Stage; still: boolean }) {
  if (stage.state === "running") return still ? <span className="type-body-sm text-text-2 data">{stage.word}</span> : <Status status="running">{stage.word}</Status>;
  if (stage.state === "done")
    return (
      <span className="inline-flex items-center gap-1.5 type-body-sm text-text-2 data">
        <Icon icon={CheckmarkFilled} className="mark-ok" />
        {stage.word}
      </span>
    );
  return null;
}

const TALLY: { bucket: Bucket; word: (n: number) => string }[] = [
  { bucket: "apply", word: (n) => `${n} to apply` },
  { bucket: "maybe", word: (n) => `${n} to ask` },
  { bucket: "skip", word: (n) => `${n} skipped` },
];

function Checks({ jobs, boards }: { jobs: JobProgress[]; boards: string[] }) {
  const { rows, waiting } = feedOf(jobs);
  const tally = TALLY.map((t) => ({ ...t, n: jobs.filter((j) => j.status === "done" && j.bucket === t.bucket).length })).filter((t) => t.n);
  return (
    <Panel aria-label="Checks">
      <PanelHeader>
        <PanelTitle>Checks</PanelTitle>
        <PanelMeta>{jobs.length}</PanelMeta>
        <span className="ml-auto flex flex-wrap justify-end gap-x-4 type-body-sm text-text-2 data">
          {tally.map((t) => (
            <span key={t.bucket} className={`inline-flex items-center gap-1.5 ${t.bucket === "skip" ? "text-text-3" : ""}`}>
              <ResultIcon bucket={t.bucket} />
              {t.word(t.n)}
            </span>
          ))}
        </span>
      </PanelHeader>
      <PanelBody>
        <ul aria-label="Checks" aria-live="polite">
          {rows.map((j) => (
            <FeedRow key={j.url} job={j} board={j.board ?? boards[0] ?? ""} />
          ))}
          {waiting.length > 0 && (
            <Item render={<li />} className="items-start type-body-sm text-text-3">
              <span className="w-26 shrink-0 max-sm:basis-full">{waiting.length} waiting</span>
              <span className="flex min-w-0 flex-1 flex-wrap gap-x-6 gap-y-1">
                {waiting.map((j) => (
                  <span key={j.url}>{companyOf(j) ? `${j.role} at ${companyOf(j)}` : j.role}</span>
                ))}
              </span>
            </Item>
          )}
        </ul>
      </PanelBody>
    </Panel>
  );
}

function FeedRow({ job, board }: { job: JobProgress; board: string }) {
  const host = useHost(board);
  const line = job.status === "checking" ? job.activity : job.status === "done" ? job.why : job.status === "failed" ? job.error : "";
  return (
    <Item render={<li />} className="items-start">
      <span className="flex h-(--line-box) w-26 shrink-0 items-center type-label max-sm:basis-full">
        <JobMark job={job} />
      </span>
      <ItemContent>
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          <span className="type-label">{job.role}</span>
          {companyOf(job) && <span className="type-body-sm text-text-2">{companyOf(job)}</span>}
        </span>
        {line && <ItemDescription>{line}</ItemDescription>}
      </ItemContent>
      <BoardIcon host={host} name={boardParts(board).site} className="mt-0.5" />
    </Item>
  );
}

function JobMark({ job }: { job: JobProgress }) {
  if (job.status === "checking") return <Status status="running">Checking</Status>;
  if (job.status === "done")
    return (
      <span className="inline-flex items-center gap-1.5">
        <ResultIcon bucket={job.bucket} />
        <span className={job.bucket === "skip" ? "text-text-3" : undefined}>{RESULT[job.bucket].word}</span>
      </span>
    );
  if (job.status === "failed")
    return (
      <span data-status="fail" className="inline-flex items-center gap-1.5 text-fail-text">
        <Icon icon={CloseOutline} />
        Failed
      </span>
    );
  return null;
}

function Boards({ boards, reserve, creditCap }: { boards: BoardProgress[]; reserve?: string[]; creditCap: number }) {
  if (!boards.length) return null;
  return (
    <Panel aria-label="Boards">
      <PanelHeader>
        <PanelTitle>Boards</PanelTitle>
        <PanelMeta>
          {boards.filter(read).length} of {boards.length} read
        </PanelMeta>
      </PanelHeader>
      <PanelBody>
        <ul aria-label="Boards" className="grid gap-px bg-line-row sm:grid-cols-2">
          {boards.map((b) => (
            <li key={b.name} className="flex bg-page">
              <BoardRow b={b} names={boards.map((x) => x.name)} />
            </li>
          ))}
          {boards.length % 2 === 1 && <li aria-hidden className="bg-page max-sm:hidden" />}
        </ul>
        <ReserveBoards names={reserve} creditCap={creditCap} />
      </PanelBody>
    </Panel>
  );
}

function BoardRow({ b, names }: { b: BoardProgress; names: string[] }) {
  const { site, section } = boardParts(b.name);
  const host = useHost(b.name);
  return (
    <Item className="gap-x-3">
      <BoardIcon host={host} name={site} />
      {/* A failed row's name keeps its width (flex-basis auto, no shrink): a long error then wraps onto its own line
          instead of squeezing the name to initials ("W B."). */}
      <ItemContent className={b.status === "failed" ? "flex-auto shrink-0" : undefined}>
        <span className="flex min-w-0 flex-wrap gap-x-2 type-label">
          <span className="max-w-full truncate">{site}</span>
          {section && <span className="max-w-full truncate text-text-3">{section}</span>}
        </span>
      </ItemContent>
      {b.status === "reading" ? (
        <Status status="running">Reading</Status>
      ) : b.status === "done" ? (
        <span className="inline-flex items-center gap-1.5 type-body-sm text-text-2 data">
          <Icon icon={CheckmarkFilled} className="mark-ok" />
          {plural(b.jobs, "job")}
        </span>
      ) : b.status === "failed" ? (
        <span data-status="fail" className="inline-flex max-w-full min-w-0 items-start gap-1.5 type-body-sm text-fail-text">
          <Icon icon={CloseOutline} className="mt-0.5 shrink-0" />
          <span className="min-w-0">Couldn't read, {plainBoards(b.error, names)}</span>
        </span>
      ) : (
        <Status status="queued">Waiting</Status>
      )}
    </Item>
  );
}
