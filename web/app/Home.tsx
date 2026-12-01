// Screen 1, the home page: one search bar (role, resume, level, where, Find jobs), your recent searches, and the
// boards as cards to tick. Built from the Doop design "Home · Combo, animated"; the rules are in web/DESIGN.md.

import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { BoardRow, LevelId, RecentSearch, State, TryResult } from "../../src/api.ts";
import { LEVELS, levelLabel } from "../../src/levels.ts";
import { api } from "@/lib/api.ts";
import { Button } from "@/components/quartz/ui/button";
import { Card } from "@/components/quartz/ui/card";
import { Item, ItemContent, ItemDescription, ItemGroup, ItemMeta, ItemTitle } from "@/components/quartz/ui/item";
import { Checkbox } from "@/components/quartz/ui/checkbox";
import { Field, FieldError, FieldLabel } from "@/components/quartz/ui/field";
import { Input } from "@/components/quartz/ui/input";
import { Alert, AlertDescription, AlertTitle } from "@/components/quartz/ui/alert";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/quartz/ui/dropdown-menu";
import { Icon, ChevronDown, Close, Upload } from "@/components/quartz/icon";
import { cn } from "@/lib/quartz/utils";
import { boardParts } from "./words.ts";
import { BoardIcon } from "./marks.tsx";
import { useHost } from "./results/shared.tsx";
import { BarContext } from "./bar.ts";

/** Only one place to work from is checked today: every verdict asks whether someone in India can take the job. */
const WHERE = "Remote from India";

export function Home({ state, onState, onStarted, onBack }: { state: State; onState: (s: State) => void; onStarted: (s: State) => void; onBack?: () => void }) {
  const [ticked, setTicked] = useState(() => new Set(state.boards.filter((b) => b.selected).map((b) => b.url)));
  const [roles, setRoles] = useState("");
  const [level, setLevel] = useState<LevelId>(state.level);
  const [fromResume, setFromResume] = useState<{ roles?: boolean; level?: boolean }>({});
  const [fresh, setFresh] = useState(false);
  const [starting, setStarting] = useState(false);
  const [reading, setReading] = useState(false);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<{ title: string; text: string }>();
  const file = useRef<HTMLInputElement>(null);
  const n = state.boards.filter((b) => ticked.has(b.url)).length;
  const all = n === state.boards.length;

  // Find jobs sits in the search bar. While the bar is off screen (a phone, scrolled to the boards), the top bar has it.
  const setBar = useContext(BarContext);
  const bar = useRef<HTMLFormElement>(null);
  const [barHidden, setBarHidden] = useState(false);
  useEffect(() => {
    const el = bar.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setBarHidden(!e!.isIntersecting));
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const tick = (url: string, on: boolean) =>
    setTicked((t) => {
      const next = new Set(t);
      if (on) next.add(url);
      else next.delete(url);
      return next;
    });

  const start = async () => {
    if (!n || starting) return;
    setStarting(true);
    setError(undefined);
    try {
      const roleList = roles.split(",").map((r) => r.trim()).filter(Boolean);
      onStarted(await api.start(state.boards.filter((b) => ticked.has(b.url)).map((b) => b.url), roleList, level, fresh));
    } catch (e) {
      setError({ title: "The run didn't start", text: (e as Error).message });
      setStarting(false);
    }
  };

  const readResume = async (f: File | undefined) => {
    if (!f) return;
    setReading(true);
    setError(undefined);
    try {
      const r = await api.resume(f);
      setRoles(r.roles.join(", "));
      setLevel(r.level);
      setFromResume({ roles: true, level: true });
    } catch (e) {
      setError({ title: "Couldn't read the resume", text: (e as Error).message });
    }
    setReading(false);
    if (file.current) file.current.value = "";
  };

  const again = (r: RecentSearch) => {
    setRoles(r.roles.join(", "));
    setLevel(r.level ?? "profile");
    setFromResume({});
    const urls = new Set(r.boards.map((b) => b.url));
    setTicked(new Set(state.boards.filter((b) => urls.has(b.url)).map((b) => b.url)));
    bar.current?.querySelector("input")?.focus();
  };

  const label = n ? "Find jobs" : "Tick a board";

  return (
    <div className="flex flex-col">
      <div className="home-bg" aria-hidden>
        <Tiles />
        <div className="light">
          <div className="light-tiles">
            <Tiles />
          </div>
        </div>
      </div>

      <BarButton show={barHidden} setBar={setBar} disabled={!n} pending={starting} onClick={start} label={label} onBack={onBack} />

      <div className="relative mx-auto flex w-full max-w-220 flex-col pt-14 pb-16 sm:pt-20">
        <h1 className="home-rise text-center type-heading-lg text-balance sm:type-display">Find jobs worth applying to</h1>

        <form
          ref={bar}
          aria-label="Search"
          data-delay="1"
          className="home-rise mt-8 flex flex-col gap-1 rounded-frame bg-page p-1 frame sm:flex-row sm:items-center"
          onSubmit={(e) => {
            e.preventDefault();
            start();
          }}
        >
          <div className="flex min-w-0 flex-1 items-center gap-1 rounded-soft" data-from-resume={fromResume.roles || undefined}>
            <label htmlFor="roles" className="sr-only">
              Roles
            </label>
            {/* The bar's frame is this field's edge: a Quartz Input would draw a second edge inside it. Quartz's own
                focus ring still draws on it. */}
            {/* eslint-disable-next-line quartz/no-native-control */}
            <input
              id="roles"
              value={roles}
              autoComplete="off"
              spellCheck={false}
              placeholder="Role, like AI engineer"
              onChange={(e) => {
                setRoles(e.target.value);
                setFromResume((f) => ({ ...f, roles: false }));
              }}
              className="h-11 min-w-0 flex-1 rounded-soft bg-transparent px-3 type-button text-text-1 placeholder:text-text-3"
            />
            {/* Hidden: the Resume button opens it. */}
            {/* eslint-disable-next-line quartz/no-native-control */}
            <input ref={file} type="file" accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown" hidden onChange={(e) => readResume(e.target.files?.[0])} />
            <Button type="button" variant="ghost" size="sm" className="me-1 shrink-0" pending={reading} pendingLabel="Reading" onClick={() => file.current?.click()}>
              <Icon icon={Upload} size={12} />
              Resume
            </Button>
          </div>

          <div className="flex items-center gap-1 sm:contents">
            <span aria-hidden className="h-6 w-px shrink-0 bg-line-row max-sm:hidden" />
            <DropdownMenu>
              {/* A segment of the bar, not a Button: an open Button menu trigger turns ink, and the view's one ink fill is Find jobs. */}
              <DropdownMenuTrigger aria-label={`Level: ${levelLabel(level)}`} data-from-resume={fromResume.level || undefined} className="bar-segment min-w-0 flex-1 sm:w-40 sm:flex-none">
                <span className="truncate">{levelLabel(level)}</span>
                <Icon icon={ChevronDown} size={12} className="text-text-3" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="min-w-44">
                <DropdownMenuRadioGroup
                  value={level}
                  onValueChange={(v) => {
                    setLevel(v as LevelId);
                    setFromResume((f) => ({ ...f, level: false }));
                  }}
                >
                  {LEVELS.map((l) => (
                    <DropdownMenuRadioItem key={l.id} value={l.id}>
                      {l.label}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            <span aria-hidden className="h-6 w-px shrink-0 bg-line-row" />
            <span className="flex h-11 min-w-0 flex-1 items-center px-3 type-button text-text-1 sm:w-44 sm:flex-none" aria-label={`Where: ${WHERE}`}>
              <span className="truncate">{WHERE}</span>
            </span>
          </div>

          <Button type="submit" size="lg" disabled={!n} pending={starting} pendingLabel="Starting" className="shrink-0 max-sm:w-full">
            {label}
          </Button>
        </form>

        <label data-delay="2" className="home-rise mt-3 flex items-center gap-2 self-center type-body-sm text-text-2">
          <Checkbox checked={fresh} onCheckedChange={(v) => setFresh(v === true)} />
          Check earlier jobs again
        </label>

        {error && (
          <Alert status="fail" size="sm" className="mt-4">
            <AlertTitle>{error.title}</AlertTitle>
            <AlertDescription>{error.text}</AlertDescription>
          </Alert>
        )}

        {state.recent.length > 0 && (
          <section aria-labelledby="recent-title" data-delay="3" className="home-rise mt-12 flex flex-col gap-2.5">
            <h2 id="recent-title" className="flex h-8 items-center type-label">
              Recent searches
            </h2>
            <ItemGroup>
              {state.recent.map((r) => (
                <RecentRow key={r.at} search={r} onPick={() => again(r)} />
              ))}
            </ItemGroup>
          </section>
        )}

        <section aria-labelledby="boards-title" data-delay="4" className="home-rise mt-12 flex flex-col gap-2.5">
          <div className="flex h-8 items-center justify-between gap-3">
            <h2 id="boards-title" className="flex items-baseline gap-2 type-label">
              Boards
              <span className="type-body-sm text-text-3 tabular-nums">
                {n} of {state.boards.length}
              </span>
            </h2>
            <span className="flex gap-1">
              <Button variant="ghost" size="sm" onClick={() => setTicked(all ? new Set() : new Set(state.boards.map((b) => b.url)))}>
                {all ? "Clear all" : "Tick all"}
              </Button>
              <Button variant="ghost" size="sm" aria-expanded={adding} onClick={() => setAdding((a) => !a)}>
                Add board
              </Button>
            </span>
          </div>
          {adding && (
            <AddBoard
              onClose={() => setAdding(false)}
              onAdded={(s, url) => {
                onState(s);
                tick(url, true);
                setAdding(false);
              }}
            />
          )}
          <ul aria-label="Boards" className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {state.boards.map((b) => (
              <BoardCard
                key={b.url}
                board={b}
                ticked={ticked.has(b.url)}
                onTick={(on) => tick(b.url, on)}
                onRemove={async () => {
                  try {
                    onState(await api.removeBoard(b.url));
                    tick(b.url, false);
                  } catch (e) {
                    setError({ title: "Couldn't remove the board", text: (e as Error).message });
                  }
                }}
              />
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}

function Tiles() {
  return (
    <div className="drift">
      <div className="tile t1" />
      <div className="tile t2" />
      <div className="tile t3" />
    </div>
  );
}

/** Find jobs (and Back to results) again in the top bar, while the search bar is off screen. Renders nothing here. */
function BarButton({ show, setBar, label, disabled, pending, onClick, onBack }: { show: boolean; setBar: (n: ReactNode) => void; label: string; disabled: boolean; pending: boolean; onClick: () => void; onBack?: () => void }) {
  // Always the latest start, so the bar's button sends the search as typed now.
  const latest = useRef(onClick);
  latest.current = onClick;
  useEffect(() => {
    setBar(
      <>
        {onBack && (
          <Button variant="ghost" size="sm" onClick={onBack}>
            Back to results
          </Button>
        )}
        {show && (
          <Button size="sm" disabled={disabled} pending={pending} pendingLabel="Starting" onClick={() => latest.current()}>
            {label}
          </Button>
        )}
      </>,
    );
  }, [show, label, disabled, pending, onBack]);
  useEffect(() => () => setBar(null), []);
  return null;
}

function RecentRow({ search: r, onPick }: { search: RecentSearch; onPick: () => void }) {
  const result = [r.apply && `${r.apply} to apply`, r.maybe && `${r.maybe} to ask`].filter(Boolean).join(", ") || "Nothing to apply to";
  return (
    // Item's own pattern for a clickable row: rendered as a button, it takes the hover wash and the row focus ring.
    // eslint-disable-next-line quartz/no-native-control
    <Item render={<button type="button" onClick={onPick} />}>
      <ItemContent>
        <ItemTitle>
          <span>{r.roles.join(", ")}</span>
        </ItemTitle>
        <ItemDescription>
          <span className="flex flex-wrap gap-x-4">
            <span>{levelLabel(r.level)}</span>
            <span className="tabular-nums">
              {r.boards.length} board{r.boards.length === 1 ? "" : "s"}
            </span>
            <span>{result}</span>
          </span>
        </ItemDescription>
      </ItemContent>
      <ItemMeta className="tabular-nums">{new Date(r.at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</ItemMeta>
    </Item>
  );
}

function BoardCard({ board: b, ticked, onTick, onRemove }: { board: BoardRow; ticked: boolean; onTick: (on: boolean) => void; onRemove: () => void }) {
  const { site, section } = boardParts(b.name);
  const host = useHost(b.name);
  return (
    <li className={cn("relative flex h-15 items-center rounded-frame bg-page frame", ticked && "[--frame-color:var(--ink)]")}>
      <label className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-frame ps-4 pe-4 hover:bg-hover">
        <BoardIcon host={host} name={site} size={20} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate type-label">{site}</span>
          {section && <span className="truncate type-body-sm text-text-2">{section}</span>}
        </span>
        <Checkbox checked={ticked} onCheckedChange={(v) => onTick(v === true)} aria-label={b.name} />
      </label>
      {b.own && (
        <Button variant="ghost" size="icon-xs" aria-label={`Remove ${b.name}`} className="absolute top-1 end-1 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [li:hover_&]:opacity-100" onClick={onRemove}>
          <Icon icon={Close} size={12} />
        </Button>
      )}
    </li>
  );
}

function AddBoard({ onAdded, onClose }: { onAdded: (s: State, url: string) => void; onClose: () => void }) {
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
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <Card className="p-4">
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
              autoFocus
              onChange={(e) => {
                setUrl(e.target.value);
                setFound(undefined);
                setError(undefined);
              }}
            />
            <Button type="submit" variant="secondary" disabled={!url.trim()} pending={busy} pendingLabel="Reading">
              Try it
            </Button>
            <Button type="button" variant="ghost" size="icon" aria-label="Close" onClick={onClose}>
              <Icon icon={Close} />
            </Button>
          </div>
          {error && <FieldError>{error}</FieldError>}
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
    </Card>
  );
}
