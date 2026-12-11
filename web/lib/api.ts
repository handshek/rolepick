// Calls to the local server (src/server.ts). Errors come back as one readable sentence.

import type { ResumeRead, RunEntry, RunView, Search, State, SummaryRow, TryResult } from "../../src/api.ts";

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, { method, headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({ error: `The server answered ${res.status}.` }));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? `The server answered ${res.status}.`);
  return data as T;
}

export const api = {
  state: () => call<State>("GET", "/api/state"),
  tryBoard: (url: string) => call<TryResult>("POST", "/api/boards/try", { url }),
  addBoard: (url: string, jobs: number) => call<State>("POST", "/api/boards", { url, jobs }),
  removeBoard: (url: string) => call<State>("DELETE", "/api/boards", { url }),
  /** Starts a run on these boards with this search; the server remembers the search for next time. */
  /** `byHand`: the boards were ticked by hand, so next time they stay as they are. */
  start: (urls: string[], search: Search, byHand: boolean) => call<State>("POST", "/api/run", { urls, ...search, byHand }),
  /** Replaces the roles you added yourself, kept for next time. */
  ownRoles: (roles: string[]) => call<State>("POST", "/api/own-roles", { roles }),
  /** Reads a resume (PDF or text) and says which roles and level to search. The file isn't kept. */
  resume: async (file: File) => call<ResumeRead>("POST", "/api/resume", { name: file.name, type: file.type, data: await base64(file) }),
  stop: () => call<State>("POST", "/api/run/stop"),
  /** Picks up the interrupted run in runs/<dir>: only the checks that never finished run again. */
  resumeRun: (dir: string) => call<State>("POST", "/api/run/resume", { dir }),
  /** An earlier run's results, from runs/<dir>/run.json. */
  pastRun: (dir: string) => call<RunView>("GET", `/api/runs/${encodeURIComponent(dir)}`),
  /** Jobs saved on the server before saves moved to localStorage. */
  savedBefore: () => call<{ savedAt?: string; run?: string; runAt?: string; row?: SummaryRow }[]>("GET", "/api/saved-before"),
  /** Every run on disk, newest first. */
  runs: () => call<RunEntry[]>("GET", "/api/runs"),
};

async function base64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** The run as it changes, and whether the server is out of reach (the browser keeps trying). Returns a function that stops listening. */
export function watchRun(on: (run: RunView | null) => void, lost: (lost: boolean) => void): () => void {
  const es = new EventSource("/api/run/events");
  es.onmessage = (m) => on(JSON.parse(m.data));
  es.onerror = () => lost(true);
  es.onopen = () => lost(false);
  // The server rebuilds the page when web/ changes (and says so here, also after it restarts).
  const mine = document.querySelector('meta[name="build"]')?.getAttribute("content");
  es.addEventListener("build", (m) => {
    if (mine && m.data !== mine) location.reload();
  });
  return () => es.close();
}
