// A direct fetch connects to the address that was checked. Looking the name up again could give another answer:
// a name that says "public" to the check and "this computer" a moment later. Proved on Bun and on Node.

import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { REPO } from "../src/options.ts";

const dir = mkdtempSync(join(tmpdir(), "rolepick-fetch-"));
const ready = (async () => {
  // good.pem is trusted by the child (NODE_EXTRA_CA_CERTS); untrusted.pem names the same site and isn't.
  for (const name of ["good", "untrusted"]) {
    const made = Bun.spawnSync(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", `/CN=${name}`, "-addext", "subjectAltName=DNS:good.example", "-keyout", join(dir, `${name}.key`), "-out", join(dir, `${name}.pem`)]);
    if (made.exitCode !== 0) throw new Error(made.stderr.toString());
  }
  // Bundled for Node, as the package is (scripts/build.ts). Split, so public-fetch.ts loads after the child swaps the DNS lookup.
  const built = await Bun.build({ entrypoints: [join(REPO, "test/public-fetch-child.ts")], outdir: dir, target: "node", format: "esm", splitting: true });
  if (!built.success) throw new Error(built.logs.map(String).join("\n"));
})();

for (const runtime of ["bun", "node"]) {
  test(
    `on ${runtime}, a fetch reaches only the address that was checked, with the certificate checked against the name`,
    async () => {
      const bin = runtime === "bun" ? process.execPath : Bun.which("node");
      if (!bin) return; // nothing to prove without Node
      await ready;
      const child = Bun.spawn([bin, join(dir, "public-fetch-child.js"), dir], { env: { PATH: process.env.PATH, HOME: dir, NODE_EXTRA_CA_CERTS: join(dir, "good.pem") }, stdout: "pipe", stderr: "pipe" });
      const [out, err] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
      expect([await child.exited, err]).toEqual([0, ""]);
      expect(JSON.parse(out)).toEqual({
        // The check saw a public address; the next lookup would say this computer.
        flipped: "not reached",
        flippedRedirect: "not reached",
        flippedDns: "not reached",
        lookups: 1,
        refusedRedirect: "PrivateAddressError",

        https: "GET good.example:PORT/ ",
        wrongName: "failed: ERR_TLS_CERT_ALTNAME_INVALID",
        untrusted: "failed: certificate",
        redirect: [true, false, "GET good.example:PORT/landed "],
        post: "POST good.example:PORT/ é",

        sixName: "GET six.example:PORT/ ",
        sixLiteral: "GET [::1]:PORT/ ",
        refusedFirst: "GET refused-first.example:PORT/ ",
        silentFirst: "GET silent-first.example:PORT/ ",
        silentWait: "a second",
        allRefused: "failed",
        noRoute: "failed",
        noRouteHttps: "failed",

        gzip: "squeezed",
        br: "squeezed",
        gzipEmpty: "",
        deflate: "squeezed",
        none: [204, ""],
        reset: [205, ""],
        longHeaders: "long",
        upgrade: "the site gave no answer",
        oddStatus: "the site answered 999",

        timeout: "TimeoutError",
        abort: "AbortError",
        abortedBefore: "AbortError",
        stuckLookup: "TimeoutError",
        stuckLookupAbort: "AbortError",
        stuckRedirect: "TimeoutError",
        timeoutInBody: "failed",
        leftUnread: 200,
        cancel: "closed",

        oneAddress: "GET good.example:PORT/ ",
        twoAddresses: "GET refused-first.example:PORT/ ",
      });
    },
    30_000,
  );
}
