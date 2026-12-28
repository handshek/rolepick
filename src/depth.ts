import { boardLimit, runCap } from "./estimate.ts";
import { choose, KeyReader, Quit, type KeyIO } from "./keys.ts";
import type { Options } from "./options.ts";

type Limits = Pick<Options, "maxJobs" | "maxCredits" | "pages">;

const presets = [
  { name: "Quick", maxJobs: 10, maxCredits: 50, pages: 5 },
  { name: "Standard", maxJobs: 25, maxCredits: 200, pages: 10 },
  { name: "Thorough", maxJobs: 50, maxCredits: 500, pages: 20 },
] as const;
const quick = presets[0];
const quickBoards = boardLimit(quick.maxCredits, quick.maxJobs);

export function askDepth(tty: boolean, args: string[]) {
  return tty && !args.some((arg) => /^--(?:max-jobs|max-credits|pages|cache-only)(?:=|$)/.test(arg));
}

export function depthFlags({ maxJobs, maxCredits, pages }: Limits) {
  return [`--max-jobs=${maxJobs}`, `--max-credits=${maxCredits}`, `--pages=${pages}`];
}

export async function chooseDepth(io: KeyIO, boards?: number, color = false): Promise<Limits | undefined> {
  const keys = new KeyReader(io);
  const { out } = io;
  try {
    const options = presets.map(({ name, maxCredits, maxJobs, pages }) => {
      const cap = boards === undefined ? maxCredits : runCap(maxCredits, false, boards, maxJobs);
      const label = `${name.padEnd(9)} up to ${maxJobs} jobs   ${String(cap).padStart(3)} Context credits max`;
      return { id: name, label, limits: { maxJobs, maxCredits: cap, pages } };
    });
    const scope = boards === undefined ? "each search" : boards === 1 ? "this board" : `all ${boards} boards combined`;
    out.write(`\n I'll check whether jobs are open and fit your location.\n Limits apply to ${scope}. Model usage is billed separately.\n`);
    if (boards === undefined) out.write(` Quick reads up to ${quickBoards} boards. Choose Standard for more.\n`);
    out.write("\n");
    const pick = await choose(keys, out, {
      question: "How many jobs should I check?",
      options: [...options, { id: "custom", label: "Custom    Set both limits" }],
      color,
      quit: true,
    });
    const plan = options.find((p) => p.id === pick);
    if (plan) return plan.limits;

    out.write(" Press q to cancel.\n");
    const maxJobs = await numberInput(keys, out, "Maximum jobs to check", 1);
    const minimum = boards && boards > 1 ? runCap(0, false, boards, maxJobs) : 1;
    const suggested = runCap(quick.maxCredits, false, boards ?? quickBoards, maxJobs);
    if (boards === undefined) out.write(" Budget about 3 credits per job plus 1 per board.\n");
    const maxCredits = await numberInput(keys, out, "Context credit limit", minimum, suggested);
    if (boards === undefined) {
      const count = boardLimit(maxCredits, maxJobs);
      out.write(` This budget covers up to ${count} board${count === 1 ? "" : "s"} per search.\n`);
    }
    return { maxJobs, maxCredits, pages: 20 };
  } catch (e) {
    if (!(e instanceof Quit)) throw e;
    return undefined;
  } finally {
    keys.close();
  }
}

async function numberInput(keys: KeyReader, out: KeyIO["out"], label: string, min: number, suggested?: number) {
  const prompt = ` ${label}${suggested ? ` (Enter for ${suggested})` : ""}: `;
  let text = "";
  for (;;) {
    out.write(`\r\x1b[K${prompt}${text}`);
    const chunk = (await keys.next()).replace(/\x1b\[20[01]~/g, "");
    if (chunk.includes("\x03") || chunk === "\x1b") {
      out.write("\n");
      throw new Quit();
    }
    if (chunk.startsWith("\x1b")) continue;
    for (let i = 0; i < chunk.length; i++) {
      const k = chunk[i]!;
      if (k === "q") {
        out.write("\n");
        throw new Quit();
      }
      if (k === "\r" || k === "\n") {
        keys.unread(chunk.slice(i + 1).replace(/^\n/, ""));
        const value = text === "" ? suggested : Number(text);
        if (value !== undefined && Number.isSafeInteger(value) && value >= min && text.length < 16) {
          out.write(`\r\x1b[K${prompt}${value}\n`);
          return value;
        }
        out.write(min > 1 && value !== undefined && value < min ? `\n Allow at least ${min} credits to include every board.\n` : "\n Enter a positive whole number.\n");
        text = "";
        break;
      }
      if (k === "\x7f" || k === "\b") text = text.slice(0, -1);
      else if (k === "\x15") text = "";
      else if (k >= " " && text.length < 16) text += /[0-9]/.test(k) ? k : "?";
    }
  }
}
