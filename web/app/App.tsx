// The page: pick boards, watch the run, read the results. One screen at a time.

import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { RunView, State } from "../../src/api.ts";
import { Alert, AlertDescription, AlertTitle } from "@/components/quartz/ui/alert";
import { SegmentedControl, SegmentedControlItem } from "@/components/quartz/ui/segmented-control";
import { api, watchRun } from "@/lib/api.ts";
import { Home } from "./Home.tsx";
import { Running } from "./Running.tsx";
import { Results } from "./Results.tsx";
import { HostsContext, SavingContext, type Row, type Saving } from "./results/shared.tsx";
import { BarContext } from "./bar.ts";

export function App() {
  const [state, setState] = useState<State>();
  const [run, setRun] = useState<RunView | null>(null);
  // An earlier run's results, opened from Recent searches or a saved job. It covers the home page until closed.
  const [past, setPast] = useState<RunView | null>(null);
  const [setup, setSetup] = useState(false);
  const [loadError, setLoadError] = useState<string>();
  const [barAction, setBarAction] = useState<ReactNode>(null);
  const [scrolled, setScrolled] = useState(false);
  const saving: Saving = useMemo(
    () => ({
      saved: new Set((state?.saved ?? []).map((j) => j.row.url)),
      toggle: async (row: Row, dir?: string) => {
        const on = state?.saved.some((j) => j.row.url === row.url);
        try {
          setState(on ? await api.unsave(row.url) : await api.save(dir ?? "", row.url));
        } catch {}
      },
    }),
    [state?.saved],
  );
  const openRun = async (dir: string) => {
    setPast(await api.pastRun(dir));
    window.scrollTo(0, 0);
  };
  const hosts = useMemo(() => new Map((state?.boards ?? []).map((b) => [b.name, hostOf(b.url)])), [state?.boards]);

  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 4);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);

  useEffect(() => {
    api.state().then(
      (s) => {
        setState(s);
        setRun(s.run ?? null);
      },
      (e: Error) => setLoadError(e.message),
    );
    return watchRun(setRun);
  }, []);

  // A finished run changes each board's last result.
  const done = run?.status === "done";
  useEffect(() => {
    if (done) api.state().then(setState, () => {});
  }, [done, run?.id]);

  let screen: ReactNode;
  if (loadError)
    screen = (
      <Alert status="fail">
        <AlertTitle>Can't reach job-screener</AlertTitle>
        <AlertDescription>{loadError} Start it again with job-screener web, then reload this page.</AlertDescription>
      </Alert>
    );
  else if (!state) screen = <p className="type-body text-text-3">Loading the boards.</p>;
  else if (past) screen = <Results run={past} onNew={() => setPast(null)} />;
  else if (run && !setup) screen = run.status === "running" ? <Running run={run} /> : <Results run={run} onNew={() => setSetup(true)} />;
  else
    screen = (
      <Home
        state={state}
        onState={setState}
        onBack={run?.status === "done" ? () => setSetup(false) : undefined}
        onOpenRun={openRun}
        onStarted={(s) => {
          setState(s);
          setRun(s.run ?? null);
          setSetup(false);
        }}
      />
    );

  // The home page sits in a narrower, centred column; the run and the results use the full container.
  const home = !!state && !loadError && !past && !(run && !setup);
  const width = home ? "box-content max-w-220" : "w-full max-w-(--container)";

  return (
    <BarContext.Provider value={setBarAction}>
      <HostsContext.Provider value={hosts}>
      <SavingContext.Provider value={saving}>
        <div className="app-bar" data-scrolled={scrolled ? "" : undefined}>
          <header className={`mx-auto flex h-(--topbar) ${width} items-center justify-between gap-3 px-(--gutter-sm) sm:px-(--gutter)`}>
            {/* On a phone the bar's actions need the room. */}
            <span className={`type-label text-text-2 ${barAction ? "max-sm:hidden" : ""}`}>Job screener</span>
            <div className="ml-auto flex items-center gap-3">
              {barAction}
              <ThemeSwitch />
            </div>
          </header>
        </div>
        <main className="mx-auto flex w-full max-w-(--container) flex-col gap-6 px-(--gutter-sm) pt-2 pb-10 sm:px-(--gutter)">{screen}</main>
      </SavingContext.Provider>
      </HostsContext.Provider>
    </BarContext.Provider>
  );
}

/** Light or dark. The page opens in your last choice, else the system's (set in index.html before the first paint). */
function ThemeSwitch() {
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme ?? "light");
  return (
    <SegmentedControl
      size="xs"
      aria-label="Theme"
      value={theme}
      onValueChange={(v) => {
        document.documentElement.dataset.theme = v;
        try {
          localStorage.setItem("theme", v);
        } catch {}
        setTheme(v);
      }}
    >
      <SegmentedControlItem value="light">Light</SegmentedControlItem>
      <SegmentedControlItem value="dark">Dark</SegmentedControlItem>
    </SegmentedControl>
  );
}

function hostOf(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}
