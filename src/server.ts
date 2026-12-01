// `job-screener web`: the same runs as the terminal, in a page on this computer. It serves the page
// (built from web/ at start) and a small JSON API. It listens on 127.0.0.1 only and refuses
// requests from other sites, since a run spends credits.

import { join, normalize } from "node:path";
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import tailwind from "bun-plugin-tailwind";
import type { Options } from "./options.ts";
import { REPO } from "./options.ts";
import { allBoards, cleanOwnRoles, loadSaved, nameFor, pickedBoards, saveSaved, type BoardRef } from "./boards.ts";
import { urlKey } from "./verify.ts";
import { SAVED, Session } from "./session.ts";
import { newProgress, onEvent } from "./progress.ts";
import { summarize } from "./summary.ts";
import type { BoardRow, RunView, State, TryResult } from "./api.ts";
import { boardIcon, iconHost, iconResponse, type Icon } from "./icons.ts";
import { cleanSearch } from "./search.ts";
import { recentSearches } from "./recent.ts";
import { readResume, resumeFile } from "./resume.ts";

const PORT = 4317;

/**
 * Stylesheets served as written, after the built CSS. Tailwind's build rewrites color-mix() for older
 * browsers and drops some of it (the primary button's lit gradient, the secondary hover), so Quartz's
 * tokens load again untouched, then the Pine palette on top. Neither file holds Tailwind directives.
 */
const RAW_CSS = [
  ["quartz-tokens.css", "web/components/quartz/tokens.css"],
  ["pine.css", "web/app/pine.css"],
  ["app.css", "web/app/app.css"],
] as const;

/** Builds web/ into .web-dist: one HTML file, its script and its CSS (Tailwind), plus RAW_CSS. */
export async function buildPage(out = join(REPO, ".web-dist")): Promise<string> {
  rmSync(out, { recursive: true, force: true }); // old chunks would pile up
  const r = await Bun.build({ entrypoints: [join(REPO, "web/index.html")], outdir: out, plugins: [tailwind], minify: true, target: "browser", define: { "process.env.NODE_ENV": JSON.stringify("production") } });
  if (!r.success) throw new Error(`the page didn't build:\n${r.logs.map(String).join("\n")}`);
  for (const [name, src] of RAW_CSS) writeFileSync(join(out, name), readFileSync(join(REPO, src)));
  const html = join(out, "index.html");
  const links = RAW_CSS.map(([name]) => `<link rel="stylesheet" href="./${name}">`).join("");
  writeFileSync(html, readFileSync(html, "utf8").replace("</head>", `${links}</head>`));
  return out;
}

export async function serve(o: Options, deps: { session?: Session; build?: boolean; port?: number; quiet?: boolean } = {}) {
  const dist = deps.build === false ? join(REPO, ".web-dist") : await buildPage();
  const app = new App(o, deps.session ?? new Session(o));
  let server: ReturnType<typeof Bun.serve> | undefined;
  for (let port = deps.port ?? PORT; !server; port++) {
    try {
      server = Bun.serve({ hostname: "127.0.0.1", port, idleTimeout: 0, fetch: (req) => app.handle(req, dist, port) });
    } catch (e) {
      if (port >= (deps.port ?? PORT) + 10 || deps.port === 0) throw e;
    }
  }
  const url = `http://localhost:${server.port}`;
  if (!deps.quiet) {
    process.stdout.write(`\n job-screener is open at ${url}\n Ctrl+C here to close it.\n\n`);
    process.on("SIGINT", () => {
      if (app.stop()) process.stdout.write(" Stopping the run: writing the report with the jobs already finished. Ctrl+C again to quit now.\n");
      else process.exit(0);
    });
  }
  return { server, url, app };
}

type Current = RunView & { abort: AbortController; session: Session; reportFile?: string };

export class App {
  private run?: Current;
  private nextId = 1;
  private listeners = new Set<(data: string) => void>();
  private timer?: ReturnType<typeof setTimeout>;
  private icons = new Map<string, Promise<Icon | undefined>>();

  constructor(
    private o: Options,
    private session: Session,
  ) {}

  /** Stops a running run (the report is still written). False when nothing is running. */
  stop(): boolean {
    if (this.run?.status !== "running") return false;
    if (this.run.stopping) process.exit(130);
    this.run.stopping = true;
    this.run.abort.abort();
    this.push();
    return true;
  }

  async handle(req: Request, dist: string, port: number): Promise<Response> {
    const url = new URL(req.url);
    // Only this page may call the API: another site (or a rebound DNS name) gets nothing.
    const host = req.headers.get("host") ?? "";
    if (host !== `localhost:${port}` && host !== `127.0.0.1:${port}`) return new Response("Forbidden", { status: 403 });
    if (req.method !== "GET") {
      const origin = req.headers.get("origin");
      if (origin !== `http://${host}`) return new Response("Forbidden", { status: 403 });
    }
    if (url.pathname === "/api/icon" && req.method === "GET") return this.icon(url.searchParams.get("host") ?? "");
    if (url.pathname.startsWith("/api/")) {
      try {
        return await this.api(req, url.pathname);
      } catch (e) {
        return json({ error: (e as Error).message }, 500);
      }
    }
    return page(dist, url.pathname);
  }

  /** A board's favicon, for boards in the list only (the server fetches it, so the page can't point it anywhere else). */
  private async icon(h: string): Promise<Response> {
    const host = iconHost(h);
    const known = new Set(allBoards(pickedBoards(REPO), loadSaved(SAVED)).map((b) => iconHost(URL.parse(b.url)?.hostname ?? "")));
    if (!host || !known.has(host)) return new Response("Not found", { status: 404 });
    if (!this.icons.has(host)) this.icons.set(host, boardIcon(host));
    const icon = await this.icons.get(host)!;
    return icon ? iconResponse(icon) : new Response("No icon", { status: 404, headers: { "cache-control": "max-age=3600" } });
  }

  state(): State {
    const saved = loadSaved(SAVED);
    const ticked = new Set(saved.selection.map(urlKey));
    const boards: BoardRow[] = allBoards(pickedBoards(REPO), saved).map((b) => ({ name: b.name, url: b.url, note: b.note, own: b.own, selected: ticked.has(urlKey(b.url)), last: saved.last[urlKey(b.url)] }));
    const { maxJobs, maxCredits, model, cacheOnly } = this.o;
    return { boards, roles: this.o.roles ?? this.o.profile.roles, search: saved.search, ownRoles: saved.ownRoles, recent: recentSearches(join(REPO, "runs")), settings: { maxJobs, maxCredits, model, cacheOnly }, run: this.view() };
  }

  private async api(req: Request, path: string): Promise<Response> {
    const body = req.method === "GET" ? {} : ((await req.json().catch(() => ({}))) as Record<string, unknown>);
    const route = `${req.method} ${path}`;
    switch (route) {
      case "GET /api/state":
        return json(this.state());

      case "POST /api/boards/try": {
        const link = cleanLink(body.url);
        if (!link) return json({ error: "Paste a web link starting with http:// or https://" }, 400);
        const jobs = await this.session.tryBoard(link).catch((e: Error) => {
          throw new Error(`Couldn't read that page: ${e.message.split("\n")[0]}`);
        });
        return json({ name: nameFor(link), url: link, jobs } satisfies TryResult);
      }

      case "POST /api/boards": {
        const link = cleanLink(body.url);
        if (!link) return json({ error: "Paste a web link starting with http:// or https://" }, 400);
        const saved = loadSaved(SAVED);
        if (!allBoards(pickedBoards(REPO), saved).some((b) => urlKey(b.url) === urlKey(link))) {
          saved.own.push({ name: nameFor(link), url: link, addedAt: new Date().toISOString(), jobsWhenAdded: Number(body.jobs) || 0 });
          saveSaved(SAVED, saved);
        }
        return json(this.state());
      }

      case "DELETE /api/boards": {
        const k = urlKey(String(body.url ?? ""));
        const saved = loadSaved(SAVED);
        saved.own = saved.own.filter((b) => urlKey(b.url) !== k);
        saved.selection = saved.selection.filter((u) => urlKey(u) !== k);
        saveSaved(SAVED, saved);
        return json(this.state());
      }

      case "POST /api/run":
        return this.start(body);

      case "POST /api/own-roles": {
        // Replaces the whole list: trimmed, no repeats in any case, at most 50 of at most 60 characters.
        const saved = loadSaved(SAVED);
        saved.ownRoles = cleanOwnRoles(body.roles);
        saveSaved(SAVED, saved);
        return json(this.state());
      }

      case "POST /api/resume": {
        const file = resumeFile(body);
        if (typeof file === "string") return json({ error: file }, 400);
        const read = await readResume(file, this.session.model, this.session.usage).catch((e: Error) => {
          throw new Error(`Couldn't read that resume: ${e.message.split("\n")[0]}`);
        });
        return json(read);
      }

      case "POST /api/run/stop":
        this.stop();
        return json(this.state());

      case "GET /api/run/events":
        return this.events(req);

      case "GET /api/run/report": {
        const f = this.run?.reportFile;
        if (!f || !existsSync(f)) return new Response("No report yet.", { status: 404 });
        return new Response(readFileSync(f, "utf8"), { headers: { "content-type": "text/plain; charset=utf-8" } });
      }
    }
    return json({ error: `no such call: ${route}` }, 404);
  }

  private start(body: Record<string, unknown>): Response {
    if (this.run?.status === "running") return json({ error: "A run is already going. Stop it first." }, 409);
    const saved = loadSaved(SAVED);
    const all = allBoards(pickedBoards(REPO), saved);
    const want = new Set((Array.isArray(body.urls) ? body.urls : []).map((u) => urlKey(String(u))));
    const refs: BoardRef[] = all.filter((b) => want.has(urlKey(b.url))).map(({ name, url, note }) => ({ name, url, note }));
    if (!refs.length) return json({ error: "Tick at least one board." }, 400);
    // Unknown levels, workplaces and regions are dropped; an empty list means "any".
    const search = cleanSearch(body);
    if (!search.roles.length) return json({ error: "Pick at least one role." }, 400);
    saved.selection = refs.map((r) => r.url);
    saved.search = search;
    saveSaved(SAVED, saved);

    const session = new Session(this.o);
    const run: Current = {
      id: this.nextId++,
      status: "running",
      startedAt: new Date().toISOString(),
      boards: refs.map((r) => r.name),
      roles: search.roles,
      progress: newProgress(),
      credits: 0,
      creditCap: session.budget.max,
      abort: new AbortController(),
      session,
    };
    this.run = run;
    session
      .run(refs, (e) => {
        onEvent(run.progress, e as { kind: string });
        this.push();
      // The page always skips jobs checked in the last 14 days.
      }, { signal: run.abort.signal, roles: search.roles, levels: search.levels, where: search, fresh: false })
      .then(({ report, dir }) => {
        run.summary = summarize(report, this.o.cacheOnly, null);
        run.reportFile = join(REPO, dir, "report.md");
        run.reportPath = run.reportFile;
      })
      .catch((e: Error) => {
        run.error = e.message.split("\n")[0];
      })
      .finally(() => {
        run.status = "done";
        this.push(true);
      });
    this.push(true);
    return json(this.state());
  }

  private view(): RunView | undefined {
    const r = this.run;
    if (!r) return undefined;
    const { abort, session, reportFile, ...v } = r;
    return { ...v, credits: session.budget.spent, dollars: session.usage.dollars };
  }

  /** Server-sent events: the run as it changes, at most every 200ms. */
  private events(req: Request): Response {
    let send: (d: string) => void = () => {};
    let beat: ReturnType<typeof setInterval>;
    const stream = new ReadableStream<string>({
      start: (ctrl) => {
        send = (d) => {
          try {
            ctrl.enqueue(`data: ${d}\n\n`);
          } catch {
            this.listeners.delete(send);
          }
        };
        send(JSON.stringify(this.view() ?? null));
        this.listeners.add(send);
        beat = setInterval(() => send(JSON.stringify(this.view() ?? null)), 15_000);
        req.signal.addEventListener("abort", () => {
          clearInterval(beat);
          this.listeners.delete(send);
        });
      },
      cancel: () => {
        clearInterval(beat);
        this.listeners.delete(send);
      },
    });
    return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache" } });
  }

  private push(now = false) {
    const flush = () => {
      this.timer = undefined;
      const d = JSON.stringify(this.view() ?? null);
      for (const l of this.listeners) l(d);
    };
    if (now) {
      if (this.timer) clearTimeout(this.timer);
      return flush();
    }
    this.timer ??= setTimeout(flush, 200);
  }
}

function cleanLink(v: unknown): string | undefined {
  const s = String(v ?? "").trim();
  if (!/^https?:\/\/[^\s/]+/i.test(s)) return undefined;
  try {
    return new URL(s).toString();
  } catch {
    return undefined;
  }
}

const json = (data: unknown, status = 200) => Response.json(data, { status });

/** A file from the built page; anything else gets the page itself. */
function page(dist: string, path: string): Response {
  let file = "";
  try {
    file = normalize(join(dist, decodeURIComponent(path)));
  } catch {}
  if (file.startsWith(dist + "/") && existsSync(file) && statSync(file).isFile()) return new Response(Bun.file(file));
  return new Response(Bun.file(join(dist, "index.html")), { headers: { "content-type": "text/html; charset=utf-8" } });
}
