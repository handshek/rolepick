// What the supervisor and the server read from their environment. A port in the shell is only a port: the
// LaunchAgent says it is the service with a variable of its own, and only a respawn says it is a restart.

import { describe, expect, test } from "bun:test";
import { runsAsService } from "../src/service.ts";
import { startMessage } from "../src/server.ts";

describe("the supervisor's environment", () => {
  test("a port set in a terminal is not the service, so a broken edit waits for the fix", () => {
    expect(runsAsService({ JOB_SCREENER_PORT: "4406" })).toBe(false);
    expect(runsAsService({ JOB_SCREENER_PORT: "4317", JOB_SCREENER_SERVICE: "1" })).toBe(true);
  });

  test("a first start on a fixed port says where the page is, and only a respawn says it restarted", () => {
    const url = "http://localhost:4406";
    expect(startMessage(url, { JOB_SCREENER_PORT: "4406" })).toBe("\n job-screener is open at http://localhost:4406\n Ctrl+C here to close it.\n\n");
    expect(startMessage(url, { JOB_SCREENER_PORT: "4406", JOB_SCREENER_RESTART: "1" })).toBe(" Restarted with the new server code.\n");
  });
});
