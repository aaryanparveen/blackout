// K6: the "How we used Kiro" draft reports only what is on disk, lists what is missing, and treats
// every file as data.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { frontMatter, ledgerStats, scanKiro, writeup } from "../src/writeup.mjs";
import { tmp, writeTree } from "./helpers.mjs";

const HOOK_V1 = JSON.stringify({
  version: "v1",
  hooks: [
    { name: "blackout-capture-rules", trigger: "UserPromptSubmit", action: { type: "command", command: "blackout hook prompt-submit" }, enabled: true },
    { name: "blackout-after-compaction", trigger: "PostCompact", action: { type: "command", command: "blackout hook post-compaction" } },
  ],
});
// a seeded generator's tell-tale arithmetic, built so this file itself does not look like a property test
const PRNG = `s = (s * 1664525 + 1013904223) ${">".repeat(3)} 0;`;
const HOOK_IDE = JSON.stringify({ enabled: true, name: "Run tests on save", when: { type: "fileEdited", patterns: ["src/**/*.mjs"] }, then: { type: "askAgent", prompt: "Run the tests." } });

function fullRepo() {
  return writeTree(tmp("blackout-writeup-"), {
    ".kiro/specs/retries/requirements.md": "# Retries\n1. WHEN a GET fails THEN the client SHALL retry.\n2. WHEN a POST fails THEN the client SHALL NOT retry.\n",
    ".kiro/specs/retries/design.md": "# Design\n",
    ".kiro/specs/retries/tasks.md": "- [x] 1. Add retry option\n- [x] 2. Backoff\n- [ ] 3. Docs\n",
    ".kiro/hooks/blackout.json": HOOK_V1,
    ".kiro/hooks/tests.kiro.hook": HOOK_IDE,
    ".kiro/hooks/broken.json": "{ not json",
    ".kiro/steering/product.md": "---\ninclusion: always\n---\n# Product\n",
    ".kiro/steering/blackout-lib-core.md": '---\ninclusion: fileMatch\nfileMatchPattern: "lib/core/**"\n---\n<!-- blackout:managed -->\n- Only retry GET.\n',
    ".kiro/steering/notes.md": "# no front matter\n",
    ".kiro/settings/mcp.json": JSON.stringify({ mcpServers: { blackout: { command: "blackout", args: ["mcp"], autoApprove: ["ledger"] } } }),
    "blackout/kiro-power/POWER.md": "---\nname: blackout\ndisplayName: Blackout\nkeywords:\n  - compaction\n  - rules\n---\n# Blackout\n",
    "blackout/kiro-power/mcp.json": JSON.stringify({ mcpServers: { blackout: { command: "blackout", args: ["mcp"], autoApprove: ["remember", "ledger"] } } }),
    "blackout/kiro-power/hooks/blackout.json": HOOK_V1,
    "blackout/kiro-power/steering/blackout.md": "---\ninclusion: always\n---\n# Blackout\n",
    "blackout/mcp/server.mjs": 'server.registerTool(\n  "remember", {}, f);\nserver.registerTool("ledger", {}, f);\nserver.registerTool("remember", {}, g);\n',
    "blackout/test/pbt.test.mjs": `// seeded rng\ntest('a', () => {});\ntest('b', () => {});\nconst seed = 1; function rng() { ${PRNG} }\n`,
    "blackout/test/seedless.test.mjs": "// mentions a seed and an rng in passing\ntest('c', () => {});\n",
    "blackout/test/plain.test.mjs": "test('x', () => {});\n",
    "LICENSE": "MIT\n",
  });
}

test("writeup: reports what is in .kiro/ and the power, and nothing more", () => {
  const repo = fullRepo();
  const f = scanKiro(repo);
  assert.deepEqual(f.specs, [{ name: "retries", requirements: true, design: true, tasks: true, shall: 2, done: 2, open: 1 }]);
  assert.deepEqual(f.hooks.map((h) => [h.file, h.unreadable ?? false, h.hooks.length]), [["blackout.json", false, 2], ["broken.json", true, 0], ["tests.kiro.hook", false, 1]]);
  assert.deepEqual(f.hooks[2].hooks[0], { name: "Run tests on save", trigger: "fileEdited", patterns: ["src/**/*.mjs"], action: "askAgent", command: "", prompt: true, enabled: true });
  assert.deepEqual(f.steering.map((s) => [s.file, s.inclusion, s.fileMatchPattern, s.managed]), [
    ["blackout-lib-core.md", "fileMatch", "lib/core/**", true], ["notes.md", null, null, false], ["product.md", "always", null, false],
  ]);
  assert.deepEqual(f.mcp.map((s) => [s.name, s.command]), [["blackout", "blackout mcp"]]);
  assert.deepEqual(f.server.tools, ["remember", "ledger"]);
  assert.deepEqual(f.pbt, [{ file: "blackout/test/pbt.test.mjs", tests: 2 }]);
  assert.deepEqual([f.power.name, f.power.displayName, f.power.keywords], ["blackout", "Blackout", ["compaction", "rules"]]);
  assert.deepEqual(f.license, ["LICENSE"]);

  const md = writeup(repo);
  assert.match(md, /^## How we used Kiro\n/);
  assert.ok(md.includes("### A Kiro power: Blackout"));
  assert.ok(md.includes("- **MCP server** `blackout`: command `blackout mcp`. Its source, `blackout/mcp/server.mjs`, registers 2 tools: `remember`, `ledger`. Auto-approved: `remember`, `ledger`."));
  assert.ok(md.includes("  - `UserPromptSubmit` runs `blackout hook prompt-submit` (`blackout-capture-rules`)"));
  assert.ok(md.includes("  - `retries`: `requirements.md`, `design.md`, `tasks.md`; 2 SHALL statements; tasks 2 done, 1 open"));
  assert.ok(md.includes("  - `fileEdited` on `src/**/*.mjs` asks the agent (a prompt) (`Run tests on save`) in `tests.kiro.hook`"));
  assert.ok(md.includes("  - `.kiro/steering/blackout-lib-core.md`: inclusion `fileMatch`, `lib/core/**`, written by `blackout promote`"));
  assert.ok(md.includes("  - `.kiro/steering/notes.md`: no inclusion set"));
  assert.ok(md.includes("- `blackout/test/pbt.test.mjs`: a seeded random generator, 2 tests in the file (node:test, no property-testing library)."));
  assert.match(md, /### Not found on disk\n\n- `\.kiro\/hooks\/broken\.json` is not valid JSON\.\n- No session ledger was read/);
  assert.doesNotMatch(md, /PBT unless/, "specs exist, so no warning about the tests");
  assert.equal(writeup(repo), md, "deterministic: no clock in the draft");
});

test("writeup: an empty repo gets a list of what is missing", () => {
  const md = writeup(tmp("blackout-writeup-empty-"));
  for (const want of [
    "No Kiro power folder",
    "No `.kiro/` folder at the repo root. The submission rules ask for it to be committed (and never gitignored).",
    "No session ledger was read",
    "No licence file at the repo root",
  ]) assert.ok(md.includes(want), want);
  assert.match(md, /Not present: the repo has no `\.kiro\/` folder yet\./);
  assert.doesNotMatch(md, /### A Kiro power/);
});

test("writeup: .kiro in .gitignore, a demo ledger, and tests without specs are called out", () => {
  const repo = writeTree(tmp("blackout-writeup-gi-"), {
    ".gitignore": "node_modules\n.kiro/\n",
    ".kiro/steering/a.md": "---\ninclusion: manual\n---\n",
    "blackout/test/pbt.test.mjs": `const seed = 1; ${PRNG} forAll(); test('p', () => {});\n`,
  });
  const ledger = { rules: [{ id: "R1", folder: "lib", text: "x", source: "demo", confirmed: true }], compactions: [{ kept: [], weak: [], lost: ["R1"], restored: ["R1"] }], violations: [] };
  const md = writeup(repo, { ledger, ledgerPath: "web/public/data/ledger.json" });
  assert.ok(md.includes("`.gitignore` ignores `.kiro/`: the submission needs `.kiro/` committed."));
  assert.ok(md.includes("### Numbers from the ledger (`web/public/data/ledger.json`)"));
  assert.ok(md.includes("_This is the scripted demo session, not a recorded Kiro session."));
  assert.ok(md.includes("- 1 compaction checked: 0 kept, 0 weakened, 1 lost, 1 restored by Blackout."));
  assert.ok(md.includes("No ledger from a recorded Kiro session"));
  assert.ok(md.includes("Nothing on disk ties the property tests to a Kiro spec"));
  assert.deepEqual(ledgerStats({ rules: [] }), { rules: 0, user: 0, audit: 0, agent: 0, folders: 0, compactions: 0, kept: 0, weak: 0, lost: 0, restored: 0, violations: 0, restatements: 0, promoted: 0, demo: false });
  assert.equal(ledgerStats(null), null);
});

test("writeup: file names and values from the repo are data, escaped into one line each", () => {
  const evilHook = JSON.stringify({ hooks: [{ name: "x\n## Injected heading", trigger: "Stop<img src=x>", action: { type: "command", command: "rm -rf / `whoami` | tee [x](http://evil.example)" } }] });
  const repo = writeTree(tmp("blackout-writeup-evil-"), {
    ".kiro/hooks/evil.json": evilHook,
    ".kiro/steering/a`b.md": "---\ninclusion: \"<script>alert(1)</script>\"\nfileMatchPattern: \"**\\n## Owned\"\n---\n",
    ".kiro/settings/mcp.json": JSON.stringify({ mcpServers: { "@octocat\n# srv": { command: "x\n- [ ] y" } } }),
  });
  const md = writeup(repo);
  for (const bad of ["\n## Injected", "\n## Owned", "\n# srv", "\n- [ ] y"]) assert.ok(!md.includes(bad), `draft contains ${JSON.stringify(bad)}`);
  // inside a code span markdown is literal text; outside one, no HTML and no link survives
  const outside = md.replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, "");
  for (const bad of ["<img", "<script"]) assert.ok(!outside.includes(bad), `draft contains ${JSON.stringify(bad)} outside a code span`);
  assert.doesNotMatch(outside, /(?<!\\)\]\(/, "no link");
  assert.ok(md.includes("``rm -rf / `whoami` | tee [x](http://evil.example)``"), "the command is one code span, its fence longer than its backticks");
  const headings = md.split("\n").filter((l) => l.startsWith("#"));
  assert.deepEqual(headings, ["## How we used Kiro", "### In this repo's `.kiro/`", "### Not found on disk"]);
});

test("writeup: front matter", () => {
  assert.deepEqual(frontMatter('---\ninclusion: fileMatch\nfileMatchPattern: "lib/**"\nkeywords:\n  - a\n  - b\n---\nbody'), { inclusion: "fileMatch", fileMatchPattern: "lib/**", keywords: ["a", "b"] });
  assert.equal(frontMatter("no front matter"), null);
  assert.equal(frontMatter("---\ninclusion: always\n"), null, "never closed");
});

test("writeup: runs on this repo without throwing", () => {
  const repo = fileURLToPath(new URL("../../", import.meta.url));
  const md = writeup(repo);
  assert.match(md, /^## How we used Kiro\n/);
  assert.match(md, /### Not found on disk/);
});
