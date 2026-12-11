// A board of four jobs, a fake web and a scripted model, for runs that crash and resume (resume.test.ts and
// crash-child.ts). No network, no credits. `hang`: the check of that job never gets an answer, so a run stays there.

import { parseOptions } from "../src/options.ts";
import type { Budget } from "../src/web.ts";
import { FakeWeb, json, promptText, scriptedModel, toolCall } from "./fakes.ts";
import { MockLanguageModelV4 } from "ai/test";

export const BOARD = { name: "Acme board", url: "https://board.example.com/jobs" };
export const JOBS = ["frontend-1", "frontend-2", "frontend-3", "frontend-4"].map((j) => `https://board.example.com/job/${j}`) as [string, string, string, string];
export const SEARCH = { roles: ["frontend engineer"], levels: [], where: { workplaces: ["remote" as const], regions: ["india" as const] }, fresh: false };

const parsed = parseOptions(["--max-jobs", "4", "--concurrency", "1"]);
if (!parsed.ok) throw new Error("options");
export const o = parsed.opts;

const page = (n: number) => `Frontend Engineer ${n} at Acme. We are remote-first and hire anywhere, including India. Applications are open.`;

export const web = (budget: Budget) =>
  new FakeWeb({ [BOARD.url]: JOBS.map((u, i) => `- [Frontend Engineer ${i + 1}](${u})`).join("\n"), ...Object.fromEntries(JOBS.map((u, i) => [u, page(i + 1)])) }, {}, budget);

/** The model, and the jobs whose check it began (`checked`), in order. */
export function model(hang?: string, onHang = () => {}) {
  const checked: string[] = [];
  const { model: answer } = scriptedModel((system, all) => {
    if (system.includes("You read job-board pages"))
      return [json({ jobs: JOBS.map((url, i) => ({ title: `Frontend Engineer ${i + 1}`, company: "Acme", location: "Remote", pay: null, posted: null, url })), filterUrl: null, nextPages: [], lastPage: null })];
    if (system.includes("You shortlist jobs")) return [json({ picks: JOBS.map((_, i) => ({ i, fit: "strong", why: "frontend" })), skipped: "" })];
    if (system.includes("You check evidence")) return [json({ answers: [0, 1].map((n) => ({ n, supports: true, why: "" })) })];
    const url = JOBS.find((u) => all.includes(`link: ${u}`))!;
    if (!all.includes("tool: ")) return [toolCall("read_page", { url })];
    return [toolCall("finish", { summary: "ok", claims: [
      { check: "location", status: "meets", quote: "hire anywhere, including India", note: "" },
      { check: "live", status: "meets", quote: "Applications are open", note: "" },
    ] })];
  });
  const m = new MockLanguageModelV4({
    doGenerate: async (opts: any) => {
      const { all } = promptText(opts.prompt);
      const url = JOBS.find((u) => all.includes(`link: ${u}`));
      if (url && !all.includes("tool: ")) {
        checked.push(url);
        if (url === hang) {
          onHang();
          return new Promise(() => {});
        }
      }
      return (answer as any).doGenerate(opts);
    },
  });
  return { model: m, checked };
}
