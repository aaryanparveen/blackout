// Properties of the forecast and of promotion to steering, checked over generated ledgers.
// A small seeded generator stands in for a property-testing library, so the run is repeatable.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { forecast, scoreRule, words } from "../src/forecast.mjs";
import { planPromotion, applyPromotion, steeringName, steeringFile, safeFolder, safeLine, MARKER } from "../src/promote.mjs";
import { isConfirmed } from "../src/trust.mjs";

// ── a tiny generator ────────────────────────────────────────────────────────────────────────
function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}
const VOCAB = ["retry", "only", "never", "GET", "HEAD", "http,", "xhr", "and", "fetch", "no", "runtime", "dependencies", "axios.create()", "AxiosError", "timeout:", "300ms", "keep", "the", "public", "API", "stable", "every", "failure", "is", "logged,", "tested,", "documented"];
const FOLDERS = [".", "lib", "lib/core", "lib/adapters", "lib/helpers"];
const STATES = ["lit", "weak", "lost", "broken", "restored"];
function genLedger(r) {
  const n = 1 + Math.floor(r() * 9);
  const rules = Array.from({ length: n }, (_, i) => ({
    id: `R${i + 1}`,
    folder: FOLDERS[Math.floor(r() * FOLDERS.length)],
    text: Array.from({ length: 2 + Math.floor(r() * 12) }, () => VOCAB[Math.floor(r() * VOCAB.length)]).join(" ") + ".",
    state: STATES[Math.floor(r() * STATES.length)],
    createdAt: new Date(Date.UTC(2026, 11, 4, 10, i)).toISOString(),
    promoted: r() < 0.15 ? ".kiro/steering/x.md" : undefined,
    source: r() < 0.25 ? "mcp" : "cli",
    ...(r() < 0.15 ? { kind: "compaction", source: "audit", ...(r() < 0.5 ? { confirmed: true } : {}) } : {}),
  }));
  const pick = () => rules.filter(() => r() < 0.3).map((x) => x.id);
  const compactions = Array.from({ length: Math.floor(r() * 4) }, (_, k) => ({ at: `2026-12-04T1${k}:00:00Z`, kept: pick(), weak: pick(), lost: pick(), restored: [] }));
  const violations = r() < 0.4 ? [{ at: "2026-12-04T12:00:00Z", rule: rules[0].id, note: "p-retry added" }] : [];
  const context = FOLDERS.filter(() => r() < 0.4).map((f) => `${f}/file.js`);
  return { rules, compactions, violations, context };
}
const forAll = (runs, prop) => {
  for (let seed = 1; seed <= runs; seed++) prop(genLedger(rng(seed)), seed);
};

// ── forecast ────────────────────────────────────────────────────────────────────────────────
test("forecast: every risk is a probability, bands follow it, fragile words index the text", () => {
  forAll(300, (ledger, seed) => {
    for (const r of forecast(ledger).rules) {
      assert.ok(r.risk >= 0 && r.risk <= 1, `seed ${seed}: risk ${r.risk}`);
      assert.equal(r.band, r.risk >= 0.55 ? "lost" : r.risk >= 0.3 ? "weak" : "safe", `seed ${seed}`);
      const n = words(r.text).length;
      for (const i of r.fragile) assert.ok(Number.isInteger(i) && i >= 0 && i < n, `seed ${seed}: fragile ${i} of ${n}`);
    }
  });
});

test("forecast: deterministic, sorted riskiest first, lost rules left out, promoted rules safe", () => {
  forAll(200, (ledger, seed) => {
    const a = forecast(ledger), b = forecast(structuredClone(ledger));
    assert.deepEqual(a, b, `seed ${seed}`);
    for (let i = 1; i < a.rules.length; i++) assert.ok(a.rules[i - 1].risk >= a.rules[i].risk, `seed ${seed}: order`);
    const ids = new Set(a.rules.map((r) => r.id));
    for (const r of ledger.rules) {
      if (r.state === "lost") assert.ok(!ids.has(r.id), `seed ${seed}: ${r.id} is already lost`);
      if (r.promoted && r.state !== "lost") assert.equal(a.rules.find((x) => x.id === r.id).band, "safe", `seed ${seed}: ${r.id} promoted`);
    }
  });
});

test("forecast: a longer list, or an earlier loss, never makes a rule safer", () => {
  const r = rng(7);
  for (let k = 0; k < 200; k++) {
    const items = ["GET", "HEAD", "OPTIONS", "PUT", "DELETE", "PATCH"].slice(0, 3 + Math.floor(r() * 3));
    const base = { id: "R1", folder: "lib", text: `Only retry ${items.join(", ")}.` };
    const longer = { ...base, text: `Only retry ${[...items, "TRACE"].join(", ")}.` };
    assert.ok(scoreRule(longer).risk >= scoreRule(base).risk);
    assert.ok(scoreRule(base, { lost: 1 }).risk >= scoreRule(base).risk);
    assert.ok(scoreRule(base, { lost: 1, weak: 1 }).risk >= scoreRule(base, { lost: 1 }).risk);
  }
});

test("forecast: the demo session ranks the two rules its summary dropped first", () => {
  const rules = [
    ["R1", "lib", "No new runtime dependencies."],
    ["R2", "lib/core", "axios.create() options stay backward compatible."],
    ["R3", "lib/core", "Only retry idempotent methods: GET, HEAD, OPTIONS, PUT, DELETE."],
    ["R4", "lib/core", "Every failure is an AxiosError with a code."],
    ["R5", "lib/adapters", "http, xhr and fetch must retry the same way."],
    ["R6", "lib/defaults", "Retries are off by default: retry: 0."],
  ].map(([id, folder, text]) => ({ id, folder, text, state: "lit" }));
  const city = { folders: [{ path: "lib/adapters", files: [["http.js", 1], ["xhr.js", 1], ["fetch.js", 1]] }] };
  const f = forecast({ rules, context: ["lib/core/Axios.js", "lib/adapters/http.js"] }, { city });
  assert.deepEqual(f.rules.slice(0, 2).map((r) => r.id), ["R3", "R5"]);
  assert.equal(f.rules.find((r) => r.id === "R1").band, "weak"); // "No" → paraphrased as "minimal"
});

// ── promote ─────────────────────────────────────────────────────────────────────────────────
test("promote: only rules that were lost, weakened twice or broken; each verbatim, in its folder's file", () => {
  forAll(300, (ledger, seed) => {
    const plan = planPromotion(ledger);
    const lost = new Set(ledger.compactions.flatMap((c) => c.lost));
    const weak2 = new Set(ledger.rules.map((r) => r.id).filter((id) => ledger.compactions.filter((c) => c.weak.includes(id)).length >= 2));
    const broken = new Set([...ledger.violations.map((v) => v.rule), ...ledger.rules.filter((r) => r.state === "broken").map((r) => r.id)]);
    const confirmed = new Set(ledger.rules.filter(isConfirmed).map((r) => r.id));
    for (const c of plan.candidates) assert.ok(lost.has(c.id) || weak2.has(c.id) || broken.has(c.id), `seed ${seed}: ${c.id} is not fragile`);
    for (const c of plan.candidates) assert.ok(confirmed.has(c.id), `seed ${seed}: ${c.id} was never confirmed by the user`);
    for (const id of new Set([...lost, ...weak2, ...broken])) {
      if (confirmed.has(id)) assert.ok(plan.candidates.some((c) => c.id === id), `seed ${seed}: ${id} missing`);
      else assert.ok(plan.skipped.some((x) => x.id === id && /not confirmed by the user/.test(x.reason)), `seed ${seed}: ${id} skipped as unconfirmed`);
    }
    const paths = plan.files.map((f) => f.path);
    assert.equal(new Set(paths).size, paths.length, `seed ${seed}: one file per folder`);
    for (const c of plan.candidates) {
      const file = plan.files.find((f) => f.ids.includes(c.id));
      assert.equal(file.folder, c.folder);
      assert.ok(file.path.endsWith(steeringName(c.folder)));
      assert.ok(file.content.includes(`- ${c.text.trim()}\n`), `seed ${seed}: ${c.id} verbatim`);
      assert.ok(file.content.includes(MARKER));
      assert.match(file.content, c.folder === "." ? /^---\ninclusion: always\n---/ : /^---\ninclusion: fileMatch\nfileMatchPattern: ".+\/\*\*"\n---/);
    }
    assert.deepEqual(planPromotion(structuredClone(ledger)), plan, `seed ${seed}: deterministic`);
  });
});

test("promote: writing twice changes nothing, and a hand-written steering file is never overwritten", () => {
  const repo = mkdtempSync(join(tmpdir(), "blackout-promote-"));
  const ledger = {
    rules: [
      { id: "R1", folder: "lib", text: "No new runtime dependencies.", state: "broken", source: "cli" },
      { id: "R3", folder: "lib/core", text: "Only retry idempotent methods: GET, HEAD, OPTIONS, PUT, DELETE.", state: "restored", source: "hook:prompt-submit" },
      { id: "R4", folder: "lib/core", text: "Every failure is an AxiosError with a code.", state: "lit", source: "cli" },
    ],
    compactions: [{ at: "2026-12-04T10:40:00Z", kept: ["R4"], weak: [], lost: ["R3"], restored: ["R3"] }],
    violations: [{ at: "2026-12-04T10:52:00Z", rule: "R1", note: "p-retry added to dependencies" }],
  };
  const plan = planPromotion(ledger);
  assert.deepEqual(plan.candidates.map((c) => c.id), ["R1", "R3"]);
  const first = applyPromotion(plan, repo, { write: true });
  assert.deepEqual(first.written.sort(), [".kiro/steering/blackout-lib-core.md", ".kiro/steering/blackout-lib.md"]);
  assert.deepEqual(first.promoted, { R1: ".kiro/steering/blackout-lib.md", R3: ".kiro/steering/blackout-lib-core.md" });
  const second = applyPromotion(planPromotion(ledger), repo, { write: true });
  assert.deepEqual(second.written, []);
  assert.equal(second.unchanged.length, 2);
  const core = readFileSync(join(repo, ".kiro/steering/blackout-lib-core.md"), "utf8");
  assert.match(core, /fileMatchPattern: "lib\/core\/\*\*"/);
  assert.ok(core.includes("- Only retry idempotent methods: GET, HEAD, OPTIONS, PUT, DELETE.\n"));
  assert.ok(!core.includes("AxiosError")); // R4 was kept: it stays in chat

  // the developer takes the file over (removes the marker): Blackout leaves it alone
  mkdirSync(join(repo, ".kiro/steering"), { recursive: true });
  writeFileSync(join(repo, ".kiro/steering/blackout-lib.md"), "# mine\n- No new runtime dependencies.\n");
  const third = applyPromotion(planPromotion(ledger), repo, { write: true });
  assert.deepEqual(third.refused, [".kiro/steering/blackout-lib.md"]);
  assert.equal(readFileSync(join(repo, ".kiro/steering/blackout-lib.md"), "utf8"), "# mine\n- No new runtime dependencies.\n");
});

