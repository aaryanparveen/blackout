# Brainstorm backend extras: integration patches

Written 2026-12-04 for the backend extras (CONTRACTS.md §2f, §3 "backend extras"). They build the
backend ideas from `design/BRAINSTORM.md`: U5 receipt, K3 property-based tests, U6 restatements, U7
conflicts, U9 provenance and K6 write-up. Everything they add lives in **new files**. The changes below go
into other modules' files. They have been applied.

Each edit is a **Find** block (exact text, unique in the file) and a **Replace with** block. The
`<!-- patch: … -->` line above each pair names the file. A script applied every pair in this document to
a copy of `blackout/` taken at 2026-12-04 and ran `node --test`. All the tests passed, including the four
pbt todo tests, which pass once T1 and T2 are in. If a Find block no longer matches, that code has moved: apply the same idea by hand. Several of these files use CRLF line endings (`bin/blackout.mjs`,
`src/ledger.mjs`, `mcp/server.mjs`, `src/index.mjs`, `src/promote.mjs`, `README.md`). The blocks here are
shown with LF, so match them line by line and keep the file's own line ending.

## What was built (new files)

| File | Idea | What it does |
|---|---|---|
| `src/receipt.mjs` | U5 | `receipt(ledger, { city })` → markdown for a PR description. It lists rules by folder with kind, whose words they are (the user's, "set by the audit", or "filed by the agent, not confirmed by the user"), state and provenance; each compaction (kept, weakened, lost, restored, and what the summary was missing); violations, restatements, conflicts and promotions; and what is still at risk. Every number is a count of ledger entries. The forecast is named as a heuristic and prints no scores. `mdText` / `mdCode` / `mdId` / `mdTime` make untrusted text inert: no HTML, links, images, @mentions, emphasis, headings or table breaks, and one line each. |
| `src/restate.mjs` | U6 | `restated(prompt, ledger)` → `{ restated: [{ rule, score, folder, sentence }] }`. It matches only rules the user gave or confirmed. A match needs the same negation, every key term, and most of the rule's words, and questions don't count. `recordRestatements(l, found)` appends `{ at, rule, score }` to `ledger.restatements` and lights the rule again (a broken rule stays broken). `restateNotice(found, l)` is the hook's text. |
| `src/conflicts.mjs` | U7 | `conflicts(ledger, { city })` → `[{ a, b, folders, kind, subject, why }]` for rules in the same or overlapping folders. `kind` is `opposite` ("never X" against "use X", "X, not Y" against "use Y"), `only-also` ("only GET, HEAD" against "also POST") or `two-lists`. It is tuned for few false alarms, and the tests show the cases it stays quiet on. Pure: the viewer can import it for the red string. |
| `src/provenance.mjs` | U9 | `provenance(ledger)` → per rule: `said`, `by`, `compactions: { through, kept, weak, lost }`, `restored` (= `tape`, one tape mark per restore), `broken`, `violations`, `restated`, `promoted`, and `marks` (a timeline). Pure, with no imports, for the rooms area's tape marks. |
| `src/writeup.mjs` | K6 | `writeup(repo, { ledger })` drafts "How we used Kiro" from `.kiro/` (specs, hooks, steering, settings/mcp.json, powers, agents), `blackout/kiro-power/`, the MCP tools registered in `mcp/server.mjs`, property tests, the licence and `.gitignore`. It reports only what it finds and ends with a "Not found on disk" list. It reads files and never runs them. Symlinks are skipped, and so are files over 256 KB. |
| `test/pbt.test.mjs` | K3 | A seeded mulberry32 generator, 200 cases per property (`BLACKOUT_PBT_RUNS`), with the seed printed on failure (`BLACKOUT_PBT_SEED` replays one). |
| `test/{receipt,restate,conflicts,provenance,writeup}.test.mjs` | | Unit tests, including hostile text and the non-hits. |

## What the property tests found (real bugs, not fixed here)

1. **Appending text to a summary can demote a rule (seed 155).** `text.mjs` `classify()` picks the best
   window by score (content hits + key hits) and breaks ties by length. Appended text can add a
   shorter window with the same score that lacks a key term. Example: the rule "Avoid runtime GET
   retry." is **kept** against "… Avoid runtime be. Runtime GET tests.". After appending "Retry GET
   runtime 500ms 500ms." it is **weak**, because the new window ties on score and is shorter, but has no
   negation. A summary that says more must never make a rule look lost. Fix: **patch T1**.
2. **A rule made only of common words is always lost (seed 260, with `BLACKOUT_PBT_RUNS` ≥ 260).** "Always
   do this." has no content words, so `overlap` is 0 even when the summary quotes it word for word, and
   every compaction "restores" it again. Fix: also in **patch T1**.
3. **A Windows path in a rule's text files the rule in the wrong building (seed 2).** `inferFolder()`
   tokenises on `[A-Za-z0-9_@.\-/]`, so "Don't touch models\lib\fetch.ts" falls apart into three names
   and is filed by name votes (`models`) instead of by the exact file (`models/lib`). Fix: **patch T2**.

Each one is pinned in `test/pbt.test.mjs` as a `todo` test, so it runs, prints its seed and fails
without breaking the suite. **After T1 and T2 land, delete the four `{ todo: … }` options in
`test/pbt.test.mjs`.** Verified: with T1 and T2 applied, every property passes 5,000 seeds and every
other test file still passes.

Properties that hold, with no bug found: verbatim summary ⇒ kept; empty summary ⇒ lost; `restore` is
idempotent (states, compaction entries, violations and the rules handed back); folder inference is stable
under `./`, `\`, `//`, trailing slashes and absolute paths; promoted steering never contains injectable
front matter, a newline-broken key, a document marker or an unclosed comment. That holds for hostile
rule text, hostile violation notes, hostile folder names, and U+2028/U+2029/U+0085, which `safeLine`'s
`\s` already collapses.

One observation, not a bug: every `restore` call appends a history entry, even for a rule that is
already `restored`, so a rule's history grows if `restore` is called repeatedly.

## Data the viewer can read

- `ledger.restatements: [{ at, rule, score }]`: appended by the prompt-submit hook (patch B4). The last
  200 are kept.
- `ledger.conflicts: [{ a, b, folders: [fa, fb], kind, subject, why }]`: refreshed whenever a rule is
  filed (B6) or an audit is recorded (B7). For the city-extras area's red string: tie `folders[0]` to
  `folders[1]`. `why` is plain text. If you paint it, it is ledger data, and a model can write the rules
  it quotes.
- Provenance for the rooms area: `import { provenance } from "../../blackout/src/provenance.mjs"` (pure,
  like `forecast.mjs`, so it needs the same `fs.allow` as BRAINSTORM.md patch 7).
  `provenance(ledger).byId.R3.tape` is the number of tape strips, and `.marks` is the timeline.

## Patches

### T1: `src/text.mjs`: the best window is the one that keeps the rule best (bugs 1 and 2)

The window is chosen by the state it gives first, then by score, then by length. That makes the check
monotone: adding text only adds windows, or makes one longer, and neither can lower the best state. A
rule with no content words and no key terms is kept when a window quotes it word for word. The demo
summary still gives R2 R4 R6 kept, R1 weak, R3 R5 lost (`test/text.test.mjs`, `test/ledger.test.mjs`).

<!-- patch: src/text.mjs -->
Find:
```js
  let best = null;
  for (const w of windows) {
    const b = bag(w);
    const hit = r.content.filter((t) => has(b, t)).length;
    const keyHit = r.keys.filter((t) => has(b, t)).length + (r.neg && b.neg ? 1 : 0) + (r.only && b.only ? 1 : 0);
    const score = hit + keyHit;
    if (!best || score > best.score || (score === best.score && w.length < best.w.length)) best = { w, b, score };
  }
  const b = best.b;
  const found = r.content.filter((t) => has(b, t));
  const overlap = r.content.length ? found.length / r.content.length : (r.neg && b.neg) || (r.only && b.only) ? 1 : 0;
  const keyNames = [...r.keys.map((t) => t.raw), ...(r.neg ? ["(negation)"] : []), ...(r.only ? ["(only)"] : [])];
  const missing = [
    ...r.keys.filter((t) => !has(b, t)).map((t) => t.raw),
    ...(r.neg && !b.neg ? ["(negation)"] : []),
    ...(r.only && !b.only ? ["(only)"] : []),
  ];
  const keyShare = keyNames.length ? (keyNames.length - missing.length) / keyNames.length : 1;
  let state;
  if (!missing.length && overlap >= 0.5) state = "kept";
  else if (overlap < 0.3 && (!keyNames.length || keyShare < 0.5)) state = "lost";
  else state = "weak";
```
Replace with:
```js
  const keyNames = [...r.keys.map((t) => t.raw), ...(r.neg ? ["(negation)"] : []), ...(r.only ? ["(only)"] : [])];
  // a rule of common words only ("Always do this.") has nothing to measure: kept when the window quotes it
  const plain = (s) => ` ${String(s).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;
  const quoted = (w) => !r.content.length && !keyNames.length && plain(ruleText).trim() !== "" && plain(w).includes(plain(ruleText));
  // what the rule's state would be if window w were the summary's best match
  const judge = (b, w) => {
    const found = r.content.filter((t) => has(b, t));
    const overlap = r.content.length ? found.length / r.content.length : (r.neg && b.neg) || (r.only && b.only) || quoted(w) ? 1 : 0;
    const missing = [
      ...r.keys.filter((t) => !has(b, t)).map((t) => t.raw),
      ...(r.neg && !b.neg ? ["(negation)"] : []),
      ...(r.only && !b.only ? ["(only)"] : []),
    ];
    const keyShare = keyNames.length ? (keyNames.length - missing.length) / keyNames.length : 1;
    const state = !missing.length && overlap >= 0.5 ? "kept" : overlap < 0.3 && (!keyNames.length || keyShare < 0.5) ? "lost" : "weak";
    return { overlap, missing, state, rank: state === "kept" ? 2 : state === "weak" ? 1 : 0 };
  };
  // The best window keeps the rule best, then scores highest, then is shortest. Judging the state
  // first makes the check monotone: more summary text can never demote a rule (test/pbt.test.mjs).
  let best = null;
  for (const w of windows) {
    const b = bag(w);
    const hit = r.content.filter((t) => has(b, t)).length;
    const keyHit = r.keys.filter((t) => has(b, t)).length + (r.neg && b.neg ? 1 : 0) + (r.only && b.only ? 1 : 0);
    const score = hit + keyHit;
    const j = judge(b, w);
    if (!best || j.rank > best.j.rank || (j.rank === best.j.rank && (score > best.score || (score === best.score && w.length < best.w.length)))) best = { w, b, score, j };
  }
  const { b } = best;
  const { overlap, missing, state } = best.j;
```
(The lines after it, `// which of the rule's words survived` and the `return`, stay as they are. They
read `b`, `state`, `overlap`, `keyNames` and `missing`, which still exist.)

### T2: `src/ledger.mjs`: a Windows path in a rule's text (bug 3)

<!-- patch: src/ledger.mjs -->
Find:
```js
  const raw = String(text).match(/[A-Za-z0-9_@.\-\/]+/g) ?? [];
```
Replace with:
```js
  // a Windows path in the text (lib\core\Axios.js) is the same path as lib/core/Axios.js
  const raw = String(text).replace(/(?<=[\w.])\\(?=[\w.])/g, "/").match(/[A-Za-z0-9_@.\-\/]+/g) ?? [];
```

### B1: `bin/blackout.mjs`: `receipt`, `conflicts`, `provenance`, `writeup`

<!-- patch: bin/blackout.mjs -->
Find:
```js
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
```
Replace with:
```js
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
```

<!-- patch: bin/blackout.mjs -->
Find:
```js
import { showLedger } from "../src/show.mjs";
```
Replace with:
```js
import { showLedger } from "../src/show.mjs";
import { conflicts, formatConflicts } from "../src/conflicts.mjs";
import { provenance, provenanceLine } from "../src/provenance.mjs";
import { receipt } from "../src/receipt.mjs";
import { writeup } from "../src/writeup.mjs";
```

<!-- patch: bin/blackout.mjs -->
Find:
```js
  blackout forecast [--json]                                         (which rules a compaction now would likely drop: a heuristic)
```
Replace with:
```js
  blackout forecast [--json]                                         (which rules a compaction now would likely drop: a heuristic)
  blackout receipt [--out file] [--json]                             (the session as markdown for a pull request description)
  blackout conflicts [--json]                                        (rules that pull against each other in overlapping folders: a heuristic)
  blackout provenance [R3 ...] [--json]                              (when each rule was said, compactions it came through, restores, breaks)
  blackout writeup [--out file] [--power dir]                        (draft "How we used Kiro" from .kiro/, the Kiro power and the ledger)
```

<!-- patch: bin/blackout.mjs -->
Find:
```js
const out = (x) => process.stdout.write(typeof x === "string" ? (x.endsWith("\n") || !x ? x : x + "\n") : JSON.stringify(x, null, 2) + "\n");
```
Replace with:
```js
const out = (x) => process.stdout.write(typeof x === "string" ? (x.endsWith("\n") || !x ? x : x + "\n") : JSON.stringify(x, null, 2) + "\n");
/** --out file: write the text there (folders created), say so on stderr; else print it. */
const outTo = (file, text) => {
  if (typeof file !== "string") return out(text);
  const abs = resolve(file);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, text.endsWith("\n") ? text : text + "\n");
  process.stderr.write(`wrote ${abs}\n`);
};
```

<!-- patch: bin/blackout.mjs -->
Find:
```js
    case "city":
      out(loadCity(p));
      return;
```
Replace with:
```js
    case "receipt": {
      let city = null;
      try {
        city = loadCity(p, { write: false });
      } catch {}
      const l = readLedger(p.ledger);
      if (opt.json) return out({ provenance: provenance(l).rules, conflicts: conflicts(l, { city }) });
      return outTo(opt.out, receipt(l, { city }));
    }
    case "conflicts": {
      let city = null;
      try {
        city = loadCity(p, { write: false });
      } catch {}
      const c = conflicts(readLedger(p.ledger), { city });
      return out(opt.json ? c : formatConflicts(c));
    }
    case "provenance": {
      const want = new Set(pos.map((x) => `R${String(x).replace(/\D/g, "")}`));
      const list = provenance(readLedger(p.ledger)).rules.filter((r) => !want.size || want.has(r.id));
      if (opt.json) return out(list);
      return out(list.map((r) => `${r.id.padEnd(4)} ${r.folder}  (${r.by})\n     ${provenanceLine(r)}`).join("\n") || "No rules in the ledger.");
    }
    case "writeup": {
      // the ledger's numbers only when a ledger file exists (--ledger web/public/data/ledger.json for the demo's)
      const ledger = existsSync(p.ledger) ? readLedger(p.ledger) : null;
      const md = writeup(p.repo, { ledger, ledgerPath: ledger ? relative(p.repo, p.ledger).replaceAll("\\", "/") : null, power: typeof opt.power === "string" ? opt.power : undefined });
      return outTo(opt.out, md);
    }
    case "city":
      out(loadCity(p));
      return;
```

### B2: `mcp/server.mjs`: tools `receipt`, `conflicts`, `provenance` (all read-only)

<!-- patch: mcp/server.mjs -->
Find:
```js
import { applyPromotion, planPromotion } from "../src/promote.mjs";
```
Replace with:
```js
import { applyPromotion, planPromotion } from "../src/promote.mjs";
import { conflicts } from "../src/conflicts.mjs";
import { provenance } from "../src/provenance.mjs";
import { receipt } from "../src/receipt.mjs";
```

<!-- patch: mcp/server.mjs -->
Find:
```js
await server.connect(new StdioServerTransport());
```
Replace with:
```js
server.registerTool(
  "receipt",
  {
    title: "Session receipt (markdown)",
    description:
      "The session as markdown for a pull request description, read from the ledger: the rules by folder with whose words " +
      "they are (the user's, 'set by the audit', or 'filed by the agent, not confirmed by the user'), each compaction (kept, " +
      "weakened, lost, restored), violations, restatements, conflicts, promotions to steering, and what is still at risk. " +
      "Every number is a count from the ledger; rule text is escaped. Paste it as given; do not present audit rules as the user's.",
    inputSchema: {},
    annotations: { readOnlyHint: true },
  },
  safe((_, p) => {
    let city = null;
    try {
      city = loadCity(p, { write: false });
    } catch {}
    return receipt(readLedger(p.ledger), { city });
  }),
);

server.registerTool(
  "conflicts",
  {
    title: "Rules that pull against each other",
    description:
      "A heuristic check for pairs of rules in the same or overlapping folders that say opposite things about the same " +
      "subject ('never X' against 'use X', 'X, not Y' against 'use Y', 'only GET, HEAD' against 'also POST'). Returns " +
      "[{ a, b, folders, kind, why }]. When it finds one, ask the user which rule stands; do not pick one yourself.",
    inputSchema: {},
    annotations: { readOnlyHint: true },
  },
  safe((_, p) => {
    let city = null;
    try {
      city = loadCity(p, { write: false });
    } catch {}
    return conflicts(readLedger(p.ledger), { city });
  }),
);

server.registerTool(
  "provenance",
  {
    title: "Where each rule came from",
    description:
      "Per rule, from the ledger: when it was said and whose words it is, how many compactions it came through (kept, " +
      "weakened, lost), how many times it was restored, whether it was ever broken (with the notes), how often the user had " +
      "to say it again, and whether it is in Kiro steering. A rule restored or restated often is one to keep in view.",
    inputSchema: {
      ids: z.array(z.string()).optional().describe("Rule ids such as [\"R3\"]. Optional: all rules."),
    },
    annotations: { readOnlyHint: true },
  },
  safe(({ ids }, p) => {
    const want = new Set((ids ?? []).map((x) => `R${String(x).replace(/\D/g, "")}`));
    return provenance(readLedger(p.ledger)).rules.filter((r) => !want.size || want.has(r.id));
  }),
);

await server.connect(new StdioServerTransport());
```

### B3: `test/mcp.test.mjs`: the tool list

<!-- patch: test/mcp.test.mjs -->
Find:
```js
    assert.deepEqual(tools.map((t) => t.name).sort(), ["audit_plan", "check_compaction", "city", "describe_folder", "folder_info", "forecast", "history", "ledger", "promote", "record_audit", "remember", "report_violation", "restore", "touch_files"]);
```
Replace with:
```js
    assert.deepEqual(tools.map((t) => t.name).sort(), ["audit_plan", "check_compaction", "city", "conflicts", "describe_folder", "folder_info", "forecast", "history", "ledger", "promote", "provenance", "receipt", "record_audit", "remember", "report_violation", "restore", "touch_files"]);
```

### B4: `src/hook.mjs`: prompt-submit records restatements and lights the rule again (U6)

The check runs before anything from the prompt is filed, so a new rule is never counted as said
again. A rule this same prompt just confirmed is excluded. `BLACKOUT_RESTATE=0` turns it off.

<!-- patch: src/hook.mjs -->
Find:
```js
import { check, confirmSeen, loadCity, readLedger, remember, restore, rulesFor, touch } from "./ledger.mjs";
```
Replace with:
```js
import { check, confirmSeen, loadCity, readLedger, remember, restore, rulesFor, touch, updateLedger } from "./ledger.mjs";
import { recordRestatements, restated, restateNotice } from "./restate.mjs";
```

<!-- patch: src/hook.mjs -->
Find:
```js
    if (seen.length) out.push(`Blackout: the user's message confirms ${seen.join(", ")}, filed earlier by the agent; ${seen.length === 1 ? "it is now the user's rule" : "they are now the project's rules"}.`);
```
Replace with:
```js
    if (seen.length) out.push(`Blackout: the user's message confirms ${seen.join(", ")}, filed earlier by the agent; ${seen.length === 1 ? "it is now the user's rule" : "they are now the project's rules"}.`);
    // the user saying an earlier rule again: a loss no compaction check recorded (restate.mjs)
    if (env.BLACKOUT_RESTATE !== "0") {
      const again = restated(prompt, readLedger(p.ledger), { exclude: seen });
      if (again.restated.length) {
        updateLedger(p.ledger, (l) => recordRestatements(l, again));
        out.push(restateNotice(again, readLedger(p.ledger)));
      }
    }
```

### B5: `test/hook.test.mjs`: saying a rule again is now reported

<!-- patch: test/hook.test.mjs -->
Find:
```js
  assert.equal(s.hook("UserPromptSubmit", { hook_event_name: "UserPromptSubmit", prompt: "No new runtime dependencies." }), "");
```
Replace with:
```js
  // saying it again is a restatement (restate.mjs): recorded and handed back word for word, not filed twice
  const again = s.hook("UserPromptSubmit", { hook_event_name: "UserPromptSubmit", prompt: "No new runtime dependencies." });
  assert.match(again, /^Blackout: the user just repeated a rule from earlier in this session[\s\S]*\n- R1 \(lib\): No new runtime dependencies\.$/);
  assert.deepEqual(s.ledger().restatements.map((x) => x.rule), ["R1"]);
  assert.equal(s.hook("UserPromptSubmit", { prompt: "No new runtime dependencies." }, { BLACKOUT_RESTATE: "0" }), "");
```

### B6: `src/ledger.mjs`: `remember` refreshes `ledger.conflicts` and reports the new rule's (U7)

The reply to `remember` (CLI and MCP) then carries `conflicts` when the new rule clashes with one already
filed. The model can ask the user which rule stands.

<!-- patch: src/ledger.mjs -->
Find:
```js
import { classify, similarity } from "./text.mjs";
```
Replace with:
```js
import { classify, similarity } from "./text.mjs";
import { conflicts } from "./conflicts.mjs";
```

<!-- patch: src/ledger.mjs -->
Find:
```js
    l.rules.push(rule);
    return { id: rule.id, folder: rule.folder, ...describeBuilding(city, rule.folder), how: placed.how, duplicate: false, text, confirmed: rule.confirmed };
```
Replace with:
```js
    l.rules.push(rule);
    l.conflicts = conflicts(l, { city }); // the viewer's red string (CONTRACTS §2f); a heuristic
    const clash = l.conflicts.filter((c) => c.a === rule.id || c.b === rule.id);
    return { id: rule.id, folder: rule.folder, ...describeBuilding(city, rule.folder), how: placed.how, duplicate: false, text, confirmed: rule.confirmed, ...(clash.length ? { conflicts: clash } : {}) };
```

### B7: `src/audit.mjs`: `recordAudit` refreshes `ledger.conflicts` too

<!-- patch: src/audit.mjs -->
Find:
```js
import { similarity } from "./text.mjs";
```
Replace with:
```js
import { similarity } from "./text.mjs";
import { conflicts } from "./conflicts.mjs";
```

<!-- patch: src/audit.mjs -->
Find:
```js
  const filed = updateLedger(ledgerPath, (l) => replaceCompactionRules(l, v.folder, v.rules, hash, at));
```
Replace with:
```js
  const filed = updateLedger(ledgerPath, (l) => {
    const r = replaceCompactionRules(l, v.folder, v.rules, hash, at);
    l.conflicts = conflicts(l, { city }); // audit facts can pull against the project's rules too
    return r;
  });
```

### B8: `src/index.mjs`: library exports

<!-- patch: src/index.mjs -->
Find:
```js
export { handleHook, normEvent } from "./hook.mjs";
```
Replace with:
```js
export { handleHook, normEvent } from "./hook.mjs";
export { receipt, mdText, mdCode } from "./receipt.mjs";
export { restated, restateScore, recordRestatements, restateNotice } from "./restate.mjs";
export { conflicts, claims, formatConflicts } from "./conflicts.mjs";
export { provenance, ruleProvenance, provenanceLine } from "./provenance.mjs";
export { scanKiro, writeup } from "./writeup.mjs";
```

### B9: `kiro-power/mcp.json`: auto-approve the three read-only tools

<!-- patch: kiro-power/mcp.json -->
Find:
```json
      "autoApprove": ["remember", "touch_files", "check_compaction", "restore", "ledger", "city", "forecast", "folder_info", "audit_plan", "record_audit"]
```
Replace with:
```json
      "autoApprove": ["remember", "touch_files", "check_compaction", "restore", "ledger", "city", "forecast", "folder_info", "audit_plan", "record_audit", "receipt", "conflicts", "provenance"]
```

### B10: `src/promote.mjs` (optional): a restated rule has shown it is fragile

A restatement is a loss nobody recorded, so it counts towards promotion like a recorded loss. The steering
file's comment then says "said again by the user 2 times". Without this patch, restated rules reach
steering only through a recorded loss, a weakening or a violation.

<!-- patch: src/promote.mjs -->
Find:
```js
  for (const v of ledger?.violations ?? []) if (v.rule) add(v.rule, `broken${v.note ? `: ${v.note}` : ""}`);
```
Replace with:
```js
  for (const v of ledger?.violations ?? []) if (v.rule) add(v.rule, `broken${v.note ? `: ${v.note}` : ""}`);
  const again = new Map();
  for (const x of ledger?.restatements ?? []) if (x?.rule) again.set(x.rule, (again.get(x.rule) ?? 0) + 1);
  for (const [id, n] of again) add(id, `said again by the user ${n} time${n > 1 ? "s" : ""}`);
```

### D1: docs (`README.md` here, `kiro-power/POWER.md`)

<!-- patch: README.md -->
Find:
```text
blackout hook <prompt-submit|post-tool-use|pre-compaction|post-compaction|agent-stop>
```
Replace with:
```text
blackout receipt [--out pr.md]                                # the session as markdown for a PR description
blackout conflicts [--json]                                   # rules that pull against each other (heuristic)
blackout provenance [R3 ...]                                  # when said, compactions survived, restores, breaks
blackout writeup [--out file]                                 # draft "How we used Kiro" from .kiro/ and the power
blackout hook <prompt-submit|post-tool-use|pre-compaction|post-compaction|agent-stop>
```

<!-- patch: README.md -->
Find:
```text
| `promote({ rules? })` | A dry run only: which confirmed rules would go to Kiro steering. Writing is `blackout promote --write`. |
```
Replace with:
```text
| `promote({ rules? })` | A dry run only: which confirmed rules would go to Kiro steering. Writing is `blackout promote --write`. |
| `receipt()` | The session as markdown for a PR description: rules by folder and whose words they are, compactions, violations, restatements, conflicts, promotions, what is still at risk. Counts only. |
| `conflicts()` | Pairs of rules in overlapping folders that say opposite things (`opposite`, `only-also`, `two-lists`). A heuristic: ask the user which stands. |
| `provenance({ ids? })` | Per rule: when said, by whom, compactions it came through, restores, breaks, restatements, steering. |
```

<!-- patch: kiro-power/POWER.md -->
Find:
```text
| `forecast()` | When the context is filling up: which rules a compaction now would most likely drop. |
```
Replace with:
```text
| `forecast()` | When the context is filling up: which rules a compaction now would most likely drop. |
| `conflicts()` | After filing a rule that `remember` reports as conflicting, or before a big change: rules that say opposite things. Ask the user which stands. |
| `receipt()`, `provenance({ ids? })` | For the pull request description; where each rule came from and what it has been through. |
```

Also for the user: the prompt-submit hook now says "the user just repeated a rule…" when you repeat
yourself. That is U6 working: the repeated rule is counted as a loss and handed back to the agent word for word.

## Verification

- `node --test test/pbt.test.mjs test/receipt.test.mjs test/restate.test.mjs test/conflicts.test.mjs test/provenance.test.mjs test/writeup.test.mjs`:
  37 tests. 33 pass, and 4 are todo: the three bugs above, pinned with their seeds.
- `node --test` (the whole suite, at 2026-12-04): every other test still passes. These files add no
  dependency and change no file that another agent owns.
- Patches: a script applied every Find/Replace pair above to a copy of `blackout/` and ran `node --test`.
  Everything passed, the four todo tests included, once the `todo` options were removed.
- `blackout writeup` drafts a write-up from this repo (`writeup()`), with the demo ledger
  (`web/public/data/ledger.json`).
