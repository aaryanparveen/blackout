// Finding the project, reading files people edit by hand, and the backup every write keeps.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, parse } from "node:path";
import { test } from "node:test";
import { CorruptFileError, findRepo, isTooBroad, readJson, writeJsonAtomic } from "../src/util.mjs";
import { paths } from "../src/ledger.mjs";
import { tmp } from "./helpers.mjs";

test("findRepo: up from a subfolder to the .blackout/ folder, else .git, else where it started", () => {
  const root = tmp("blackout find ");
  mkdirSync(join(root, "a", "b", "c"), { recursive: true });
  assert.equal(findRepo(join(root, "a", "b", "c")), join(root, "a", "b", "c"), "nothing above: where it started");
  mkdirSync(join(root, ".git"));
  assert.equal(findRepo(join(root, "a", "b")), root, "the repo root, by its .git");
  mkdirSync(join(root, "a", ".blackout"));
  assert.equal(findRepo(join(root, "a", "b", "c")), join(root, "a"), "a .blackout/ is nearer than .git");
  assert.equal(paths({ env: {}, cwd: join(root, "a", "b") }).repo, join(root, "a"));
  assert.equal(paths({ env: { BLACKOUT_REPO: root }, cwd: join(root, "a", "b") }).repo, root, "an explicit repo wins");
});

test("findRepo: never climbs past the repository's root to a .blackout/ above it", () => {
  const outer = tmp("blackout outer ");
  mkdirSync(join(outer, ".blackout")); // a ledger left in a shared folder above the repo
  const repo = join(outer, "repo");
  mkdirSync(join(repo, ".git"), { recursive: true });
  mkdirSync(join(repo, "src", "deep"), { recursive: true });
  assert.equal(findRepo(join(repo, "src", "deep")), repo, "the repo's root, not the folder above it");
  mkdirSync(join(repo, ".blackout"));
  assert.equal(findRepo(join(repo, "src")), repo, "the repo's own ledger");
});

test("findRepo: outside a repository, never looks above where it started", () => {
  const outer = tmp("blackout loose ");
  mkdirSync(join(outer, ".blackout")); // a ledger in a shared folder
  mkdirSync(join(outer, "work", "here"), { recursive: true });
  assert.equal(findRepo(join(outer, "work", "here")), join(outer, "work", "here"), "not the shared folder's ledger");
  mkdirSync(join(outer, "work", "here", ".blackout"));
  assert.equal(findRepo(join(outer, "work", "here")), join(outer, "work", "here"), "its own ledger, where it started");
});

test("isTooBroad: the home folder and a drive root are never a project", () => {
  assert.ok(isTooBroad(homedir()));
  assert.ok(isTooBroad(parse(process.cwd()).root));
  assert.ok(!isTooBroad(tmp()));
});

test("readJson: missing or empty is the fallback, a BOM is fine, broken JSON is an error naming the file", () => {
  const dir = tmp();
  const f = join(dir, "ledger.json");
  assert.equal(readJson(f, "none"), "none");
  writeFileSync(f, "  \n");
  assert.equal(readJson(f, "none"), "none");
  writeFileSync(f, "﻿{\"rules\": []}");
  assert.deepEqual(readJson(f, null), { rules: [] });
  writeFileSync(f, "{ \"rules\": [ ");
  assert.throws(() => readJson(f, null), (e) => e instanceof CorruptFileError && e.message.includes(f) && /not valid JSON/.test(e.message));
});

test("writeJsonAtomic: keeps the last good version as .bak, and a .blackout/ folder ignores its own scratch", () => {
  const dir = join(tmp(), ".blackout");
  const f = join(dir, "ledger.json");
  writeJsonAtomic(f, { v: 1 });
  assert.ok(!existsSync(`${f}.bak`));
  writeJsonAtomic(f, { v: 2 });
  assert.deepEqual(JSON.parse(readFileSync(`${f}.bak`, "utf8")), { v: 1 });
  assert.deepEqual(JSON.parse(readFileSync(f, "utf8")), { v: 2 });
  assert.equal(readFileSync(join(dir, ".gitignore"), "utf8"), "*.bak\n*.lock\n*.tmp\n");
  const err = (() => { writeFileSync(f, "{oops"); try { readJson(f); } catch (e) { return e.message; } })();
  assert.match(err, /ledger\.json\.bak/, "the error says where the last good copy is");
});
