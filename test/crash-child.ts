// Runs (or resumes) the four-job run in its own process, in the folder given, until the check of `hang` begins;
// then it prints "hanging" and waits there to be killed. resume.test.ts kills it with SIGKILL, as a crash would.
//   bun test/crash-child.ts <cwd> <hang-url> [<run-dir-to-resume>]

import { Session } from "../src/session.ts";
import { BOARD, model, o, SEARCH, web } from "./resume-world.ts";

const [cwd, hang, resume] = Bun.argv.slice(2);
process.chdir(cwd!);
const m = model(hang, () => console.log("hanging"));
const session = new Session(o, { model: m.model, web });
if (resume) await session.resume(resume, () => {});
else await session.run([BOARD], () => {}, SEARCH);
console.log("finished");
