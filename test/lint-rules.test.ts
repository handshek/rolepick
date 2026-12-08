// The project's lint rules (web/lint/job-screener.mjs) run on the mistakes they were written for. Each "before" is
// code from a real commit, copied as it was; each "after" is the same code as it was fixed, which must stay clean.
// Also: every lint exception in web/app carries a reason and an "until" date that hasn't passed.

import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ESLint } from "eslint";

const ROOT = join(import.meta.dir, "..");
const eslint = new ESLint({ cwd: ROOT, overrideConfigFile: join(ROOT, "web/quartz.eslint.config.mjs") });

/** The project's rule ids that fire on this code, as if it were a screen in web/app. */
async function fired(code: string): Promise<string[]> {
  const [r] = await eslint.lintText(code, { filePath: join(ROOT, "web/app/Fixture.tsx") });
  const fatal = r!.messages.find((m) => m.fatal);
  if (fatal) throw new Error(`fixture doesn't parse: ${fatal.message}`);
  return r!.messages.filter((m) => m.ruleId?.startsWith("job-screener/")).map((m) => `${m.ruleId} ${m.line}`);
}

const screen = (jsx: string) => `export function Fixture({ run, p, s, read, checked, row, theme }: any) {\n  return (\n    <>\n${jsx}\n    </>\n  );\n}\n`;

describe("job-screener/no-explainer", () => {
  test("a1d994a: the Running screen's three explainer lines", async () => {
    const before = screen(`
            <PageHeaderDescription>{run.roles?.length ? \`Looking for \${run.roles.join(", ")}.\` : "Looking for the roles in your profile."} The results show here when the checks finish.</PageHeaderDescription>
          <PageHeaderStat label="Picked to check" value={p.shortlist?.picked ?? 0} detail={p.shortlist?.picked === undefined ? "after the boards" : undefined} />
          <TableEmpty title={p.step === "boards" ? "Reading the boards" : "Picking the jobs to check"}>The jobs that fit your roles show here, then each one is checked.</TableEmpty>`);
    expect(await fired(before)).toEqual(["job-screener/no-explainer 5", "job-screener/no-explainer 6", "job-screener/no-explainer 7"]);
    const after = screen(`
            <PageHeaderDescription>{run.roles?.length ? \`Looking for \${run.roles.join(", ")}.\` : "Looking for the roles in your profile."}</PageHeaderDescription>
          <PageHeaderStat label="Picked to check" value={p.shortlist?.picked ?? 0} />
          <PageHeaderStat label="Jobs found" value={p.found ?? 0} detail={p.found === undefined ? \`\${read} of \${p.boards.length} boards read\` : undefined} />
          <PageHeaderStat label="Credits" value={run.credits} detail={\`of \${run.creditCap}\`} />
          <TableEmpty title={p.step === "boards" ? "Reading the boards" : "Picking the jobs to check"} />`);
    expect(await fired(after)).toEqual([]);
  });

  test("4cfbc6c: the Stopping alert's fixed sentence", async () => {
    const before = screen(`
        <Alert>
          <AlertTitle>Stopping</AlertTitle>
          <AlertDescription>No new checks start. The jobs already checked are kept, and the results show when the running checks end.</AlertDescription>
        </Alert>`);
    expect(await fired(before)).toEqual(["job-screener/no-explainer 7"]);
    // An alert that tells what happened, from the run's data, stays.
    const after = screen(`
        <Alert>
          <AlertTitle>It opened another page</AlertTitle>
          <AlertDescription>It opened {s.movedTo} instead, so the jobs below are from there.</AlertDescription>
        </Alert>`);
    expect(await fired(after)).toEqual([]);
  });

  test("0d12ddc: counts written into the Results description", async () => {
    const before = screen(`
              <PageHeaderDescription>
                {run.roles?.length ? \`Looked for \${run.roles.join(", ")}.\` : "Looked for the roles in your profile."} Read {s.jobs} jobs on {s.boards} board{s.boards === 1 ? "" : "s"} and checked {s.checked}.
              </PageHeaderDescription>`);
    expect(await fired(before)).toEqual(["job-screener/no-explainer 6"]);
  });

  test("fdef717: a hint line under each result group", async () => {
    const before = `export const GROUPS: { bucket: string; title: string; hint: string }[] = [
  { bucket: "apply", title: "Apply", hint: "Fits where you want to work and still taking applications, both quoted." },
];
export const Group = ({ g }: any) => <span className="type-body-sm text-text-3">{g.hint}</span>;
`;
    expect(await fired(before)).toEqual(["job-screener/no-explainer 1", "job-screener/no-explainer 2"]);
    expect(await fired(`export const GROUPS: { bucket: string; title: string }[] = [{ bucket: "apply", title: "Apply" }];\n`)).toEqual([]);
  });
});

describe("job-screener/control-height", () => {
  test("46f20a6 and e390d57: 24px xs controls", async () => {
    const before = screen(`
    <Button size="xs" variant="secondary">Apply</Button>
    <SegmentedControl
      size="xs"
      aria-label="Theme"
      value={theme}
    />
    <Button variant="ghost" size="icon-xs" aria-label="Remove resume" />`);
    expect(await fired(before)).toEqual(["job-screener/control-height 5", "job-screener/control-height 7", "job-screener/control-height 11"]);
    const after = screen(`
    <Button size="sm" variant="secondary">Apply</Button>
    <SegmentedControl size="sm" aria-label="Theme" value={theme} />
    <Button variant="ghost" size="icon-sm" aria-label="Remove resume" />`);
    expect(await fired(after)).toEqual([]);
  });
});

describe("lint exceptions", () => {
  test("every job-screener exception and allow-focus-off in web/app has a reason and an until date that hasn't passed", () => {
    const today = new Date().toISOString().slice(0, 10);
    const bad: string[] = [];
    for (const f of readdirSync(join(ROOT, "web/app"), { recursive: true }) as string[]) {
      if (!/\.(tsx?|css)$/.test(f)) continue;
      readFileSync(join(ROOT, "web/app", f), "utf8")
        .split("\n")
        .forEach((line, i) => {
          if (!/eslint-disable[\w-]*\s+[^\n]*job-screener\/|allow-focus-off/.test(line)) return;
          const until = /until (\d{4}-\d\d-\d\d)/.exec(line)?.[1];
          if (!until || until < today || !/ -- \S|allow-focus-off: \S/.test(line)) bad.push(`web/app/${f}:${i + 1} needs a reason and an "until YYYY-MM-DD" that hasn't passed: fix the code it covers, or ask the owner and move the date`);
        });
    }
    expect(bad).toEqual([]);
  });
});
