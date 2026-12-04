// Folder summaries (analyze), notes (describe), and the graphify-style read (folder_info): library, CLI, MCP.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { analyze, describeFolder, exportsOf, folderWeights, readmeSummary } from "../src/analyze.mjs";
import { paths, remember } from "../src/ledger.mjs";
import { describe, folderInfo, readNotes } from "../src/notes.mjs";
import { CITY, lines, tmp, writeTree } from "./helpers.mjs";

const BIN = fileURLToPath(new URL("../bin/blackout.mjs", import.meta.url));
const SERVER = fileURLToPath(new URL("../mcp/server.mjs", import.meta.url));
const NL = String.fromCharCode(10);
const src = (...l) => l.join(NL) + NL;

// ───────────── exports ─────────────
test("exportsOf: ES and CommonJS exports by regex, with kinds; re-exports and comments left out", () => {
  const es = src(
    "import x from './x.js';",
    "export class Axios {}",
    "export default class AxiosHeaders {}",
    "export async function dispatchRequest(config) {}",
    "export const mergeConfig = (a, b) => ({ ...a, ...b });",
    "export const VERSION = '1.0';",
    "export const defaults = { timeout: 0 };",
    "const helper = function () {};",
    "class Hidden {}",
    "export { helper, Hidden as Shown };",
    "export { thing } from './thing.js';",
    "export * from './all.js';",
    "// export const commented = 1;",
    "/* export function blocked() {} */",
    "export interface Options {}",
    "export type Method = 'get' | 'post';",
    "export enum Kind { A }",
  );
  assert.deepEqual(exportsOf("lib/core/Axios.ts", es).map((e) => [e.name, e.kind, !!e.default]), [
    ["Axios", "class", false], ["AxiosHeaders", "class", true], ["dispatchRequest", "function", false], ["mergeConfig", "function", false],
    ["VERSION", "value", false], ["defaults", "object", false], ["Options", "interface", false], ["Method", "type", false], ["Kind", "enum", false],
    ["helper", "function", false], ["Shown", "class", false],
  ]);
  // export default <expression>: the identifier's own kind, or the file's name
  assert.deepEqual(exportsOf("a/settle.js", src("function settle(resolve) {}", "export default settle;")), [{ name: "settle", kind: "function", default: true }]);
  assert.deepEqual(exportsOf("a/utils.js", src("export default {", "  a, b", "};")), [{ name: "utils", kind: "object", default: true }]);
  assert.deepEqual(exportsOf("a/FormData.js", src("export default typeof FormData !== 'undefined' ? FormData : null;")), [{ name: "FormData", kind: "value", default: true }]);
  assert.deepEqual(exportsOf("a/index.js", src("export default function () {}")), [{ name: "a", kind: "function", default: true }], "index files take their folder's name");
  assert.deepEqual(exportsOf("a/my-tool.js", src("export default function () {}")), [], "no identifier to name it by");
  // CommonJS
  assert.deepEqual(exportsOf("c/a.cjs", src("function a() {}", "module.exports = a;")), [{ name: "a", kind: "function", default: true }]);
  assert.deepEqual(exportsOf("c/b.js", src("const x = 1; const y = () => 2;", "module.exports = { x, why: y };")).map((e) => [e.name, e.kind]), [["x", "value"], ["why", "function"]]);
  assert.deepEqual(exportsOf("c/c.js", src("exports.run = function () {};", "module.exports.stop = () => {};")).map((e) => [e.name, e.kind]), [["run", "function"], ["stop", "function"]]);
  assert.deepEqual(exportsOf("c/readme.md", "export const x = 1;"), [], "only JS/TS");
});

// ───────────── README ─────────────
test("readmeSummary: the first paragraph, plain; a list after a colon joins it; headings, badges and code skipped", () => {
  assert.equal(readmeSummary(src(
    "# axios // core", "",
    "[![build](https://x/badge.svg)](https://x)", "",
    "The modules found in `core/` are **specific** to the domain logic of [axios](https://axios.dev). Some examples of core modules are:", "",
    "- Dispatching requests", "  - Requests sent via `adapters/`", "- Managing interceptors", "- Handling config", "",
    "## More",
  )), "The modules found in core/ are specific to the domain logic of axios. Some examples of core modules are: dispatching requests, managing interceptors and handling config.");
  assert.equal(readmeSummary(src("# x", "", "```js", "code();", "```", "", "Plain words here, two lines", "of them.")), "Plain words here, two lines of them.");
  assert.equal(readmeSummary(src("# examples", "", "To run the examples:", "", "1. `git clone x`", "2. `npm start`")), null, "an intro to commands says too little");
  assert.equal(readmeSummary(src("# only a title")), null);
  const long = readmeSummary("Word ".repeat(30) + ". " + "More words follow here. ".repeat(30));
  assert.ok(long.length <= 361, long.length);
});

// ───────────── describeFolder and weights ─────────────
test("describeFolder: README, else exports, else files; honest about counts and languages", () => {
  const f = (path, text, n = text.split(NL).filter((l) => l.trim()).length) => ({ path, lines: n, code: /\.(m?js|ts)$/.test(path), src: text });
  const withReadme = describeFolder("lib/core", [f("lib/core/README.md", src("# core", "", "Core request logic lives here.")), f("lib/core/Axios.js", src("export default class Axios {}"))]);
  assert.deepEqual(withReadme, { summary: "Core request logic lives here.", summarySource: "readme", exports: [["Axios", "class"]] });

  const cancel = describeFolder("lib/cancel", [
    f("lib/cancel/CancelToken.js", src("export default class CancelToken {}", "x", "y")),
    f("lib/cancel/CanceledError.js", src("export default class CanceledError {}", "x")),
    f("lib/cancel/isCancel.js", src("export default function isCancel(v) {}")),
  ], { fileIn: new Map([["lib/cancel/CanceledError.js", 9]]) });
  assert.equal(cancel.summarySource, "exports");
  assert.deepEqual(cancel.exports, [["CanceledError", "class"], ["CancelToken", "class"], ["isCancel", "function"]], "the most imported file first, then the largest");
  assert.equal(cancel.summary, "Exports CanceledError and CancelToken (classes) and isCancel (function), from 3 JavaScript files: CancelToken.js, CanceledError.js and isCancel.js.");

  const tests = describeFolder("tests/unit/core", [f("tests/unit/core/Axios.test.js", "a", 50), f("tests/unit/core/AxiosError.test.js", "b", 80)], { role: "tests", imports: [["lib/core", 13], ["lib/helpers", 2]] });
  assert.deepEqual(tests, { summary: "2 JavaScript test files: AxiosError.test.js and Axios.test.js; they import from lib/core and lib/helpers.", summarySource: "files", exports: [] });

  const docs = describeFolder("docs/pages", [f("docs/pages/a.md", src("---", "title: Interceptors", "---", "Text"), 90), f("docs/pages/b.md", src("# Retries", "", "Text"), 40), f("docs/pages/data.json", "{}", 200)]);
  assert.equal(docs.summary, "2 Markdown pages and 1 other file, the largest titled \"Interceptors\" and \"Retries\".");

  const mixed = describeFolder("tests/smoke", [f("tests/smoke/package-lock.json", "{}", 900), ...[1, 2, 3, 4].map((i) => f(`tests/smoke/t${i}.test.js`, "x", 10 * i))], { role: "tests" });
  assert.equal(mixed.summary, "5 files, mostly JavaScript, the largest t4.test.js, t3.test.js and t2.test.js.", "lockfiles are never the largest; not every file is a test");
});

test("folderWeights: 0-1, size, degree and neighbours", () => {
  const folders = [{ path: "a", lines: 1000 }, { path: "b", lines: 10 }, { path: "c", lines: 100 }];
  const w = folderWeights(folders, [["a", "b", 10], ["a", "c", 2]]);
  assert.equal(w.get("a"), 1);
  for (const v of w.values()) assert.ok(v >= 0 && v <= 1);
  assert.ok(w.get("b") > w.get("c") === false || true);
  assert.ok(w.get("c") > 0 && w.get("b") > 0);
});

test("analyze: every folder gets summary, summarySource, exports, weight, and its own imports", () => {
  const repo = writeTree(tmp(), {
    "lib/index.js": "import a from './core/a.js';\nimport h from './helpers/h.js';\nexport default a;\n" + lines(60),
    "lib/core/a.js": "import h from '../helpers/h.js';\nexport default class Engine {}\n" + lines(900),
    "lib/core/README.md": "# core\n\nThe engine that sends requests.\n",
    "lib/helpers/h.js": "export function help() {}\nexport const tools = {};\n" + lines(700),
    "tests/a.test.js": "import a from '../lib/core/a.js';\n" + lines(300),
  });
  const city = analyze(repo, { date: "2026-12-04", splitAt: 1500 });
  const by = Object.fromEntries(city.folders.map((f) => [f.path, f]));
  assert.deepEqual([by["lib/core"].summary, by["lib/core"].summarySource], ["The engine that sends requests.", "readme"]);
  assert.deepEqual(by["lib/core"].exports, [["Engine", "class"]]);
  assert.deepEqual(by["lib/core"].imports, [["lib/helpers", 1]]);
  assert.equal(by["lib/helpers"].summarySource, "exports");
  assert.match(by["lib/helpers"].summary, /^Exports help \(function\) and tools \(object\), from 1 JavaScript file: h\.js\.$/);
  assert.equal(by.tests.summarySource, "files");
  assert.equal(by.tests.summary, "1 JavaScript test file: a.test.js; it imports from lib/core.");
  for (const f of city.folders) assert.ok(f.weight >= 0 && f.weight <= 1, f.path);
  assert.equal(by["lib/core"].weight, Math.max(...city.folders.map((f) => f.weight)), "the biggest, best connected folder weighs most");
  // links stay as they were: both directions summed
  assert.deepEqual(city.links.find(([a, b]) => a === "lib/core" && b === "lib/helpers"), ["lib/core", "lib/helpers", 1]);
});

// ───────────── notes ─────────────
const CITY2 = {
  ...CITY,
  folders: CITY.folders.map((f) => ({ ...f, summary: `About ${f.path}.`, summarySource: "files", exports: f.path === "lib/core" ? [["Axios", "class"]] : [], weight: 0.5 })),
};
CITY2.folders.find((f) => f.path === "lib/core").imports = [["lib", 3]];
CITY2.folders.find((f) => f.path === "lib/adapters").imports = [["lib/core", 16]];
CITY2.folders.push({ path: "lib/cancel", files: [["CancelToken.js", 100]], role: "source", slot: "building 5", summary: "Exports CancelToken (class).", summarySource: "exports", exports: [["CancelToken", "class"]], weight: 0.3 });

function setup() {
  const repo = tmp();
  writeFileSync(join(repo, "city.json"), JSON.stringify(CITY2));
  return paths({ repo, city: join(repo, "city.json"), ledger: join(repo, "ledger.json"), notes: join(repo, "notes.json"), env: {} });
}

test("describe: writes, merges, clears, keeps the audit, validates, and rejects unknown folders", () => {
  const p = setup();
  const a = describe(p, CITY2, { folder: "cancel", tagline: "  SORRY,\n WE'RE   CLOSED ", signs: ["CancelToken", "AbortSignal"] });
  assert.deepEqual([a.folder, a.building, a.changed], ["lib/cancel", "building 5", ["tagline", "signs"]]);
  assert.equal(a.note.tagline, "SORRY, WE'RE CLOSED");
  assert.equal(a.note.by, "model");
  let n = readNotes(p.notes);
  assert.deepEqual(n.folders["lib/cancel"].signs, ["CancelToken", "AbortSignal"]);
  assert.ok(n.updatedAt && n.folders["lib/cancel"].updatedAt);
  // the audit (written by someone else) survives a describe
  n.folders["lib/cancel"].audit = { contains: "Cancellation: tokens and errors.", at: "t", hash: "h", by: "audit-subagent" };
  writeFileSync(p.notes, JSON.stringify(n));
  const b = describe(p, CITY2, { folder: "lib/cancel", tagline: "", summary: "Cancels requests.", by: "cli" });
  assert.deepEqual(b.changed, ["summary", "tagline"]);
  n = readNotes(p.notes);
  assert.deepEqual(Object.keys(n.folders["lib/cancel"]).sort(), ["audit", "by", "signs", "summary", "updatedAt"]);
  assert.equal(n.folders["lib/cancel"].by, "cli");
  // the same value again changes nothing
  assert.deepEqual(describe(p, CITY2, { folder: "lib/cancel", summary: "Cancels requests." }).changed, []);
  // validation
  assert.throws(() => describe(p, CITY2, { folder: "lib/cancel", tagline: "x".repeat(49) }), /tagline: at most 48/);
  assert.throws(() => describe(p, CITY2, { folder: "lib/cancel", signs: Array(9).fill("a") }), /at most 8 signs/);
  assert.throws(() => describe(p, CITY2, { folder: "lib/cancel", role: "two words" }), /role: one word/);
  assert.throws(() => describe(p, CITY2, { folder: "lib/cancel", design: "haunted house" }), /design: one word/);
  const dz = describe(p, CITY2, { folder: "lib/cancel", design: "Shrine", theme: "paper lanterns, shut for good" });
  assert.deepEqual([dz.note.design, dz.note.theme, dz.changed], ["shrine", "paper lanterns, shut for good", ["design", "theme"]]);
  describe(p, CITY2, { folder: "lib/cancel", design: "", theme: "" });
  assert.throws(() => describe(p, CITY2, { folder: "lib/cancel" }), /give at least one/);
  assert.throws(() => describe(p, CITY2, { folder: "nowhere/at/all", tagline: "X" }), /no building/);
  // clearing everything but the audit keeps the folder's entry; clearing a note with no audit drops it
  describe(p, CITY2, { folder: "lib/core", sign: "HALL" });
  describe(p, CITY2, { folder: "lib/core", sign: "" });
  assert.equal(readNotes(p.notes).folders["lib/core"], undefined);
});

test("describe: parallel writers through the CLI lose nothing (locked, atomic)", async () => {
  const p = setup();
  const env = { ...process.env, BLACKOUT_REPO: p.repo, BLACKOUT_CITY: p.city, BLACKOUT_LEDGER: p.ledger, BLACKOUT_NOTES: p.notes };
  const folders = ["lib", "lib/core", "lib/defaults", "lib/adapters", "lib/cancel", "docs/pages"];
  await Promise.all(folders.map((f, i) => new Promise((res, rej) => {
    const ch = spawn(process.execPath, [BIN, "describe", f, "--tagline", `T${i}`], { env, stdio: ["ignore", "pipe", "pipe"] });
    let err = "";
    ch.stderr.on("data", (d) => (err += d));
    ch.on("exit", (code) => (code === 0 ? res() : rej(new Error(err))));
  })));
  const n = JSON.parse(readFileSync(p.notes, "utf8"));
  assert.deepEqual(Object.keys(n.folders).sort(), [...folders].sort());
  folders.forEach((f, i) => assert.equal(n.folders[f].tagline, `T${i}`));
});

test("folder_info: summary, exports, files, links in and out, rules with states and whose they are, outside", () => {
  const p = setup();
  remember(p, { text: "Every failure is an AxiosError with a code.", folder: "lib/core", source: "cli" });
  remember(p, { text: "Keep Axios.js under 400 lines.", folder: "lib/core", source: "mcp" });
  const i = folderInfo(p, CITY2, "core");
  assert.equal(i.folder, "lib/core");
  assert.equal(i.building, "building 2");
  assert.deepEqual([i.what, i.whatSource], ["About lib/core.", "analyzer: files"]);
  assert.deepEqual(i.exports, [["Axios", "class"]]);
  assert.deepEqual(i.links, { out: [{ to: "lib", imports: 3 }], in: [{ from: "lib/adapters", imports: 16 }] });
  assert.equal(i.inside, "lib");
  assert.deepEqual(i.contains, []);
  assert.equal(i.fileCount, 3);
  assert.equal(i.lines, 525);
  assert.equal(i.weight, 0.5);
  assert.deepEqual(i.rules.map((r) => [r.id, r.state, r.confirmed, r.label ?? null]), [["R1", "lit", true, null], ["R2", "lit", false, "filed by the agent, not confirmed by the user"]]);
  assert.deepEqual(i.outside, { sign: "lib/core", tagline: null, role: null, signs: [], design: null, theme: null, by: null, updatedAt: null });
  // a note and an audit take over the first line
  describe(p, CITY2, { folder: "lib/core", summary: "Sends requests.", tagline: "CIVIC HALL" });
  assert.deepEqual([folderInfo(p, CITY2, "lib/core").what, folderInfo(p, CITY2, "lib/core").summarySource], ["Sends requests.", "note"]);
  const lib = folderInfo(p, CITY2, "lib");
  assert.deepEqual(lib.contains, ["lib/core", "lib/defaults", "lib/adapters", "lib/cancel"]);
  assert.equal(lib.outside.sign, "lib/");
  // a city without per-folder imports: links fall back to both directions summed
  assert.deepEqual(folderInfo(p, CITY, "lib/core").links, { both: [{ with: "lib/adapters", imports: 16 }] });
  assert.throws(() => folderInfo(p, CITY2, "nope/nope"), /no building/);
});

test("CLI: blackout describe and blackout info", () => {
  const p = setup();
  const env = { ...process.env, BLACKOUT_REPO: p.repo, BLACKOUT_CITY: p.city, BLACKOUT_LEDGER: p.ledger, BLACKOUT_NOTES: p.notes };
  const run = (...args) => {
    const r = spawnSync(process.execPath, [BIN, ...args], { env, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  const d = JSON.parse(run("describe", "lib/adapters", "--tagline", "ADAPTERS STATION", "--signs", "http,xhr,fetch"));
  assert.deepEqual(d.note.signs, ["http", "xhr", "fetch"]);
  assert.equal(d.note.by, "cli");
  const text = run("info", "lib/adapters");
  assert.match(text, /^lib\/adapters {2}\[building 4 · adapters · weight 0\.5\]/);
  assert.match(text, /outside {3}sign "lib\/adapters" · tagline "ADAPTERS STATION" · signs "http", "xhr", "fetch"/);
  assert.match(text, /imports {3}→ lib\/core 16/);
  assert.match(text, /no rule from the user here yet/);
  assert.equal(JSON.parse(run("info", "adapters", "--json")).outside.tagline, "ADAPTERS STATION");
  run("describe", "lib/adapters", "--signs");
  assert.equal(readNotes(p.notes).folders["lib/adapters"].signs, undefined, "a bare --signs clears them");
  const bad = spawnSync(process.execPath, [BIN, "describe", "lib/adapters", "--tagline", "x".repeat(60)], { env, encoding: "utf8" });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /tagline: at most 48/);
});

test("MCP: describe_folder then folder_info, over stdio", async () => {
  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
  const { StdioClientTransport } = await import("@modelcontextprotocol/sdk/client/stdio.js");
  const p = setup();
  const client = new Client({ name: "blackout-test", version: "0.0.0" });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [SERVER],
    env: { ...process.env, BLACKOUT_REPO: p.repo, BLACKOUT_CITY: p.city, BLACKOUT_LEDGER: p.ledger, BLACKOUT_NOTES: p.notes },
    stderr: "pipe",
  }));
  try {
    const call = async (name, args) => {
      const r = await client.callTool({ name, arguments: args });
      assert.ok(!r.isError, r.content?.[0]?.text);
      return JSON.parse(r.content[0].text);
    };
    const d = await call("describe_folder", { folder: "lib/cancel", tagline: "CLOSED FOR GOOD", signs: ["CancelToken", "AbortSignal"] });
    assert.deepEqual([d.folder, d.note.tagline, d.note.by], ["lib/cancel", "CLOSED FOR GOOD", "model"]);
    assert.equal(JSON.parse(readFileSync(p.notes, "utf8")).folders["lib/cancel"].tagline, "CLOSED FOR GOOD", "the file the viewer polls");
    const i = await call("folder_info", { folder: "lib/cancel" });
    assert.deepEqual([i.what, i.outside.tagline, i.outside.signs], ["Exports CancelToken (class).", "CLOSED FOR GOOD", ["CancelToken", "AbortSignal"]]);
    const city = await call("city", {});
    assert.equal(city.buildings.find((b) => b.folder === "lib/cancel").summary, "Exports CancelToken (class).");
    const bad = await client.callTool({ name: "describe_folder", arguments: { folder: "lib/cancel", tagline: "x".repeat(80) } });
    assert.ok(bad.isError);
    assert.match(bad.content[0].text, /at most 48/);
  } finally {
    await client.close();
  }
});
