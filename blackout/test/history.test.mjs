import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { diffVersions, exportHistory, readHistory, snapshot, summarize } from "../src/history.mjs";
import { CITY, tmp } from "./helpers.mjs";

const BIN = fileURLToPath(new URL("../bin/history.mjs", import.meta.url));
// a temp folder is never inside some other repo's work tree
process.env.GIT_CEILING_DIRECTORIES = tmpdir();

const NAME = "Pat Example", EMAIL = "pat@example.invalid";

function git(cwd, ...args) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.replace(/\s+$/, ""); // only the end: porcelain status lines start with a space
}

function repo({ init = true } = {}) {
  const dir = tmp("blackout-history-");
  if (init) {
    git(dir, "init", "-q");
    git(dir, "config", "user.name", NAME);
    git(dir, "config", "user.email", EMAIL);
  }
  return dir;
}

const put = (dir, name, data) => {
  mkdirSync(join(dir, ".blackout"), { recursive: true });
  writeFileSync(join(dir, ".blackout", `${name}.json`), JSON.stringify(data, null, 2));
};

const rule = (id, folder, state, states = [state]) => ({
  id, folder, text: `rule ${id}`, state, weakKeep: [], createdAt: "2026-12-04T10:00:00Z",
  history: states.map((s) => ({ at: "2026-12-04T10:00:00Z", state: s })),
});
const ledger = (rules, extra = {}) => ({ session: "s1", rules, context: [], compactions: [], violations: [], updatedAt: "x", ...extra });

test("refuses a repo without .blackout/, and a folder that is not a git repo", () => {
  const dir = repo();
  assert.throws(() => snapshot({ repo: dir }), /no \.blackout\/ folder/);
  assert.throws(() => readHistory({ repo: dir }), /no \.blackout\/ folder/);
  const plain = repo({ init: false });
  put(plain, "city", CITY);
  assert.throws(() => snapshot({ repo: plain }), /not in a git repository/);
  assert.equal(existsSync(join(plain, ".git")), false, "never runs git init");
});

test("a repo with no commits has no versions; the first snapshot makes one", () => {
  const dir = repo();
  put(dir, "city", CITY);
  const h = readHistory({ repo: dir });
  assert.deepEqual(h.versions, []);
  assert.equal(h.commits, false);
  assert.equal(h.uncommitted, true);
  const r = snapshot({ repo: dir, message: "analyze" });
  assert.equal(r.committed, true);
  assert.deepEqual(r.changes.buildingsAdded, CITY.folders.map((f) => f.path));
  const v = readHistory({ repo: dir }).versions;
  assert.equal(v.length, 1);
  assert.equal(v[0].message, "analyze");
  assert.equal(v[0].sha, r.sha);
});

test("snapshot commits .blackout/ only: other staged and unstaged work is left alone", () => {
  const dir = repo();
  writeFileSync(join(dir, "app.js"), "one\n");
  git(dir, "add", "app.js");
  git(dir, "commit", "-q", "-m", "app");
  writeFileSync(join(dir, "app.js"), "two\n");
  writeFileSync(join(dir, "staged.js"), "staged\n");
  git(dir, "add", "staged.js");
  writeFileSync(join(dir, "loose.txt"), "untracked\n");
  put(dir, "city", CITY);
  put(dir, "ledger", ledger([rule("R1", "lib", "lit")]));
  writeFileSync(join(dir, ".blackout", "ledger.json.lock"), "");
  writeFileSync(join(dir, ".blackout", "ledger.json.123.abc.tmp"), "{}");

  const r = snapshot({ repo: dir, message: "map" });
  assert.equal(r.committed, true);
  assert.deepEqual(git(dir, "show", "--name-only", "--format=", "HEAD").split("\n").sort(), [".blackout/city.json", ".blackout/ledger.json"]);
  const status = git(dir, "status", "--porcelain");
  assert.match(status, /^M  staged\.js|^A  staged\.js/m, "staged.js is still staged, not committed");
  assert.match(status, /^ M app\.js/m, "app.js is still modified");
  assert.match(status, /^\?\? loose\.txt/m);
  assert.match(status, /\.blackout\/ledger\.json\.lock/, "lock files are never staged");

  assert.deepEqual(snapshot({ repo: dir }), { committed: false, reason: "nothing to commit: .blackout/ has not changed since the last snapshot" });
});

test("the default message says what changed", () => {
  const dir = repo();
  put(dir, "ledger", ledger([rule("R1", "lib", "lit")]));
  snapshot({ repo: dir });
  put(dir, "ledger", ledger([rule("R1", "lib", "lost", ["lit", "lost"])], { compactions: [{ at: "t", kept: [], weak: [], lost: ["R1"], restored: [] }] }));
  const r = snapshot({ repo: dir, date: "2026-12-04T11:00:00Z" });
  assert.equal(r.message, "Blackout map: R1 lit→lost · 1 compaction");
  assert.equal(readHistory({ repo: dir }).versions.at(-1).date.slice(0, 19), "2026-12-04T11:00:00");
});

test("history: buildings, rules, rule states, notes and context version to version", () => {
  const dir = repo();
  const small = { ...CITY, folders: CITY.folders.filter((f) => f.path !== "docs/pages") };
  put(dir, "city", small);
  put(dir, "ledger", ledger([rule("R1", "lib", "lit"), rule("R2", "lib/core", "lit")]));
  snapshot({ repo: dir, message: "first", date: "2026-12-04T10:00:00Z" });

  put(dir, "ledger", ledger([rule("R1", "lib", "weak", ["lit", "weak"]), rule("R2", "lib/core", "lost", ["lit", "lost"]), rule("R3", "lib/adapters", "lit")],
    { context: ["lib/core/Axios.js"], violations: [{ at: "t", rule: "R1", note: "p-retry" }] }));
  put(dir, "notes", { folders: { "lib/core": { summary: "The Axios class.", updatedAt: "a" } }, updatedAt: "a" });
  snapshot({ repo: dir, message: "second", date: "2026-12-04T10:10:00Z" });

  put(dir, "city", CITY);
  // a note saved again unchanged (new updatedAt) is not a change; restored through two steps is
  put(dir, "notes", { folders: { "lib/core": { summary: "The Axios class.", updatedAt: "b" } }, updatedAt: "b" });
  put(dir, "ledger", ledger([rule("R1", "lib", "restored", ["lit", "weak", "broken", "restored"]), rule("R2", "lib/core", "lost", ["lit", "lost"]), rule("R3", "lib/adapters", "lit")],
    { context: ["lib/core/Axios.js"], violations: [{ at: "t", rule: "R1", note: "p-retry" }] }));
  snapshot({ repo: dir, message: "third", date: "2026-12-04T10:20:00Z" });

  const v = readHistory({ repo: dir }).versions;
  assert.deepEqual(v.map((x) => x.message), ["first", "second", "third"]);
  assert.deepEqual(v[0].changes.rulesAdded, ["R1", "R2"]);
  assert.deepEqual(v[0].changes.ruleStates, {});
  assert.deepEqual(v[1].changes.rulesAdded, ["R3"]);
  assert.deepEqual(v[1].changes.ruleStates, { R1: ["lit", "weak"], R2: ["lit", "lost"] });
  assert.deepEqual(v[1].changes.notesChanged, ["lib/core"]);
  assert.deepEqual(v[1].changes.contextAdded, ["lib/core/Axios.js"]);
  assert.deepEqual(v[1].changes.violations, [{ rule: "R1", note: "p-retry" }]);
  assert.deepEqual(v[1].changes.buildingsAdded, []);
  assert.deepEqual(v[2].changes.buildingsAdded, ["docs/pages"]);
  assert.deepEqual(v[2].changes.ruleStates, { R1: ["weak", "broken", "restored"] });
  assert.deepEqual(v[2].changes.notesChanged, []);
  assert.deepEqual(v[2].changes.violations, []);
  assert.match(summarize(v[2].changes), /^\+1 building \(docs\/pages\) · R1 weak→broken→restored$/);

  const last = readHistory({ repo: dir, limit: 1 }).versions;
  assert.equal(last.length, 1);
  assert.deepEqual(last[0].changes.buildingsAdded, ["docs/pages"], "a limited history still diffs against the version before");
});

test("diffVersions: a new session's rules count as added", () => {
  const a = { ledger: ledger([rule("R1", "lib", "lit")]) };
  const b = { ledger: { ...ledger([rule("R1", "lib", "lit")]), session: "s2" } };
  const c = diffVersions(a, b);
  assert.deepEqual(c.rulesAdded, ["R1"]);
  assert.equal(c.newSession, true);
  assert.deepEqual(diffVersions(a, a).rulesAdded, []);
});

test("export: history.json and per-version files, each blob written once, no author names or emails", () => {
  const dir = repo();
  put(dir, "city", CITY);
  put(dir, "ledger", ledger([rule("R1", "lib", "lit")]));
  const s1 = snapshot({ repo: dir, message: "one" });
  put(dir, "ledger", ledger([rule("R1", "lib", "lost", ["lit", "lost"])]));
  const s2 = snapshot({ repo: dir, message: "two" });

  const out = tmp("blackout-history-out-");
  mkdirSync(join(out, "versions", "deadbeef"), { recursive: true });
  writeFileSync(join(out, "versions", "deadbeef", "city.json"), "{}"); // a stale export
  mkdirSync(join(out, "versions", "keepme"), { recursive: true });
  const r = exportHistory({ repo: dir, out: join(out, "history.json") });
  assert.equal(r.versions, 2);
  assert.equal(r.files, 3, "city once, ledger twice");

  const doc = JSON.parse(readFileSync(join(out, "history.json"), "utf8"));
  assert.deepEqual(doc.versions.map((v) => v.sha), [s1.sha, s2.sha]);
  assert.equal(doc.versions[0].city, `versions/${s1.sha}/city.json`);
  assert.equal(doc.versions[1].city, `versions/${s1.sha}/city.json`, "unchanged: points at the first copy");
  assert.equal(doc.versions[1].ledger, `versions/${s2.sha}/ledger.json`);
  assert.equal(doc.versions[0].notes, null);
  assert.deepEqual(doc.versions[1].changes.ruleStates, { R1: ["lit", "lost"] });
  assert.equal(doc.uncommitted, false);
  assert.equal(JSON.parse(readFileSync(join(out, doc.versions[1].ledger), "utf8")).rules[0].state, "lost");
  assert.deepEqual(readdirSync(join(out, "versions")).sort(), [s1.sha, s2.sha, "keepme"].sort(), "stale sha folders pruned, others left");

  const all = [readFileSync(join(out, "history.json"), "utf8"), ...readdirSync(join(out, "versions")).flatMap((d) => readdirSync(join(out, "versions", d)).map((f) => readFileSync(join(out, "versions", d, f), "utf8")))].join("\n");
  assert.equal(all.includes(NAME), false);
  assert.equal(all.includes(EMAIL), false);
});

test("CLI: snapshot -m and history --out", () => {
  const dir = repo();
  put(dir, "city", CITY);
  const run = (...args) => spawnSync(process.execPath, [BIN, ...args], { encoding: "utf8", env: { ...process.env } });
  const a = run("snapshot", "--repo", dir, "-m", "analyze axios");
  assert.equal(a.status, 0, a.stderr);
  assert.match(a.stdout, /^committed [0-9a-f]+: analyze axios/);
  const list = run("history", "--repo", dir);
  assert.match(list.stdout, /analyze axios\n\s+\+6 buildings/);
  const out = join(tmp("blackout-history-cli-"), "history.json");
  const b = run("history", "--repo", dir, "--out", out);
  assert.equal(b.status, 0, b.stderr);
  assert.equal(JSON.parse(readFileSync(out, "utf8")).versions.length, 1);
  const bad = run("snapshot", "--repo", tmp());
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /no \.blackout\/ folder/);
});

test("a map in a subfolder of the repo, and a .blackout/ that .gitignore hides", () => {
  const top = repo();
  const pkg = join(top, "packages", "http");
  mkdirSync(pkg, { recursive: true });
  put(pkg, "city", CITY);
  const r = snapshot({ repo: pkg, message: "pkg map" });
  assert.equal(r.committed, true);
  assert.deepEqual(git(top, "show", "--name-only", "--format=", "HEAD").split("\n"), ["packages/http/.blackout/city.json"]);
  assert.equal(readHistory({ repo: pkg }).versions[0].data.city.folders.length, CITY.folders.length);

  const hidden = repo();
  writeFileSync(join(hidden, ".gitignore"), ".blackout/\n");
  put(hidden, "city", CITY);
  assert.throws(() => snapshot({ repo: hidden }), /ignored by \.gitignore/);
});
