// U9: provenance per rule, every number a count of ledger entries.
import assert from "node:assert/strict";
import { test } from "node:test";
import { provenance, provenanceLine, ruleBy, ruleProvenance } from "../src/provenance.mjs";

/** The demo session's ledger (as in receipt.test.mjs; a test file is not imported, or its tests would run twice). */
function demoLedger() {
  const said = (n) => `2026-12-04T10:12:${10 + 8 * (n - 1)}Z`;
  const texts = ["No new runtime dependencies.", "axios.create() options stay backward compatible.", "Only retry idempotent methods: GET, HEAD, OPTIONS, PUT, DELETE.",
    "Every failure is an AxiosError with a code.", "http, xhr and fetch must retry the same way.", "Retries are off by default: retry: 0."];
  const folders = ["lib", "lib/core", "lib/core", "lib/core", "lib/adapters", "lib/defaults"];
  const rules = texts.map((text, i) => ({ id: `R${i + 1}`, folder: folders[i], text, kind: "user", state: "lit", createdAt: said(i + 1), history: [{ at: said(i + 1), state: "lit", via: "remember" }], source: "demo", confirmed: true }));
  rules[0].state = "restored";
  rules[0].history.push({ at: "2026-12-04T10:41:00Z", state: "weak", via: "compaction" }, { at: "2026-12-04T10:52:10Z", state: "broken", via: "violation", note: "p-retry added to dependencies" }, { at: "2026-12-04T10:53:40Z", state: "restored", via: "restore" });
  for (const r of [rules[2], rules[4]]) {
    r.state = "restored";
    r.history.push({ at: "2026-12-04T10:41:00Z", state: "lost", via: "compaction" }, { at: "2026-12-04T10:41:04Z", state: "restored", via: "restore" });
  }
  return {
    session: "2026-12-04T10:12:00Z", rules, context: [],
    compactions: [{ at: "2026-12-04T10:41:00Z", kept: ["R2", "R4", "R6"], weak: ["R1"], lost: ["R3", "R5"], restored: ["R3", "R5"] }],
    violations: [{ at: "2026-12-04T10:52:10Z", rule: "R1", note: "p-retry added to dependencies" }],
  };
}

test("provenance: the demo session, rule by rule", () => {
  const l = demoLedger();
  const before = structuredClone(l);
  const p = provenance(l);
  assert.deepEqual(l, before, "pure: the ledger is not changed");
  assert.deepEqual(p.rules.map((r) => r.id), ["R1", "R2", "R3", "R4", "R5", "R6"]);
  const { R1, R2, R3 } = p.byId;
  assert.deepEqual(R1.compactions, { through: 1, kept: 0, weak: 1, lost: 0 });
  assert.equal(R1.restored, 1);
  assert.equal(R1.broken, true);
  assert.deepEqual(R1.violations, [{ at: "2026-12-04T10:52:10Z", note: "p-retry added to dependencies" }]);
  assert.deepEqual(R1.marks.map((m) => m.mark), ["said", "weak", "broken", "restored"]);
  assert.deepEqual(R2.compactions, { through: 1, kept: 1, weak: 0, lost: 0 });
  assert.equal(R2.restored, 0);
  assert.equal(R2.broken, false);
  assert.deepEqual([R3.compactions.lost, R3.restored, R3.tape], [1, 1, 1]);
  assert.equal(R3.said, "2026-12-04T10:12:26Z");
  assert.equal(R3.by, "the user");
  for (const r of p.rules) for (let i = 1; i < r.marks.length; i++) assert.ok(Date.parse(r.marks[i - 1].at) <= Date.parse(r.marks[i].at), `${r.id} marks in time order`);
  assert.equal(provenanceLine(R3), "said 2026-12-04T10:12:26Z · through 1 compaction (1 lost) · restored 1 time");
  assert.equal(provenanceLine(R1), "said 2026-12-04T10:12:10Z · through 1 compaction (1 weakened) · restored 1 time · broken");
});

test("provenance: restatements, promotions, confirmations and whose words", () => {
  const l = demoLedger();
  l.restatements = [{ at: "2026-12-04T11:00:00Z", rule: "R5", score: 1 }, { at: "2026-12-04T11:05:00Z", rule: "R5", score: 0.8 }];
  l.rules[4].promoted = ".kiro/steering/blackout-lib-adapters.md";
  l.rules.push({ id: "R7", folder: "lib/core", text: "x", kind: "compaction", source: "audit", confirmed: false, createdAt: "2026-12-04T10:30:00Z" });
  l.rules.push({ id: "R8", folder: "lib", text: "y", kind: "user", source: "mcp", confirmed: true, confirmedAt: "2026-12-04T10:35:00Z", createdAt: "2026-12-04T10:31:00Z" });
  l.rules.push({ id: "R9", folder: "lib", text: "z", kind: "user", source: "mcp", confirmed: false });
  const p = provenance(l).byId;
  assert.equal(p.R5.restated, 2);
  assert.deepEqual(p.R5.marks.slice(-2).map((m) => m.mark), ["restated", "restated"]);
  assert.equal(p.R5.promoted, ".kiro/steering/blackout-lib-adapters.md");
  assert.match(provenanceLine(p.R5), /restated by the user 2 times · in Kiro steering$/);
  assert.equal(p.R7.by, "set by the audit");
  assert.equal(p.R7.kind, "compaction");
  assert.equal(p.R8.by, "the user");
  assert.deepEqual(p.R8.marks.map((m) => m.mark), ["said", "confirmed"]);
  assert.equal(p.R9.by, "filed by the agent, not confirmed by the user");
  assert.equal(provenanceLine(p.R9), "no compaction yet");
  assert.equal(ruleBy({ source: "cli" }), "the user");
  assert.equal(ruleBy({}), "filed by the agent, not confirmed by the user", "no source: not the user's");
});

test("provenance: a hand-written ledger without history falls back to the compactions", () => {
  const l = {
    rules: [{ id: "R1", folder: "lib", text: "x", state: "broken" }],
    compactions: [{ at: "2026-12-04T10:00:00Z", kept: [], weak: [], lost: ["R1"], restored: ["R1"] }, { lost: ["R1"], kept: [], weak: [], restored: [] }],
  };
  const r = ruleProvenance(l.rules[0], l);
  assert.deepEqual(r.compactions, { through: 2, kept: 0, weak: 0, lost: 2 });
  assert.equal(r.restored, 1);
  assert.equal(r.broken, true, "state broken counts even without a violation entry");
  assert.equal(r.said, null);
  assert.equal(r.marks.at(-1).at, null, "marks without a time sort last");
  assert.deepEqual(provenance({}).rules, []);
  assert.deepEqual(provenance(null).byId, {});
});
