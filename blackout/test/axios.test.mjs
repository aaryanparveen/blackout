// Cross-check `blackout analyze` on axios@6ab4e94 against the viewer's hand-made data.
// Needs a clone: AXIOS_SRC=/path/to/axios npm test (skipped otherwise). The clone is only read.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { analyze, parseSlots } from "../src/analyze.mjs";

const SRC = process.env.AXIOS_SRC;
const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const WEB = here("../../web/");
const skip = !SRC || !existsSync(SRC) ? "set AXIOS_SRC to an axios clone at 6ab4e94" : !existsSync(WEB + "src/codebase.js") ? "web/src not found" : false;

const opts = (count) => ({
  folders: JSON.parse(readFileSync(here("../examples/axios.folders.json"), "utf8")),
  slots: parseSlots(JSON.parse(readFileSync(here("../examples/axios.slots.json"), "utf8"))),
  count,
  date: "2026-12-03",
});
const KEY = { root: "lib", core: "lib/core", defaults: "lib/defaults", adapters: "lib/adapters", cancel: "lib/cancel", platform: "lib/platform", helpers: "lib/helpers", env: "lib/env" };

test("web/public/data/city.json is exactly what analyze produces", { skip }, () => {
  const { rev, updatedAt, ...file } = JSON.parse(readFileSync(WEB + "public/data/city.json", "utf8"));
  // the file's own plots are the prior (they are kept); a first run gives the same ones
  for (const prior of [file, null]) assert.deepEqual(JSON.parse(JSON.stringify(analyze(SRC, { ...opts("nonblank"), prior }))), file);
  assert.deepEqual(file.repo, { name: "axios/axios", commit: "6ab4e94", date: "2026-12-03" });
  assert.ok(Number.isInteger(rev) && rev >= 1 && /^\d{4}-\d\d-\d\dT/.test(updatedAt));
  // the demo's 8 heroes: plots 1-8 are axios.slots.json's buildings
  const slots = parseSlots(JSON.parse(readFileSync(here("../examples/axios.slots.json"), "utf8")));
  for (const f of file.folders) {
    assert.equal(f.slot, slots[f.path], f.path);
    assert.equal(f.slot, f.plot <= 8 ? `building ${f.plot}` : undefined, f.path);
  }
  assert.deepEqual(file.folders.map((f) => f.plot).sort((a, b) => a - b), Array.from({ length: file.folders.length }, (_, i) => i + 1));
});

test("district folders match web/src/district-data.js file for file (non-blank lines)", { skip }, async () => {
  const { DISTRICT } = await import(new URL("src/district-data.js", "file:///" + WEB.replaceAll("\\", "/")).href);
  const by = new Map(analyze(SRC, opts("nonblank")).folders.map((f) => [f.path, f]));
  for (const d of DISTRICT) {
    assert.ok(by.has(d.path), d.path);
    assert.deepEqual(by.get(d.path).files, d.files, d.path);
    assert.equal(by.get(d.path).lines, d.lines, d.path);
  }
});

test("lib folders match web/src/codebase.js in its own measure (non-blank, non-comment .js lines)", { skip }, async () => {
  const { FOLDERS, LINKS } = await import(new URL("src/codebase.js", "file:///" + WEB.replaceAll("\\", "/")).href);
  const city = analyze(SRC, opts("code"));
  const by = new Map(city.folders.map((f) => [f.path, f]));
  for (const [k, F] of Object.entries(FOLDERS)) {
    const f = by.get(KEY[k]);
    assert.equal(f.slot, F.building, k);
    assert.deepEqual(f.files.filter(([n]) => n.endsWith(".js")), F.files, k);
    assert.deepEqual(f.files.filter(([n]) => !n.endsWith(".js")).map(([n]) => n), ["lib/core", "lib/adapters", "lib/helpers", "lib/env"].includes(KEY[k]) ? ["README.md"] : [], `${k}: only README.md is extra`);
  }
  const L = new Map(city.links.map(([a, b, n]) => [`${a}|${b}`, n]));
  for (const [a, b, n] of LINKS) {
    const k = [KEY[a], KEY[b]].sort().join("|");
    // codebase.js lists lib<->adapters as 4; the clone has 5 (four adapters import ../utils.js,
    // and lib/axios.js imports ./adapters/adapters.js). tools/axios_stats.mjs also counts 5.
    assert.equal(L.get(k), k === "lib|lib/adapters" ? n + 1 : n, k);
  }
});
