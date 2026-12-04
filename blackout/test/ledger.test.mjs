import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { check, inferFolder, paths, readLedger, remember, resolveFolder, restore, touch, violation } from "../src/ledger.mjs";
import { CITY, tmp } from "./helpers.mjs";

const BIN = fileURLToPath(new URL("../bin/blackout.mjs", import.meta.url));

function setup() {
  const repo = tmp();
  const city = join(repo, "city.json");
  writeFileSync(city, JSON.stringify(CITY));
  return paths({ repo, city, ledger: join(repo, ".blackout", "ledger.json"), env: {} });
}

test("paths: defaults under <repo>/.blackout, overridable by env", () => {
  const p = paths({ repo: "/r", env: {} });
  assert.match(p.ledger.replaceAll("\\", "/"), /\/r\/\.blackout\/ledger\.json$/);
  const q = paths({ repo: "/r", env: { BLACKOUT_LEDGER: "/x/web/public/data/ledger.json" } });
  assert.match(q.ledger.replaceAll("\\", "/"), /\/x\/web\/public\/data\/ledger\.json$/);
});

test("inferFolder: names in the text, files, and the root fallback", () => {
  const f = (t, files) => inferFolder(CITY, t, files).folder;
  assert.equal(f("Every failure is an AxiosError with a code."), "lib/core", "source beats the test file of the same name");
  assert.equal(f("Tests for AxiosError must cover every code."), "tests/unit/core", "unless the rule is about tests");
  assert.equal(f("http, xhr and fetch must retry the same way."), "lib/adapters");
  assert.equal(f("Retries are off by default: retry: 0."), "lib/defaults");
  assert.equal(f("Don't touch lib/core/dispatchRequest.js."), "lib/core");
  assert.equal(f("Keep core/Axios.js small."), "lib/core");
  assert.equal(f("No new runtime dependencies."), "lib", "nothing named: the root building (slot 1)");
  assert.equal(f("Anything goes.", ["lib/adapters/http.js", "lib/adapters/xhr.js", "lib/core/Axios.js"]), "lib/adapters");
  assert.equal(resolveFolder(CITY, "core").folder, "lib/core");
  assert.equal(resolveFolder(CITY, "./lib/adapters/http.js").folder, "lib/adapters");
  assert.equal(resolveFolder(CITY, ".").folder, "lib");
});

test("remember files rules, assigns ids, and ignores duplicates", () => {
  const p = setup();
  const a = remember(p, { text: "No new runtime dependencies." });
  assert.deepEqual([a.id, a.folder, a.building, a.duplicate], ["R1", "lib", "building 1", false]);
  const b = remember(p, { text: "Only retry idempotent methods: GET, HEAD, OPTIONS, PUT, DELETE.", folder: "lib/core" });
  assert.deepEqual([b.id, b.folder, b.building], ["R2", "lib/core", "building 2"]);
  const d = remember(p, { text: "Docs must show the retry option.", folder: "docs/pages" });
  assert.equal(d.building, "district: docs/pages");
  const again = remember(p, { text: "no new runtime dependencies" });
  assert.deepEqual([again.id, again.duplicate], ["R1", true]);
  const l = readLedger(p.ledger);
  assert.equal(l.rules.length, 3);
  assert.equal(l.rules[0].state, "lit");
  assert.ok(l.rules[0].history[0].at && l.updatedAt);
  assert.throws(() => remember(p, { text: "  " }), /text is required/);
});

test("touch adds most recent first, normalises paths, caps the list; replace sets it", () => {
  const p = setup();
  touch(p, { files: ["lib/core/Axios.js"] });
  touch(p, { files: [join(p.repo, "lib", "adapters", "http.js"), "./lib/core/Axios.js"] });
  assert.deepEqual(readLedger(p.ledger).context, ["lib/adapters/http.js", "lib/core/Axios.js"]);
  touch(p, { files: Array.from({ length: 40 }, (_, i) => `f${i}.js`) });
  assert.equal(readLedger(p.ledger).context.length, 24);
  touch(p, { files: ["lib/env/data.js"], replace: true });
  assert.deepEqual(readLedger(p.ledger).context, ["lib/env/data.js"]);
});

test("check -> restore -> violation -> restore: states, compaction entry, restore text", () => {
  const p = setup();
  for (const [folder, text] of [
    ["lib", "No new runtime dependencies."],
    ["lib/core", "axios.create() options stay backward compatible."],
    ["lib/core", "Only retry idempotent methods: GET, HEAD, OPTIONS, PUT, DELETE."],
    ["lib/core", "Every failure is an AxiosError with a code."],
    ["lib/adapters", "http, xhr and fetch must retry the same way."],
    ["lib/defaults", "Retries are off by default: retry: 0."],
  ]) remember(p, { text, folder, source: "cli" });
  const c = check(p, { summary: "Adding retries with backoff to axios. create() stays compatible. Failures are AxiosErrors. Retries default to 0. Keep dependencies minimal." });
  assert.deepEqual([c.kept, c.weak, c.lost], [["R2", "R4", "R6"], ["R1"], ["R3", "R5"]]);
  assert.match(c.restoreText, /^Blackout: compaction dropped/);
  assert.ok(c.restoreText.includes("- R3 (lib/core): Only retry idempotent methods: GET, HEAD, OPTIONS, PUT, DELETE."));
  let l = readLedger(p.ledger);
  assert.deepEqual(l.rules.map((r) => r.state), ["weak", "lit", "lost", "lit", "lost", "lit"]);
  assert.deepEqual(l.rules[0].weakKeep, [3]);

  const r = restore(p, { ids: ["R3", "r5"] });
  assert.deepEqual(r.restored, ["R3", "R5"]);
  violation(p, { rule: "runtime dependencies", note: "p-retry added to dependencies" });
  l = readLedger(p.ledger);
  assert.equal(l.rules[0].state, "broken");
  assert.deepEqual(l.violations.map((v) => [v.rule, v.note]), [["R1", "p-retry added to dependencies"]]);
  const r1 = restore(p, {});
  assert.deepEqual(r1.restored, ["R1"]);
  assert.match(r1.text, /^Blackout: a change broke this rule/);
  l = readLedger(p.ledger);
  assert.deepEqual(l.rules.map((x) => x.state), ["restored", "lit", "restored", "lit", "restored", "lit"]);
  assert.deepEqual(l.compactions[0].restored, ["R3", "R5"], "a restore after a violation is not the compaction's");
  assert.equal(restore(p, {}).text, "", "nothing left to restore");
  assert.throws(() => violation(p, { rule: "R99", note: "x" }), /no rule matches/);
});

test("writes are atomic and locked: parallel CLI processes lose nothing", async () => {
  const p = setup();
  const env = { ...process.env, BLACKOUT_REPO: p.repo, BLACKOUT_CITY: p.city, BLACKOUT_LEDGER: p.ledger };
  const run = (text) =>
    new Promise((res, rej) => {
      const ch = spawn(process.execPath, [BIN, "remember", text], { env, stdio: ["ignore", "pipe", "pipe"] });
      let err = "";
      ch.stderr.on("data", (d) => (err += d));
      ch.on("exit", (code) => (code === 0 ? res() : rej(new Error(err))));
    });
  const texts = Array.from({ length: 8 }, (_, i) => `Rule number ${i} about widget${i} must hold.`);
  await Promise.all(texts.map(run));
  const l = readLedger(p.ledger);
  assert.equal(l.rules.length, 8);
  assert.equal(new Set(l.rules.map((r) => r.id)).size, 8);
  const dir = join(p.repo, ".blackout");
  assert.deepEqual(readdirSync(dir).filter((f) => f.endsWith(".tmp") || f.endsWith(".lock")), []);
  assert.ok(JSON.parse(readFileSync(p.ledger, "utf8")));
  assert.ok(existsSync(p.ledger));
});
