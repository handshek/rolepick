import { pickJobs } from "../src/filter.ts";
import { starterProfile } from "../src/profile.ts";
import { Usage } from "../src/llm.ts";
import { scriptedModel, json } from "./fakes.ts";
import { expect, test } from "bun:test";
import { PassThrough } from "node:stream";
import { parseOptions } from "../src/options.ts";
import { runCap } from "../src/estimate.ts";
import { askDepth, chooseDepth, depthFlags } from "../src/depth.ts";
import { Picker } from "../src/picker.ts";

async function answer(boards: number | undefined, ...keys: string[]) {
  const input = new PassThrough();
  let screen = "";
  const result = chooseDepth({ input, out: { write(s) { screen += s; } } }, boards);
  for (const key of keys) input.write(key);
  const limits = await result;
  expect(input.listenerCount("data")).toBe(0);
  return { limits, screen };
}

test("the checklist offers a next step without quoting a price before the choice", async () => {
  const p = new Picker({
    boards: [{ name: "Acme", url: "https://acme.example/jobs", own: false }],
    selection: ["https://acme.example/jobs"], last: {}, maxJobs: 10, maxCredits: 50,
    chooseLimits: true, tryBoard: async () => ({ jobs: 0 }),
  });
  for (const key of ["", "e"]) {
    await p.key(key);
    const lines = p.render().join("\n");
    expect(lines).toContain("1 board selected");
    expect(lines).toContain("enter next");
    expect(lines).not.toContain("10 checks");
  }
});

test("Quick shows its real cap even for a large selection", async () => {
  const { limits, screen } = await answer(41, "\r");
  expect(screen).toContain("all 41 boards combined");
  expect(screen).toMatch(/Quick +up to 10 jobs +71 Context credits max/);
  expect(screen).toContain("billed separately");
  expect(limits).toEqual({ maxJobs: 10, maxCredits: 71, pages: 5 });
});

test("a single link can check more jobs and read deeper into the board", async () => {
  expect((await answer(1, "\x1b[B", "\r")).limits).toEqual({ maxJobs: 25, maxCredits: 200, pages: 10 });
  expect((await answer(1, "3\r")).limits).toEqual({ maxJobs: 50, maxCredits: 500, pages: 20 });
});

test("Custom rejects invalid numbers and budgets that would silently skip boards", async () => {
  const { limits, screen } = await answer(4, "4\r0\r3.5\r20\r50\r95\r");
  expect(screen).toContain("positive whole number");
  expect(screen).toContain("at least 64 credits");
  expect(limits).toEqual({ maxJobs: 20, maxCredits: 95, pages: 20 });
  expect((await answer(1, "4\r18\r\r")).limits).toEqual({ maxJobs: 18, maxCredits: 55, pages: 20 });
});

test("quitting either step restores the cursor and offers no run", async () => {
  for (const input of ["q", "4\r20\rq", "4\r\x03"]) {
    const { limits, screen } = await answer(1, input);
    expect(screen).toContain("\x1b[?25h");
    expect(limits).toBeUndefined();
  }
});

test("prompt on interactive launches only, with no limits supplied", () => {
  const url = "https://acme.example/jobs";
  expect(askDepth(true, [])).toBe(true);
  expect(askDepth(true, [url, "--role", "AI engineer"])).toBe(true);
  expect(askDepth(false, [url])).toBe(false);
  for (const args of [["--max-jobs=15"], ["--pages", "4"], ["--cache-only"], ["--max-credits", "25"]]) {
    expect(askDepth(true, [url, ...args])).toBe(false);
  }
});

test("Standard checks beyond the first ten when enough roles match", async () => {
  const limits = (await answer(1, "2\r")).limits!;
  const jobs = Array.from({ length: 28 }, (_, i) => ({
    title: "AI Engineer", company: `Firm ${i}`, url: `https://example.org/job/${i}`, from: "page" as const,
  }));
  const { model } = scriptedModel(() => [json({ picks: jobs.map((_, i) => ({ i, fit: "strong", why: "AI" })), skipped: "" })]);
  const { picks } = await pickJobs(jobs, starterProfile(["AI Engineer"]), model, new Usage("test"), limits.maxJobs);
  expect(picks).toHaveLength(25);
  expect(picks.at(-1)?.job.company).toBe("Firm 24");
});

test("limits chosen before selecting boards reach the browser worker unchanged", async () => {
  const { limits, screen } = await answer(undefined, "2\r");
  expect(screen).toContain("each search");
  expect(screen).toContain("Quick reads up to 20 boards");
  const args = depthFlags(limits!);
  const parsed = parseOptions(args);
  if (!parsed.ok) throw new Error("browser rejected the chosen limits");
  expect(parsed.opts).toMatchObject({ maxJobs: 25, maxCredits: 200, pages: 10, capSet: true });
  expect(askDepth(true, args)).toBe(false);
});

test("choosing more boards in the browser cannot raise a preset or custom ceiling", async () => {
  for (const [keys, cap] of [["1\r", 50], ["4\r12\r64\r", 64]] as const) {
    const { limits } = await answer(undefined, keys);
    const parsed = parseOptions(depthFlags(limits!));
    if (!parsed.ok) throw new Error("invalid browser settings");
    const { maxCredits, capSet, maxJobs } = parsed.opts;
    expect(runCap(maxCredits, capSet, 41, maxJobs)).toBe(cap);
  }
});

test("a custom budget chosen at launch tells you how many boards fit", async () => {
  const { screen } = await answer(undefined, "4\r12\r65\r");
  expect(screen).toContain("up to 29 boards per search");
});
