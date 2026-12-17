// Takes over the run in <dir> as soon as <go> exists, prints whether it got it, then stays alive as its owner until
// killed. takeover.test.ts starts several at once.
//   bun test/takeover-child.ts <dir> <go>

import { existsSync } from "node:fs";
import { takeOver } from "../src/run-record.ts";

const [dir, go] = Bun.argv.slice(2);
while (!existsSync(go!)) Bun.sleepSync(1);
console.log(takeOver(dir!) ? "took" : "refused");
setInterval(() => {}, 60_000);
