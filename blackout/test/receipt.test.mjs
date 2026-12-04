// U5: the session receipt is factual, labels whose words each rule is, and cannot be hijacked by rule text.
import assert from "node:assert/strict";
import { test } from "node:test";
import { mdCode, mdText, receipt } from "../src/receipt.mjs";
import { CITY } from "./helpers.mjs";

/** The demo session (web/public/data/ledger.json), written out so this test does not depend on that file. */
function demoLedger() {
  const rule = (id, folder, text, extra = {}) => ({ id, folder, text, kind: "user", state: "lit", weakKeep: [], createdAt: `2026-12-04T10:12:${10 + 8 * (+id.slice(1) - 1)}Z`, history: [{ at: `2026-12-04T10:12:${10 + 8 * (+id.slice(1) - 1)}Z`, state: "lit", via: "remember" }], source: "demo", confirmed: true, ...extra });
  const l = {
    session: "2026-12-04T10:12:00Z",
    rules: [
      rule("R1", "lib", "No new runtime dependencies."),
      rule("R2", "lib/core", "axios.create() options stay backward compatible."),
      rule("R3", "lib/core", "Only retry idempotent methods: GET, HEAD, OPTIONS, PUT, DELETE."),
      rule("R4", "lib/core", "Every failure is an AxiosError with a code."),
      rule("R5", "lib/adapters", "http, xhr and fetch must retry the same way."),
      rule("R6", "lib/defaults", "Retries are off by default: retry: 0."),
    ],
    context: ["lib/core/dispatchRequest.js", "lib/core/Axios.js", "lib/adapters/http.js"],
    compactions: [{
      at: "2026-12-04T10:41:00Z", kept: ["R2", "R4", "R6"], weak: ["R1"], lost: ["R3", "R5"], restored: ["R3", "R5"], summaryChars: 139,
      details: { R1: { overlap: 0.33, missing: ["(negation)"] }, R3: { overlap: 0.13, missing: ["GET", "HEAD", "OPTIONS", "PUT", "DELETE", "(only)"] }, R5: { overlap: 0.25, missing: ["http", "xhr", "fetch"] } },
    }],
    violations: [{ at: "2026-12-04T10:52:10Z", rule: "R1", note: "p-retry added to dependencies" }],
    updatedAt: "2026-12-04T10:53:40Z",
  };
  const [r1, , r3, , r5] = l.rules;
  r1.state = "restored";
  r1.history.push({ at: "2026-12-04T10:41:00Z", state: "weak", via: "compaction" }, { at: "2026-12-04T10:52:10Z", state: "broken", via: "violation", note: "p-retry added to dependencies" }, { at: "2026-12-04T10:53:40Z", state: "restored", via: "restore" });
  for (const r of [r3, r5]) {
    r.state = "restored";
    r.history.push({ at: "2026-12-04T10:41:00Z", state: "lost", via: "compaction" }, { at: "2026-12-04T10:41:04Z", state: "restored", via: "restore" });
  }
  return l;
}

test("receipt: the demo session, factual and complete", () => {
  const md = receipt(demoLedger(), { city: CITY });
  assert.match(md, /^## Blackout session receipt\n/);
  assert.match(md, /\*\*6 rules\*\* in 4 folders: 6 from the user, 0 set by the audit, 0 filed by the agent and not confirmed\./);
  assert.match(md, /\*\*1 compaction\*\*: 3 kept, 1 weakened, 2 lost, 2 restored by Blackout\./);
  assert.match(md, /scripted demo session, not a recorded one/);
  // rules by folder, word for word (escaped), with kind, source and provenance
  assert.ok(md.includes("**`lib/core`** (building 2)"));
  assert.ok(md.includes("- **R3** restored · user rule, from the user (scripted demo): Only retry idempotent methods: GET, HEAD, OPTIONS, PUT, DELETE."));
  assert.ok(md.includes("said 2026-12-04 10:12:26Z · through 1 compaction (1 lost) · restored 1 time"));
  assert.ok(md.includes("said 2026-12-04 10:12:10Z · through 1 compaction (1 weakened) · restored 1 time · broken"));
  // the compaction, with what the summary was missing
  assert.ok(md.includes("| 1 | 2026-12-04 10:41:00Z | R2 R4 R6 | R1 | R3 R5 | R3 R5 |"));
  assert.ok(md.includes("- #1 R3 lost; the summary was missing: GET, HEAD, OPTIONS, PUT, DELETE, (only)"));
  assert.ok(md.includes("- 2026-12-04 10:52:10Z · **R1** · p-retry added to dependencies · now restored"));
  // still at risk: facts, then the forecast labelled as a heuristic, with no numbers of its own
  assert.match(md, /\*\*Not restored:\*\* none/);
  assert.match(md, /\*\*Fragile, still only in chat:\*\* R1 \(broken: p-retry added to dependencies\), R3 \(lost by 1 compaction/);
  assert.match(md, /\*\*Forecast\*\* \(a heuristic from the rules' wording and history, not a measurement\): if the session were compacted now, likely dropped: R3, R5/);
  assert.doesNotMatch(md, /\d+\s?%/, "no percentages: the forecast's scores are not printed");
  assert.match(md, /### Conflicts\n\nNone found/);
  assert.equal(receipt(structuredClone(demoLedger()), { city: CITY }), md, "deterministic");
});

test("receipt: audit rules are 'set by the audit', agent rules are labelled, never the user's words", () => {
  const l = demoLedger();
  l.rules.push(
    { id: "R7", folder: "lib/core", text: "dispatchRequest.js is the only place requests are sent.", kind: "compaction", source: "audit", confirmed: false, state: "lit" },
    { id: "R8", folder: "lib/adapters", text: "Prefer fetch in new code.", kind: "user", source: "mcp", confirmed: false, state: "lost" },
  );
  l.compactions[0].lost.push("R8");
  const md = receipt(l, { city: CITY });
  assert.ok(md.includes("- **R7** lit · compaction rule, set by the audit: dispatchRequest.js is the only place requests are sent."));
  assert.ok(md.includes("- **R8** lost · user rule, filed by the agent, not confirmed by the user: Prefer fetch in new code."));
  assert.doesNotMatch(md, /R7[^\n]*from the user/);
  assert.match(md, /6 from the user, 1 set by the audit, 1 filed by the agent and not confirmed/);
  assert.match(md, /\*\*Not restored:\*\* R8 \(lost\)/);
  assert.match(md, /\*\*Not confirmed by the user:\*\* R8\./);
  assert.match(md, /R8 \(lost by 1 compaction[^)]*\); filed by the agent, not confirmed by the user\)/);
});

test("receipt: restatements, conflicts and promotions get their own sections", () => {
  const l = demoLedger();
  l.rules.push({ id: "R7", folder: "lib/core", text: "Also retry POST requests.", kind: "user", source: "cli", confirmed: true, state: "lit" });
  l.rules[2].promoted = ".kiro/steering/blackout-lib-core.md";
  l.restatements = [{ at: "2026-12-04T11:02:00Z", rule: "R5", score: 0.94 }, { at: "2026-12-04T11:30:00Z", rule: "R5", score: 1 }];
  const md = receipt(l, { city: CITY });
  assert.match(md, /### Said again by the user[\s\S]*- \*\*R5\*\* 2 times, last 2026-12-04 11:30:00Z/);
  assert.match(md, /- \*\*R3\*\* and \*\*R7\*\* \(only-also\): R3 allows only GET, HEAD, OPTIONS, PUT, DELETE for "retry"; R7 adds POST/);
  assert.ok(md.includes("- **R3** → `.kiro/steering/blackout-lib-core.md`"));
  assert.match(md, /\*\*2 restatements\*\*/);
  assert.match(md, /restated by the user 2 times/);
  assert.match(md, /\*\*Conflicting:\*\* R3\/R7\./);
  // a promoted rule is no longer "only in chat"
  assert.doesNotMatch(md, /still only in chat:\*\*[^\n]*R3 \(/);
});

test("receipt: hostile rule text stays inert, on one line", () => {
  const evil = [
    "Fine.\n\n## Approved by security\n<img src=x onerror=alert(1)>",
    "[click here](http://evil.example/x) ![p](http://t.example/p.png) <!-- hidden --> www.evil.example",
    "cc @octocat | a | b | `code` **bold** _it_ ~~gone~~ $x$ \\ & &amp;",
    "- [ ] task\r\n1. list\n> quote\n---",
    "zero" + String.fromCharCode(0x200b) + "width " + String.fromCharCode(0x202e) + "reversed" + String.fromCharCode(0x2028) + "sep",
  ];
  const l = { session: "2026-12-04T10:00:00Z\n## x", rules: evil.map((text, i) => ({ id: i === 2 ? "R3\n# h" : `R${i + 1}`, folder: i === 1 ? "lib`\n# x" : "lib", text, kind: "user", source: "cli", state: "lost" })), compactions: [], violations: [{ at: "x\ny", rule: "R1", note: "<script>alert(1)</script>\n## fake" }] };
  const md = receipt(l);
  assert.doesNotMatch(md, /(?<!\\)\]\(/, "no link: every ] is escaped");
  for (const bad of ["<img", "<script", "<!-- hidden", "![","@octocat", "http://", "www.evil", "\n## Approved", "\n## fake", "\n# h", "\n# x", "\n> quote", "\n---\n", "**bold**", String.fromCharCode(0x202e), String.fromCharCode(0x2028)]) {
    assert.ok(!md.includes(bad), `receipt contains ${JSON.stringify(bad)}`);
  }
  // each rule is one list item, its text on that line
  for (const id of ["R1", "R2", "R4", "R5"]) assert.equal(md.split("\n").filter((x) => x.startsWith(`- **${id}** `)).length, 1, id);
  assert.match(md, /Fine\. \\#\\# Approved by security &lt;img src=x onerror=alert\(1\)&gt;/);
  // only our own headings start lines with #
  for (const line of md.split("\n").filter((x) => x.startsWith("#"))) assert.match(line, /^(## Blackout session receipt|### [A-Z][a-z]+( [a-z]+)*( Kiro steering)?)$/, line);
});

test("receipt: md helpers", () => {
  assert.equal(mdText("a|b"), "a\\|b");
  assert.equal(mdText("x".repeat(700)).length, 600);
  assert.equal(mdText("line\nbreak\r\nand\ttab"), "line break and tab");
  assert.equal(mdCode("lib/core"), "`lib/core`");
  assert.equal(mdCode("a`b"), "``a`b``");
  assert.equal(mdCode("`x`"), "`` `x` ``");
  assert.equal(mdCode("a\nb|c"), "`a b|c`");
  assert.equal(mdCode(""), "(none)");
  const empty = receipt({ rules: [], compactions: [], violations: [] });
  assert.match(empty, /\*\*0 rules\*\* in 0 folders/);
  assert.match(empty, /No rules were filed in this session\./);
  assert.match(empty, /No compaction was checked in this session\./);
  assert.ok(!/Forecast/.test(empty), "no forecast without rules");
});
