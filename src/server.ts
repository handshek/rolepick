// `rolepick web`: the same runs as the terminal, in a page on this computer. It serves the page
// (built from web/ at start) and a small JSON API. It listens on 127.0.0.1 only and refuses
// requests from other sites, since a run spends credits. The one exception is a public host name the
// owner names for a tunnel (service install --public-host), served over https to whoever opened its access
// link (login.ts).

import { join } from "node:path";
import { existsSync, readFileSync, watch } from "node:fs";
import type { Options } from "./options.ts";
import { DATA, REPO } from "./options.ts";
import { allBoards, cleanOwnRoles, loadSaved, nameFor, pickedBoards, saveSaved, type BoardRef } from "./boards.ts";
import { boardLink, NO_LISTINGS } from "./board-link.ts";
import { urlKey } from "./verify.ts";
import { SAVED, Session } from "./session.ts";
import type { BoardRow, State, TryResult } from "./api.ts";
import { boardIcon, iconHost, iconResponse, type Icon } from "./icons.ts";
import { cleanSearch } from "./search.ts";
import { readResume, resumeFile } from "./resume.ts";
import { explainError } from "./explain.ts";
import { isRunDir, listRuns, pastRun } from "./past-runs.ts";
import { LiveRun } from "./live-run.ts";
import { buildIdOf, buildPage, DIST, PAGE_SOURCE, pageFile, PREBUILT } from "./page.ts";
import { openBrowser } from "./open.ts";
import { loggedIn, login, loginKey, refused } from "./login.ts";
import { PUBLIC_HOST_ENV, publicHostProblem } from "./service.ts";
import { serve as listen, sleep, type Server } from "./runtime.ts";

const PORT = 4317;

/** Exit code a worker uses to ask the supervisor (cli.ts) to start it again with the new server code. */
export const RESTART = 75;

export async function serve(o: Options, deps: { session?: Session; build?: boolean; port?: number; quiet?: boolean; watch?: boolean } = {}) {
  const dist = !PAGE_SOURCE ? PREBUILT : deps.build === false ? DIST : await buildPage();
  const app = new App(o, deps.session ?? new Session(o), buildIdOf(dist));
  app.publicHost = publicHostOf();
  if (deps.watch && existsSync(KEPT_RUN)) app.run.restore(KEPT_RUN);
  else app.run.findInterrupted();
  // A restart asks for the port the page is already open on; the old process may still hold it for a moment.
  const fixed = Number(process.env.JOB_SCREENER_PORT) || undefined;
  let server: Server | undefined;
  for (let port = fixed ?? deps.port ?? PORT, tries = 0; !server; tries++) {
    try {
      const at = port;
      server = await listen({ hostname: "127.0.0.1", port, fetch: (req) => app.handle(req, dist, at) });
    } catch (e) {
      if (fixed) {
        if (tries >= 30) throw e;
        await sleep(100);
        continue;
      }
      if (port >= (deps.port ?? PORT) + 10 || deps.port === 0) throw e;
      port++;
    }
  }
  const url = `http://localhost:${server.port}`;
  if (deps.watch && PAGE_SOURCE) watchSource(app, dist, server.port!);
  if (!deps.quiet) {
    process.stdout.write(startMessage(url));
    if (app.publicHost && !loginKey()) process.stdout.write(noLinkMessage(app.publicHost));
    // `rolepick` asked for the browser (cli.ts): open the page once, not again after a restart.
    if (process.env.ROLEPICK_OPEN === "1" && process.env.JOB_SCREENER_RESTART !== "1") openBrowser(url);
    process.on("SIGINT", () => {
      if (app.run.stop(true)) process.stdout.write(" Stopping the run: writing the report with the jobs already finished. Ctrl+C again to quit now.\n");
      else process.exit(0);
    });
  }
  return { server, url, app };
}

/** The first line a worker prints. A fixed port alone isn't a restart: the service and the verify scripts set one. */
export function startMessage(url: string, env: Record<string, string | undefined> = process.env): string {
  return env.JOB_SCREENER_RESTART === "1" ? " Restarted with the new server code.\n" : `\n RolePick is open at ${url}\n Ctrl+C here to close it.\n\n`;
}

/** For a service installed before the public address had a login: it stays shut until a link is made. */
export const noLinkMessage = (host: string) => ` https://${host} now needs an access link and refuses everyone until you make one: rolepick service link\n`;

/**
 * Edits while the server runs. A change in web/ rebuilds the page and tells open pages to reload
 * (their run and results live here, so nothing is lost). A change in src/ needs a new process: once
 * no run is going, this one exits with RESTART and the supervisor in cli.ts starts a fresh one on the
 * same port. A run in progress is never cut short: the restart waits for it to finish.
 */
function watchSource(app: App, dist: string, port: number) {
  let rebuild: ReturnType<typeof setTimeout> | undefined;
  let building = Promise.resolve();
  watch(join(REPO, "web"), { recursive: true }, () => {
    clearTimeout(rebuild);
    rebuild = setTimeout(() => {
      building = building.then(async () => {
        try {
          await buildPage(dist);
          app.newBuild(buildIdOf(dist));
        } catch (e) {
          process.stdout.write(` The page didn't build; the last good one is still served.\n${(e as Error).message}\n`);
        }
      });
    }, 150);
  });
  let stale = false;
  const restart = () => {
    if (!stale || app.run.running()) return;
    app.run.keep(KEPT_RUN);
    process.send?.({ port });
    process.exit(RESTART);
  };
  watch(join(REPO, "src"), { recursive: true }, (_, file) => {
    if (!file?.endsWith(".ts")) return;
    if (!stale && app.run.running()) process.stdout.write(" Server code changed: restarting when this run finishes.\n");
    stale = true;
    setTimeout(restart, 150);
  });
  app.run.onIdle(restart);
}

/** Where a restarting server leaves its last run for the next one. */
const KEPT_RUN = join(DATA, "data/.restart-run.json");

/** The public host the service was installed with, if it's a valid one. */
export function publicHostOf(env: Record<string, string | undefined> = process.env): string | undefined {
  const h = env[PUBLIC_HOST_ENV];
  return h && !publicHostProblem(h) ? h : undefined;
}

/** What tunnels and proxies add to a request they forward. The visitor can't take them off again. */
const FORWARDED = ["cf-connecting-ip", "forwarded", "via", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "x-real-ip"];

/** Asked for as localhost. */
const isLocal = (req: Request, port: number) => [`localhost:${port}`, `127.0.0.1:${port}`].includes(req.headers.get("host") ?? "");

/**
 * Only this page may call the API: another site, or a rebound DNS name, gets nothing. The page is
 * localhost on this port, or the public host a tunnel forwards, which a browser reaches over https.
 * A tunnel connects from this computer too, so with a public host, localhost is only what came through none.
 */
export function fromThisPage(req: Request, port: number, publicHost?: string): boolean {
  const host = req.headers.get("host") ?? "";
  const local = isLocal(req, port) && !(publicHost && FORWARDED.some((h) => req.headers.has(h)));
  const tunnel = publicHost !== undefined && host === publicHost;
  if (!local && !tunnel) return false;
  if (req.method === "GET") return true;
  return req.headers.get("origin") === (tunnel ? `https://${host}` : `http://${host}`);
}

export class App {
  /** Set from the service's plist: see publicHostOf. */
  publicHost: string | undefined;
  /** Read on each request, so a new link (rolepick service link --new) counts at once. */
  loginKey: () => string | undefined = loginKey;
  private listeners = new Set<(data: string, event?: string) => void>();
  // Try and Add are separate clicks. Keep the last few successful reads for ten minutes.
  private tried = new Map<string, { jobs: number; expires: number }>();
  private icons = new Map<string, Promise<Icon | undefined>>();

  constructor(
    private o: Options,
    private session: Session,
    private build = "",
    /** The run the page watches: start, stop, resume, progress, keep across a restart. */
    readonly run = new LiveRun(o),
  ) {}

  /** A rebuilt page: every open page hears the new id and reloads. */
  newBuild(id: string) {
    this.build = id;
    for (const l of this.listeners) l(id, "build");
  }

  async handle(req: Request, dist: string, port: number): Promise<Response> {
    const res = await this.route(req, dist, port);
    // No other site may show this page in a frame: a see-through frame could trick a click on Find jobs,
    // and that click comes from the page itself, so the Origin check below would let it through.
    res.headers.set("x-frame-options", "DENY");
    res.headers.append("content-security-policy", "frame-ancestors 'none'");
    // Cloudflare keeps scripts and styles for everyone unless told not to.
    if (!isLocal(req, port)) res.headers.append("cache-control", "private");
    return res;
  }

  private async route(req: Request, dist: string, port: number): Promise<Response> {
    // First: a broken Host makes a broken req.url, and the runtime logs what new URL throws, access link and all.
    if (!fromThisPage(req, port, this.publicHost)) return new Response("Forbidden", { status: 403 });
    const url = new URL(req.url);
    if (!isLocal(req, port)) {
      const key = this.loginKey();
      if (req.method === "GET" && url.pathname === "/login") return login(url.searchParams.get("key") ?? "", key);
      if (!loggedIn(req, key)) return refused(url.pathname);
    }
    if (url.pathname === "/api/icon" && req.method === "GET") return this.icon(url.searchParams.get("host") ?? "");
    if (url.pathname.startsWith("/api/")) {
      try {
        return await this.api(req, url.pathname, port);
      } catch (e) {
        return json({ error: (e as Error).message }, 500);
      }
    }
    return pageFile(dist, url.pathname);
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
    const boards: BoardRow[] = allBoards(pickedBoards(REPO), saved).map((b) => ({ name: b.name, url: b.url, note: b.note, own: b.own, fits: b.fits, regions: b.regions, selected: ticked.has(urlKey(b.url)), last: saved.last[urlKey(b.url)] }));
    const { maxJobs, maxCredits, model, cacheOnly } = this.o;
    return { boards, roles: this.o.roles ?? this.o.profile.roles, search: saved.search, selectionByHand: saved.selectionByHand, ownRoles: saved.ownRoles, settings: { maxJobs, maxCredits, model, cacheOnly }, run: this.run.view() };
  }

  private async api(req: Request, path: string, port: number): Promise<Response> {
    const body = req.method === "GET" ? {} : ((await req.json().catch(() => ({}))) as Record<string, unknown>);
    const route = `${req.method} ${path}`;
    if (req.method === "GET" && path.startsWith("/api/runs/")) {
      const view = pastRun(join(DATA, "runs"), decodeURIComponent(path.slice("/api/runs/".length)));
      return view ? json(view) : json({ error: "That run's results aren't on disk." }, 404);
    }
    switch (route) {
      case "GET /api/state":
        return json(this.state());

      case "POST /api/boards/try": {
        const result = boardLink(body.url);
        if ("error" in result) return json(result, 400);
        const link = result.url;
        this.tried.delete(link);
        const jobs = await this.session.tryBoard(link).catch((e: Error) => {
          throw new Error(`Couldn't read that page: ${explainError(e.message, this.o.model).split("\n")[0]}`);
        });
        if (!jobs) return json({ error: NO_LISTINGS }, 422);
        if (this.tried.size >= 32) this.tried.delete(this.tried.keys().next().value!);
        this.tried.set(link, { jobs, expires: Date.now() + 10 * 60_000 });
        return json({ name: nameFor(link), url: link, jobs } satisfies TryResult);
      }

      case "POST /api/boards": {
        const result = boardLink(body.url);
        if ("error" in result) return json(result, 400);
        const link = result.url;
        const read = this.tried.get(link);
        if (!read || read.expires <= Date.now()) return json({ error: "Try this board link again before adding it." }, 409);
        const saved = loadSaved(SAVED);
        if (!allBoards(pickedBoards(REPO), saved).some((b) => urlKey(b.url) === urlKey(link))) {
          saved.own.push({ name: nameFor(link), url: link, addedAt: new Date().toISOString(), jobsWhenAdded: read.jobs });
          saveSaved(SAVED, saved);
        }
        this.tried.delete(link);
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
          throw new Error(`Couldn't read that resume: ${explainError(e.message, this.o.model).split("\n")[0]}`);
        });
        return json(read);
      }

      // Jobs saved on the server before saves moved to the page's localStorage. Each browser imports them once
      // (it keeps a flag); the file is left as it is.
      case "GET /api/saved-before": {
        const f = join(DATA, "data/saved-jobs.json");
        try {
          return json(existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : []);
        } catch {
          return json([]);
        }
      }

      case "GET /api/runs":
        return json(listRuns(join(DATA, "runs")));

      case "POST /api/run/resume": {
        if (this.run.running()) return json({ error: "A run is already going. Stop it first." }, 409);
        if (!isRunDir(body.dir)) return json({ error: "No such run." }, 400);
        const why = this.run.whyNot(body.dir);
        if (why || !this.run.resume(body.dir)) return json({ error: why ?? "That run isn't interrupted." }, 409);
        return json(this.state());
      }

      case "POST /api/run/stop":
        this.run.stop();
        return json(this.state());

      case "GET /api/run/events":
        return this.events(req, port);

      case "GET /api/run/report": {
        const f = this.run.reportFile();
        if (!f || !existsSync(f)) return new Response("No report yet.", { status: 404 });
        return new Response(readFileSync(f, "utf8"), { headers: { "content-type": "text/plain; charset=utf-8" } });
      }
    }
    return json({ error: `no such call: ${route}` }, 404);
  }

  private start(body: Record<string, unknown>): Response {
    if (this.run.running()) return json({ error: "A run is already going. Stop it first." }, 409);
    const saved = loadSaved(SAVED);
    const all = allBoards(pickedBoards(REPO), saved);
    const want = new Set((Array.isArray(body.urls) ? body.urls : []).map((u) => urlKey(String(u))));
    const refs: BoardRef[] = all.filter((b) => want.has(urlKey(b.url))).map(({ name, url, note }) => ({ name, url, note }));
    if (!refs.length) return json({ error: "Tick at least one board." }, 400);
    // Unknown levels, workplaces and regions are dropped; an empty list means "any".
    const search = cleanSearch(body);
    if (!search.roles.length) return json({ error: "Pick at least one role." }, 400);
    saved.selection = refs.map((r) => r.url);
    saved.selectionByHand = body.byHand === true;
    saved.search = search;
    saveSaved(SAVED, saved);

    this.run.start(refs, search);
    return json(this.state());
  }

  /** Server-sent events: the run as it changes (at most every 200ms), and each new build of the page. */
  private events(req: Request, port: number): Response {
    let send: (d: string, event?: string) => void = () => {};
    let unwatch = () => {};
    let beat: ReturnType<typeof setInterval>;
    const drop = () => {
      this.listeners.delete(send);
      unwatch();
    };
    const stream = new ReadableStream<string>({
      start: (ctrl) => {
        send = (d, event) => {
          try {
            // A new access link ends the streams the old one opened.
            if (!isLocal(req, port) && !loggedIn(req, this.loginKey())) {
              clearInterval(beat);
              drop();
              return ctrl.close();
            }
            ctrl.enqueue(`${event ? `event: ${event}\n` : ""}data: ${d}\n\n`);
          } catch {
            drop();
          }
        };
        // A page that lost the server tries again each second, so it finds a restarted one quickly.
        ctrl.enqueue("retry: 1000\n\n");
        if (this.build) send(this.build, "build");
        send(JSON.stringify(this.run.view() ?? null));
        this.listeners.add(send);
        unwatch = this.run.watch((v) => send(JSON.stringify(v ?? null)));
        beat = setInterval(() => send(JSON.stringify(this.run.view() ?? null)), 15_000);
        req.signal.addEventListener("abort", () => {
          clearInterval(beat);
          drop();
        });
      },
      cancel: () => {
        clearInterval(beat);
        drop();
      },
    });
    return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache" } });
  }
}

const json = (data: unknown, status = 200) => Response.json(data, { status });
