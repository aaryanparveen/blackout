import assert from "node:assert/strict";
import { test } from "node:test";
import { classify, ruleSentences, sentences, similarity, stem } from "../src/text.mjs";

// the story's compaction (web/src/demo-script.js): drops R3 and R5, paraphrases R1
const SUMMARY = "Adding retries with backoff to axios. create() stays compatible. Failures are AxiosErrors. Retries default to 0. Keep dependencies minimal.";
const NAMES = new Set(["http", "xhr", "fetch", "axioserror", "core", "adapters"]);
const c = (text, summary = SUMMARY, names = NAMES) => classify(text, summary, { names });

test("the demo summary: R2 R4 R6 kept, R1 weak, R3 R5 lost", () => {
  assert.equal(c("axios.create() options stay backward compatible.").state, "kept");
  assert.equal(c("Every failure is an AxiosError with a code.").state, "kept");
  assert.equal(c("Retries are off by default: retry: 0.").state, "kept");
  const r1 = c("No new runtime dependencies.");
  assert.equal(r1.state, "weak");
  assert.deepEqual(r1.weakKeep, [3], "only 'dependencies.' survived");
  assert.deepEqual(r1.missing, ["(negation)"]);
  const r3 = c("Only retry idempotent methods: GET, HEAD, OPTIONS, PUT, DELETE.");
  assert.equal(r3.state, "lost");
  assert.ok(r3.missing.includes("GET") && r3.missing.includes("(only)"));
  assert.equal(c("http, xhr and fetch must retry the same way.").state, "lost");
  assert.equal(c("http, xhr and fetch must retry the same way.", SUMMARY, new Set()).state, "lost", "lost even without city names");
});

test("a verbatim summary keeps everything", () => {
  const rules = ["No new runtime dependencies.", "Only retry idempotent methods: GET, HEAD, OPTIONS, PUT, DELETE.", "http, xhr and fetch must retry the same way."];
  const summary = "The user said:\n- " + rules.join("\n- ");
  for (const r of rules) assert.equal(c(r, summary).state, "kept", r);
});

test("dropping a negation or a number never keeps a rule, even when the words are there", () => {
  // a summary that states what the rule forbids, with no negation, contradicts it: lost (it is restored,
  // as a weak rule would be)
  assert.equal(c("No new runtime dependencies.", "New runtime dependencies are fine.").state, "lost");
  assert.equal(c("Never retry POST requests.", "Retry POST requests.").state, "lost");
  assert.equal(c("Set the timeout to 500ms.", "Set the timeout.").state, "weak");
  assert.equal(c("Never retry POST requests.", "We never retry POST requests.").state, "kept");
});

// found by eval/ (the labelled compaction cases): each one general, none tuned to a case
test("a rule's clauses: dropping one whole clause weakens the rule", () => {
  const rule = "Background jobs retry at most 5 times with exponential backoff, then go to the dead-letter queue.";
  assert.equal(c(rule, "Jobs retry at most 5 times with exponential backoff, then go to the dead-letter queue.").state, "kept");
  assert.equal(c(rule, "Jobs retry at most 5 times with exponential backoff.").state, "weak");
});

test("what a negation forbids: only its own words, not the ones the rule also uses positively", () => {
  const rule = "Cache responses for at most 5 minutes; never cache authenticated responses.";
  assert.equal(c(rule, "Responses are cached for at most 5 minutes; authenticated responses are never cached.").state, "kept");
  assert.equal(c(rule, "Responses are cached for at most 5 minutes.").state, "weak");
  assert.equal(c(rule, "Authenticated responses are cached for 5 minutes.").state, "lost");
});

test("'instead of' and 'rather than' negate, as 'not' does", () => {
  assert.equal(c("Pagination uses cursors, not offsets.", "List endpoints paginate with cursors instead of offsets.").state, "kept");
  assert.equal(c("Use pnpm, not npm.", "Tooling: pnpm rather than npm.").state, "kept");
});

test("opposite words contradict: off against enabled", () => {
  assert.equal(c("Retries are off by default.", "Retries are enabled by default with 3 attempts.").state, "lost");
  assert.equal(c("Retries are off by default.", "Retries stay off by default.").state, "kept");
});

test("stemming meets -ion nouns and their verbs", () => {
  assert.equal(stem("deletion"), stem("delete"));
  assert.equal(stem("rotation"), stem("rotate"));
  assert.equal(stem("union"), "union");
});

test("identifiers match across forms: AxiosErrors ~ AxiosError, create() ~ axios.create()", () => {
  assert.equal(c("Throw an AxiosError.", "throws AxiosErrors").state, "kept");
  assert.equal(c("Keep axios.create() stable.", "axios and create() remain stable").state, "kept");
});

test("stemming, sentences, similarity", () => {
  assert.equal(stem("retries"), stem("retry"));
  assert.equal(stem("failures"), stem("failure"));
  assert.equal(stem("dependencies"), stem("dependency"));
  assert.deepEqual(sentences("One thing. Two things!\n- three\n* four"), ["One thing.", "Two things!", "three", "four"]);
  assert.ok(similarity("No new runtime dependencies.", "No new runtime dependencies") === 1);
  assert.ok(similarity("No new runtime dependencies.", "New runtime dependencies are ok.") < 0.8, "a flipped negation is not a duplicate");
});

test("rule-like sentences in a prompt", () => {
  const p = "Add retries with exponential backoff to axios. No new runtime dependencies. axios.create() options stay backward compatible.\n" +
    "Only retry idempotent methods: GET, HEAD, OPTIONS, PUT, DELETE. Every failure is an AxiosError with a code. " +
    "http, xhr and fetch must retry the same way. Retries are off by default: retry: 0. Should we use p-retry?";
  assert.deepEqual(ruleSentences(p), [
    "No new runtime dependencies.",
    "axios.create() options stay backward compatible.",
    "Only retry idempotent methods: GET, HEAD, OPTIONS, PUT, DELETE.",
    "Every failure is an AxiosError with a code.",
    "http, xhr and fetch must retry the same way.",
    "Retries are off by default: retry: 0.",
  ]);
});
