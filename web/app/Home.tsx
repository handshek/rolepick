// Screen 1, the home page: one search bar (role, level, workplace, region, Find jobs), the resume upload under it, and
// the boards as cards to tick. Saved jobs and past runs are in the top bar's menus (Nav.tsx). Built from the Doop designs "Home · Combo, animated" and
// "Role picker · open"; the rules are in web/DESIGN.md.

import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { BoardRow, LevelId, Region, RunEntry, Search, State, TryResult, Workplace } from "../../src/api.ts";
import { LEVELS, levelsLabel } from "../../src/levels.ts";
import { REGIONS, WORKPLACES } from "../../src/search.ts";
import { findRole } from "../../src/role-list.ts";
import { splitBoards } from "../../src/recommend.ts";
import { api } from "@/lib/api.ts";
import { Button } from "@/components/quartz/ui/button";
import { Card } from "@/components/quartz/ui/card";
import { Checkbox } from "@/components/quartz/ui/checkbox";
import { Field, FieldError, FieldLabel } from "@/components/quartz/ui/field";
import { Input } from "@/components/quartz/ui/input";
import { Alert, AlertDescription, AlertTitle } from "@/components/quartz/ui/alert";
import { Icon, Close, Upload } from "@/components/quartz/icon";
import { cn } from "@/lib/quartz/utils";
import { boardParts } from "./words.ts";
import { BoardIcon } from "./marks.tsx";
import { useHost } from "./results/shared.tsx";
import { BarContext } from "./bar.ts";
import { PickMenu, RolePicker, pickSummary } from "./search-bar.tsx";

const workplaceLabel = (w: Workplace[]) => pickSummary(w, WORKPLACES, "Any workplace", "workplaces");
const regionLabel = (r: Region[]) => pickSummary(r, REGIONS, "Any region", "regions");

/** `again` is a past run's search and boards to fill in instead of the last ones (Search again on the Runs page). */
export function Home({ state, onState, onStarted, onBack, again }: { state: State; onState: (s: State) => void; onStarted: (s: State) => void; onBack?: () => void; again?: RunEntry }) {
  const [search, setSearch] = useState<Search>(() => (again ? { roles: again.roles, levels: again.levels, workplaces: again.workplaces, regions: again.regions } : state.search));
  // The boards that suit the search come first. Until you tick by hand, they are the ones ticked.
  const { first, rest } = useMemo(() => splitBoards(state.boards, search.roles, search.regions), [state.boards, search.roles, search.regions]);
  const [byHand, setByHand] = useState(() => !!again || state.selectionByHand);
  const [ticked, setTicked] = useState(() => {
    if (again) return new Set(state.boards.filter((b) => again.boards.some((x) => x.url === b.url)).map((b) => b.url));
    return new Set((state.selectionByHand ? state.boards.filter((b) => b.selected) : first).map((b) => b.url));
  });
  useEffect(() => {
    if (!byHand) setTicked(new Set(first.map((b) => b.url)));
  }, [byHand, first]);
  const [own, setOwn] = useState(state.ownRoles);
  const [fromResume, setFromResume] = useState<{ roles?: boolean; levels?: boolean }>({});
  const [resumeName, setResumeName] = useState<string>();
  const [starting, setStarting] = useState(false);
  const [reading, setReading] = useState(false);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<{ title: string; text: string }>();
  const file = useRef<HTMLInputElement>(null);
  const n = state.boards.filter((b) => ticked.has(b.url)).length;
  const all = n === state.boards.length;
  const set = <K extends keyof Search>(k: K, v: Search[K]) => setSearch((s) => ({ ...s, [k]: v }));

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

  const tick = (url: string, on: boolean) => {
    setByHand(true);
    setTicked((t) => {
      const next = new Set(t);
      if (on) next.add(url);
      else next.delete(url);
      return next;
    });
  };

  // Your own roles are kept as soon as you add or remove one, whether or not a search runs.
  const saveOwn = async (roles: string[]) => {
    setOwn(roles);
    try {
      const s = await api.ownRoles(roles);
      setOwn(s.ownRoles);
    } catch (e) {
      setError({ title: "Couldn't keep that role", text: (e as Error).message });
    }
  };

  const card = (b: BoardRow) => (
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
  );

  const ready = n > 0 && search.roles.length > 0;
  const start = async () => {
    if (!ready || starting) return;
    setStarting(true);
    setError(undefined);
    try {
      onStarted(await api.start(state.boards.filter((b) => ticked.has(b.url)).map((b) => b.url), search, byHand));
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
      setSearch((s) => ({ ...s, roles: r.roles, levels: [r.level] }));
      // A role the list doesn't have is kept as one of yours, as one you added would be.
      const extra = r.roles.filter((x) => !findRole(x) && !own.some((o) => o.toLowerCase() === x.toLowerCase()));
      if (extra.length) saveOwn([...own, ...extra]);
      setFromResume({ roles: true, levels: true });
      setResumeName(f.name);
    } catch (e) {
      setError({ title: "Couldn't read the resume", text: (e as Error).message });
    }
    setReading(false);
    if (file.current) file.current.value = "";
  };

  return (
    <div className="flex flex-col">
      <div className="home-bg" aria-hidden>
        {["left", "right"].map((side) => (
          <div key={side} className={`bracket ${side}`}>
            <div className="tiles">
              <div className="tile" />
              <div className="spot" />
            </div>
          </div>
        ))}
      </div>

      <BarButton show={barHidden} setBar={setBar} disabled={!ready} pending={starting} onClick={start} onBack={onBack} />

      <div className="relative mx-auto flex w-full max-w-220 flex-col pt-14 pb-16 sm:pt-20">
        <h1 className="home-rise text-center type-heading-lg text-balance sm:type-display">Find jobs worth applying to</h1>

        <form
          ref={bar}
          aria-label="Search"
          data-delay="1"
          className="home-rise mt-8 flex flex-col gap-1 rounded-frame bg-page p-1 frame lg:flex-row lg:items-center"
          onSubmit={(e) => {
            e.preventDefault();
            start();
          }}
        >
          <RolePicker
            value={search.roles}
            own={own}
            onOwnChange={saveOwn}
            fromResume={fromResume.roles}
            onChange={(roles) => {
              set("roles", roles);
              setFromResume((f) => ({ ...f, roles: false }));
            }}
          />
          {/* A phone stacks every field at full width, as a booking site does; three in a row would cut "Any workplace".
              The row starts at 1024px, where the 880px column fits it: narrower, the pickers and Find jobs leave Role no room. */}
          <div className="flex flex-col gap-1 lg:contents">
            <span aria-hidden className="hidden h-6 w-px shrink-0 bg-line-row lg:block" />
            <PickMenu
              name="Level"
              options={LEVELS}
              value={search.levels}
              summary={levelsLabel(search.levels)}
              fromResume={fromResume.levels}
              className="lg:w-34 lg:flex-none"
              onChange={(v: LevelId[]) => {
                set("levels", v);
                setFromResume((f) => ({ ...f, levels: false }));
              }}
            />
            <span aria-hidden className="hidden h-6 w-px shrink-0 bg-line-row lg:block" />
            <PickMenu name="Workplace" options={WORKPLACES} value={search.workplaces} summary={workplaceLabel(search.workplaces)} className="lg:w-38 lg:flex-none" onChange={(v: Workplace[]) => set("workplaces", v)} />
            <span aria-hidden className="hidden h-6 w-px shrink-0 bg-line-row lg:block" />
            <PickMenu name="Region" options={REGIONS} value={search.regions} summary={regionLabel(search.regions)} className="lg:w-36 lg:flex-none" onChange={(v: Region[]) => set("regions", v)} />
          </div>

          <Button type="submit" size="lg" disabled={!ready} pending={starting} pendingLabel="Starting" className="w-full shrink-0 lg:w-auto">
            Find jobs
          </Button>
        </form>

        <div data-delay="2" className="home-rise mt-3 flex h-8 items-center justify-center">
          {/* Hidden: the Upload resume button opens it. */}
          {/* eslint-disable-next-line quartz/no-native-control */}
          <input ref={file} type="file" accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown" hidden onChange={(e) => readResume(e.target.files?.[0])} />
          {resumeName && !reading ? (
            <span className="flex min-w-0 items-center gap-1 type-body-sm text-text-2">
              <span className="truncate">{resumeName}</span>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Remove resume"
                onClick={() => {
                  setResumeName(undefined);
                  setFromResume({});
                }}
              >
                <Icon icon={Close} size={12} />
              </Button>
            </span>
          ) : (
            <Button type="button" variant="ghost" size="sm" pending={reading} pendingLabel="Reading" onClick={() => file.current?.click()}>
              <Icon icon={Upload} size={12} />
              Upload resume
            </Button>
          )}
        </div>

        {error && (
          <Alert status="fail" size="sm" className="mt-4">
            <AlertTitle>{error.title}</AlertTitle>
            <AlertDescription>{error.text}</AlertDescription>
          </Alert>
        )}

        <section aria-labelledby="boards-title" data-delay="3" className="home-rise mt-12 flex flex-col gap-2.5">
          <div className="flex h-8 items-center justify-between gap-3">
            <h2 id="boards-title" className="flex items-baseline gap-2 type-label">
              Boards
              <span className="type-body-sm text-text-3 tabular-nums">
                {n} of {state.boards.length}
              </span>
            </h2>
            <span className="flex gap-1">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setByHand(true);
                  setTicked(all ? new Set() : new Set(state.boards.map((b) => b.url)));
                }}
              >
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
          {first.length ? (
            <>
              <BoardList title="For your search" boards={first} card={card} />
              <BoardList title="More boards" boards={rest} card={card} className="mt-4 border-t border-line-row pt-6" />
            </>
          ) : (
            <BoardList boards={state.boards} card={card} />
          )}
        </section>
      </div>
    </div>
  );
}


/** Find jobs (and Back to results) again in the top bar, while the search bar is off screen. Renders nothing here. */
function BarButton({ show, setBar, disabled, pending, onClick, onBack }: { show: boolean; setBar: (n: ReactNode) => void; disabled: boolean; pending: boolean; onClick: () => void; onBack?: () => void }) {
  // Always the latest start, so the bar's button sends the search as typed now.
  const latest = useRef(onClick);
  latest.current = onClick;
  useEffect(() => {
    // Null when there's nothing to show, so the bar knows when it holds actions.
    if (!onBack && !show) return setBar(null);
    setBar(
      <>
        {/* On a phone both don't fit beside the menus: Back steps aside while Find jobs is here (and the clock menu has the run). */}
        {onBack && (
          <Button variant="ghost" size="sm" onClick={onBack} className={show ? "max-sm:hidden" : undefined}>
            Back to results
          </Button>
        )}
        {show && (
          <Button size="sm" disabled={disabled} pending={pending} pendingLabel="Starting" onClick={() => latest.current()}>
            Find jobs
          </Button>
        )}
      </>,
    );
  }, [show, disabled, pending, onBack]);
  useEffect(() => () => setBar(null), []);
  return null;
}

/** A grid of board cards, under its own small heading when the boards are split by the search. */
function BoardList({ title, boards, card, className }: { title?: string; boards: BoardRow[]; card: (b: BoardRow) => ReactNode; className?: string }) {
  if (!boards.length) return null;
  const grid = (
    <ul aria-label={title ?? "Boards"} className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {boards.map(card)}
    </ul>
  );
  if (!title) return grid;
  return (
    <div className={cn("flex flex-col gap-2.5", className)}>
      <h3 className="flex items-baseline gap-2 type-body-sm text-text-2">
        {title}
        <span className="text-text-3 tabular-nums">{boards.length}</span>
      </h3>
      {grid}
    </div>
  );
}

function BoardCard({ board: b, ticked, onTick, onRemove }: { board: BoardRow; ticked: boolean; onTick: (on: boolean) => void; onRemove: () => void }) {
  const { site, section } = boardParts(b.name);
  const host = useHost(b.name);
  // Read aloud without the middle dot of the board's name.
  const spoken = section ? `${site}, ${section}` : site;
  return (
    <li className={cn("relative flex h-15 items-center rounded-frame bg-page frame", ticked && "[--frame-color:var(--ink)]")}>
      <label className={cn("flex h-full min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-frame ps-4 hover:bg-hover active:bg-pressed", b.own ? "pe-2.5" : "pe-4")}>
        <BoardIcon host={host} name={site} size={20} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate type-label">{site}</span>
          {section && <span className="truncate type-body-sm text-text-2">{section}</span>}
        </span>
        <Checkbox checked={ticked} onCheckedChange={(v) => onTick(v === true)} aria-label={spoken} />
      </label>
      {/* Beside the checkbox and always shown: nothing to hover for on a phone, and it never covers the box. */}
      {b.own && (
        <Button variant="ghost" size="icon-sm" aria-label={`Remove ${spoken}`} className="me-2.5 shrink-0" onClick={onRemove}>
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
