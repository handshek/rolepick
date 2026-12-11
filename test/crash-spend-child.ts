// The four-job run with three checks at once, where every check after the first reads its posting (1 credit) and
// then never hears back. Once all three hang it prints "hanging <credits spent>" and waits to be killed.
//   bun test/crash-spend-child.ts <cwd>

import { MockLanguageModelV4 } from "ai/test";
import { parseOptions } from "../src/options.ts";
import { Session } from "../src/session.ts";
import { promptText } from "./fakes.ts";
import { BOARD, JOBS, model, SEARCH, web } from "./resume-world.ts";

const [cwd] = Bun.argv.slice(2);
process.chdir(cwd!);
const parsed = parseOptions(["--max-jobs", "4", "--concurrency", "3"]);
if (!parsed.ok) throw new Error("options");
const base = model().model as unknown as { doGenerate: (o: unknown) => Promise<unknown> };
let hung = 0;
const m = new MockLanguageModelV4({
  doGenerate: async (opts: any) => {
    const { all } = promptText(opts.prompt);
    const url = JOBS.find((u) => all.includes(`link: ${u}`));
    if (url && url !== JOBS[0] && all.includes("tool: ")) {
      if (++hung === 3) setTimeout(() => console.log(`hanging ${session.budget.spent}`), 100);
      return new Promise(() => {});
    }
    return base.doGenerate(opts) as any;
  },
});
const session = new Session(parsed.opts, { model: m, web });
await session.run([BOARD], () => {}, SEARCH);
