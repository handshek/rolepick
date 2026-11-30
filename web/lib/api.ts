// Calls to the local server (src/server.ts). Errors come back as one readable sentence.

import type { RunView, State, TryResult } from "../../src/api.ts";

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
  start: (urls: string[], roles: string[], fresh: boolean) => call<State>("POST", "/api/run", { urls, roles, fresh }),
  stop: () => call<State>("POST", "/api/run/stop"),
};

/** The run as it changes. Returns a function that stops listening. */
export function watchRun(on: (run: RunView | null) => void): () => void {
  const es = new EventSource("/api/run/events");
  es.onmessage = (m) => on(JSON.parse(m.data));
  return () => es.close();
}
