import { test, expect } from "bun:test";
import { Gate, gated, isBusy } from "../src/llm.ts";

test("the gate never runs more calls at once than its limit", async () => {
  const gate = new Gate(3);
  let now = 0;
  let most = 0;
  const call = () =>
    gate.run(async () => {
      most = Math.max(most, ++now);
      await Bun.sleep(5);
      now--;
      return 1;
    });
  const all = await Promise.all(Array.from({ length: 20 }, call));
  expect(all).toHaveLength(20);
  expect(most).toBe(3);
});

test("a busy API is waited out; any other error is not", async () => {
  const waits: number[] = [];
  let tries = 0;
  const busy = Object.assign(new Error("Number of concurrent requests across all models has exceeded your organization's limit"), { statusCode: 429 });
  const r = await gated(new Gate(1), async () => (++tries < 3 ? Promise.reject(busy) : "ok"), async (ms) => void waits.push(ms));
  expect(r).toBe("ok");
  expect(waits).toHaveLength(2);
  let other = 0;
  await expect(gated(new Gate(1), async () => (other++, Promise.reject(new Error("bad request"))), async () => {})).rejects.toThrow("bad request");
  expect(other).toBe(1);
  expect(isBusy({ statusCode: 529 })).toBe(true);
  expect(isBusy(new Error("invalid schema"))).toBe(false);
});
