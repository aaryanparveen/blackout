// The city grows (CONTRACTS 2e): workspace import resolution, persistent plots, map_folder / unmap_folder,
// auto-map from touch_files and the post-tool-use hook.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { analyze, assignPlots, chooseFolders, findPackages, makeResolver, saveCity, scanRepo, scanRepoAsync } from "../src/analyze.mjs";
import { auditPlan } from "../src/audit.mjs";
import { autoMap, mapFolder, newFolderFor, unmapFolder } from "../src/grow.mjs";
import { paths, readLedger, remember } from "../src/ledger.mjs";
import { lines, tmp, writeTree } from "./helpers.mjs";

const BIN = fileURLToPath(new URL("../bin/blackout.mjs", import.meta.url));
const SERVER = fileURLToPath(new URL("../mcp/server.mjs", import.meta.url));
const readCity = (p) => JSON.parse(readFileSync(p.city, "utf8"));
const byPath = (city) => Object.fromEntries(city.folders.map((f) => [f.path, f]));
const linkMap = (city) => Object.fromEntries(city.links.map(([a, b, n]) => [`${a}|${b}`, n]));

// ───────────── workspace imports ─────────────

function monorepo() {
  return writeTree(tmp(), {
    "package.json": JSON.stringify({ name: "mono", private: true, workspaces: ["packages/*", "apps/*"] }),
    "packages/config/package.json": JSON.stringify({ name: "@acme/config", main: "dist/index.js", exports: { ".": { types: "./dist/index.d.ts", import: "./dist/esm/index.js" }, "./env": "./dist/env.js", "./*": "./*" } }),
    "packages/config/src/index.ts": "export const config = 1;\n",
    "packages/config/src/env.ts": "export const env = 2;\n",
    "packages/util/package.json": JSON.stringify({ name: "acme-util", main: "dist/index", module: "src/index.ts" }),
    "packages/util/src/index.ts": "export function u() {}\n",
    "packages/util/src/deep/thing.ts": "export const thing = 1;\n",
    "packages/empty/package.json": JSON.stringify({ name: "@acme/empty" }),
    "packages/empty/README.md": "# empty\n",
    "packages/tsconfig/package.json": JSON.stringify({ name: "@acme/tsconfig" }),
    "packages/tsconfig/base.json": "{\n  // shared\n  \"compilerOptions\": { \"strict\": true, },\n}\n",
    "apps/web/package.json": JSON.stringify({ name: "web" }),
    "apps/web/tsconfig.json": "// the app\n{\n  \"extends\": \"@acme/tsconfig/base.json\",\n  /* aliases */\n  \"compilerOptions\": {\n    \"paths\": { \"@/*\": [\"./src/*\"], \"~cfg\": [\"../../packages/config/src/index.ts\"], },\n  },\n}\n",
    "apps/web/src/main.ts": [
      "import { config } from '@acme/config';",
      "import { env } from '@acme/config/env';",
      "import { u } from 'acme-util';",
      "import { thing } from 'acme-util/src/deep/thing';",
      "import App from '@/App.vue';",
      "import { x } from '@/lib/x';",
      "import { c2 } from '~cfg';",
      "import '@acme/empty';",
      "import fs from 'node:fs';",
      "import React from 'react';",
      "",
    ].join("\n"),
    "apps/web/src/App.vue": "<template><div/></template>\n<script setup lang=\"ts\">\nimport { u } from 'acme-util';\nimport { y } from './lib/y.mts';\n</script>\n",
    "apps/web/src/lib/x.ts": "import { z } from './z.cjs';\nexport const x = 1;\n",
    "apps/web/src/lib/y.mts": "export const y = 1;\n",
    "apps/web/src/lib/z.cts": "export const z = 1;\n",
  });
}

test("imports: workspace packages by name and subpath, tsconfig paths with extends, .vue/.mts/.cts", () => {
  const repo = monorepo();
  const files = scanRepo(repo);
  const r = makeResolver(repo, files);
  const from = "apps/web/src/main.ts";
  assert.equal(r.resolveJs(from, "@acme/config"), "packages/config/src/index.ts", "exports import ./dist/esm/index.js is src/index.ts");
  assert.equal(r.resolveJs(from, "@acme/config/env"), "packages/config/src/env.ts");
  assert.equal(r.resolveJs(from, "acme-util"), "packages/util/src/index.ts", "module field");
  assert.equal(r.resolveJs(from, "acme-util/src/deep/thing"), "packages/util/src/deep/thing.ts", "a subpath without exports");
  assert.equal(r.resolveJs(from, "@/App.vue"), "apps/web/src/App.vue", "tsconfig paths @/*");
  assert.equal(r.resolveJs(from, "@/lib/x"), "apps/web/src/lib/x.ts");
  assert.equal(r.resolveJs(from, "~cfg"), "packages/config/src/index.ts", "an exact alias");
  assert.equal(r.resolveJs(from, "@acme/empty"), "packages/empty/package.json", "no entry: the package's own building");
  assert.equal(r.resolveJs(from, "react"), null);
  assert.equal(r.resolveJs(from, "node:fs"), null);
  assert.equal(r.resolveJs("apps/web/src/lib/x.ts", "./z.cjs"), "apps/web/src/lib/z.cts", ".cjs names its .cts source");
  assert.deepEqual(findPackages(files).members, ["apps/web", "packages/config", "packages/empty", "packages/tsconfig", "packages/util"]);

  const city = analyze(repo, { folders: ["apps/web", "apps/web/src/lib", "packages/config", "packages/util", "packages/empty", "packages/tsconfig"] });
  const L = linkMap(city);
  assert.equal(L["apps/web|packages/config"], 3, "@acme/config, @acme/config/env and ~cfg");
  assert.equal(L["apps/web|packages/util"], 3, "two from main.ts, one from App.vue");
  assert.equal(L["apps/web|apps/web/src/lib"], 2, "@/lib/x from main.ts, ./lib/y.mts from App.vue");
  assert.equal(L["apps/web|packages/empty"], 1);
  // every workspace package is at least one building, however small
  const auto = analyze(repo, {}).folders.map((f) => f.path);
  for (const m of ["apps/web", "packages/config", "packages/empty", "packages/tsconfig", "packages/util"]) assert.ok(auto.includes(m), m);
});

test("workspaces from pnpm-workspace.yaml, with a negated glob", () => {
  const repo = writeTree(tmp(), {
    "pnpm-workspace.yaml": "packages:\n  - 'packages/*'\n  - \"tools/**\"\n  # fixtures are not packages\n  - '!tools/fixtures/**'\ncatalog:\n  x: 1\n",
    "packages/a/package.json": "{\"name\":\"a\"}",
    "tools/x/y/package.json": "{\"name\":\"y\"}",
    "tools/fixtures/z/package.json": "{\"name\":\"z\"}",
    "other/q/package.json": "{\"name\":\"q\"}",
  });
  assert.deepEqual(findPackages(scanRepo(repo)).members, ["packages/a", "tools/x/y"]);
});

test("scanRepoAsync reads exactly what scanRepo reads", async () => {
  const repo = monorepo();
  writeFileSync(join(repo, "bin.dat.json"), Buffer.from([1, 0, 2]));
  assert.deepEqual(await scanRepoAsync(repo), scanRepo(repo));
});

// ───────────── plots ─────────────

const folder = (path, lines, role = "source", weight = 0.5) => ({ path, lines, fileCount: 1, code: lines, role, weight });

test("plots: heroes take 1-8 on the first run, the rest follow by weight; append-only afterwards", () => {
  const folders = [folder(".", 10, "repo", 0.1), folder("lib", 500, "root", 0.9)];
  for (let i = 0; i < 10; i++) folders.push(folder(`lib/m${i}`, 100 * (i + 1), "source", 0.1 + i * 0.05));
  const first = assignPlots(folders);
  assert.equal(first.get("lib"), 1, "the source root is the front door");
  assert.deepEqual([...first.values()].sort((a, b) => a - b), Array.from({ length: 12 }, (_, i) => i + 1).slice(0, 8).concat([9, 10, 11, 12]));
  assert.ok(first.get(".") > 8, "the repo root never takes a hero plot");
  const prior = { folders: [...first].map(([path, plot]) => ({ path, plot })) };
  // the same folders again: the same plots, even if weights change
  const again = assignPlots(folders.map((f) => ({ ...f, weight: 1 - f.weight })), { prior });
  assert.deepEqual([...again].sort(), [...first].sort());
  // one gone, two new: the gone one's plot is the lowest free, so the heavier new folder takes it
  const gone = [...first].find(([, n]) => n === 3)[0];
  const next = assignPlots([...folders.filter((f) => f.path !== gone), folder("lib/new-light", 5, "source", 0.1), folder("lib/new-heavy", 900, "source", 0.8)], { prior });
  assert.equal(next.get("lib/new-heavy"), 3);
  assert.equal(next.get("lib/new-light"), 13);
  for (const [p, n] of first) if (p !== gone) assert.equal(next.get(p), n, p);
  // a city from before plots: its hero slots become plots
  const legacy = assignPlots(folders, { prior: { folders: [{ path: "lib/m0", slot: "building 2" }] } });
  assert.equal(legacy.get("lib/m0"), 2);
});

test("analyze keeps plots across runs; saveCity counts rev and stamps updatedAt", () => {
  const repo = writeTree(tmp(), {
    "lib/index.js": "import a from './core/a.js';\n" + lines(60),
    "lib/core/a.js": lines(900),
    "lib/helpers/h.js": lines(700),
    "tests/a.test.js": "import a from '../lib/core/a.js';\n" + lines(300),
  });
  const file = join(repo, ".blackout", "city.json");
  const one = saveCity(file, analyze(repo, { splitAt: 1500 }), {});
  assert.equal(one.rev, 1);
  assert.match(one.updatedAt, /^\d{4}-\d\d-\d\dT/);
  assert.deepEqual(Object.keys(one).slice(0, 3), ["repo", "rev", "updatedAt"]);
  writeTree(repo, { "lib/fresh/f.js": "import a from '../core/a.js';\n" + lines(400) });
  const prior = JSON.parse(readFileSync(file, "utf8"));
  const two = saveCity(file, analyze(repo, { splitAt: 1500, prior }), { prior });
  assert.equal(two.rev, 2);
  const a = byPath(one), b = byPath(two);
  for (const p of Object.keys(a)) assert.equal(b[p].plot, a[p].plot, p);
  const used = new Set(one.folders.map((f) => f.plot));
  let free = 1;
  while (used.has(free)) free++;
  assert.equal(b["lib/fresh"].plot, free, "a new folder takes the lowest free plot");
  // the next analyze of an unchanged repo changes nothing but rev
  const three = saveCity(file, analyze(repo, { splitAt: 1500, prior: two }), { prior: two });
  assert.deepEqual(three.folders, two.folders);
  assert.equal(three.rev, 3);
});

// ───────────── map_folder / unmap_folder ─────────────

function growRepo() {
  const repo = writeTree(tmp(), {
    "lib/index.js": "import a from './core/a.js';\nimport r from './retry/backoff.js';\nexport default a;\n" + lines(40),
    "lib/core/a.js": "export default class Engine {}\n" + lines(300),
    "lib/retry/backoff.js": "import a from '../core/a.js';\nexport function backoff() {}\n" + lines(120),
    "lib/retry/README.md": "# retry\n\nRetries with exponential backoff.\n",
    "lib/platform/node/index.js": lines(20),
    "tests/retry.test.js": "import { backoff } from '../lib/retry/backoff.js';\n" + lines(50),
    "tests/core.test.js": "import a from '../lib/core/a.js';\n" + lines(50),
  });
  const p = paths({ repo, ledger: join(repo, ".blackout", "ledger.json"), city: join(repo, ".blackout", "city.json"), notes: join(repo, ".blackout", "notes.json") });
  saveCity(p.city, analyze(repo, { folders: ["lib", "lib/core", "tests"], date: "2026-12-04" }), {});
  return p;
}

test("map_folder moves a subfolder's files out of its parent, matching a full analyze; unmap gives them back", async () => {
  const p = growRepo();
  const before = readCity(p);
  assert.deepEqual(linkMap(before), { "lib|lib/core": 2, "lib|tests": 1, "lib/core|tests": 1 });

  const r = await mapFolder(p, { folder: "lib/retry" });
  assert.equal(r.folder, "lib/retry");
  assert.deepEqual(before.folders.map((f) => f.plot), [6, 7, 4], "lib, lib/core and tests on hero plots");
  assert.equal(r.plot, 1, "the lowest free plot");
  assert.equal(r.building, "building 1");
  assert.equal(r.from, "lib");
  assert.equal(r.moved, 2);
  const after = readCity(p);
  assert.equal(after.rev, before.rev + 1);
  const A = byPath(after);
  assert.equal(A["lib/retry"].by, "map");
  assert.equal(A["lib/retry"].summary, "Retries with exponential backoff.");
  assert.ok(!A.lib.files.some(([n]) => n.startsWith("retry/")), "the files left lib");
  // exactly what analyze says about a city with lib/retry mapped
  const full = analyze(p.repo, { folders: ["lib", "lib/core", "lib/retry", "tests"], date: "2026-12-04" });
  assert.deepEqual(after.links, full.links);
  for (const f of full.folders) {
    const { plot, slot, by, ...mine } = A[f.path];
    const { plot: _p, slot: _s, ...theirs } = f;
    assert.deepEqual(mine, theirs, f.path);
  }
  for (const f of after.folders) assert.equal(f.slot, f.plot <= 8 ? `building ${f.plot}` : undefined);

  // the plot is taken; the folder must be real and inside the repo
  await assert.rejects(mapFolder(p, { folder: "lib/platform", plot: 1 }), /plot 1 is taken by lib\/retry/);
  await assert.rejects(mapFolder(p, { folder: "../outside" }), /not a folder inside the repo/);
  await assert.rejects(mapFolder(p, { folder: "lib/nope" }), /no folder "lib\/nope"/);
  mkdirSync(join(p.repo, "lib", "node_modules", "x"), { recursive: true });
  await assert.rejects(mapFolder(p, { folder: "lib/node_modules/x" }), /never maps dependency/);
  assert.equal((await mapFolder(p, { folder: "lib/retry" })).already, true);
  const moved = await mapFolder(p, { folder: "lib/retry", plot: 12 });
  assert.deepEqual(moved.moved, { from: 1, to: 12 });

  remember(p, { text: "Backoff never exceeds 30 seconds.", folder: "lib/retry", source: "cli" });
  const u = await unmapFolder(p, { folder: "lib/retry" });
  assert.equal(u.to, "lib");
  assert.equal(u.plot, 12);
  assert.deepEqual(u.rules, ["R1"]);
  const back = readCity(p);
  assert.deepEqual(back.links, before.links);
  assert.deepEqual(byPath(back).lib.files, byPath(before).lib.files);
  assert.deepEqual(back.unmapped, ["lib/retry"]);
  assert.equal(readLedger(p.ledger).rules[0].folder, "lib/retry", "rules stay as filed");
  await assert.rejects(unmapFolder(p, { folder: "lib/retry" }), /not a building/);
});

test("re-analyze keeps folders mapped by hand and leaves unmapped ones out", async () => {
  const p = growRepo();
  await mapFolder(p, { folder: "lib/platform" }); // 20 lines: the split rule would never pick it
  const mapped = byPath(readCity(p))["lib/platform"];
  const prior = readCity(p);
  const again = saveCity(p.city, analyze(p.repo, { prior, splitAt: 100, minChild: 100 }), { prior });
  const A = byPath(again);
  assert.equal(A["lib/platform"].plot, mapped.plot);
  assert.equal(A["lib/platform"].by, "map");
  assert.ok(A["lib/retry"], "the split rule picks lib/retry at these sizes");
  await unmapFolder(p, { folder: "lib/retry" });
  const prior2 = readCity(p);
  const third = saveCity(p.city, analyze(p.repo, { prior: prior2, splitAt: 100, minChild: 100 }), { prior: prior2 });
  assert.ok(!byPath(third)["lib/retry"], "unmapped by hand: analyze leaves it out");
  assert.deepEqual(third.unmapped, ["lib/retry"]);
  await mapFolder(p, { folder: "lib/retry" });
  assert.equal(readCity(p).unmapped, undefined, "mapping it again takes it off the list");
});

test("map_folder refuses a symbolic link or junction", async (t) => {
  const p = growRepo();
  try {
    symlinkSync(join(p.repo, "lib", "core"), join(p.repo, "lib", "link"), process.platform === "win32" ? "junction" : "dir");
  } catch {
    return t.skip("this system cannot create links");
  }
  await assert.rejects(mapFolder(p, { folder: "lib/link" }), /symbolic link|junction|never maps/);
});

// ───────────── auto-map ─────────────

test("auto-map: a new folder below a building is mapped; known, hidden, empty or outside folders are not", async () => {
  const p = growRepo();
  writeTree(p.repo, {
    "lib/fresh/deep/x.js": "import a from '../../core/a.js';\n" + lines(10),
    "lib/docsonly/README.md": "# notes\n",
    "lib/.cache/c.js": lines(3),
    "other/new/y.js": lines(3),
    "lib/platform/node/added.js": lines(3),
  });
  const city = readCity(p);
  assert.deepEqual(newFolderFor(city, p.repo, "lib/fresh/deep/x.js"), { folder: "lib/fresh", parent: "lib" }, "the topmost new folder");
  assert.equal(newFolderFor(city, p.repo, "lib/platform/node/added.js"), null, "lib/platform was folded into lib on purpose");
  assert.equal(newFolderFor(city, p.repo, "lib/.cache/c.js"), null);
  assert.equal(newFolderFor(city, p.repo, "other/new/y.js"), null, "no building above it");
  assert.equal(newFolderFor(city, p.repo, "lib/core/a.js"), null);

  const r = await autoMap(p, ["lib/docsonly/README.md", "lib/fresh/deep/x.js", join(p.repo, "lib", "fresh", "deep", "x.js")]);
  assert.deepEqual(r.mapped.map((m) => m.folder), ["lib/fresh"], "lib/docsonly has no source file");
  assert.match(r.text, /lib\/fresh is a new building on plot 1 \(its 1 file moved out of lib\)/);
  const A = byPath(readCity(p));
  assert.equal(A["lib/fresh"].by, "auto-map");
  assert.equal(linkMap(readCity(p))["lib/core|lib/fresh"], 1);
  // a newly mapped folder has no audit yet
  const plan = auditPlan(p.repo, readCity(p), { folders: {} }, { limit: 50, prompts: false });
  assert.equal(plan.batch.find((b) => b.folder === "lib/fresh")?.status, "never");
  // unmapped by hand: never mapped again automatically
  await unmapFolder(p, { folder: "lib/fresh" });
  assert.equal((await autoMap(p, ["lib/fresh/deep/x.js"])).mapped.length, 0);
});

test("the post-tool-use hook and blackout map / unmap say what they did", () => {
  const p = growRepo();
  const env = { ...process.env, BLACKOUT_REPO: p.repo, BLACKOUT_CITY: p.city, BLACKOUT_LEDGER: p.ledger, BLACKOUT_NOTES: p.notes };
  writeTree(p.repo, { "lib/queue/q.js": lines(5) });
  const hook = spawnSync(process.execPath, [BIN, "hook", "post-tool-use"], { env, input: JSON.stringify({ tool_name: "fs_write", tool_input: { path: "lib/queue/q.js", content: "x" } }), encoding: "utf8" });
  assert.equal(hook.status, 0, hook.stderr);
  assert.match(hook.stdout, /lib\/queue is a new building on plot 1/);
  assert.deepEqual(readLedger(p.ledger).context, ["lib/queue/q.js"]);
  const un = spawnSync(process.execPath, [BIN, "unmap", "lib/queue"], { env, encoding: "utf8" });
  assert.equal(un.status, 0, un.stderr);
  assert.match(un.stdout, /Unmapped lib\/queue: plot 1 is free, its files are back in lib/);
  const map = spawnSync(process.execPath, [BIN, "map", "lib/queue", "--plot", "20", "--json"], { env, encoding: "utf8" });
  assert.equal(map.status, 0, map.stderr);
  assert.equal(JSON.parse(map.stdout).plot, 20);
  const bad = spawnSync(process.execPath, [BIN, "map", "../x"], { env, encoding: "utf8" });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /not a folder inside the repo/);
});

test("MCP: map_folder, unmap_folder, and touch_files mapping a new folder", async () => {
  const p = growRepo();
  const client = new Client({ name: "blackout-test", version: "0.0.0" });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [SERVER],
    env: { ...process.env, BLACKOUT_REPO: p.repo, BLACKOUT_CITY: p.city, BLACKOUT_LEDGER: p.ledger, BLACKOUT_NOTES: p.notes },
    stderr: "pipe",
  }));
  try {
    const call = async (name, args = {}) => {
      const r = await client.callTool({ name, arguments: args });
      assert.ok(!r.isError, r.content?.[0]?.text);
      return JSON.parse(r.content[0].text);
    };
    const m = await call("map_folder", { folder: "lib/retry" });
    assert.equal(m.plot, 1);
    assert.match(m.note, /Mapped lib\/retry on plot 1 \(building 1, a hero building\)/);
    const c = await call("city");
    assert.equal(c.rev, 2);
    assert.equal(c.buildings.find((b) => b.folder === "lib/retry").plot, 1);
    writeTree(p.repo, { "lib/cache/store.js": lines(4) });
    const t = await call("touch_files", { files: ["lib/cache/store.js"] });
    assert.deepEqual(t.mapped.map((x) => [x.folder, x.plot]), [["lib/cache", 2]]);
    assert.match(t.note, /lib\/cache is a new building on plot 2/);
    const u = await call("unmap_folder", { folder: "lib/retry" });
    assert.equal(u.to, "lib");
    const bad = await client.callTool({ name: "map_folder", arguments: { folder: "../../etc" } });
    assert.ok(bad.isError);
  } finally {
    await client.close();
  }
});
