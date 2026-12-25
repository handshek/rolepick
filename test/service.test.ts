// `rolepick service`: the arguments, the LaunchAgent it writes, and how it reads launchd's answer.

import { describe, expect, test } from "bun:test";
import { parseLaunchctl, parseService, plist, plistPort, plistPublicHost } from "../src/service.ts";

describe("service arguments", () => {
  test("install takes a port and passes every other flag to web", () => {
    expect(parseService(["install", "--port", "4350", "--model", "anthropic/claude-haiku-5.5", "--cache-only"])).toEqual({
      ok: true,
      command: { kind: "install", port: 4350, webArgs: ["--model", "anthropic/claude-haiku-5.5", "--cache-only"] },
    });
  });
  test("install defaults to the web page's port and takes --port=N", () => {
    expect(parseService(["install"])).toEqual({ ok: true, command: { kind: "install", port: 4317, webArgs: [] } });
    expect(parseService(["install", "--port=4400"])).toEqual({ ok: true, command: { kind: "install", port: 4400, webArgs: [] } });
  });
  test("a relative --profile is fixed to where the command ran, since the service runs from the repo", () => {
    expect(parseService(["install", "--profile", "me.json"], "/Users/x/notes")).toEqual({ ok: true, command: { kind: "install", port: 4317, webArgs: ["--profile", "/Users/x/notes/me.json"] } });
    expect(parseService(["install", "--profile=/abs/me.json"], "/Users/x")).toEqual({ ok: true, command: { kind: "install", port: 4317, webArgs: ["--profile", "/abs/me.json"] } });
  });
  test("bad ports, a missing value and unknown commands are one-line errors", () => {
    expect(parseService(["install", "--port", "http"])).toEqual({ ok: false, error: `--port must be a port number from 1 to 65535, got "http"` });
    expect(parseService(["install", "--port", "70000"])).toEqual({ ok: false, error: `--port must be a port number from 1 to 65535, got "70000"` });
    expect(parseService(["install", "--port"])).toEqual({ ok: false, error: "--port needs a value" });
    expect(parseService(["start"])).toEqual({ ok: false, error: `unknown service command "start": use install, link, uninstall, status or logs` });
    expect(parseService(["status", "--port", "1"])).toEqual({ ok: false, error: `service status takes no options, got "--port 1"` });
  });
  test("--public-host is for the plist, not for web, and must be a bare host name", () => {
    expect(parseService(["install", "--port", "4318", "--public-host", "rolepick.example.com", "--model", "m/x"])).toEqual({
      ok: true,
      command: { kind: "install", port: 4318, webArgs: ["--model", "m/x"], publicHost: "rolepick.example.com" },
    });
    expect(parseService(["install", "--public-host=rolepick.example.com"])).toEqual({ ok: true, command: { kind: "install", port: 4317, webArgs: [], publicHost: "rolepick.example.com" } });
    for (const bad of ["https://rolepick.example.com", "rolepick.example.com:443", "rolepick.example.com/", "localhost", "example", "Rolepick.Example.com", "10.0.0.1", "-a.example.com"]) {
      expect(parseService(["install", "--public-host", bad])).toEqual({ ok: false, error: `--public-host must be a host name like rolepick.example.com (no https://, port or path), got "${bad}"` });
    }
    expect(parseService(["install", "--public-host"])).toEqual({ ok: false, error: "--public-host needs a value" });
  });
  test("link shows the access link; --new makes another", () => {
    expect(parseService(["link"])).toEqual({ ok: true, command: { kind: "link", fresh: false } });
    expect(parseService(["link", "--new"])).toEqual({ ok: true, command: { kind: "link", fresh: true } });
    expect(parseService(["link", "--port", "1"])).toEqual({ ok: false, error: `service link takes only --new, got "--port 1"` });
  });
  test("the other commands, and help", () => {
    expect(parseService(["uninstall"])).toEqual({ ok: true, command: { kind: "uninstall" } });
    expect(parseService(["status"])).toEqual({ ok: true, command: { kind: "status" } });
    expect(parseService(["logs"])).toEqual({ ok: true, command: { kind: "logs" } });
    expect(parseService(["--help"])).toEqual({ ok: false, usage: true, exitCode: 0 });
    expect(parseService([])).toEqual({ ok: false, usage: true, exitCode: 2 });
  });
});

describe("the LaunchAgent", () => {
  const spec = { label: "dev.job-screener.web", bun: "/Users/x/.bun/bin/bun", repo: "/Users/x/dev/job & screener", port: 4317, webArgs: ["--model", "anthropic/claude-haiku-5.5"], log: "/Users/x/Library/Logs/job-screener/dev.job-screener.web.log" };

  test("runs this checkout with absolute paths, restarts after a crash at most every 10 s, and logs to one file", () => {
    expect(plist(spec)).toBe(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>dev.job-screener.web</string>
  <key>ProgramArguments</key>
  <array>
    <string>/Users/x/.bun/bin/bun</string>
    <string>/Users/x/dev/job &amp; screener/src/cli.ts</string>
    <string>web</string>
    <string>--model</string>
    <string>anthropic/claude-haiku-5.5</string>
  </array>
  <key>WorkingDirectory</key>
  <string>/Users/x/dev/job &amp; screener</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>JOB_SCREENER_PORT</key>
    <string>4317</string>
    <key>JOB_SCREENER_SERVICE</key>
    <string>1</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>ThrottleInterval</key>
  <integer>10</integer>
  <key>StandardOutPath</key>
  <string>/Users/x/Library/Logs/job-screener/dev.job-screener.web.log</string>
  <key>StandardErrorPath</key>
  <string>/Users/x/Library/Logs/job-screener/dev.job-screener.web.log</string>
</dict>
</plist>
`);
  });
  test("status reads the port back from the plist", () => {
    expect(plistPort(plist({ ...spec, port: 4350 }))).toBe(4350);
    expect(plist(spec)).not.toContain("JOB_SCREENER_PUBLIC_HOST");
    expect(plist({ ...spec, publicHost: "rolepick.example.com" })).toContain(`    <key>JOB_SCREENER_SERVICE</key>
    <string>1</string>
    <key>JOB_SCREENER_PUBLIC_HOST</key>
    <string>rolepick.example.com</string>
  </dict>`);
    expect(plistPort("<plist></plist>")).toBe(undefined);
    expect(plistPublicHost(plist({ ...spec, publicHost: "rolepick.example.com" }))).toBe("rolepick.example.com");
    expect(plistPublicHost(plist(spec))).toBe(undefined);
  });
});

describe("launchd's answer", () => {
  const print = (state: string, extra: string) => `gui/501/dev.job-screener.web = {
\tactive count = 1
\tpath = /Users/x/Library/LaunchAgents/dev.job-screener.web.plist
\ttype = LaunchAgent
\tstate = ${state}

\tprogram = /Users/x/.bun/bin/bun
${extra}
\tendpoints = {
\t\t"com.example" = {
\t\t\tport = 0x1
\t\t\tstate = active
\t\t}
\t}
}`;
  test("a running job has its pid", () => {
    expect(parseLaunchctl(print("running", "\truns = 2\n\tpid = 748\n\tlast exit code = 1"))).toEqual({ kind: "running", pid: 748 });
  });
  test("a stopped job has its last exit code; a nested state line doesn't count", () => {
    expect(parseLaunchctl(print("not running", "\truns = 5\n\tlast exit code = 2"))).toEqual({ kind: "stopped", exitCode: "2" });
  });
  test("a job launchd doesn't know is absent", () => {
    expect(parseLaunchctl(undefined)).toEqual({ kind: "absent" });
  });
});
