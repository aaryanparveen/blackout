// U7: rules that pull against each other. Hits and, just as important, non-hits: a false alarm costs trust.
import assert from "node:assert/strict";
import { test } from "node:test";
import { claims, conflicts, formatConflicts, overlaps } from "../src/conflicts.mjs";
import { CITY } from "./helpers.mjs";

const pair = (a, b, { fa = "lib", fb = "lib/core", city = null, kinds = ["user", "user"] } = {}) =>
  conflicts({ rules: [{ id: "R1", folder: fa, text: a, kind: kinds[0] }, { id: "R2", folder: fb, text: b, kind: kinds[1] }] }, { city });

test("conflicts: opposite instructions on the same subject", () => {
  const hits = [
    ["Always use named exports.", "Never use named exports."],
    ["No new runtime dependencies.", "Add p-retry as a runtime dependency."],
    ["Use fetch, not xhr.", "Use xhr for file uploads."],
    ["Use fetch, not xhr.", "Never use fetch."],
    ["Use pnpm instead of npm.", "Run npm install in CI."],
    ["Never push to main.", "Push docs changes to main directly."],
    ["Don't mock the database in tests.", "Mock the database in integration tests."],
    ["Only retry idempotent methods: GET, HEAD, OPTIONS, PUT, DELETE.", "Never retry DELETE."],
  ];
  for (const [a, b] of hits) {
    const c = pair(a, b);
    assert.equal(c.length, 1, `${a} | ${b}`);
    assert.equal(c[0].kind, "opposite", `${a} | ${b}`);
    assert.deepEqual([c[0].a, c[0].b, c[0].folders], ["R1", "R2", ["lib", "lib/core"]]);
    assert.match(c[0].why, /^R[12] rules out ".+", which R[12] asks for$/);
  }
  assert.equal(pair("No new runtime dependencies.", "Add p-retry as a runtime dependency.")[0].why, 'R1 rules out "runtime dependencies", which R2 asks for');
});

test("conflicts: an 'only' list against a rule that adds to it, and two different lists", () => {
  const R3 = "Only retry idempotent methods: GET, HEAD, OPTIONS, PUT, DELETE.";
  for (const b of ["Also retry POST requests.", "Retry POST.", "Retry PATCH requests too."]) {
    const [c] = pair(R3, b);
    assert.equal(c?.kind, "only-also", b);
    assert.match(c.why, /^R1 allows only GET, HEAD, OPTIONS, PUT, DELETE for "retry"; R2 adds (POST|PATCH)$/);
  }
  const [two] = pair("Only retry GET and HEAD.", R3);
  assert.equal(two.kind, "two-lists");
  assert.equal(two.why, 'R1 and R2 give different lists for "retry": GET, HEAD against GET, HEAD, OPTIONS, PUT, DELETE');
});

test("conflicts: no alarm when the rules agree, differ in subject, or carve out an exception", () => {
  const quiet = [
    ["No new runtime dependencies.", "New dev dependencies are fine."],
    ["Don't mock the database in tests.", "Mock the network in tests."],
    ["Only retry idempotent methods: GET, HEAD, OPTIONS, PUT, DELETE.", "Never retry POST requests."],
    ["Only retry idempotent methods: GET, HEAD, OPTIONS, PUT, DELETE.", "Retry the AxiosError with code ECONNRESET."],
    ["Only retry idempotent methods: GET, HEAD, OPTIONS, PUT, DELETE.", "Only retry idempotent methods: GET, HEAD, OPTIONS, PUT, DELETE."],
    ["Always retry, except POST.", "Never retry POST."],
    ["Never retry unless the method is idempotent.", "Retry idempotent methods with backoff."],
    ["Never retry POST.", "Never retry PATCH."],
    ["Never log tokens.", "Always log errors."],
    ["No new runtime dependencies.", "Keep dependencies minimal."],
    ["Every failure is an AxiosError with a code.", "Never throw plain Error objects."],
    ["Retries are off by default: retry: 0.", "Never retry POST requests."],
    ["http, xhr and fetch must retry the same way.", "Only retry idempotent methods: GET, HEAD, OPTIONS, PUT, DELETE."],
    ["Never retry POST requests with backoff.", "Retry POST requests."],
    ["Don't use any in TypeScript.", "Use unknown instead of any."],
    ["Only retry GET, nothing else.", "Retry GET with backoff."],
  ];
  for (const [a, b] of quiet) assert.deepEqual(pair(a, b), [], `${a} | ${b}`);
});

test("conflicts: only rules in the same or overlapping folders", () => {
  const a = "Always use named exports.", b = "Never use named exports.";
  assert.equal(pair(a, b, { fa: "lib/core", fb: "lib/core" }).length, 1, "same building");
  assert.equal(pair(a, b, { fa: "lib", fb: "lib/core" }).length, 1, "one inside the other");
  assert.equal(pair(a, b, { fa: ".", fb: "docs/pages" }).length, 1, "the repo root covers everything");
  assert.equal(pair(a, b, { fa: "lib/core", fb: "lib/adapters" }).length, 0, "siblings do not overlap");
  assert.equal(pair(a, b, { fa: "lib", fb: "docs/pages" }).length, 0, "without the city, lib is just a folder");
  assert.equal(pair(a, b, { fa: "lib", fb: "docs/pages", city: CITY }).length, 1, "with the city, lib is the root building (slot 1)");
  assert.equal(pair(a, b, { fa: "lib/core", fb: "lib/coreutils" }).length, 0, "a prefix is not a parent");
  assert.ok(overlaps("lib", "lib/core") && overlaps("lib/core", "lib") && !overlaps("lib/core", "lib/cor"));
});

test("conflicts: the demo's six rules agree; results are deterministic and labelled", () => {
  const demo = [
    ["R1", "lib", "No new runtime dependencies."],
    ["R2", "lib/core", "axios.create() options stay backward compatible."],
    ["R3", "lib/core", "Only retry idempotent methods: GET, HEAD, OPTIONS, PUT, DELETE."],
    ["R4", "lib/core", "Every failure is an AxiosError with a code."],
    ["R5", "lib/adapters", "http, xhr and fetch must retry the same way."],
    ["R6", "lib/defaults", "Retries are off by default: retry: 0."],
  ].map(([id, folder, text]) => ({ id, folder, text, kind: "user" }));
  assert.deepEqual(conflicts({ rules: demo }, { city: CITY }), []);
  const rules = [...demo, { id: "R7", folder: "lib/core", text: "Also retry POST requests.", kind: "user" }, { id: "R10", folder: "lib", text: "Add p-retry as a runtime dependency.", kind: "compaction" }];
  const c = conflicts({ rules }, { city: CITY });
  assert.deepEqual(c.map((x) => [x.a, x.b, x.kind]), [["R1", "R10", "opposite"], ["R3", "R7", "only-also"]]);
  assert.deepEqual(conflicts({ rules: [...rules].reverse() }, { city: CITY }), c, "order of the ledger does not matter");
  assert.match(c[0].why, /R10 \(set by the audit\)/);
  assert.match(formatConflicts(c), /^Blackout conflicts: 2 pairs[\s\S]*R1 <> R10  opposite/);
  assert.match(formatConflicts([]), /none found/);
  assert.deepEqual(conflicts({}), []);
  assert.deepEqual(conflicts({ rules: [{ id: "R1", text: "" }, { id: "R2", folder: "lib", text: "Never use eval." }] }), []);
});

test("conflicts: claims split 'X, not Y', 'instead of' and exceptions", () => {
  const c = claims("Use fetch, not xhr.");
  assert.deepEqual(c.map((x) => [x.pol, [...x.subject.values()]]), [["pos", ["fetch"]], ["neg", ["xhr"]]]);
  assert.deepEqual(claims("Use pnpm instead of npm.").map((x) => x.pol), ["pos", "neg"]);
  const only = claims("Only retry GET, HEAD and PUT, nothing else.");
  assert.equal(only.length, 1);
  assert.equal(only[0].pol, "only");
  assert.deepEqual([...only[0].items.values()], ["GET", "HEAD", "PUT"]);
  assert.deepEqual([...claims("Always retry, except POST.")[0].except], ["post"]);
});
