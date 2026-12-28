// `rolepick service`: keeps `rolepick web` running as a macOS LaunchAgent, so it starts at login
// and outlives the terminal. launchd restarts it when it dies. Keys stay in ~/.config: the plist holds
// only paths, the port and the web flags. The access link's key isn't in it either (login.ts).

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { get } from "node:http";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { loginKey, loginLink, newLoginKey } from "./login.ts";
import { ENTRY, parseOptions, REPO } from "./options.ts";
import { Session } from "./session.ts";
import { serve, sleep, spawnSync } from "./runtime.ts";

export const LABEL = "dev.job-screener.web";
/** The one name besides localhost the page answers at; see publicHostOf in server.ts. */
export const PUBLIC_HOST_ENV = "JOB_SCREENER_PUBLIC_HOST";
export const DEFAULT_PORT = 4317;
/** launchd waits this long between starts, so a server that can't start retries slowly instead of spinning. */
export const THROTTLE_SECONDS = 10;

export const SERVICE_USAGE = `Usage: rolepick service install [--port 4317] [web options]   run the page in the background, from login
       rolepick service status
       rolepick service logs
       rolepick service link [--new]                             show the public address's access link
       rolepick service uninstall

--public-host rolepick.example.com lets the page answer at that name too, over https,
for a tunnel (like Cloudflare Tunnel) that forwards it here under that same host name.
A plain TCP forward (ssh -R, ngrok tcp) can't be told from localhost, so don't use one.
It opens only with its access link: anyone who has the link can start runs on your keys.
service link --new makes another link and cancels the old one everywhere it was opened.
Web options are the ones rolepick web takes, like --model anthropic/claude-haiku-5.5.
Keys are read from ~/.config/job-screener/ and ~/.config/context-dev/, not from the shell.`;

type Install = { kind: "install"; port: number; webArgs: string[]; publicHost?: string };
export type ServiceCommand = Install | { kind: "uninstall" } | { kind: "status" } | { kind: "logs" } | { kind: "link"; fresh: boolean };

/** `bun` is the runtime that runs `entry` (src/cli.ts in a checkout, the bundle in the package): Bun, or Node. */
export type ServiceSpec = { label: string; bun: string; repo: string; entry?: string; port: number; webArgs: string[]; log: string; publicHost?: string };

/** A host name a tunnel serves the page at, like rolepick.example.com: lower case, two labels at least, no port. */
export function publicHostProblem(h: string): string | undefined {
  const ok = h.length <= 253 && /^(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/.test(h) && !/^[\d.]+$/.test(h) && !/(^|\.)localhost$/.test(h);
  return ok ? undefined : `--public-host must be a host name like rolepick.example.com (no https://, port or path), got "${h}"`;
}

export type ServiceState = { kind: "absent" } | { kind: "stopped"; exitCode?: string } | { kind: "running"; pid: number };

/** `argv` is what follows `service`. The service runs from the repo, so a relative --profile becomes absolute here. */
export function parseService(argv: string[], cwd = process.cwd()): { ok: true; command: ServiceCommand } | { ok: false; error: string } | { ok: false; usage: true; exitCode: 0 | 2 } {
  const [kind, ...rest] = argv;
  if (kind === undefined) return { ok: false, usage: true, exitCode: 2 };
  if (kind === "-h" || kind === "--help") return { ok: false, usage: true, exitCode: 0 };
  if (kind === "uninstall" || kind === "status" || kind === "logs") {
    return rest.length ? { ok: false, error: `service ${kind} takes no options, got "${rest.join(" ")}"` } : { ok: true, command: { kind } };
  }
  if (kind === "link") {
    const other = rest.filter((a) => a !== "--new");
    return other.length ? { ok: false, error: `service link takes only --new, got "${other.join(" ")}"` } : { ok: true, command: { kind, fresh: rest.length > 0 } };
  }
  if (kind !== "install") return { ok: false, error: `unknown service command "${kind}": use install, link, uninstall, status or logs` };
  let port = DEFAULT_PORT;
  let publicHost: string | undefined;
  const webArgs: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!;
    const [flag, inline] = a.startsWith("--") && a.includes("=") ? [a.slice(0, a.indexOf("=")), a.slice(a.indexOf("=") + 1)] : [a, undefined];
    if (flag !== "--port" && flag !== "--profile" && flag !== "--public-host") {
      webArgs.push(a);
      continue;
    }
    const value = inline ?? rest[++i];
    if (value === undefined) return { ok: false, error: `${flag} needs a value` };
    if (flag === "--profile") {
      webArgs.push("--profile", isAbsolute(value) ? value : resolve(cwd, value));
      continue;
    }
    if (flag === "--public-host") {
      const problem = publicHostProblem(value);
      if (problem) return { ok: false, error: problem };
      publicHost = value;
      continue;
    }
    if (!/^[1-9]\d*$/.test(value) || Number(value) > 65535) return { ok: false, error: `--port must be a port number from 1 to 65535, got "${value}"` };
    port = Number(value);
  }
  return { ok: true, command: { kind: "install", port, webArgs, ...(publicHost ? { publicHost } : {}) } };
}

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The LaunchAgent. No environment is copied from the shell, so no key can end up in it. */
export function plist(s: ServiceSpec): string {
  const args = [s.bun, s.entry ?? join(s.repo, "src/cli.ts"), "web", ...s.webArgs].map((a) => `    <string>${xml(a)}</string>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${xml(s.label)}</string>
  <key>ProgramArguments</key>
  <array>
${args}
  </array>
  <key>WorkingDirectory</key>
  <string>${xml(s.repo)}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>JOB_SCREENER_PORT</key>
    <string>${s.port}</string>
    <key>JOB_SCREENER_SERVICE</key>
    <string>1</string>${s.publicHost ? `
    <key>${PUBLIC_HOST_ENV}</key>
    <string>${xml(s.publicHost)}</string>` : ""}
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>ThrottleInterval</key>
  <integer>${THROTTLE_SECONDS}</integer>
  <key>StandardOutPath</key>
  <string>${xml(s.log)}</string>
  <key>StandardErrorPath</key>
  <string>${xml(s.log)}</string>
</dict>
</plist>
`;
}

/** Only the LaunchAgent sets JOB_SCREENER_SERVICE. A port set in a terminal is only a port. */
export const runsAsService = (env: Record<string, string | undefined> = process.env) => env.JOB_SCREENER_SERVICE === "1";

export function plistPort(text: string): number | undefined {
  const m = text.match(/<key>JOB_SCREENER_PORT<\/key>\s*<string>(\d+)<\/string>/);
  return m ? Number(m[1]) : undefined;
}

export const plistPublicHost = (text: string): string | undefined => text.match(new RegExp(`<key>${PUBLIC_HOST_ENV}</key>\\s*<string>([^<]+)</string>`))?.[1];

/** Reads `launchctl print gui/<uid>/<label>`; a failed print means launchd doesn't have the job. */
export function parseLaunchctl(text: string | undefined): ServiceState {
  if (text === undefined) return { kind: "absent" };
  const pid = text.match(/^\tpid = (\d+)$/m)?.[1];
  if (/^\tstate = running$/m.test(text) && pid) return { kind: "running", pid: Number(pid) };
  return { kind: "stopped", exitCode: text.match(/^\tlast exit code = (.+)$/m)?.[1] };
}

/** JOB_SCREENER_SERVICE_LABEL lets a test install a second service beside the real one. */
function paths() {
  const label = process.env.JOB_SCREENER_SERVICE_LABEL || LABEL;
  const home = homedir();
  const domain = `gui/${process.getuid!()}`;
  return { label, domain, target: `${domain}/${label}`, plist: join(home, "Library/LaunchAgents", `${label}.plist`), log: join(home, "Library/Logs/job-screener", `${label}.log`) };
}
type Paths = ReturnType<typeof paths>;

function launchctl(...args: string[]) {
  const r = spawnSync(["launchctl", ...args]);
  return { ok: r.exitCode === 0, out: r.stdout, err: r.stderr.trim() };
}

const state = (target: string) => {
  const r = launchctl("print", target);
  return parseLaunchctl(r.ok ? r.out : undefined);
};

async function portFree(port: number): Promise<boolean> {
  try {
    const s = await serve({ hostname: "127.0.0.1", port, fetch: () => new Response() });
    await s.stop();
    return true;
  } catch {
    return false;
  }
}

async function answers(url: string, ms: number): Promise<boolean> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(250)) {
    try {
      if ((await fetch(url, { signal: AbortSignal.timeout(1000) })).ok) return true;
    } catch {}
  }
  return false;
}

/**
 * What the page running now does at the public address without the cookie. Only a 401 proves its login is on. "open" is a
 * version from before the access link, not restarted since. No answer in time, or any other one, proves nothing.
 */
const publicLogin = (port: number, host: string) =>
  new Promise<"on" | "open" | "unknown">((done) => {
    // fetch on Node doesn't let a caller set Host.
    get({ hostname: "127.0.0.1", port, headers: { host }, signal: AbortSignal.timeout(2000) }, (r) => {
      r.resume();
      done(r.statusCode === 401 ? "on" : r.statusCode === 200 ? "open" : "unknown");
    }).on("error", () => done("unknown"));
  });

const stillOpen = (host: string) => `✖ https://${host} is still open to everyone: the running page is an older version. Run rolepick service install again, with the options you used, to restart it.`;
const maybeOpen = (host: string) => `✖ Couldn't tell whether https://${host} asks for its access link: the page gave no clear answer. If it's running, it may be an older version that is open to everyone. Run rolepick service install again, with the options you used, to restart it.`;

/** Printed in the terminal only: the server's own output goes to a log. */
const showLink = (host: string, key = loginKey() ?? newLoginKey()) =>
  console.log(`Open https://${host} with this access link, once in each browser. Anyone who has it can start runs on your keys.\n\n  ${loginLink(host, key)}\n\nTo cancel it and make another: rolepick service link --new`);

const display = (p: string) => p.replace(homedir(), "~");

const COMMANDS: { [K in ServiceCommand["kind"]]: (p: Paths, c: Extract<ServiceCommand, { kind: K }>) => Promise<number> } = {
  async logs(p) {
    if (!existsSync(p.log)) {
      console.log(`No log yet at ${display(p.log)}.`);
      return 0;
    }
    process.stdout.write(readFileSync(p.log, "utf8").split("\n").slice(-200).join("\n"));
    return 0;
  },

  async link(p, command) {
    const text = existsSync(p.plist) ? readFileSync(p.plist, "utf8") : "";
    const host = plistPublicHost(text);
    if (!host) {
      console.error("✖ The page has no public address: rolepick service install --public-host rolepick.example.com gives it one.");
      return 1;
    }
    const login = await publicLogin(plistPort(text) ?? DEFAULT_PORT, host);
    if (login === "open") {
      console.error(stillOpen(host));
      return 1;
    }
    // Still given: with the page stopped or stuck, the owner can cancel the old link all the same.
    if (login === "unknown") console.error(maybeOpen(host));
    showLink(host, command.fresh ? newLoginKey() : undefined);
    return 0;
  },

  async uninstall(p) {
    const loaded = state(p.target).kind !== "absent";
    const file = existsSync(p.plist);
    if (!loaded && !file) {
      console.log(`Nothing to remove: ${p.label} isn't installed.`);
      return 0;
    }
    if (loaded) {
      const r = launchctl("bootout", p.target);
      if (!r.ok && state(p.target).kind !== "absent") {
        console.error(`✖ launchctl couldn't stop ${p.label}: ${r.err}`);
        return 1;
      }
    }
    rmSync(p.plist, { force: true });
    console.log(`Removed ${p.label}. Its log stays at ${display(p.log)}.`);
    return 0;
  },

  async status(p) {
    const s = state(p.target);
    const text = existsSync(p.plist) ? readFileSync(p.plist, "utf8") : "";
    const port = plistPort(text);
    const host = plistPublicHost(text);
    const url = `http://localhost:${port ?? DEFAULT_PORT}`;
    if (s.kind === "absent") {
      console.log(existsSync(p.plist) ? `${p.label} is installed but not loaded: it starts at next login, or now with rolepick service install.` : `${p.label} isn't installed: rolepick service install starts it.`);
      return 1;
    }
    if (s.kind === "stopped") {
      console.log(`${p.label} is installed but not running (last exit code ${s.exitCode ?? "unknown"}). See rolepick service logs.`);
      return 1;
    }
    const up = await answers(url, 2000);
    console.log(up ? `${p.label} is running at ${url} (pid ${s.pid}). Log: ${display(p.log)}` : `${p.label} is running (pid ${s.pid}) but ${url} doesn't answer yet. See rolepick service logs.`);
    if (host) {
      const login = await publicLogin(port ?? DEFAULT_PORT, host);
      if (login === "on") console.log(`https://${host} opens with its access link: rolepick service link`);
      else console.error(login === "open" ? stillOpen(host) : maybeOpen(host));
    }
    return up ? 0 : 1;
  },

  async install(p, command) {
    const parsed = parseOptions(command.webArgs);
    if (!parsed.ok) {
      console.error(`✖ ${"usage" in parsed ? "service install takes the options rolepick web takes, see --help" : parsed.error}`);
      return 2;
    }
    if (parsed.opts.board) {
      console.error("✖ service install takes no board link: pick boards on the page");
      return 2;
    }
    // The service sees no shell variables, so check the keys the way it will: from the files only.
    for (const k of ["ANTHROPIC_API_KEY", "OPENROUTER_API_KEY", "CONTEXT_DEV_API_KEY"]) delete process.env[k];
    try {
      new Session(parsed.opts);
    } catch (e) {
      console.error(`✖ The service can't see shell variables. ${(e as Error).message}`);
      return 2;
    }

    const url = `http://localhost:${command.port}`;
    const text = plist({ label: p.label, bun: process.execPath, repo: REPO, entry: ENTRY, port: command.port, webArgs: command.webArgs, log: p.log, publicHost: command.publicHost });
    const before = state(p.target);
    const old = existsSync(p.plist) ? readFileSync(p.plist, "utf8") : undefined;
    if (before.kind === "running" && old === text && (!command.publicHost || (await publicLogin(command.port, command.publicHost)) === "on")) {
      console.log(`Already installed and running at ${url}.`);
      if (command.publicHost) showLink(command.publicHost);
      return 0;
    }
    const ours = before.kind !== "absent" && old !== undefined && plistPort(old) === command.port;
    if (!ours && !(await portFree(command.port))) {
      console.error(`✖ Port ${command.port} is in use by another program. Stop it, or pick another with --port.`);
      return 1;
    }
    if (before.kind !== "absent") launchctl("bootout", p.target);
    mkdirSync(dirname(p.log), { recursive: true });
    mkdirSync(dirname(p.plist), { recursive: true });
    writeFileSync(p.plist, text);
    // Before the server starts, or its log would say there's no link yet.
    if (command.publicHost && !loginKey()) newLoginKey();
    // Right after a bootout launchd can refuse the label for a moment.
    let loaded = launchctl("bootstrap", p.domain, p.plist);
    for (let i = 0; !loaded.ok && i < 10; i++) {
      await sleep(300);
      loaded = launchctl("bootstrap", p.domain, p.plist);
    }
    if (!loaded.ok) {
      console.error(`✖ launchctl couldn't load ${display(p.plist)}: ${loaded.err}`);
      return 1;
    }
    if (!(await answers(url, 30_000))) {
      console.error(`✖ Installed ${p.label}, but ${url} doesn't answer after 30 s. See rolepick service logs.`);
      return 1;
    }
    const also = command.publicHost ? ` and answers at https://${command.publicHost}` : "";
    console.log(`${old === undefined ? "Installed" : "Reinstalled"} ${p.label}: running at ${url}${also}, and starts at login. Log: ${display(p.log)}`);
    if (command.publicHost) showLink(command.publicHost);
    return 0;
  },
};

export async function runService(command: ServiceCommand): Promise<number> {
  if (process.platform !== "darwin") {
    console.error("✖ rolepick service needs macOS: it runs the page with launchd.");
    return 2;
  }
  const run = COMMANDS[command.kind] as (p: Paths, c: ServiceCommand) => Promise<number>;
  return run(paths(), command);
}
