# Audit integration: patches to the notes module

The audit (CONTRACTS §2d) is built in its own files. This file holds the exact changes it needed in the
notes module's files. They have been applied.

## What already exists (no patch needed)

| File | What |
|---|---|
| `src/audit.mjs` | `hashFolder`, `folderFiles`, `folderBase`, `fingerprint`, `auditPlan`, `auditPrompt`, `recordAudit`, `validateAudit`, `markStale`, `formatStale`, `scopeRules`, `runAudit` (the `blackout audit` command). Uses `trust.mjs` and `notes.mjs` as they are. |
| `bin/audit.mjs` | Temporary entry point: `node blackout/bin/audit.mjs plan\|record\|stale`. Delete it once C1-C3 are in; the tests then use `blackout audit`. |
| `test/audit.test.mjs` | 13 tests, plus 3 integration tests that skip until the patches below are applied, then run: `check` scoping (L5-L7), the stale hooks (H1-H5), the MCP tools (M1-M3). |
| `kiro-power/**` | `POWER.md`, steering, hooks (`PostFileSave` runs `blackout hook file-saved`), `mcp.json` (auto-approves `audit_plan`, `record_audit`). |

## How to apply

Each patch below is a **Find** block and a **Replace with** block. Each Find block occurs exactly once in
its file, unless the heading says "Find every occurrence". The blocks are shown with LF line endings;
`src/ledger.mjs` and `bin/blackout.mjs` are CRLF on disk today, so match the text, not the bytes.

Either apply them by hand (the Edit tool), or save the script at the end of this file as
`apply-audit.mjs` outside `blackout/` and run `node apply-audit.mjs blackout`. It applies every patch
whose anchor occurs exactly once (or every occurrence where the heading says so), handles CRLF, skips
patches that are already in, and reports anchors it cannot find instead of guessing.

**Tested:** applied with that script to a copy of `blackout/` as of 2026-12-04 03:15 UTC, then
`node --test test/*.test.mjs` in the copy: every test passes and the 3 integration tests run (none
skipped). If the notes area has changed an anchor since, the script names the patch; adapt it by hand.

Order does not matter, but each group belongs together: L1+L2, L5-L7 (with T2+T3), H1-H5, M1-M4 (with T1), C1-C3, P1+P2. X1 and R1 stand alone.
P1-P2 are optional.

## Why these changes

- **Audit facts are scoped to the folders in context** (L5-L7, H5, M4). A big repo has hundreds of
  them (n8n: about 48 folders, up to 5 each). A summary owes nothing to folders the session never
  touched; checking them would mark nearly all lost after every compaction, darken the city, and make
  `restore()` hand back hundreds of lines. `check` skips audit facts whose folder has no file in
  `context` (they keep their state and are listed as `skipped`); the pre-compaction and session-start
  hooks and `forecast` leave them out too. The agent-stop hook already uses `rulesFor`, which is scoped.
- **Ids are never reused** (L1, L2). `record_audit` deletes a folder's old compaction rules; their ids
  can still be in compactions, violations and git history.
- **User rules and audit facts never merge** (L3, L4). Today a user rule that reads like an audit fact
  returns the audit rule's id: the user's rule is then labelled "set by the audit" and the next re-audit
  deletes it. A prompt that happens to contain an audit fact's words must not confirm it either; only
  `blackout confirm <id>` does, as §2d asks.
- **Stale audits are flagged** (H1-H4). `post-tool-use` (for tools that may write) and the new
  `file-saved` event (Kiro's File Save trigger) re-hash only the buildings of the changed files and
  print one line, once, when an audited folder's files no longer match its hash. Read-only tools hash
  nothing.

## The patches

## `src/ledger.mjs`

### L1 · `src/ledger.mjs` · Rule ids are never reused

record_audit removes a folder's old compaction rules. Their ids can still appear in compactions, violations and git history, so a new rule must never take one. record_audit already writes `lastRuleNumber`; `remember` should honour it too.

Find:

```js
const nextId = (rules) => `R${rules.reduce((m, r) => Math.max(m, +String(r.id).replace(/\D/g, "") || 0), 0) + 1}`;
```

Replace with:

```js
// The next rule id. Never reuses one: record_audit removes old compaction rules, and their ids may still
// appear in compactions, violations or git history. `lastRuleNumber` keeps the highest ever issued.
const ruleNumber = (id) => +String(id ?? "").replace(/\D/g, "") || 0;
const nextId = (l) => {
  let m = l.lastRuleNumber ?? 0;
  for (const r of l.rules) m = Math.max(m, ruleNumber(r.id));
  for (const c of l.compactions ?? []) for (const k of ["kept", "weak", "lost", "restored"]) for (const id of c[k] ?? []) m = Math.max(m, ruleNumber(id));
  for (const v of l.violations ?? []) m = Math.max(m, ruleNumber(v.rule));
  l.lastRuleNumber = m + 1;
  return `R${m + 1}`;
};
```

### L2 · `src/ledger.mjs` · remember: call the new nextId with the ledger

Follows L1.

Find:

```js
      id: nextId(l.rules), folder: placed.folder,
```

Replace with:

```js
      id: nextId(l), folder: placed.folder,
```

### L3 · `src/ledger.mjs` · remember: a user rule is never merged into an audit fact

Today a user rule that reads like an audit fact (similarity >= 0.8) returns the audit rule's id and confirms it. The user's rule then lives as kind "compaction", is labelled "set by the audit", and the next re-audit of that folder deletes it. Deduplicate only within the same kind.

Find:

```js
    const dup = l.rules.find((r) => similarity(r.text, text) >= 0.8);
```

Replace with:

```js
    // only within one kind: a re-audit replaces audit facts, and would take a merged user rule with it
    const dup = l.rules.find((r) => (r.kind ?? "user") === kind && similarity(r.text, text) >= 0.8);
```

### L4 · `src/ledger.mjs` · confirmSeen: audit facts are confirmed only by `blackout confirm`

A prompt can carry an audit fact's words without the user meaning to adopt it (for example, pasting back Blackout's own restore text). CONTRACTS §2d: compaction rules are never promoted unless the user confirms them, so confirmation of an audit fact should be the explicit command.

Find:

```js
      if (isConfirmed(r)) continue;
      const t = flat(r.text);
```

Replace with:

```js
      if (isConfirmed(r) || r.kind === "compaction") continue; // audit facts: only `blackout confirm` confirms them
      const t = flat(r.text);
```

### L5 · `src/ledger.mjs` · check: audit facts are checked only for the folders in context

A big repo has hundreds of audit facts (n8n: about 48 folders x up to 5). A summary owes nothing to folders the session never touched: checking them would mark nearly all of them lost after every compaction, turn the city dark and make restore() hand back hundreds of lines. Audit facts whose folder has no file in `context` keep their state and are listed as `skipped`.

Find:

```js
  let names;
  try {
    names = cityNames(loadCity(p));
  } catch {
    names = new Set();
  }
  return updateLedger(p.ledger, (l) => {
    const at = nowIso();
    const entry = { at, kept: [], weak: [], lost: [], restored: [], summaryChars: summary.length, details: {} };
    for (const r of l.rules) {
      const c = classify(r.text, summary, { names });
```

Replace with:

```js
  let names;
  let city = null;
  try {
    city = loadCity(p);
    names = cityNames(city);
  } catch {
    names = new Set();
  }
  return updateLedger(p.ledger, (l) => {
    const at = nowIso();
    const entry = { at, kept: [], weak: [], lost: [], restored: [], summaryChars: summary.length, details: {} };
    // audit facts only for the folders in context: a summary owes nothing to folders the session never
    // touched, and a big repo has hundreds of them (they keep their state and are listed as skipped)
    const here = new Set(city ? l.context.map((f) => buildingFor(city, f)).filter(Boolean) : []);
    const skipped = l.rules.filter((r) => r.kind === "compaction" && !here.has(r.folder)).map((r) => r.id);
    if (skipped.length) entry.skipped = skipped;
    for (const r of l.rules) {
      if (skipped.includes(r.id)) continue;
      const c = classify(r.text, summary, { names });
```

### L6 · `src/ledger.mjs` · check: results and the return value leave skipped audit facts out

Follows L5.

Find:

```js
    const results = l.rules.map((r) => ({ id: r.id, folder: r.folder, state: entry.kept.includes(r.id)
```

Replace with:

```js
    const results = l.rules.filter((r) => !skipped.includes(r.id)).map((r) => ({ id: r.id, folder: r.folder, state: entry.kept.includes(r.id)
```

### L7 · `src/ledger.mjs` · check: say which audit facts were skipped

Follows L5.

Find:

```js
    return { kept: entry.kept, weak: entry.weak, lost: entry.lost, restoreText:
```

Replace with:

```js
    return { kept: entry.kept, weak: entry.weak, lost: entry.lost, ...(skipped.length ? { skipped } : {}), restoreText:
```

## `src/hook.mjs`

### H1 · `src/hook.mjs` · import the audit helpers

audit.mjs imports ledger, notes, trust and analyze, never hook.mjs, so this adds no import cycle.

Find:

```js
import { repoRelative } from "./util.mjs";
```

Replace with:

```js
import { repoRelative } from "./util.mjs";
import { formatStale, markStale, scopeRules } from "./audit.mjs";
```

### H2 · `src/hook.mjs` · Kiro's File Save / Create / Delete triggers

The power's new hook runs `blackout hook file-saved` on Kiro's File Save trigger (`PostFileSave`). The names Kiro may send are mapped, in either spelling.

Find:

```js
  sessionstart: "session-start", agentspawn: "session-start",
};
```

Replace with:

```js
  sessionstart: "session-start", agentspawn: "session-start",
  // Kiro's File Save / Create / Delete triggers (agent edits): flag the audits of changed folders as stale
  postfilesave: "file-saved", filesave: "file-saved", filesaved: "file-saved", fileedited: "file-saved",
  postfilecreate: "file-saved", filecreate: "file-saved", filecreated: "file-saved",
  postfiledelete: "file-saved", filedelete: "file-saved", filedeleted: "file-saved",
};

/** Flag audited folders whose files changed (each once) and say so. "" when nothing is new or nothing is audited. */
function staleNote(p, files) {
  if (!p.notes || !existsSync(p.notes) || !existsSync(p.city)) return "";
  let city;
  try {
    city = loadCity(p, { write: false });
  } catch {
    return "";
  }
  return formatStale(markStale(p.repo, p.notes, city, files));
}

/** The rules that matter now: every user and agent rule, and audit facts only for the folders in context. */
function inScope(p, l) {
  let city = null;
  try {
    if (existsSync(p.city)) city = loadCity(p, { write: false });
  } catch {}
  return scopeRules(l.rules, city, l.context);
}
```

### H3 · `src/hook.mjs` · list file-saved in the unknown-event error

So the message stays true.

Find:

```js
(prompt-submit, post-tool-use, pre-compaction, post-compaction, agent-stop)`);
```

Replace with:

```js
(prompt-submit, post-tool-use, pre-compaction, post-compaction, agent-stop, session-start, file-saved)`);
```

### H4 · `src/hook.mjs` · post-tool-use flags stale audits; the new file-saved event

A tool that may have written files re-hashes only the buildings of those files and prints one line the first time an audited folder goes stale (Kiro adds a command hook's stdout to the agent's context). Read-only tools hash nothing. `file-saved` does the same for Kiro's File Save trigger; with no path in the payload it checks every audited folder.

Find:

```js
  if (kind === "post-tool-use") {
    const files = [...filesIn(j.tool_input ?? j.toolInput ?? {}, p.repo), ...filesIn(j.tool_response ?? j.toolResponse ?? {}, p.repo)];
    if (files.length) touch(p, { files });
    return "";
  }
```

Replace with:

```js
  if (kind === "post-tool-use") {
    const files = [...filesIn(j.tool_input ?? j.toolInput ?? {}, p.repo), ...filesIn(j.tool_response ?? j.toolResponse ?? {}, p.repo)];
    if (!files.length) return "";
    touch(p, { files });
    // a tool that may have changed files: say once when a folder's audit went stale (reads hash nothing)
    const tool = String(j.tool_name ?? j.toolName ?? "");
    if (/read|list|search|grep|glob|view|fetch/i.test(tool)) return "";
    return staleNote(p, files);
  }

  if (kind === "file-saved") {
    const files = [...filesIn(j, p.repo)];
    return staleNote(p, files.length ? files : null);
  }
```

### H5 · `src/hook.mjs` · pre-compaction and session-start: audit facts only for the folders in context

Same reason as L5: printing every folder's audit facts before a compaction would flood the summary. Applies to both occurrences.

Find every occurrence:

```js
    const live = l.rules.filter((r) => r.state !== "lost");
```

Replace with:

```js
    const live = inScope(p, l).filter((r) => r.state !== "lost");
```

## `mcp/server.mjs`

### M1 · `mcp/server.mjs` · import the audit functions

Find:

```js
import { applyPromotion, planPromotion } from "../src/promote.mjs";
```

Replace with:

```js
import { applyPromotion, planPromotion } from "../src/promote.mjs";
import { auditPlan, recordAudit, scopeRules } from "../src/audit.mjs";
```

### M4 · `mcp/server.mjs` · forecast: audit facts only for the folders in context

Same reason as L5: the forecast is for what the next summary must keep.

Find:

```js
    return forecast(readLedger(p.ledger), { city });
```

Replace with:

```js
    // audit facts only for the folders in context, as check_compaction does
    const l = readLedger(p.ledger);
    return forecast({ ...l, rules: scopeRules(l.rules, city, l.context) }, { city });
```

### M2 · `mcp/server.mjs` · the server instructions mention audits

Clients that show server instructions to the model get the audit loop in one sentence, and the label.

Find:

```js
      "Use describe_folder to say what a folder is on its building (summary, sign, tagline, signs).",
```

Replace with:

```js
      "Use describe_folder to say what a folder is on its building (summary, sign, tagline, signs). " +
      "Audits: call audit_plan, start one read-only subagent per folder with the prompt it gives, and store each answer with " +
      "record_audit; re-audit the folders it lists as stale. Audit facts are labelled 'set by the audit' and are never the user's words.",
```

### M3 · `mcp/server.mjs` · the audit_plan and record_audit tools

Insert just before `await server.connect(...)`. Limits are checked in recordAudit (with messages a model can act on), not in the zod schema.

Find:

```js
await server.connect(new StdioServerTransport());
```

Replace with:

```js
server.registerTool(
  "audit_plan",
  {
    title: "Folders that need an audit",
    description:
      "Which folders need an audit: never audited, or stale (their files changed since the audit; Blackout compares a hash of each " +
      "folder's files). Returns { counts, batch, remaining, stale, next }. The batch (default 6 folders) has stale folders first, then " +
      "the biggest and most central. Each item has folder, status, hash, fileCount, lines, its most useful files (capped) and `prompt`: " +
      "the complete instructions for a read-only audit subagent. For each item, start a subagent with that prompt exactly, then call " +
      "record_audit with its answer and the item's folder and hash. Call audit_plan again until `batch` is empty.",
    inputSchema: {
      limit: z.number().int().min(1).max(20).optional().describe("Folders in this batch (default 6)."),
      only: z.enum(["stale", "never", "all"]).optional().describe("\"stale\": only folders whose files changed since their audit. Default: all."),
      folders: z.array(z.string()).optional().describe("Only these folder paths. Also re-audits folders whose audit is fresh."),
      filesPerFolder: z.number().int().min(5).max(100).optional().describe("Files listed per folder (default 30). Totals are always given."),
    },
    annotations: { readOnlyHint: true },
  },
  safe(({ limit, only, folders, filesPerFolder }, p) =>
    auditPlan(p.repo, loadCity(p), readNotes(p.notes), { limit, only, folders, filesPerFolder, ledger: readLedger(p.ledger) })),
);

server.registerTool(
  "record_audit",
  {
    title: "Store a folder's audit",
    description:
      "Store what an audit subagent found in one folder: `contains` (2-3 plain sentences, at most 600 characters: what the folder holds " +
      "and what it is for) and `compactionRules` (1-5 facts about the folder's code that must survive a compaction, each one sentence of at " +
      "most 240 characters, specific and checkable). Pass folder and hash exactly as audit_plan gave them. Replaces the folder's previous " +
      "audit and compaction rules. The rules are stored as set by the audit (unconfirmed), are labelled that way everywhere, and are never " +
      "the user's words. Returns { folder, hash, rules, removed, stale }. On an error, fix what the message names and call again.",
    inputSchema: {
      folder: z.string().min(1).describe("The folder path exactly as audit_plan gave it, e.g. \"packages/cli\"."),
      contains: z.string().min(1).describe("2-3 plain sentences: what the folder holds and what it is for."),
      compactionRules: z.array(z.string()).min(1).describe("1 to 5 specific, checkable facts about this folder's code, one sentence each."),
      hash: z.string().optional().describe("The folder's hash from audit_plan (16 hex characters)."),
      model: z.string().optional().describe("The subagent's model id, if known. Optional."),
    },
    annotations: { readOnlyHint: false, idempotentHint: true },
  },
  safe(({ folder, contains, compactionRules, hash, model }, p) =>
    recordAudit(p.repo, p.ledger, p.notes, { folder, contains, compactionRules, hash, model }, { city: loadCity(p) })),
);

await server.connect(new StdioServerTransport());
```

## `bin/blackout.mjs`

### C1 · `bin/blackout.mjs` · import runAudit

Find:

```js
import { showLedger } from "../src/show.mjs";
```

Replace with:

```js
import { showLedger } from "../src/show.mjs";
import { runAudit } from "../src/audit.mjs";
```

### C2 · `bin/blackout.mjs` · usage lines

Find:

```js
  blackout hook <prompt-submit|post-tool-use|pre-compaction|post-compaction|agent-stop>   (event JSON on stdin)
```

Replace with:

```js
  blackout audit plan [--limit 6] [--only stale|never] [--json] [--prompts]   (folders never audited or stale)
  blackout audit record <folder> --contains "…" --rule "…" [--rule "…"] [--hash h]   (store an audit; 1-5 rules)
  blackout audit stale [file ...]                                    (flag audited folders whose files changed)
  blackout hook <prompt-submit|post-tool-use|pre-compaction|post-compaction|agent-stop|file-saved>   (event JSON on stdin)
```

### C3 · `bin/blackout.mjs` · the audit command

runAudit parses its own arguments (repeated --rule, --plan / --record <folder>) from the raw argv. Its --repo/--city/--ledger/--notes resolve against the current folder.

Find:

```js
    case "city":

```

Replace with:

```js
    case "audit":
      out(runAudit(rest));
      return;
    case "city":

```

## `src/index.mjs`

### X1 · `src/index.mjs` · export the audit API

Find:

```js
export { handleHook, normEvent } from "./hook.mjs";
```

Replace with:

```js
export { handleHook, normEvent } from "./hook.mjs";
export { auditPlan, auditPrompt, recordAudit, validateAudit, hashFolder, folderFiles, fingerprint, markStale, formatStale, scopeRules } from "./audit.mjs";
```

## `test/mcp.test.mjs`

### T1 · `test/mcp.test.mjs` · the tool list has the two audit tools

Find:

```js
["check_compaction", "city", "describe_folder", "folder_info", "forecast", "ledger", "promote", "remember", "report_violation", "restore", "touch_files"]
```

Replace with:

```js
["audit_plan", "check_compaction", "city", "describe_folder", "folder_info", "forecast", "ledger", "promote", "record_audit", "remember", "report_violation", "restore", "touch_files"]
```

## `README.md`

### R1 · `README.md` · an Audits section before Hooks

Also add `audit_plan` and `record_audit` rows to the MCP tool table, `file-saved` to the hook table, and `src/audit.mjs` to Layout, wherever the README stands by then.

Find:

```js
## Hooks

```

Replace with:

```js
## Audits: what each folder contains, and what must survive a compaction

Every building gets an **audit** (CONTRACTS §2d): 2-3 plain sentences on what the folder contains, and
1-5 **compaction rules**, facts about its code that must survive a compaction ("dispatchRequest.js is the
only file in lib/core that hands a request to an adapter"). A read-only subagent writes them; Blackout
checks and stores them.

- `audit_plan()` / `blackout audit plan`: the folders never audited or **stale**, a batch at a time
  (default 6: stale first, then by weight). Each comes with its hash, file count and lines, its most useful
  files (30 at most: entry files, then the biggest code), subfolder totals, and a ready `prompt` for the
  subagent.
- `record_audit({ folder, contains, compactionRules, hash })` /
  `blackout audit record <folder> --contains … --rule … --rule …`: writes
  `notes.json → folders[folder].audit = { contains, at, hash, by: "audit-subagent" }` and replaces the
  folder's ledger rules of `kind: "compaction"` (`source: "audit"`, `confirmed: false`, with the hash). A
  new rule that matches an old one keeps its id. The input is checked: the folder must be in `city.json`;
  `contains` at most 600 characters; 1-5 rules of at most 240; newlines collapsed; no front-matter or
  code-fence lines, HTML comments, control or bidi characters, or text addressed to an AI agent.
- **The hash**: sha256 over the folder's own files (repo-relative path and content hash, CRLF read as LF):
  the files `analyze` counts, minus other buildings' subtrees. An audit is stale when it no longer
  matches. The `post-tool-use` and `file-saved` hooks flag stale audits (`audit.stale`) and say so once.
- Audit facts are labelled "set by the audit" everywhere and are never the user's words. A compaction
  check covers them only for folders with a file in context; `promote` takes them only once the user
  confirms them (`blackout confirm <id>`).

## Hooks

```

## `src/promote.mjs`

### P1 · `src/promote.mjs` · a confirmed audit fact keeps its label in steering

promote already skips unconfirmed audit facts. One the user confirmed can be promoted, but the steering file says "The developer gave these rules in chat", which is not true of it. Keep the kind on the candidate and label the line.

Find:

```js
    candidates.push({ id: r.id, folder, text: r.text, why: why.get(r.id) });
```

Replace with:

```js
    candidates.push({ id: r.id, folder, text: r.text, why: why.get(r.id), ...(r.kind === "compaction" ? { kind: "compaction" } : {}) });
```

### P2 · `src/promote.mjs` · label it in the rule's comment

Follows P1. The rule line itself stays verbatim (the promote tests require `- <text>` exactly); the comment under it says whose fact it is.

Find:

```js
    lines.push(`  <!-- ${safeComment(r.id)}: ${safeComment(r.why.join("; "))} -->`);
```

Replace with:

```js
    lines.push(`  <!-- ${safeComment(r.id)}: ${r.kind === "compaction" ? "a fact set by the Blackout audit, confirmed by the developer; " : ""}${safeComment(r.why.join("; "))} -->`);
```

## `test/trust.test.mjs`

### T2 · `test/trust.test.mjs` · import touch

For T3.

Find:

```js
import { check, confirm, paths, readLedger, remember, restore, restoreBlock } from "../src/ledger.mjs";
```

Replace with:

```js
import { check, confirm, paths, readLedger, remember, restore, restoreBlock, touch } from "../src/ledger.mjs";
```

### T3 · `test/trust.test.mjs` · the hook-labels test works in lib/core and lib/adapters

With L5 and H5, audit facts count only for folders with a file in context; this test filed one with an empty context. It now touches a file in lib/core and one in lib/adapters (so agent-stop still lists R2), and checks that an audit fact for docs/pages, which is not in context, stays out of the pre-compaction message.

Find:

```js
  remember(s.p, { text: "dispatchRequest.js is the only place requests are sent.", folder: "lib/core", source: "audit", kind: "compaction" });
  const pre = s.hook("pre-compaction", {});
```

Replace with:

```js
  remember(s.p, { text: "dispatchRequest.js is the only place requests are sent.", folder: "lib/core", source: "audit", kind: "compaction" });
  remember(s.p, { text: "retries.md documents the retry option.", folder: "docs/pages", source: "audit", kind: "compaction" });
  // audit facts count only for the folders in context (AUDIT_INTEGRATION.md L5, H5)
  touch(s.p, { files: ["lib/core/dispatchRequest.js", "lib/adapters/http.js"] });
  const pre = s.hook("pre-compaction", {});
  assert.doesNotMatch(pre, /retries\.md documents/, "docs/pages is not in context");
```

## After applying

1. `node --test blackout/test/*.test.mjs`: the three `integration:` tests in `audit.test.mjs` now run.
2. Delete `blackout/bin/audit.mjs` (the audit test falls back to `blackout audit`).
3. `node blackout/bin/blackout.mjs audit plan --repo <axios clone> --city web/public/data/city.json`
   should print the same plan as the temporary entry point did.
4. In `design/CONTRACTS.md` §2d, the MCP line can name the optional arguments:
   `audit_plan({ limit?, only?, folders?, filesPerFolder? })`, `record_audit({ folder, contains, compactionRules, hash?, model? })`,
   and the CLI line `blackout audit plan`, `blackout audit record <folder> …`, `blackout audit stale [file…]`
   (`--plan` and `--record <folder>` also work).

## The apply script

Save as `apply-audit.mjs` outside `blackout/`, then `node apply-audit.mjs blackout` (or name patch ids to apply only those).

```js
// Apply AUDIT_INTEGRATION.md: every "### <ID> · `<file>` · <title>" section with a Find block and a
// Replace block. Each anchor must occur exactly once ("Find every occurrence" replaces all). Files with
// CRLF line endings are handled. A patch whose anchor is missing or ambiguous is reported and skipped;
// one already applied is left alone, so running it twice is harmless.
//   node apply-audit.mjs <blackout dir> [IDs to apply, e.g. L1 L2 H1; default all]
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[2] ?? "blackout";
const only = new Set(process.argv.slice(3));
const md = readFileSync(join(dir, "AUDIT_INTEGRATION.md"), "utf8").replace(/\r\n/g, "\n");
const FENCE = "`".repeat(3);
const re = new RegExp(
  "^### (\\w+) · `([^`]+)` · [^\\n]*\\n(?:(?!^### )[\\s\\S])*?^Find( every occurrence)?:\\n\\n" +
    FENCE + "js\\n([\\s\\S]*?)\\n" + FENCE + "\\n\\nReplace with:\\n\\n" + FENCE + "js\\n([\\s\\S]*?)\\n" + FENCE + "$",
  "gm",
);
let failed = 0;
let seen = 0;
for (const [, id, file, all, find0, repl0] of md.matchAll(re)) {
  seen++;
  if (only.size && !only.has(id)) continue;
  const f = join(dir, file);
  const s = readFileSync(f, "utf8");
  const eol = (t) => (s.includes("\r\n") ? t.replace(/\n/g, "\r\n") : t);
  const [find, repl] = [eol(find0), eol(repl0)];
  if (s.includes(repl)) {
    console.log(`${id} ${file}: already applied`);
    continue;
  }
  const n = s.split(find).length - 1;
  if (!n || (!all && n > 1)) {
    console.error(`${id} ${file}: anchor found ${n} times, NOT applied`);
    failed++;
    continue;
  }
  writeFileSync(f, all ? s.split(find).join(repl) : s.replace(find, () => repl));
  console.log(`${id} ${file}: applied${all ? ` (${n}x)` : ""}`);
}
console.log(`${seen} patches in AUDIT_INTEGRATION.md${failed ? `, ${failed} NOT applied` : ""}`);
process.exitCode = failed ? 1 : 0;
```
