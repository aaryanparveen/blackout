// U6: the user says a rule again. Only the user's own rules can be restated; a match needs the rule's
// key terms, the same polarity, and most of its words; questions and tasks are not restatements.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { paths, readLedger, remember, updateLedger } from "../src/ledger.mjs";
import { promptSentences, recordRestatements, restated, restateNotice, restateScore } from "../src/restate.mjs";
import { CITY, tmp } from "./helpers.mjs";

const RULES = [
  ["R1", "lib", "No new runtime dependencies."],
  ["R2", "lib/core", "axios.create() options stay backward compatible."],
  ["R3", "lib/core", "Only retry idempotent methods: GET, HEAD, OPTIONS, PUT, DELETE."],
  ["R4", "lib/core", "Every failure is an AxiosError with a code."],
  ["R5", "lib/adapters", "http, xhr and fetch must retry the same way."],
  ["R6", "lib/defaults", "Retries are off by default: retry: 0."],
];
const ledger = (extra = []) => ({
  rules: [...RULES.map(([id, folder, text]) => ({ id, folder, text, kind: "user", source: "cli", confirmed: true, state: "lit", history: [] })), ...extra],
  compactions: [], violations: [],
});
const ids = (prompt, l = ledger()) => restated(prompt, l).restated.map((x) => x.rule);

test("restate: the user saying a rule again is found, with a score", () => {
  assert.deepEqual(ids("Remember: only retry GET, HEAD, OPTIONS, PUT and DELETE."), ["R3"]);
  assert.deepEqual(ids("Again, no new runtime dependencies please."), ["R1"]);
  assert.deepEqual(ids("Every failure must be an AxiosError with a code, as I said."), ["R4"]);
  assert.deepEqual(ids("http, xhr and fetch retry the same way."), ["R5"], "a plain sentence counts when it covers the whole rule");
  assert.deepEqual(ids("Keep axios.create() options backward compatible!"), ["R2"]);
  assert.deepEqual(ids("Retry is off by default, retry: 0, like I told you."), ["R6"]);
  // several in one prompt, best first
  const r = restated("Ok. No new runtime dependencies. And keep axios.create() options backward compatible.\n- Only retry GET, HEAD, OPTIONS, PUT, DELETE", ledger()).restated;
  assert.deepEqual(r.map((x) => x.rule).sort(), ["R1", "R2", "R3"]);
  for (let i = 1; i < r.length; i++) assert.ok(r[i - 1].score >= r[i].score);
  for (const x of r) assert.ok(x.score > 0 && x.score <= 1 && typeof x.sentence === "string" && x.folder);
  assert.equal(restated("No new runtime dependencies.", ledger()).restated[0].score, 1, "word for word scores 1");
});

test("restate: tasks, questions, flipped negations and other topics are not restatements", () => {
  for (const p of [
    "Let's add retries to the fetch adapter.",
    "Fix the failure in the AxiosError test.",
    "Should we add new runtime dependencies?",
    "Can we only retry GET, HEAD, OPTIONS, PUT, DELETE?",
    "New runtime dependencies are fine now.",
    "Retries default to 0.",
    "Make the fetch adapter retry on 503.",
    "Add a dependency on p-retry.",
    "Thanks!",
    "",
  ]) assert.deepEqual(ids(p), [], p);
  assert.equal(restateScore("No new runtime dependencies.", "New runtime dependencies are fine.").match, false, "a flipped negation is the opposite rule");
});

test("restate: only rules the user gave or confirmed can be said again", () => {
  const l = ledger([
    { id: "R7", folder: "lib/core", text: "dispatchRequest.js is the only place requests are sent.", kind: "compaction", source: "audit", confirmed: false, state: "lit" },
    { id: "R8", folder: "lib/adapters", text: "Prefer fetch in new adapter code.", kind: "user", source: "mcp", confirmed: false, state: "lost" },
    { id: "R9", folder: "lib", text: "Log every retry attempt.", kind: "user", source: "mcp", confirmed: true, state: "lost" },
  ]);
  assert.deepEqual(ids("dispatchRequest.js must be the only place requests are sent.", l), [], "the audit's words are not the user's");
  assert.deepEqual(ids("Always prefer fetch in new adapter code.", l), [], "an unconfirmed agent note is confirmed by the hook, not restated");
  assert.deepEqual(ids("Log every retry attempt, like I said.", l), ["R9"], "a confirmed one is the user's");
  assert.deepEqual(restated("No new runtime dependencies.", l, { exclude: ["R1"] }).restated, []);
});

test("restate: recording appends to ledger.restatements and lights the rule again; broken stays broken", () => {
  const l = ledger();
  l.rules[2].state = "lost";
  l.rules[0].state = "broken";
  const found = restated("No new runtime dependencies. Only retry GET, HEAD, OPTIONS, PUT, DELETE.", l);
  const relit = recordRestatements(l, found, { at: "2026-12-04T11:00:00Z" });
  assert.deepEqual(relit, ["R3"]);
  assert.equal(l.rules[2].state, "lit");
  assert.equal(l.rules[0].state, "broken", "saying it again does not undo the change that broke it");
  assert.deepEqual(l.restatements.map((x) => [x.at, x.rule]).sort(), [["2026-12-04T11:00:00Z", "R1"], ["2026-12-04T11:00:00Z", "R3"]]);
  assert.deepEqual(l.rules[2].history.at(-1), { at: "2026-12-04T11:00:00Z", state: "lit", via: "restatement" });
  assert.deepEqual(recordRestatements(l, { restated: [] }), []);
  assert.deepEqual(recordRestatements(l, [{ rule: "R99", score: 1 }]), [], "unknown ids are ignored");
  // capped
  for (let i = 0; i < 250; i++) recordRestatements(l, [{ rule: "R2", score: 1 }], { at: "2026-12-04T12:00:00Z" });
  assert.equal(l.restatements.length, 200);
});

test("restate: the notice quotes the ledger's text, one line per rule", () => {
  const l = ledger();
  l.rules[4].text = "http, xhr and fetch\nmust retry the same way.";
  const text = restateNotice([{ rule: "R5", score: 1 }, { rule: "R1", score: 0.9 }], l);
  const lines = text.split("\n");
  assert.equal(lines.length, 3);
  assert.match(lines[0], /^Blackout: the user just repeated rules from earlier in this session/);
  assert.equal(lines[1], "- R5 (lib/adapters): http, xhr and fetch must retry the same way.");
  assert.equal(restateNotice([], l), "");
});

test("restate: end to end with the real ledger, as the prompt-submit hook would run it", () => {
  const repo = tmp();
  writeFileSync(join(repo, "city.json"), JSON.stringify(CITY));
  const p = paths({ repo, city: join(repo, "city.json"), ledger: join(repo, ".blackout", "ledger.json"), env: {} });
  remember(p, { text: "Only retry idempotent methods: GET, HEAD, OPTIONS, PUT, DELETE.", folder: "lib/core", source: "hook:prompt-submit" });
  remember(p, { text: "Prefer fetch in new adapter code.", source: "mcp" });
  updateLedger(p.ledger, (l) => (l.rules[0].state = "lost"));
  const prompt = "You retried POST. Again: only retry GET, HEAD, OPTIONS, PUT, DELETE.";
  const found = restated(prompt, readLedger(p.ledger)); // before filing anything from this prompt
  assert.deepEqual(found.restated.map((x) => x.rule), ["R1"]);
  updateLedger(p.ledger, (l) => recordRestatements(l, found));
  const l = readLedger(p.ledger);
  assert.equal(l.rules[0].state, "lit");
  assert.equal(l.restatements.length, 1);
  assert.match(restateNotice(found, l), /- R1 \(lib\/core\): Only retry idempotent methods/);
});

test("restate: prompt sentences", () => {
  assert.deepEqual(promptSentences("One rule here. Is this a question? - a bullet line\n> quoted words here"), ["One rule here.", "a bullet line", "quoted words here"]);
});
