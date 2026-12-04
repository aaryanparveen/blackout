import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export const tmp = (prefix = "blackout-test-") => mkdtempSync(join(tmpdir(), prefix));

/** Write a tree of files: { "src/a.js": "text" | Buffer }. */
export function writeTree(root, tree) {
  for (const [rel, body] of Object.entries(tree)) {
    const f = join(root, rel);
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, body);
  }
  return root;
}

export const lines = (n, prefix = "x") => Array.from({ length: n }, (_, i) => `const ${prefix}${i} = ${i};`).join("\n") + "\n";

/** A small city like the axios one, for ledger tests. */
export const CITY = {
  repo: { name: "acme/http", commit: "abc1234", date: "2026-12-03" },
  folders: [
    { path: "lib", files: [["utils.js", 600], ["axios.js", 50]], role: "root", slot: "building 1" },
    { path: "lib/core", files: [["Axios.js", 278], ["AxiosError.js", 175], ["dispatchRequest.js", 72]], role: "core", slot: "building 2" },
    { path: "lib/defaults", files: [["index.js", 134]], role: "config", slot: "building 3" },
    { path: "lib/adapters", files: [["http.js", 1299], ["fetch.js", 620], ["xhr.js", 291]], role: "adapters", slot: "building 4" },
    { path: "tests/unit/core", files: [["AxiosError.test.js", 400], ["Axios.test.js", 200]], role: "tests" },
    { path: "docs/pages", files: [["retries.md", 50]], role: "docs" },
  ],
  links: [["lib/adapters", "lib/core", 16]],
};
