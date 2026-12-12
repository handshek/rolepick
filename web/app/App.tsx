// The page: pick boards, watch the run, read the results; saved jobs and past runs on their own routes (route.ts).
// One screen at a time.

import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { RunEntry, RunView, State } from "../../src/api.ts";
import { Alert, AlertDescription, AlertTitle } from "@/components/quartz/ui/alert";
import { Button } from "@/components/quartz/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/quartz/ui/tooltip";
import { ArrowLeft, Asleep, Icon, Light } from "@/components/quartz/icon";
import { api, watchRun } from "@/lib/api.ts";
import { linkTo, navigate, useRoute } from "@/lib/route.ts";
import { importOld, needsImport, type SavedJob } from "@/lib/saved.ts";
import { Home } from "./Home.tsx";
import { Running } from "./Running.tsx";
import { Results } from "./Results.tsx";
import { HostsContext, JobSheet } from "./results/shared.tsx";
import { NavMenus } from "./Nav.tsx";
import { Mark } from "./brand.tsx";
import { RunsPage, SavedPage } from "./History.tsx";
import { BarContext } from "./bar.ts";

export function App() {
  const path = useRoute();
  const [state, setState] = useState<State>();
  const [run, setRun] = useState<RunView | null>(null);
  const [setup, setSetup] = useState(false);
  const [loadError, setLoadError] = useState<string>();
  const [lost, setLost] = useState(false);
  const [barAction, setBarAction] = useState<ReactNode>(null);
  const [scrolled, setScrolled] = useState(false);
  // Every past run (the clock menu, /runs), fetched on load, when a run finishes and when the menu opens.
  const [runs, setRuns] = useState<RunEntry[]>();
  const loadRuns = () => api.runs().then(setRuns, () => {});
  // A past run's search to fill the home page with (Search again).
  const [again, setAgain] = useState<RunEntry>();
  // A saved job opened from the saved jobs menu.
  const [openJob, setOpenJob] = useState<SavedJob>();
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
    // Saves the server kept before they moved to localStorage come over once per browser.
    if (needsImport()) api.savedBefore().then(importOld, () => {});
    return watchRun(setRun, setLost);
  }, []);

  // A finished run changes each board's last result, and adds a run to the list.
  const done = run?.status === "done";
  useEffect(() => {
    if (done) api.state().then(setState, () => {});
    loadRuns();
  }, [done, run?.id]);

  // /runs/<time>: that run's results, read back from disk.
  const pastDir = /^\/runs\/([^/]+)$/.exec(path)?.[1];
  const [past, setPast] = useState<{ dir: string; view?: RunView; error?: string }>();
  useEffect(() => {
    if (!pastDir) return;
    const dir = decodeURIComponent(pastDir);
    setPast({ dir });
    api.pastRun(dir).then(
      (view) => setPast({ dir, view }),
      (e: Error) => setPast({ dir, error: e.message }),
    );
  }, [pastDir]);

  const toHome = () => {
    setSetup(true);
    navigate("/");
  };
  const started = (s: State) => {
    setState(s);
    setRun(s.run ?? null);
    setSetup(false);
    setAgain(undefined);
    navigate("/");
  };

  let screen: ReactNode;
  let home = false;
  if (loadError)
    screen = (
      <Alert status="fail">
        <AlertTitle>Can't reach RolePick</AlertTitle>
        <AlertDescription>{loadError} Start it again with job-screener web, then reload this page.</AlertDescription>
      </Alert>
    );
  else if (!state) screen = <p className="type-body text-text-3">Loading the boards.</p>;
  else if (path === "/saved") screen = <SavedPage />;
  else if (path === "/runs")
    screen = (
      <RunsPage
        runs={runs}
        onAgain={(r) => {
          setAgain(r);
          toHome();
        }}
      />
    );
  else if (pastDir)
    screen = past?.error ? (
      <Alert status="fail">
        <AlertTitle>Couldn't open that run</AlertTitle>
        <AlertDescription>{past.error}</AlertDescription>
      </Alert>
    ) : past?.view?.status === "interrupted" ? (
      <Running run={past.view} onResumed={started} />
    ) : past?.view ? (
      <Results run={past.view} onNew={toHome} />
    ) : (
      <p className="type-body text-text-3">Loading the run.</p>
    );
  else if (run && !setup) screen = run.status === "done" ? <Results run={run} onNew={() => setSetup(true)} /> : <Running run={run} onResumed={started} />;
  else {
    home = true;
    screen = (
      <Home
        key={again?.dir ?? "last"}
        state={state}
        again={again}
        onState={setState}
        back={run ? { label: run.status === "done" ? "Back to results" : "Back to the run", go: () => setSetup(false) } : undefined}
        onStarted={started}
      />
    );
  }

  // The home page sits in a narrower, centred column; the run, the results and the lists use the full container.
  const width = home ? "box-content max-w-220" : "w-full max-w-(--container)";

  return (
    <BarContext.Provider value={setBarAction}>
      <HostsContext.Provider value={hosts}>
        <div className="app-bar" data-scrolled={scrolled ? "" : undefined}>
          <header className={`mx-auto flex h-(--topbar) ${width} items-center justify-between gap-3 px-(--gutter-sm) sm:px-(--gutter)`}>
            {/* On a phone the bar's actions need the room. Home names the app; every other screen goes back to it. */}
            {home ? (
              <a {...linkTo("/")} className={`inline-flex h-(--control-sm) items-center gap-2 type-heading-xs text-text-1 ${barAction ? "max-sm:hidden" : ""}`}>
                <Mark />
                RolePick
              </a>
            ) : (
              <Button variant="ghost" size="sm" onClick={toHome} className="-ms-3">
                <Icon icon={ArrowLeft} />
                Back
              </Button>
            )}
            <div className="ml-auto flex items-center gap-3">
              {barAction}
              <NavMenus runs={runs} onRuns={loadRuns} onJob={setOpenJob} />
              <ThemeSwitch />
            </div>
          </header>
        </div>
        <main className="mx-auto flex w-full max-w-(--container) flex-col gap-6 px-(--gutter-sm) pt-2 pb-10 sm:px-(--gutter)">
          {lost && !loadError && (
            <Alert status="fail">
              <AlertTitle>Can't reach RolePick</AlertTitle>
            </Alert>
          )}
          {screen}
        </main>
        <JobSheet row={openJob && { ...openJob.job, id: openJob.url }} from={openJob?.from} onClose={() => setOpenJob(undefined)} />
      </HostsContext.Provider>
    </BarContext.Provider>
  );
}

/** One button flips light and dark. The page opens in your last choice, else the system's (set in index.html before the first paint). */
function ThemeSwitch() {
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme ?? "light");
  // A phone's status bar and browser chrome take the page's own canvas, in either theme.
  useEffect(() => {
    let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (!meta) {
      meta = document.createElement("meta");
      meta.name = "theme-color";
      document.head.append(meta);
    }
    meta.content = getComputedStyle(document.body).backgroundColor;
  }, [theme]);
  const next = theme === "dark" ? "light" : "dark";
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="secondary"
              size="icon-sm"
              onClick={() => {
                document.documentElement.dataset.theme = next;
                try {
                  localStorage.setItem("theme", next);
                } catch {}
                setTheme(next);
              }}
            />
          }
        >
          {/* The icon is the theme a press gives. */}
          <Icon icon={next === "dark" ? Asleep : Light} />
        </TooltipTrigger>
        <TooltipContent side="bottom">{next === "dark" ? "Switch to dark" : "Switch to light"}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

function hostOf(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}
