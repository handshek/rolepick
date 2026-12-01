// Screen 1: tick boards, add your own, set this run's roles, start.

import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { BoardRow, State, TryResult } from "../../src/api.ts";
import { estimateCredits } from "../../src/estimate.ts";
import { api } from "@/lib/api.ts";
import { Button } from "@/components/quartz/ui/button";
import { Card, CardAction, CardContent, CardFooter, CardHeader, CardMeta, CardTitle } from "@/components/quartz/ui/card";
import { Checkbox } from "@/components/quartz/ui/checkbox";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/quartz/ui/field";
import { Input } from "@/components/quartz/ui/input";
import { Item, ItemActions, ItemContent, ItemDescription, ItemMeta, ItemTitle } from "@/components/quartz/ui/item";
import { Alert, AlertDescription, AlertTitle } from "@/components/quartz/ui/alert";
import { PageHeader, PageHeaderActions, PageHeaderContent, PageHeaderDescription, PageHeaderRow, PageHeaderStat, PageHeaderStats, PageHeaderTitle } from "@/components/quartz/ui/page-header";
import { Icon, Close } from "@/components/quartz/icon";
import { boardParts, lastText } from "./words.ts";
import { BoardIcon } from "./marks.tsx";
import { useHost } from "./results/shared.tsx";
import { BarContext } from "./bar.ts";

export function Setup({ state, onState, onStarted, onBack }: { state: State; onState: (s: State) => void; onStarted: (s: State) => void; onBack?: () => void }) {
  const [ticked, setTicked] = useState(() => new Set(state.boards.filter((b) => b.selected).map((b) => b.url)));
  const [roles, setRoles] = useState("");
  const [fresh, setFresh] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string>();
  const n = state.boards.filter((b) => ticked.has(b.url)).length;
  const all = n === state.boards.length;
  const { maxJobs, maxCredits, cacheOnly } = state.settings;
  const setBar = useContext(BarContext);
  // The start button sits under the roles, where you finish. While it's off screen (a phone, scrolled), the top bar has it.
  const startRow = useRef<HTMLDivElement>(null);
  const [startHidden, setStartHidden] = useState(false);
  useEffect(() => {
    const el = startRow.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setStartHidden(!e!.isIntersecting));
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const label = n ? `Screen ${n} board${n === 1 ? "" : "s"}` : "Tick a board";

  const tick = (url: string, on: boolean) =>
    setTicked((t) => {
      const next = new Set(t);
      if (on) next.add(url);
      else next.delete(url);
      return next;
    });

  const start = async () => {
    setStarting(true);
    setError(undefined);
    try {
      const roleList = roles.split(",").map((r) => r.trim()).filter(Boolean);
      onStarted(await api.start(state.boards.filter((b) => ticked.has(b.url)).map((b) => b.url), roleList, fresh));
    } catch (e) {
      setError((e as Error).message);
      setStarting(false);
    }
  };

  return (
    <>
      <PageHeader>
        <PageHeaderRow>
          <PageHeaderContent>
            <PageHeaderTitle>Find jobs to apply to</PageHeaderTitle>
            <PageHeaderDescription>Tick the boards to read. One run reads them all, picks the jobs that fit your roles, and checks each one is open and remote from India.</PageHeaderDescription>
          </PageHeaderContent>
          <PageHeaderActions>
            {onBack && (
              <Button variant="ghost" onClick={onBack}>
                Back to results
              </Button>
            )}
          </PageHeaderActions>
        </PageHeaderRow>
        <PageHeaderStats aria-label="This run">
          <PageHeaderStat label="Boards" value={n} />
          <PageHeaderStat label="Jobs checked" value={maxJobs} detail="at most" />
          <PageHeaderStat label="Credits" value={cacheOnly ? 0 : `~${estimateCredits(n, maxJobs, maxCredits)}`} detail={cacheOnly ? "cache only" : `of ${maxCredits}`} />
        </PageHeaderStats>
      </PageHeader>

      <BarButton show={startHidden} setBar={setBar} disabled={!n} pending={starting} onClick={start} label={label} />

      <div className="grid items-start gap-6 lg:grid-cols-[3fr_2fr]">
        <Card role="group" aria-labelledby="boards-title">
          <CardHeader>
            <CardTitle id="boards-title">Boards</CardTitle>
            <CardMeta>
              {n} of {state.boards.length}
            </CardMeta>
            <CardAction>
              <Button variant="ghost" onClick={() => setTicked(all ? new Set() : new Set(state.boards.map((b) => b.url)))}>
                {all ? "Clear all" : "Tick all"}
              </Button>
            </CardAction>
          </CardHeader>
          <ul aria-label="Boards">
            {state.boards.map((b) => (
              <BoardItem
                key={b.url}
                board={b}
                ticked={ticked.has(b.url)}
                onTick={(on) => tick(b.url, on)}
                onRemove={async () => {
                  try {
                    onState(await api.removeBoard(b.url));
                    tick(b.url, false);
                  } catch (e) {
                    setError((e as Error).message);
                  }
                }}
              />
            ))}
          </ul>
        </Card>

        <div className="flex flex-col gap-6 lg:sticky lg:top-20">
          <Card
            role="group"
            aria-labelledby="run-title"
            render={
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (n && !starting) start();
                }}
              />
            }
          >
            <CardHeader>
              <CardTitle id="run-title">This run</CardTitle>
            </CardHeader>
            <CardContent className="gap-5">
              <Field name="roles">
                <FieldLabel optional>Roles</FieldLabel>
                <Input value={roles} onChange={(e) => setRoles(e.target.value)} autoComplete="off" placeholder="AI engineer, product designer" />
                <FieldDescription>Separate roles with commas. Left empty, your profile's roles are used.</FieldDescription>
              </Field>
              <label className="flex items-start gap-3">
                <Checkbox checked={fresh} onCheckedChange={(v) => setFresh(v === true)} className="mt-0.5" />
                <span className="flex flex-col gap-0.5">
                  <span className="type-label">Check earlier jobs again</span>
                  <span className="type-body-sm text-text-2">Jobs checked in the last 14 days are skipped unless this is ticked.</span>
                </span>
              </label>
              {error && (
                <Alert status="fail" size="sm">
                  <AlertTitle>The run didn't start</AlertTitle>
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}
            </CardContent>
            <CardFooter className="justify-between gap-3">
              <span className="type-body-sm text-text-3">{cacheOnly ? "Cache only, 0 credits" : `About ${estimateCredits(n, maxJobs, maxCredits)} of ${maxCredits} credits`}</span>
              <div ref={startRow}>
                <Button type="submit" disabled={!n} pending={starting} pendingLabel="Starting">
                  {label}
                </Button>
              </div>
            </CardFooter>
          </Card>

          <AddBoard
            onAdded={(s, url) => {
              onState(s);
              tick(url, true);
            }}
          />
        </div>
      </div>
    </>
  );
}

/** The start button again in the top bar, while the one under the roles is off screen. Renders nothing here. */
function BarButton({ show, setBar, label, disabled, pending, onClick }: { show: boolean; setBar: (n: ReactNode) => void; label: string; disabled: boolean; pending: boolean; onClick: () => void }) {
  // Always the latest start, so the bar's button sends the roles as typed now.
  const latest = useRef(onClick);
  latest.current = onClick;
  useEffect(() => {
    setBar(
      show ? (
        <Button size="sm" disabled={disabled} pending={pending} pendingLabel="Starting" onClick={() => latest.current()}>
          {label}
        </Button>
      ) : null,
    );
  }, [show, label, disabled, pending]);
  useEffect(() => () => setBar(null), []);
  return null;
}

function BoardItem({ board: b, ticked, onTick, onRemove }: { board: BoardRow; ticked: boolean; onTick: (on: boolean) => void; onRemove: () => void }) {
  const { site, section } = boardParts(b.name);
  const last = lastText(b.last);
  const host = useHost(b.name);
  return (
    <Item render={<li />}>
      <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-3">
        <Checkbox checked={ticked} onCheckedChange={(v) => onTick(v === true)} className="mt-0.5" />
        <BoardIcon host={host} name={site} size={20} className="mt-px" />
        <ItemContent>
          <ItemTitle>
            <span className="flex min-w-0 flex-wrap gap-x-2">
              <span>{site}</span>
              {section && <span className="text-text-3">{section}</span>}
            </span>
          </ItemTitle>
          <ItemDescription>{b.note ?? (b.own ? "Your board" : hostOf(b.url))}</ItemDescription>
        </ItemContent>
      </label>
      {last && <ItemMeta className="max-sm:hidden">{last}</ItemMeta>}
      {b.own && (
        <ItemActions>
          <Button variant="ghost" size="icon-sm" aria-label={`Remove ${b.name}`} onClick={onRemove}>
            <Icon icon={Close} />
          </Button>
        </ItemActions>
      )}
    </Item>
  );
}

function AddBoard({ onAdded }: { onAdded: (s: State, url: string) => void }) {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<TryResult>();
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
    <Card role="group" aria-labelledby="add-title">
      <CardHeader>
        <CardTitle id="add-title">Add your own board</CardTitle>
      </CardHeader>
      <CardContent>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (url.trim() && !busy) tryIt();
          }}
        >
          <Field name="board" invalid={!!error}>
            <FieldLabel>Board link</FieldLabel>
            <div className="flex gap-2">
              <Input
                value={url}
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                placeholder="https://"
                onChange={(e) => {
                  setUrl(e.target.value);
                  setFound(undefined);
                  setError(undefined);
                }}
              />
              <Button type="submit" variant="secondary" disabled={!url.trim()} pending={busy} pendingLabel="Reading">
                Try it
              </Button>
            </div>
            {error ? <FieldError>{error}</FieldError> : <FieldDescription>A page that lists jobs, like a category or a search. Trying it costs at most 1 credit.</FieldDescription>}
          </Field>
          {found && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="type-body-sm text-text-2">{found.jobs ? `Found ${found.jobs} jobs on ${found.name}.` : `No jobs found on ${found.name}. It may need a sign-in.`}</p>
              <Button size="sm" variant="secondary" onClick={add} type="button">
                {found.jobs ? "Add board" : "Add it anyway"}
              </Button>
            </div>
          )}
        </form>
      </CardContent>
    </Card>
  );
}

function hostOf(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}
