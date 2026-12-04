// The page's few routes, on the browser's history: "/" (search, the run, its results), "/saved", "/runs" and
// "/runs/<time>". The server answers every path with the page, so a reload or a copied link lands in the same place.

import { useSyncExternalStore, type MouseEvent } from "react";

const listeners = new Set<() => void>();

function subscribe(f: () => void) {
  listeners.add(f);
  window.addEventListener("popstate", f);
  return () => {
    listeners.delete(f);
    window.removeEventListener("popstate", f);
  };
}

export const useRoute = () => useSyncExternalStore(subscribe, () => location.pathname);

export function navigate(to: string) {
  if (to !== location.pathname) history.pushState(null, "", to);
  window.scrollTo(0, 0);
  for (const f of listeners) f();
}

/** A real link (open in a new tab, copy link) that moves within the page on a plain click. */
export const linkTo = (to: string) => ({
  href: to,
  onClick: (e: MouseEvent) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigate(to);
  },
});

export const runPath = (dir: string) => `/runs/${encodeURIComponent(dir)}`;
