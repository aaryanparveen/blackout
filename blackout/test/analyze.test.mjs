import assert from "node:assert/strict";
import { test } from "node:test";
import { analyze, assignSlots, chooseFolders, countLines, ownerOf, parseSlots, repoInfo, roleOf, scanRepo } from "../src/analyze.mjs";
import { lines, tmp, writeTree } from "./helpers.mjs";

function fixture() {
  return writeTree(tmp(), {
    "src/index.js": "import core from './core/a.js';\nimport { u } from './utils/u';\n\nexport default core;\n",
    "src/core/a.js": "import { u } from '../utils/u.js';\nconst http = require('../adapters/http.js');\n// a comment\n\n/* block */\nexport const a = 1;\n",
    "src/core/b.ts": "import { a } from './a.js';\nexport * from '../utils/u';\nexport { thing } from \"../adapters/http\";\nconst lazy = () => import('../utils/u.js');\n",
    "src/utils/u.js": "export const u = 1;\n",
    "src/adapters/http.js": "import { a } from '../core/a.js';\nimport fs from 'node:fs';\n",
    "tests/core.test.js": "import { a } from '../src/core/a.js';\n",
    "docs/guide.md": "# Guide\n\nText.\n",
    "py/pkg/__init__.py": "",
    "py/pkg/mod.py": "from . import helpers\nfrom .helpers import thing\n",
    "py/pkg/helpers.py": "thing = 1\n",
    "py/app/main.py": "from pkg import mod\nimport pkg.helpers\n",
    "go.mod": "module example.com/m\n\ngo 1.22\n",
    "gosrc/a/a.go": "package a\n\nimport (\n\t\"fmt\"\n\tb \"example.com/m/gosrc/b\"\n)\n",
    "gosrc/b/b.go": "package b\n",
    "node_modules/x/index.js": "module.exports = 1;\n",
    "dist/bundle.js": "var a = 1;\n",
    "src/vendor.min.js": "var a=1;\n",
    "image.png": Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]),
    ".git/config": '[core]\n\tbare = false\n[remote "origin"]\n\turl = git@github.com:acme/widget.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n',
    ".git/HEAD": "ref: refs/heads/main\n",
    ".git/packed-refs": "# pack-refs with: peeled\n0123456789abcdef0123456789abcdef01234567 refs/heads/main\n",
    ".github/workflows/ci.yml": "on: push\n",
  });
}

test("scan skips VCS, dependencies, build output, minified and binary files", () => {
  const files = scanRepo(fixture()).map((f) => f.path);
  assert.ok(files.includes("src/core/a.js"));
  assert.ok(files.includes("go.mod") === false, "go.mod has no text extension");
  for (const bad of ["node_modules/x/index.js", "dist/bundle.js", "src/vendor.min.js", "image.png", ".git/config", ".github/workflows/ci.yml"]) assert.ok(!files.includes(bad), bad);
});

test("line counts: non-blank by default, non-blank non-comment in code mode", () => {
  const src = "a\n\n  // c\n * d\n/* e\nf\n\n";
  assert.equal(countLines(src), 5);
  assert.equal(countLines(src, "code"), 2);
});

test("folder choice splits big folders with two or more heavy subfolders", () => {
  const f = (path, n) => ({ path, lines: n });
  const files = [
    f("README.md", 100),
    f("lib/axios.js", 50), f("lib/utils.js", 600),
    f("lib/core/a.js", 900), f("lib/core/b.js", 800),
    f("lib/helpers/x.js", 700), f("lib/helpers/y.js", 400),
    f("lib/platform/node/index.js", 30), f("lib/platform/browser/index.js", 12),
    f("tests/unit/a/one.test.js", 900), f("tests/unit/b/two.test.js", 800), f("tests/unit/loose.test.js", 50),
    f("tests/module/cjs/tests/x.js", 100), // a single-child chain stays one building
    f("examples/get/index.html", 60), f("examples/post/index.html", 50),
  ];
  // at 1500 lines, keeping even tiny subfolders: tests/unit (one heavy child of tests) splits, so tests does too
  assert.deepEqual(chooseFolders(files, { splitAt: 1500, minKeep: 0 }), [
    ".", "examples", "lib", "lib/core", "lib/helpers", "lib/platform", "tests/module", "tests/unit", "tests/unit/a", "tests/unit/b",
  ]);
  // the defaults: 3000 lines to split, subfolders under 100 lines stay in their parent's building
  assert.deepEqual(chooseFolders(files), [".", "examples", "lib", "lib/core", "lib/helpers", "tests"]);
  assert.deepEqual(chooseFolders([...files].reverse()), chooseFolders(files), "deterministic: the order of the files does not matter");
});

test("folder choice: no cap, an absolute size for subfolders, and every workspace package is a building", () => {
  // 150 node folders of 400 lines each: each is 0.6% of nodes/, and every one becomes a building
  const files = [{ path: "README.md", lines: 5 }];
  for (let i = 0; i < 150; i++) files.push({ path: `packages/base/nodes/N${String(i).padStart(3, "0")}/node.ts`, lines: 400 });
  files.push({ path: "packages/base/package.json", lines: 20 }, { path: "packages/base/nodes/tiny/x.ts", lines: 10 });
  // two small packages that no size rule would make buildings
  files.push({ path: "packages/a/package.json", lines: 5 }, { path: "packages/a/index.ts", lines: 3 });
  files.push({ path: "tools/deep/pkg/package.json", lines: 5 }, { path: "tools/deep/pkg/i.ts", lines: 2 }, { path: "tools/other.ts", lines: 2 });
  const chosen = chooseFolders(files, { packages: ["packages/a", "packages/base", "tools/deep/pkg"] });
  const nodes = chosen.filter((c) => c.startsWith("packages/base/nodes/N"));
  assert.equal(nodes.length, 150, "no maxBuildings: all 150 node folders");
  assert.ok(chosen.includes("packages/base/nodes"), "the tiny folder's file stays in its parent's building");
  assert.ok(!chosen.includes("packages/base/nodes/tiny"));
  for (const pkg of ["packages/a", "packages/base", "tools/deep/pkg"]) assert.ok(chosen.includes(pkg), pkg);
  assert.ok(chosen.includes("tools"), "tools/ splits to reach its package, and keeps its own loose file");
  assert.equal(chosen.length, 150 + 6); // ., nodes, the 150, base, a, tools, tools/deep/pkg
});

test("ownerOf maps a file to the deepest chosen folder", () => {
  const set = new Set(["lib", "lib/core", "lib/platform"]);
  assert.equal(ownerOf("lib/core/Axios.js", set), "lib/core");
  assert.equal(ownerOf("lib/platform/node/classes/Buffer.js", set), "lib/platform");
  assert.equal(ownerOf("lib/utils.js", set), "lib");
  assert.equal(ownerOf("README.md", set), null);
});

test("roles from paths and files", () => {
  assert.equal(roleOf("tests/unit/core", ["a.test.js"]), "tests");
  assert.equal(roleOf("docs/es/pages", ["a.md"]), "docs");
  assert.equal(roleOf("examples", ["get/index.html"]), "examples");
  assert.equal(roleOf("scripts", ["build.js"]), "scripts");
  assert.equal(roleOf("lib/adapters", ["http.js"]), "adapters");
  assert.equal(roleOf("lib/helpers", ["bind.js"]), "helpers");
  assert.equal(roleOf("src/utils", ["x.js"]), "utils");
  assert.equal(roleOf("lib/core", ["Axios.js"]), "core");
  assert.equal(roleOf("lib/defaults", ["index.js"]), "config");
  assert.equal(roleOf("lib", ["utils.js"], { childFolders: 7 }), "root");
  assert.equal(roleOf("lib/cancel", ["CancelToken.js"]), "source");
  assert.equal(roleOf(".", ["README.md"]), "repo");
});

test("analyze: files per folder, import links for JS/TS/Python/Go, repo identity from .git files", () => {
  const repo = fixture();
  const city = analyze(repo, {
    folders: ["src", "src/core", "src/utils", "src/adapters", "tests", "docs", "py/pkg", "py/app", "gosrc/a", "gosrc/b"],
    date: "2026-12-03",
  });
  assert.deepEqual(city.repo, { name: "acme/widget", commit: "0123456", date: "2026-12-03" });
  const core = city.folders.find((f) => f.path === "src/core");
  assert.deepEqual(core.files, [["b.ts", 4], ["a.js", 5]].sort((a, b) => b[1] - a[1]));
  assert.equal(core.lines, 9);
  assert.equal(core.role, "core");
  const L = Object.fromEntries(city.links.map(([a, b, n]) => [`${a}|${b}`, n]));
  // index.js -> core, utils; a.js -> utils, adapters; b.ts -> utils (x2), adapters; http.js -> core; test -> core
  assert.equal(L["src|src/core"], 1);
  assert.equal(L["src|src/utils"], 1);
  assert.equal(L["src/core|src/utils"], 3);
  assert.equal(L["src/adapters|src/core"], 3);
  assert.equal(L["src/core|tests"], 1);
  assert.equal(L["py/app|py/pkg"], 2);
  assert.equal(L["gosrc/a|gosrc/b"], 1);
  assert.ok(!Object.keys(L).some((k) => k.includes("docs")));
});

test("analyze auto: picks folders and gives the source root building 1", () => {
  const repo = writeTree(tmp(), {
    "lib/index.js": "import a from './core/a.js';\nimport h from './helpers/h.js';\n" + lines(60),
    "lib/core/a.js": "import h from '../helpers/h.js';\n" + lines(900),
    "lib/helpers/h.js": lines(700),
    "lib/adapters/http.js": "import a from '../core/a.js';\n" + lines(400),
    "tests/a.test.js": "import a from '../lib/core/a.js';\n" + lines(300),
    "README.md": "# hi\n",
  });
  const city = analyze(repo, { splitAt: 1500 });
  const paths = city.folders.map((f) => f.path);
  assert.deepEqual(paths, [".", "lib", "lib/adapters", "lib/core", "lib/helpers", "tests"]);
  const slot = Object.fromEntries(city.folders.filter((f) => f.slot).map((f) => [f.path, f.slot]));
  assert.equal(slot.lib, "building 1");
  assert.equal(slot["lib/core"], "building 6", "the biggest source folder takes the biggest slot");
  assert.equal(slot["lib/adapters"], "building 4");
  assert.equal(slot.tests, "building 5", "short of 8 source folders, slots go to the biggest of the rest");
  assert.equal(slot["."], undefined, "the repo root never takes a slot");
  // plots: a hero's plot is its building's number; the rest follow from 9
  const plot = Object.fromEntries(city.folders.map((f) => [f.path, f.plot]));
  assert.deepEqual(plot, { ".": 9, lib: 1, "lib/adapters": 4, "lib/core": 6, "lib/helpers": 7, tests: 5 });
  for (const f of city.folders) assert.equal(f.slot, f.plot <= 8 ? `building ${f.plot}` : undefined, f.path);
});

test("--slots overrides, either way round, and is validated", () => {
  assert.deepEqual(parseSlots({ lib: "building 1", "building 2": "lib/core" }), { lib: "building 1", "lib/core": "building 2" });
  const folders = [
    { path: "lib", role: "root", code: 100, lines: 100, files: [["a.js", 100]] },
    { path: "lib/core", role: "core", code: 500, lines: 500, files: [["b.js", 500]] },
    { path: "lib/env", role: "platform", code: 2, lines: 2, files: [["c.js", 2]] },
  ];
  const { slotOf } = assignSlots(folders, [], { "lib/env": "building 8", lib: "building 3" });
  assert.equal(slotOf.get("lib/env"), "building 8");
  assert.equal(slotOf.get("lib"), "building 3");
  assert.equal(slotOf.get("lib/core"), "building 6");
  assert.throws(() => assignSlots(folders, [], { nope: "building 1" }), /no folder/);
  assert.throws(() => assignSlots(folders, [], { lib: "building 9" }), /unknown slot/);
});

test("repoInfo reads a loose ref and falls back to package.json for the name", () => {
  const repo = writeTree(tmp(), {
    "package.json": JSON.stringify({ name: "@acme/thing" }),
    ".git/HEAD": "ref: refs/heads/dev\n",
    ".git/refs/heads/dev": "fedcba9876543210fedcba9876543210fedcba98\n",
  });
  assert.deepEqual(repoInfo(repo), { name: "@acme/thing", commit: "fedcba9" });
});
