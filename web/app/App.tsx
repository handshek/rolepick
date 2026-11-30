// The page: pick boards, watch the run, read the results. One screen at a time.

import { useEffect, useState, type ReactNode } from "react";
import type { RunView, State } from "../../src/api.ts";
import { Alert, AlertDescription, AlertTitle } from "@/components/quartz/ui/alert";
import { SegmentedControl, SegmentedControlItem } from "@/components/quartz/ui/segmented-control";
import { api, watchRun } from "@/lib/api.ts";
import { Setup } from "./Setup.tsx";
import { Running } from "./Running.tsx";
import { Results } from "./Results.tsx";

export function App() {
  const [state, setState] = useState<State>();
  const [run, setRun] = useState<RunView | null>(null);
  const [setup, setSetup] = useState(false);
  const [loadError, setLoadError] = useState<string>();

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
  else if (run && !setup) screen = run.status === "running" ? <Running run={run} /> : <Results run={run} onNew={() => setSetup(true)} />;
  else
    screen = (
      <Setup
        state={state}
        onState={setState}
        onBack={run?.status === "done" ? () => setSetup(false) : undefined}
        onStarted={(s) => {
          setState(s);
          setRun(s.run ?? null);
          setSetup(false);
        }}
      />
    );

  return (
    <>
      <header className="mx-auto flex h-(--topbar) w-full max-w-(--container) items-center justify-between gap-2 px-(--gutter-sm) sm:px-(--gutter)">
        <span className="type-label text-text-2">Job screener</span>
        <ThemeSwitch />
      </header>
      <main className="mx-auto flex w-full max-w-(--container) flex-col gap-6 px-(--gutter-sm) pt-2 pb-10 sm:px-(--gutter)">{screen}</main>
    </>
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
