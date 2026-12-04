// Folding look-alike subfolders (CONTRACTS 2i): fold_candidates, fold_folder, unfold_folder, auto-unfold,
// and analyze keeping a fold.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { analyze, saveCity } from "../src/analyze.mjs";
import { autoMap, foldCandidates, foldFolder, foldedChildFor, unfoldFolder, unfoldFor } from "../src/grow.mjs";
import { paths, readLedger, remember, touch } from "../src/ledger.mjs";
import { lines, tmp, writeTree } from "./helpers.mjs";

const BIN = fileURLToPath(new URL("../bin/blackout.mjs", import.meta.url));
const SERVER = fileURLToPath(new URL("../mcp/server.mjs", import.meta.url));
const NODES = ["Slack", "Github", "Gmail", "Jira", "Notion", "Stripe", "Twilio", "Zoom", "Asana"];
const readCity = (p) => JSON.parse(readFileSync(p.city, "utf8"));
const byPath = (city) => Object.fromEntries(city.folders.map((f) => [f.path, f]));

/** lib/nodes with nine look-alike node folders (Slack/Slack.node.ts, …), a package among them, and the code that uses them. */
function nodesRepo() {
  const tree = {
    "lib/index.js": "import s from './nodes/Slack/Slack.node.ts';\nimport g from './nodes/Github/Github.node.ts';\n" + lines(40),
    "lib/nodes/README.md": "# nodes\n\nOne folder per integration.\n",
    "lib/nodes/pkg/package.json": "{ \"name\": \"nodes-pkg\" }\n",
    "lib/nodes/pkg/index.ts": lines(5),
    "lib/core/engine.js": "import s from '../nodes/Slack/Slack.node.ts';\n" + lines(200),
  };
  NODES.forEach((n, i) => {
    tree[`lib/nodes/${n}/${n}.node.ts`] = lines(100 + i * 10, n);
    tree[`lib/nodes/${n}/GenericFunctions.ts`] = lines(20, "g");
  });
  tree["lib/nodes/Slack/V2/SlackV2.node.ts"] = lines(80, "v");
  const repo = writeTree(tmp(), tree);
  const p = paths({ repo, ledger: join(repo, ".blackout", "ledger.json"), city: join(repo, ".blackout", "city.json"), notes: join(repo, ".blackout", "notes.json") });
  const folders = ["lib", "lib/core", "lib/nodes", "lib/nodes/pkg", "lib/nodes/Slack/V2", ...NODES.map((n) => `lib/nodes/${n}`)];
  saveCity(p.city, analyze(repo, { folders, date: "2026-12-04" }), {});
  return p;
}

test("fold_candidates: many look-alike subfolders with nothing on them; packages and held folders are left out", () => {
  const p = nodesRepo();
  remember(p, { text: "Jira retries are capped at 3.", folder: "lib/nodes/Jira", source: "cli" });
  const [c, ...rest] = foldCandidates(readCity(p), { ledger: readLedger(p.ledger), notes: null });
  assert.equal(rest.length, 0);
  assert.equal(c.parent, "lib/nodes");
  assert.equal(c.children, 8, "nine node folders, Jira held by its rule, the package never suggested");
  assert.equal(c.buildings, 9, "Slack and Slack/V2 are both folded");
  assert.equal(c.pattern, "*.node.ts");
  assert.equal(c.share, 1);
  assert.deepEqual(c.keep, ["Jira"]);
  assert.equal(c.sample.length, 5);
  assert.deepEqual(foldCandidates(readCity(p), { ledger: readLedger(p.ledger), min: 9 }), [], "fewer than min foldable: none");
});

test("fold_folder folds look-alikes into one building, keeps held ones, frees plots; unfold maps them again", async () => {
  const p = nodesRepo();
  remember(p, { text: "Jira retries are capped at 3.", folder: "lib/nodes/Jira", source: "cli" });
  touch(p, { files: ["lib/nodes/Zoom/Zoom.node.ts"] });
  const before = readCity(p);
  const r = await foldFolder(p, { folder: "lib/nodes" });
  assert.deepEqual(r.kept.map((k) => [k.folder, k.why]), [["lib/nodes/Jira", "1 rule (R1)"], ["lib/nodes/Zoom", "1 file in context"]]);
  assert.equal(r.folded.length, 9, "Slack, Slack/V2, the package and six other nodes");
  assert.match(r.note, /Folded 9 buildings into lib\/nodes/);
  const after = readCity(p);
  const A = byPath(after);
  assert.equal(after.rev, before.rev + 1);
  assert.deepEqual(after.folded, { "lib/nodes": r.folded.sort() });
  assert.ok(A["lib/nodes/Jira"] && A["lib/nodes/Zoom"] && !A["lib/nodes/Slack"]);
  assert.ok(A["lib/nodes"].files.some(([n]) => n === "Slack/V2/SlackV2.node.ts"), "one building holds their files");
  assert.equal(after.folders.length, before.folders.length - 9);
  assert.ok(after.links.some(([a, b]) => a === "lib" && b === "lib/nodes"), "links follow the files");
  // exactly what analyze gives for the folded folder list
  const full = analyze(p.repo, { folders: after.folders.map((f) => f.path), date: "2026-12-04" });
  assert.deepEqual(after.links, full.links);
  assert.equal(foldedChildFor(after, p.repo, "lib/nodes/Slack/V2/SlackV2.node.ts").folder, "lib/nodes/Slack/V2");
  await assert.rejects(foldFolder(p, { folder: "." }), /whole repo one building/);

  // force folds the held ones too, and their rules move with their files; unfold puts them back
  const f = await foldFolder(p, { folder: "lib/nodes", force: true });
  assert.deepEqual(f.folded, ["lib/nodes/Jira", "lib/nodes/Zoom"]);
  assert.deepEqual(f.rules, ["R1"]);
  const rule = readLedger(p.ledger).rules[0];
  assert.deepEqual([rule.folder, rule.foldedFrom], ["lib/nodes", "lib/nodes/Jira"]);
  assert.equal(readCity(p).folded["lib/nodes"].length, 11);
  const u = await unfoldFolder(p, { folder: "lib/nodes" });
  assert.equal(u.unfolded.length, 11);
  assert.deepEqual(u.rules, ["R1"]);
  assert.deepEqual([readLedger(p.ledger).rules[0].folder, readLedger(p.ledger).rules[0].foldedFrom], ["lib/nodes/Jira", undefined]);
  const back = readCity(p);
  assert.equal(back.folded, undefined);
  assert.deepEqual(back.folders.map((x) => x.path).sort(), before.folders.map((x) => x.path).sort());
  assert.deepEqual(back.links, before.links);
  await assert.rejects(unfoldFolder(p, { folder: "lib/nodes" }), /is not folded/);
});

test("analyze keeps a fold; working in or filing a rule for a folded folder unfolds it", async () => {
  const p = nodesRepo();
  await foldFolder(p, { folder: "lib/nodes" });
  const prior = readCity(p);
  const again = saveCity(p.city, analyze(p.repo, { prior, splitAt: 100, minChild: 50, minKeep: 0 }), { prior });
  const A = byPath(again);
  assert.ok(A["lib/nodes"], "the fold's folder stays a building");
  assert.ok(!Object.keys(A).some((x) => x.startsWith("lib/nodes/")), "nothing inside it is split off again");
  assert.deepEqual(again.folded, prior.folded);
  assert.equal(A["lib/nodes"].plot, byPath(prior)["lib/nodes"].plot);

  // touch: the deepest folded folder holding the file gets its building back, and says so
  const t = await autoMap(p, ["lib/nodes/Slack/V2/SlackV2.node.ts"]);
  assert.deepEqual(t.unfolded.map((u) => [u.folder, u.parent]), [["lib/nodes/Slack/V2", "lib/nodes"]]);
  assert.match(t.text, /lib\/nodes\/Slack\/V2 has its building back on plot \d+ \(it was folded into lib\/nodes\)/);
  assert.ok(!readCity(p).folded["lib/nodes"].includes("lib/nodes/Slack/V2"));
  // remember with a folder in a fold
  const r = await unfoldFor(p, ["lib/nodes/Gmail"]);
  assert.deepEqual(r.unfolded.map((u) => u.folder), ["lib/nodes/Gmail"]);
  assert.equal(remember(p, { text: "Gmail sends at most 100 messages a minute.", folder: "lib/nodes/Gmail", source: "cli" }).folder, "lib/nodes/Gmail");
});

test("CLI fold --candidates, fold, unfold; the post-tool-use hook unfolds", () => {
  const p = nodesRepo();
  const env = { ...process.env, BLACKOUT_REPO: p.repo, BLACKOUT_CITY: p.city, BLACKOUT_LEDGER: p.ledger, BLACKOUT_NOTES: p.notes };
  const cli = (...args) => spawnSync(process.execPath, [BIN, ...args], { env, encoding: "utf8" });
  const c = cli("fold", "--candidates");
  assert.equal(c.status, 0, c.stderr);
  assert.match(c.stdout, /^lib\/nodes: 9 look-alike folders \(10 buildings, .*\), "\*\.node\.ts" in 100%, e\.g\. /);
  const f = cli("fold", "lib/nodes", "--json");
  assert.equal(f.status, 0, f.stderr);
  assert.equal(JSON.parse(f.stdout).folded.length, 11);
  const hook = spawnSync(process.execPath, [BIN, "hook", "post-tool-use"], { env, input: JSON.stringify({ tool_name: "fs_read", tool_input: { path: "lib/nodes/Stripe/Stripe.node.ts" } }), encoding: "utf8" });
  assert.equal(hook.status, 0, hook.stderr);
  assert.match(hook.stdout, /lib\/nodes\/Stripe has its building back/);
  const u = cli("unfold", "lib/nodes");
  assert.equal(u.status, 0, u.stderr);
  assert.match(u.stdout, /Unfolded 10 buildings out of lib\/nodes/);
});

test("MCP: fold_candidates, fold_folder, unfold_folder; city() lists candidates; remember unfolds", async () => {
  const p = nodesRepo();
  const client = new Client({ name: "blackout-fold-test", version: "0.0.0" });
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [SERVER], stderr: "pipe",
    env: { ...process.env, BLACKOUT_REPO: p.repo, BLACKOUT_CITY: p.city, BLACKOUT_LEDGER: p.ledger, BLACKOUT_NOTES: p.notes },
  }));
  try {
    const call = async (name, args = {}) => {
      const r = await client.callTool({ name, arguments: args });
      assert.ok(!r.isError, r.content?.[0]?.text);
      return JSON.parse(r.content[0].text);
    };
    const city = await call("city");
    assert.deepEqual(city.foldCandidates, [{ parent: "lib/nodes", children: 9, buildings: 10, pattern: "*.node.ts" }]);
    assert.equal((await call("fold_candidates"))[0].parent, "lib/nodes");
    const f = await call("fold_folder", { folder: "lib/nodes" });
    assert.equal(f.folded.length, 11);
    assert.deepEqual((await call("city")).folded, { "lib/nodes": [...f.folded].sort() });
    const r = await call("remember", { text: "Notion pages are fetched 100 at a time.", folder: "lib/nodes/Notion" });
    assert.equal(r.folder, "lib/nodes/Notion");
    assert.deepEqual(r.unfolded.map((u) => u.folder), ["lib/nodes/Notion"]);
    assert.match(r.unfoldNote, /lib\/nodes\/Notion has its building back/);
    const u = await call("unfold_folder", { folder: "lib/nodes" });
    assert.equal(u.unfolded.length, 10);
  } finally {
    await client.close();
  }
});

test("a fold stands on the nearest plot among the folder and what it takes in; unfold takes the lowest free plots", async () => {
  const p = nodesRepo();
  const before = byPath(readCity(p));
  const inner = Object.keys(before).filter((x) => x.startsWith("lib/nodes/"));
  const nearest = Math.min(before["lib/nodes"].plot, ...inner.map((x) => before[x].plot));
  assert.ok(nearest < before["lib/nodes"].plot, "the fixture's folder starts further out than some of its buildings");
  const r = await foldFolder(p, { folder: "lib/nodes" });
  assert.deepEqual(r.moved, { from: before["lib/nodes"].plot, to: nearest });
  assert.match(r.note, new RegExp(`moves from plot ${before["lib/nodes"].plot} to plot ${nearest}`));
  const after = readCity(p);
  const A = byPath(after);
  assert.equal(A["lib/nodes"].plot, nearest);
  assert.equal(A["lib/nodes"].slot, nearest <= 8 ? `building ${nearest}` : undefined);
  const used = new Set(after.folders.map((f) => f.plot));
  assert.equal(used.size, after.folders.length, "no plot is taken twice");
  for (const x of inner) if (before[x].plot !== nearest) assert.ok(!used.has(before[x].plot) || A[x], `plot ${before[x].plot} of ${x} is free`);
  // unfolding: the buildings take the lowest free plots
  const free = [];
  for (let n = 1; free.length < inner.length; n++) if (!used.has(n)) free.push(n);
  const u = await unfoldFolder(p, { folder: "lib/nodes" });
  assert.deepEqual(u.unfolded.map((x) => x.plot).sort((a, b) => a - b), free);
});
