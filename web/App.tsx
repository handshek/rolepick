// The whole page: pick boards, watch the run, read the results. Three views, one at a time.

import { useEffect, useState, type ReactNode } from "react";
import { AlertTriangle, ChevronDown, ChevronRight, CircleAlert, X } from "lucide-react";
import type { BoardRow, RunView, State } from "../src/api.ts";
import type { SummaryRow } from "../src/summary.ts";
import type { Bucket } from "../src/types.ts";
import { estimateCredits } from "../src/estimate.ts";
import { api, watchRun } from "@/lib/api.ts";
import { cn } from "@/lib/utils.ts";
import { Button } from "@/components/ui/button.tsx";
import { Checkbox } from "@/components/ui/checkbox.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Label } from "@/components/ui/label.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table.tsx";

export function App() {
  const [state, setState] = useState<State>();
  const [run, setRun] = useState<RunView | null>(null);
  const [setup, setSetup] = useState(false);
  const [loadError, setLoadError] = useState<string>();

  useEffect(() => {
    api.state().then((s) => {
      setState(s);
      setRun(s.run ?? null);
    }, (e: Error) => setLoadError(e.message));
    return watchRun(setRun);
  }, []);

  // A finished run changes each board's "last" result.
  const done = run?.status === "done";
  useEffect(() => {
    if (done) api.state().then(setState, () => {});
  }, [done, run?.id]);

  let body: ReactNode;
  if (loadError) body = <Alert tone="fail">Couldn't reach job-screener: {loadError}. Is `job-screener web` still running?</Alert>;
  else if (!state) body = <p className="text-text-3">Loading.</p>;
  else if (run && !setup) body = run.status === "running" ? <Running run={run} /> : <Results run={run} onNew={() => setSetup(true)} />;
  else
    body = (
      <Setup
        state={state}
        onState={setState}
        hasResults={!!run && run.status === "done"}
        onBack={() => setSetup(false)}
        onStarted={(s) => {
          setState(s);
          setRun(s.run ?? null);
          setSetup(false);
        }}
      />
    );

  return (
    <main className="mx-auto flex max-w-[880px] flex-col gap-8 px-4 py-10 sm:px-6">
      <header className="flex flex-col gap-1">
        <h1 className="type-heading">Job screener</h1>
        <p className="text-text-3">Reads job boards and sorts the jobs into apply, ask about and skip.</p>
      </header>
      {body}
    </main>
  );
}

// ---------------------------------------------------------------- setup

function Setup({ state, onState, onStarted, hasResults, onBack }: { state: State; onState: (s: State) => void; onStarted: (s: State) => void; hasResults: boolean; onBack: () => void }) {
  const [ticked, setTicked] = useState(() => new Set(state.boards.filter((b) => b.selected).map((b) => b.url)));
  const [roles, setRoles] = useState("");
  const [fresh, setFresh] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string>();
  const n = state.boards.filter((b) => ticked.has(b.url)).length;
  const { maxJobs, maxCredits, cacheOnly } = state.settings;
  const roleList = roles.split(",").map((r) => r.trim()).filter(Boolean);

  const toggle = (url: string, on: boolean) => setTicked((t) => {
    const next = new Set(t);
    if (on) next.add(url);
    else next.delete(url);
    return next;
  });

  const start = async () => {
    setStarting(true);
    setError(undefined);
    try {
      onStarted(await api.start(state.boards.filter((b) => ticked.has(b.url)).map((b) => b.url), roleList, fresh));
    } catch (e) {
      setError((e as Error).message);
      setStarting(false);
    }
  };

  return (
    <div className="enter flex flex-col gap-3">
      <Card>
        <CardHead title="Boards">
          <span className="type-body-sm text-text-3 tabular">{n} of {state.boards.length} ticked</span>
          <Button variant="ghost" size="sm" onClick={() => setTicked(n === state.boards.length ? new Set() : new Set(state.boards.map((b) => b.url)))}>
            {n === state.boards.length ? "Clear all" : "Tick all"}
          </Button>
        </CardHead>
        <ul className="px-1 pb-1">
          {state.boards.map((b) => (
            <BoardItem
              key={b.url}
              board={b}
              ticked={ticked.has(b.url)}
              onTick={(on) => toggle(b.url, on)}
              onRemove={async () => {
                try {
                  onState(await api.removeBoard(b.url));
                  toggle(b.url, false);
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
            />
          ))}
        </ul>
        <AddBoard
          onAdded={(s, url) => {
            onState(s);
            toggle(url, true);
          }}
        />
      </Card>

      <Card>
        <div className="flex flex-col gap-2 p-4">
          <Label htmlFor="roles">Roles for this run</Label>
          <Input id="roles" value={roles} onChange={(e) => setRoles(e.target.value)} autoComplete="off" />
          <p className="type-body-sm text-text-3">Separate roles with commas. Leave it empty to use your profile: {state.roles.join("; ")}.</p>
        </div>
        <div className="flex items-start gap-3 border-t border-line-row px-4 py-3">
          <Checkbox id="fresh" className="mt-0.5" checked={fresh} onCheckedChange={(v) => setFresh(v === true)} />
          <label htmlFor="fresh" className="flex cursor-pointer flex-col gap-0.5">
            <span className="type-label">Check earlier jobs again</span>
            <span className="type-body-sm text-text-3">Jobs checked in the last 14 days are skipped unless you tick this.</span>
          </label>
        </div>
      </Card>

      {error && <Alert tone="fail">{error}</Alert>}

      <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button size="lg" disabled={!n || starting} onClick={start}>
          {starting && <Arc />}
          {n ? `Screen ${n} board${n === 1 ? "" : "s"}` : "Tick a board to start"}
        </Button>
        <p className="type-body-sm text-text-3">
          Checks up to {maxJobs} jobs. {cacheOnly ? "Cache only, no credits." : `About ${estimateCredits(n, maxJobs, maxCredits)} credits, ${maxCredits} at most.`}
        </p>
        {hasResults && (
          <Button variant="ghost" className="ml-auto" onClick={onBack}>
            Back to results
          </Button>
        )}
      </div>
    </div>
  );
}

function BoardItem({ board: b, ticked, onTick, onRemove }: { board: BoardRow; ticked: boolean; onTick: (on: boolean) => void; onRemove: () => void }) {
  const id = `b-${b.url}`;
  return (
    <li className={cn("group flex min-h-14 items-center gap-3 rounded-soft px-3 py-2 transition-colors duration-120 hover:bg-hover", ticked && "bg-selected/50 hover:bg-selected")}>
      <Checkbox id={id} checked={ticked} onCheckedChange={(v) => onTick(v === true)} />
      <label htmlFor={id} className="flex min-w-0 flex-1 cursor-pointer flex-col gap-0.5">
        <span className="type-label">{b.name}</span>
        <span className="truncate type-body-sm text-text-3">{b.note ?? (b.own ? `Your board, ${hostOf(b.url)}` : hostOf(b.url))}</span>
      </label>
      {b.last && <span className="hidden shrink-0 type-body-sm text-text-3 sm:block">{b.last.replace(/ · /g, ", ").replace(/^last/, "Last")}</span>}
      {b.own && (
        <Button variant="ghost" size="icon-sm" aria-label={`Remove ${b.name}`} onClick={onRemove}>
          <X />
        </Button>
      )}
    </li>
  );
}

function AddBoard({ onAdded }: { onAdded: (s: State, url: string) => void }) {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<{ url: string; name: string; jobs: number }>();
  const [error, setError] = useState<string>();

  const tryIt = async () => {
    setBusy(true);
    setError(undefined);
    setFound(undefined);
    try {
      setFound(await api.tryBoard(url));
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };
  const add = async () => {
    if (!found) return;
    try {
      onAdded(await api.addBoard(found.url, found.jobs), found.url);
      setUrl("");
      setFound(undefined);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <form
      className="flex flex-col gap-2 border-t border-line-row p-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (url.trim() && !busy) tryIt();
      }}
    >
      <Label htmlFor="add-board">Add your own board</Label>
      <div className="flex gap-2">
        <Input id="add-board" inputMode="url" autoComplete="off" spellCheck={false} value={url} onChange={(e) => (setUrl(e.target.value), setFound(undefined), setError(undefined))} />
        <Button type="submit" variant="secondary" disabled={!url.trim() || busy}>
          {busy && <Arc />}
          {busy ? "Reading" : "Try it"}
        </Button>
      </div>
      {!found && !error && <p className="type-body-sm text-text-3">Paste a page that lists jobs, like a category or a search. Trying it costs at most 1 credit.</p>}
      {error && <p className="type-body-sm text-fail-text">{error}</p>}
      {found && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <p className="type-body-sm text-text-2">
            {found.jobs ? `Found ${found.jobs} jobs on ${found.name}.` : `No jobs found on ${found.name}. It may need a sign-in or build its list in the browser.`}
          </p>
          <Button variant={found.jobs ? "secondary" : "ghost"} size="sm" onClick={add} type="button">
            {found.jobs ? "Add board" : "Add anyway"}
          </Button>
        </div>
      )}
    </form>
  );
}

// ---------------------------------------------------------------- running

function Running({ run }: { run: RunView }) {
  const p = run.progress;
  const boardsDone = p.boards.filter((b) => b.status === "done" || b.status === "failed").length;
  const checked = p.jobs.filter((j) => j.status === "done" || j.status === "failed").length;
  const [stopping, setStopping] = useState(false);

  return (
    <div className="enter flex flex-col gap-3">
      <div className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h2 className="type-heading-xs">
            Screening {run.boards.length} board{run.boards.length === 1 ? "" : "s"}
          </h2>
          <p className="type-body-sm text-text-3 tabular">
            {run.roles?.length ? `Roles: ${run.roles.join(", ")}. ` : ""}
            {run.credits} of {run.creditCap} credits used{run.dollars !== undefined ? `, $${run.dollars.toFixed(2)} of model time` : ""}.
          </p>
        </div>
        <Button
          variant="secondary"
          disabled={stopping || run.stopping}
          onClick={() => {
            setStopping(true);
            api.stop().catch(() => setStopping(false));
          }}
        >
          {stopping || run.stopping ? "Stopping" : "Stop"}
        </Button>
      </div>
      {(stopping || run.stopping) && <Alert tone="warn">Stopping. The jobs already checked are kept, and the results follow when the running checks end.</Alert>}

      <Card>
        <CardHead title="Boards">
          <span className="type-body-sm text-text-3 tabular">{p.found !== undefined ? `${p.found} jobs` : `${boardsDone} of ${p.boards.length} read`}</span>
        </CardHead>
        <ul className="px-1 pb-1">
          {p.boards.map((b) => (
            <Line key={b.name} main={b.name}>
              {b.status === "reading" ? <Working text="Reading" /> : b.status === "done" ? <span className="tabular text-text-2">{b.jobs} jobs</span> : b.status === "failed" ? <span className="text-fail-text">Couldn't read</span> : <span className="text-text-3">Waiting</span>}
            </Line>
          ))}
        </ul>
      </Card>

      <Card>
        <CardHead title="Shortlist" />
        <p className="px-4 pb-3 text-text-2">
          {!p.shortlist ? (
            <span className="text-text-3">Waits for the boards.</span>
          ) : p.shortlist.picked === undefined ? (
            <Working text={`Reading ${p.shortlist.considered} job titles for your roles`} />
          ) : (
            `Read ${p.shortlist.considered} titles and picked ${p.shortlist.picked} to check.${p.shortlist.seen ? ` ${p.shortlist.seen} were checked in an earlier run.` : ""}`
          )}
        </p>
      </Card>

      <Card>
        <CardHead title="Checks">{p.jobs.length > 0 && <span className="type-body-sm text-text-3 tabular">{checked} of {p.jobs.length}</span>}</CardHead>
        {p.jobs.length ? (
          <ul className="px-1 pb-1">
            {p.jobs.map((j) => (
              <Line key={j.url} main={j.role} sub={j.company}>
                {j.status === "done" && j.bucket ? <Kind bucket={j.bucket} /> : j.status === "checking" ? <Working text={j.activity} /> : j.status === "failed" ? <span className="text-fail-text">Failed</span> : <span className="text-text-3">Waiting</span>}
              </Line>
            ))}
          </ul>
        ) : (
          <p className="px-4 pb-3 text-text-3">Each picked job is read and checked: is it open, remote from India, and a fit.</p>
        )}
      </Card>

      {p.warnings.length > 0 && (
        <Alert tone="warn">
          <ul className="flex flex-col gap-1">
            {p.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </Alert>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- results

function Results({ run, onNew }: { run: RunView; onNew: () => void }) {
  const s = run.summary;
  const [showSkips, setShowSkips] = useState(false);
  const [open, setOpen] = useState<Set<number>>(new Set());
  const rows = s?.rows ?? [];
  const act = rows.filter((r) => r.bucket !== "skip");
  const skips = rows.filter((r) => r.bucket === "skip");
  const shown = showSkips ? rows : act;
  const hasPay = rows.some((r) => r.pay);

  const toggle = (i: number) => setOpen((o) => {
    const next = new Set(o);
    if (next.has(i)) next.delete(i);
    else next.add(i);
    return next;
  });

  return (
    <div className="enter flex flex-col gap-3">
      <div className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h2 className="type-heading-xs">Results</h2>
          {s && (
            <p className="type-body-sm text-text-3 tabular">
              {s.jobs} jobs on {s.boards} board{s.boards === 1 ? "" : "s"}. {s.checked} checked.
            </p>
          )}
        </div>
        <Button onClick={onNew}>New run</Button>
      </div>

      {run.error && <Alert tone="fail">The run failed: {run.error}</Alert>}
      {s?.lead && <Alert tone={s.lead.tone === "error" ? "fail" : s.lead.tone === "warn" ? "warn" : "plain"}>{s.lead.text}</Alert>}
      {s?.movedTo && <Alert tone="warn">Your link opened {s.movedTo} instead. It may have moved, or be dead. The jobs below are from there.</Alert>}

      {s && rows.length > 0 && (
        <>
          <Card className="grid grid-cols-3 divide-x divide-line-row">
            <Stat n={s.apply} label="To apply to" />
            <Stat n={s.maybe} label="To ask about" />
            <Stat n={s.skip} label="Skipped" />
          </Card>

          <Card className="overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-20">Result</TableHead>
                  <TableHead>Company</TableHead>
                  <TableHead>Role</TableHead>
                  {s.many && <TableHead className="hidden md:table-cell">Board</TableHead>}
                  {hasPay && <TableHead className="hidden md:table-cell">Pay</TableHead>}
                  <TableHead className="w-24 text-right">
                    <span className="sr-only">Apply</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {shown.map((r) => {
                  const i = rows.indexOf(r);
                  return <ResultRow key={i} row={r} open={open.has(i)} onToggle={() => toggle(i)} many={s.many} hasPay={hasPay} />;
                })}
              </TableBody>
            </Table>
            {skips.length > 0 && (
              <div className="border-t border-line-row p-1">
                <Button variant="ghost" className="w-full justify-start text-text-2" onClick={() => setShowSkips((v) => !v)}>
                  {showSkips ? <ChevronDown /> : <ChevronRight />}
                  {showSkips ? `Hide the ${skips.length} skipped` : `Show the ${skips.length} skipped`}
                </Button>
              </div>
            )}
          </Card>
        </>
      )}

      {s && s.notes.length > 0 && (
        <Card>
          <CardHead title="Notes" />
          <ul className="flex list-disc flex-col gap-1.5 pr-4 pb-4 pl-9 text-text-2 marker:text-text-3">
            {s.notes.map((n, i) => (
              <li key={i} className={cn(n.bad && "text-fail-text")}>
                {n.text}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {s && (
        <p className="mt-2 type-body-sm text-text-3 tabular">
          {s.credits} of {s.creditCap} credits{s.dollars !== undefined ? `, $${s.dollars.toFixed(2)} of model time` : ""}, {clock(s.ms)}.{" "}
          {run.reportPath && (
            <a className="text-text-2 underline decoration-line-control-hover underline-offset-4 hover:decoration-ink" href="/api/run/report" target="_blank" rel="noreferrer">
              Open the full report
            </a>
          )}{" "}
          {run.reportPath && <>with every quote and reason.</>}
        </p>
      )}
    </div>
  );
}

function ResultRow({ row: r, open, onToggle, many, hasPay }: { row: SummaryRow; open: boolean; onToggle: () => void; many: boolean; hasPay: boolean }) {
  const skip = r.bucket === "skip";
  const cols = 4 + (many ? 1 : 0) + (hasPay ? 1 : 0);
  return (
    <>
      <TableRow className={cn("cursor-pointer hover:bg-hover", open && "border-b-0 bg-hover")} onClick={onToggle}>
        <TableCell>
          <Kind bucket={r.bucket} />
        </TableCell>
        <TableCell className={cn("max-w-40", skip ? "text-text-3" : "text-text-2")}>{r.company}</TableCell>
        <TableCell>
          <button type="button" className={cn("text-left type-label leading-5 outline-none focus-visible:underline", skip && "text-text-3")} aria-expanded={open} onClick={(e) => (e.stopPropagation(), onToggle())}>
            {r.role}
          </button>
          {(r.bucket === "maybe" || skip) && <div className={cn("mt-0.5 type-body-sm", skip ? "text-text-3" : "text-warn-text")}>{r.step}</div>}
        </TableCell>
        {many && <TableCell className="hidden type-body-sm text-text-3 md:table-cell">{r.board}</TableCell>}
        {hasPay && <TableCell className="hidden type-body-sm whitespace-nowrap text-text-3 tabular md:table-cell">{r.pay}</TableCell>}
        <TableCell className="text-right">
          {!skip && (
            <Button asChild size="sm" variant={r.bucket === "apply" ? "default" : "outline"} onClick={(e) => e.stopPropagation()}>
              <a href={r.url} target="_blank" rel="noreferrer">
                Apply
              </a>
            </Button>
          )}
        </TableCell>
      </TableRow>
      {open && (
        <TableRow className="bg-hover">
          <TableCell />
          <TableCell colSpan={cols - 1} className="pt-0 pb-4">
            <ul className="flex list-disc flex-col gap-1 pl-4 type-body-sm text-text-2 marker:text-text-3">
              {r.reasons.map((x, i) => (
                <li key={i}>{sentence(x)}</li>
              ))}
              {r.toCheck && <li>To check: {r.toCheck}</li>}
            </ul>
          </TableCell>
        </TableRow>
      )}
    </>
  );
}

// ---------------------------------------------------------------- parts

function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <section className={cn("rounded-frame border border-line-frame bg-paper", className)}>{children}</section>;
}

function CardHead({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex h-10 items-center gap-3 pr-2 pl-4">
      <h3 className="flex-1 type-label">{title}</h3>
      {children}
    </div>
  );
}

function Line({ main, sub, children }: { main: string; sub?: string; children: ReactNode }) {
  return (
    <li className={cn("flex items-center gap-3 rounded-soft px-3", sub ? "min-h-14 py-2" : "min-h-10")}>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate type-label">{main}</span>
        {sub && <span className="truncate type-body-sm text-text-3">{sub}</span>}
      </div>
      <div className="flex shrink-0 items-center type-body-sm">{children}</div>
    </li>
  );
}

function Stat({ n, label }: { n: number; label: string }) {
  return (
    <div className="flex flex-col gap-1 px-4 py-3">
      <span className="type-stat">{n}</span>
      <span className="type-body-sm text-text-3">{label}</span>
    </div>
  );
}

const KIND: Record<Bucket, string> = { apply: "Apply", maybe: "Maybe", skip: "Skip" };
function Kind({ bucket }: { bucket: Bucket }) {
  return <Badge variant={bucket}>{KIND[bucket]}</Badge>;
}

function Working({ text }: { text: string }) {
  return (
    <span className="flex items-center gap-2 text-text-2">
      <Arc />
      {text}
    </span>
  );
}

/** Running: a small turning arc. */
function Arc() {
  return (
    <svg className="arc size-3.5 shrink-0" viewBox="0 0 16 16" fill="none" aria-hidden>
      <circle cx="8" cy="8" r="6" stroke="currentColor" strokeOpacity="0.2" strokeWidth="2" />
      <path d="M8 2a6 6 0 0 1 6 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

/** A framed note with a status icon. Never a tinted block. */
function Alert({ tone, children }: { tone: "warn" | "fail" | "plain"; children: ReactNode }) {
  const Icon = tone === "fail" ? CircleAlert : AlertTriangle;
  return (
    <div role={tone === "fail" ? "alert" : "status"} className="flex gap-3 rounded-frame border border-line-frame bg-paper px-4 py-3 text-text-2">
      {tone !== "plain" && <Icon className={cn("mt-0.5 size-4 shrink-0", tone === "fail" ? "text-fail-line" : "text-warn-line")} aria-hidden />}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

const clock = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms / 1000) % 60)).padStart(2, "0")}`;
const sentence = (s: string) => {
  const t = s.charAt(0).toUpperCase() + s.slice(1);
  return /[.!?"]$/.test(t) ? t : `${t}.`;
};
function hostOf(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}
