// The page's line to the server (watchRun in web/lib/api.ts): the run as it changes, and whether the server is out of
// reach. A fake EventSource stands in for the browser's.

import { afterAll, expect, test } from "bun:test";
import { watchRun } from "../lib/api.ts";

class FakeSource {
  static last: FakeSource;
  onmessage?: (m: { data: string }) => void;
  onerror?: () => void;
  onopen?: () => void;
  closed = false;
  constructor(readonly url: string) {
    FakeSource.last = this;
  }
  addEventListener() {}
  close() {
    this.closed = true;
  }
}

const was = { EventSource: globalThis.EventSource, document: globalThis.document };
Object.assign(globalThis, { EventSource: FakeSource, document: { querySelector: () => null } });
afterAll(() => Object.assign(globalThis, was));

test("the page hears when the server goes away, and when it is back with the run as it is now", () => {
  const runs: unknown[] = [];
  const lost: boolean[] = [];
  const stop = watchRun((r) => runs.push(r), (l) => lost.push(l));
  const es = FakeSource.last;
  expect(es.url).toBe("/api/run/events");
  es.onopen!();
  es.onmessage!({ data: JSON.stringify({ id: 1, status: "running" }) });
  es.onerror!();
  es.onerror!();
  es.onopen!();
  es.onmessage!({ data: JSON.stringify({ id: 1, status: "interrupted" }) });
  expect(lost).toEqual([false, true, true, false]);
  expect(runs).toEqual([{ id: 1, status: "running" }, { id: 1, status: "interrupted" }]);
  stop();
  expect(es.closed).toBe(true);
});
