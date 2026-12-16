// A model endpoint that accepts every connection and never answers, so a run can be shown mid-step without a
// model call ever leaving this computer. Each connection is logged, as proof of what the run tried.
// usage: node model-stub.mjs --port 4499 --log <file>
import { createServer } from "node:http";
import { appendFileSync } from "node:fs";

const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
};
const port = Number(arg("port"));
const log = arg("log");
if (!port || !log) {
  console.error("usage: node model-stub.mjs --port <port> --log <file>");
  process.exit(2);
}
const held = [];
createServer((req) => {
  appendFileSync(log, `${new Date().toISOString()} ${req.method} ${req.url}\n`);
  held.push(req); // never answered
}).listen(port, "127.0.0.1", () => console.log(`model stub on 127.0.0.1:${port}, logging to ${log}`));
