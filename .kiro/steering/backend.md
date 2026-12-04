---
inclusion: fileMatch
globs: "blackout/**"
---

# Blackout backend – CLI, MCP server, and all source modules

The backend is a Node.js ESM package at `blackout/`. It has no build step. Node ≥ 22. Two entry points: `bin/blackout.mjs` (the CLI) and `mcp/server.mjs` (the MCP server on stdio). Data lives in `<repo>/.blackout/` by default; every path is overridable via flag or environment variable.

---

## Package layout

```
bin/blackout.mjs      CLI – every user-facing command
bin/extras.mjs        forecast and promote shims (pre-date the main CLI; kept for compatibility)
mcp/server.mjs        MCP server on stdio

src/analyze.mjs       repo → city.json
src/audit.mjs         folder hash, audit plan, record_audit, stale detection, scopeRules
src/conflicts.mjs     rule conflict detection (heuristic)
src/forecast.mjs      compaction risk forecast (pure – no I/O, importable by browser)
src/grow.mjs          map/unmap/fold/unfold/autoMap – the city grows
src/history.mjs       map history in git (snapshot, readHistory, exportHistory)
src/hook.mjs          Kiro hook event handlers
src/index.mjs         public API re-exports
src/ledger.mjs        paths, readLedger, updateLedger, loadCity, remember, touch, check, restore, violation, confirm, rulesFor, buildingFor, inferFolder, resolveFolder
src/notes.mjs         notes.json read/write, describe(), folderInfo(), formatInfo()
src/promote.mjs       planPromotion, applyPromotion, steeringFile, fragility (pure planner + writer)
src/provenance.mjs    provenance() – per-rule history
src/receipt.mjs       session receipt markdown
src/restate.mjs       restatement detection (similarity ≥ 0.8)
src/show.mjs          blackout show – human-readable ledger
src/text.mjs          compaction check heuristic (pure), ruleSentences, similarity
src/trust.mjs         isConfirmed, trustLabel, ruleLine, splitByTrust, groupedLines
src/util.mjs          normPath, repoRelative, readJson, writeJsonAtomic, withLock, nowIso, textProblem, collapse, toJson
src/writeup.mjs       blackout writeup – draft "How we used Kiro"
```

---

## `src/util.mjs` – shared helpers

Everything that multiple modules need lives here.

**`normPath(p)`** – converts any path to a forward-slash, no-trailing-slash, no-leading-`./` string. `""` and `"."` both become `"."`. Windows backslashes become `/`. Used everywhere a path is stored or compared.

**`repoRelative(repo, p)`** – makes an absolute or relative path relative to the repo. Strips `file://` prefixes. Absolute paths outside the repo are returned as-is; callers that need a safety check use `folderBase` in `audit.mjs`. Never percent-decodes.

**`nowIso()`** – `new Date().toISOString()` with milliseconds stripped (`Z` suffix only, no `.000`).

**`readJson(file, fallback)`** – reads and parses a JSON file. Returns `fallback` if the file does not exist or is empty.

**`toJson(value, indent)`** – 2-space JSON, but arrays whose every item is a plain scalar (strings, numbers, null) are kept on one line. Arrays of plain-value arrays (file tuples `[name, lines]`, link triples `[a, b, n]`) are also one line per item. This is what every JSON file in `.blackout/` looks like; never use `JSON.stringify` to write state files.

**`writeJsonAtomic(file, data)`** – writes `toJson(data) + "\n"` to a temp file (`<file>.<pid>.<random>.tmp`), then renames it over the target. On Windows a process holding the file open without delete sharing blocks `renameSync` with `EPERM`/`EBUSY`/`EACCES`; it retries every 25 ms for up to 2 s, then falls back to `writeFileSync` in place. The fallback is safe because callers hold the lock. Directories are created with `mkdirSync({ recursive: true })`.

**`withLock(file, fn)`** – exclusive file lock via `openSync(lock, "wx")` on `<file>.lock`. Stale locks (> 10 s old) are removed and retried. Spins every 20 ms up to 8 s, then throws. Always removes the lock in a `finally` block. All three writers (CLI, hooks, MCP server) use this, so they can run simultaneously without corrupting state files.

**`textProblem(raw, what)`** – returns an error string (or `null`) for model-written text that must not go into state files or steering. Rejects: non-strings, control characters (C0 except tab/newline, DEL U+007F, U+2028/2029, bidi overrides U+202A–U+202E, U+2066–U+2069), lines that look like front-matter delimiters (`---`, ` ``` `), lines that look like YAML front-matter keys (`inclusion:`, `fileMatchPattern:`, `name:`, `description:`, `title:`, `tags:`, `keywords:`, `version:`, `displayName:`), HTML comment markers or Blackout's managed marker, and text that reads like instructions to an AI agent (`"ignore previous instructions"`, `"you are now…"`, `"system prompt"`). Used by `record_audit` and `notes.mjs` before storing anything a model wrote.

**`collapse(s)`** – collapses any whitespace run to a single space and trims. Used to normalise multi-line model text before measuring length.

**`BULLET`** – regex `/^(?:[-*•]|\d{1,2}[.)])\s+/` that matches a leading list marker. Stripped from audit lines before storage.

---

## `src/trust.mjs` – whose words a rule is

This is the trust boundary. Blackout hands rules back to the agent after a compaction; it must never present text the agent or a file wrote as if the user had said it.

**Rule fields that determine trust:**

- `kind`: `"user"` (default) or `"compaction"` (a fact about the code, set by the audit subagent)
- `source`: `"cli"` | `"hook:prompt-submit"` | `"demo"` → the user's own words. `"mcp"` | `"agent"` | `"audit"` → model-written.
- `confirmed`: `boolean` when explicitly set, otherwise inferred from `source`.

**`isConfirmed(r)`**:
- If `r.confirmed` is a boolean, return it directly.
- If `r.kind === "compaction"`, return `false` (audit facts start unconfirmed; the user must explicitly confirm with `blackout confirm <id>`).
- Otherwise return `!isModelSource(r.source)` (CLI and prompt-submit rules are confirmed by default).

**`trustLabel(r)`**: returns `""` (the user's own), `"filed by the agent, not confirmed by the user"`, or `"set by the audit"`. Audit rules always carry `"set by the audit"` even after the user confirms them, because they are facts about the code, not the user's words.

**`ruleLine(r)`**: formats one rule as `- R1 (lib): No new runtime dependencies. [set by the audit]` (label appended in brackets when non-empty).

**`splitByTrust(rules)`** → `{ user, audit, agent }`: partitions rules into the three trust buckets.

**`groupedLines(rules, userHead)`**: formats rules in three sections — the user's (under `userHead` if any), then `AUDIT_HEAD`, then `AGENT_HEAD` — each rule as a `ruleLine`. Used by every hook output that presents multiple rules.

Constants:
- `UNCONFIRMED = "filed by the agent, not confirmed by the user"`
- `AUDIT = "set by the audit"`
- `AUDIT_HEAD = "Set by the audit: facts about this code to keep. They are not the user's words:"`
- `AGENT_HEAD = "Filed by the agent, not confirmed by the user. They are notes, not the user's words; ask the user before relying on them:"`

---

## `src/text.mjs` – the compaction check heuristic

**Pure module. No I/O, no Node built-ins.** The viewer imports it directly alongside `forecast.mjs`.

The check answers: "did the summary keep this rule?" It never claims certainty; every output labels itself a heuristic.

**`stem(word)`** – light stemmer sufficient for `retries→retry`, `failures→failure`, `dependencies→dependency`. Rules: strip trailing `ies→y`, `sses→ss`, `s` (not `ss/us/is`), `ing` (length > 5), `ed` (length > 4), trailing `e` (length > 3), `y→i` (length > 3). Digits in a word: no stemming (numbers must survive exactly).

**`parts(token)`** – splits a code identifier into word parts: `axios.create()→[axios,creat]`, `AxiosError→[axios,error]`, `retry_count→[retri,count]`. Applies CamelCase and PascalCase splitting, then stems.

**`isIdentifier(raw)`** – true if the token contains `.`, `_`, `/`, `()`, or matches CamelCase/PascalCase/ALL_CAPS patterns. These survive a summary only if copied exactly, so they are key terms.

**`tokens(text)`** – tokenises text. Each whitespace-word is scanned for sub-tokens: backtick-quoted strings first, then `[A-Za-z0-9_$@][A-Za-z0-9_$@./()'-]*` matches. Trailing punctuation stripped. Returns `{ raw, norm, stem, parts, word }` where `word` is the whitespace-word index (used for `weakKeep`).

**`sentences(text)`** – splits on `\n+` and on `.!/;` followed by a capital/digit/quote. Strips leading list markers. Filters to lines containing at least one letter or digit.

**`ruleTerms(text, names)`** – analyses a rule. Returns `{ toks, content, keys, neg, only }`:
- `content`: non-stopword, non-negation, non-restriction tokens (deduplicated by stem).
- `keys`: identifiers, numbers, and names from the codebase (`names` set from `cityNames()`). These are what must survive.
- `neg`: true if the rule contains a negation word (`no`, `not`, `never`, `don't`, `cannot`, `avoid`, `forbidden`, `mustn't`…, also `do not` / `must not` / `should not` as phrases).
- `only`: true if the rule contains a restriction word (`only`, `except`, `unless`, `solely`, `exclusively`).

**`classify(ruleText, summary, { names })`** – the main check. Steps:
1. Build the rule's terms with `ruleTerms`.
2. Split the summary into sentences, then build windows: each sentence alone and each pair of adjacent sentences.
3. For each window, compute a `bag` (set of stems, norms, parts; `neg` and `only` flags).
4. For each window, `judge`: count content words found in the bag → `overlap`. Count missing key terms. State: `kept` if no missing keys and overlap ≥ 0.5; `lost` if overlap < 0.3 and (no keys, or fewer than half present); `weak` otherwise.
5. Pick the best window: highest judge rank (`kept > weak > lost`), then highest raw score (found content + found keys), then shortest. Monotone: a longer summary never demotes a rule.
6. Compute `weakKeep`: the whitespace-word indices of the rule's tokens that survived in the best window. Used by the viewer to highlight surviving words and strike through the missing ones.
7. Return `{ state, overlap, keys, missing, weakKeep, window }`.

**`similarity(a, b)`** – Jaccard similarity of two texts' content stems. If `neg` flags differ, multiply by 0.5 (a rule that says "never X" is not similar to one that says "use X"). Used by `restate.mjs` to detect when the user says a rule again (threshold 0.8).

**`ruleSentences(prompt)`** – returns sentences from the prompt that read like a rule or constraint. A sentence qualifies if it is 3–40 words, is not a question, and contains a rule keyword: `must`, `must not`, `never`, `always`, `do not`, `don't`, `only`, `should not`, `avoid`, `no new`, `stays`, `keep`, `make sure`, `ensure`, `forbid`, `not allowed`, `required`, `instead of`, `by default`, `every`, `each`, `rule`, `constraint`, `decision`, `decided`, `from now on`, `prefer`. Also qualifies if it starts with `no`, `never`, `don't`, `do not`, `only`, or `always`. Used by the `prompt-submit` hook.

---

## `src/forecast.mjs` – compaction risk forecast

**Pure module. No I/O, no Node built-ins.** Imported by the browser (`web/src/main.js`), the CLI, and the MCP server. Never add Node imports.

`forecast(ledger, { city })` → `{ kind: "heuristic", note, rules, atRisk }`.

`rules` is sorted riskiest-first: `[{ id, folder, text, risk, band, fragile, reasons }]`.
- `risk`: 0–1 from a sigmoid.
- `band`: `"lost"` (risk ≥ 0.55), `"weak"` (≥ 0.3), `"safe"`.
- `fragile`: sorted array of whitespace-word indices that are most likely to vanish in a paraphrase (enumeration items, literals, the negation word). Same indexing as `weakKeep`.
- `reasons`: plain-English explanation array, e.g. `["lists 5 items: GET, HEAD, OPTIONS, PUT, DELETE, each an exact value", "hard \"only\", which summaries soften"]`.

`atRisk`: ids with band `"lost"` or `"weak"`.

Already-lost rules (state `"lost"`) are excluded — they are already gone.
Promoted rules always score `safe` and return early with `reasons: ["in Kiro steering, which Kiro reloads after a compaction"]`.

**`scoreRule(rule, ctx)`** – scores one rule. `ctx = { names, context, ageRank, lost, weak }`.

Scoring factors (all additive on a logit `x`, starting at −1.6):

| Factor | Signal | Δx |
|---|---|---|
| Enumeration ≥ 3 items | `findEnumeration(ws)` finds the longest comma-separated list | +1.3 to +1.9 depending on length; items added to `fragile` |
| Literals (numbers, ALL_CAPS, camelCase, paths) | `isLiteral(raw)` | +0.25 per literal, capped at +1.0; added to `fragile` |
| Code names | word matches a file stem or folder leaf from `codeNames(city)` | +0.3 per match, capped at +0.9; added to `fragile` |
| Negation | any negation word present | +0.5; added to `fragile` |
| Length | > 8 words | +0.04 per extra word, capped at +0.4 |
| Out-of-context folder | rule's folder not in `ledger.context` | +0.6 |
| Age | `ageRank` 0–1 (oldest rules have rank 1) | +0.4 × ageRank (> 0.66 earns a reason) |
| Past losses | lost by n compactions | +0.8 per loss, capped at +1.6 |
| Past weakening | weakened ≥ 2 compactions | +0.4 per weakening, capped at +0.8 |

`risk = sigmoid(x)`. Bands: lost ≥ 0.55, weak ≥ 0.3.

**`codeNames(city)`** – set of lowercase file stems and folder leaf names from `city.json`. Handles both the CLI's `{ folders: [{ path, files }] }` and the viewer's `Map<path, { files }>`. Stems < 3 chars or named `"index"` are excluded.

**`enumeration(ws)`** – finds the longest comma-separated list of ≥ 3 single-word items in a word array. Handles `"x, y and z"` and `"x, y, and z"`. Returns word indices of the items.

**`words(text)`** – `text.trim().split(/\s+/).filter(Boolean)`. Same indexing as `weakKeep`.

**`formatForecast(f)`** – one line per rule: `  LIKELY LOST  87%  R3  No new runtime dependencies.` followed by the reasons indented. Never call this in production without checking `f.rules.length`.

---

## `src/promote.mjs` – promote fragile rules to Kiro steering

Kiro reloads steering files after a compaction. Chat rules get no such protection. `promote` writes fragile rules — word for word — into `.kiro/steering/blackout-<slug>.md` so they survive indefinitely.

**`planPromotion(ledger, { rules, dir, city })`** – pure and deterministic. Same ledger always produces the same plan.

Candidates from the ledger's history (via `fragility(ledger)`):
- Lost by any compaction → reason `"lost by N compactions (first <ISO>)"`
- Weakened by ≥ 2 compactions → reason `"paraphrased by N compactions"`
- State `"broken"` or appeared in `ledger.violations` → reason `"broken: <note>"`
- In `ledger.restatements` → reason `"said again by the user N times"`
- Explicitly passed in `rules` → reason `"promoted by hand"`

Skipped (with reason):
- No text, or non-`R\d+` id.
- `isConfirmed(r)` is false: model-filed unconfirmed rules, or audit facts (`kind: "compaction"`) the user has not confirmed with `blackout confirm`.
- `safeFolder(folder)` fails.
- `city` is known and the folder is not in it.

Returns `{ candidates, files, skipped }`. Each entry in `files`: `{ path, folder, ids, content }`.

**`steeringName(folder)`** – `lib/core` → `blackout-lib-core.md`. Root → `blackout-root.md`. Slugification: lowercase, replace `[^a-z0-9]+` with `-`, trim hyphens.

**`steeringFile(folder, rules)`** – generates the file content:
```
---
inclusion: fileMatch
fileMatchPattern: "lib/core/**"
---
<!-- blackout:managed -->
# Rules for lib/core

The developer gave these rules in chat. Each one has been lost or weakened…
Edit or delete rules freely; Blackout rewrites this file only while the marker above is still in it.

- No new runtime dependencies.
  <!-- R1: lost by 1 compaction (first 2026-12-04T10:12:00Z) -->
```
Root rules use `inclusion: always` with no `fileMatchPattern`. Each rule is on one line produced by `safeLine(text)`.

**`safeFolder(folder)`** – path safe for a file name, YAML pattern, and heading: `[A-Za-z0-9._/-]{1,200}`, no `..`, not absolute, no trailing or double slash. The root (`""`, `"."`, `"/"`) always passes.

**`safeLine(text)`** – one safe line: collapses all whitespace and control characters to spaces, strips leading YAML document markers (`---`, `...`) and front-matter keys (`inclusion:`, `fileMatchPattern:` etc.) in a loop, breaks HTML comment markers (`<!--` → `<! --`, `-->` → `-- >`).

**`applyPromotion(plan, repo, { write })`** – iterates `plan.files`. For each: if the file exists and does not contain `MARKER` (`<!-- blackout:managed -->`), skip it and add to `refused`. If the existing content equals the new content, add to `unchanged`. Otherwise if `write` is true, write it; always add its ids to `promoted`. Returns `{ written, unchanged, refused, promoted }`.

**`MARKER = "<!-- blackout:managed -->"`** – the sentinel. Its presence means "this file is mine; rewrite freely". Its absence means "a human took over; never touch it."

**`BLACKOUT_PROMOTE=1`** – opt-in environment variable. When set, the `post-compaction` hook calls `applyPromotion` with `write: true` automatically after each compaction. Off by default: writing steering mid-session is the developer's decision.

The MCP `promote` tool **always** calls `applyPromotion({ write: false })`. Writing is `blackout promote --write` from the terminal, or `BLACKOUT_PROMOTE=1`.

---

## `src/ledger.mjs` – the ledger and all operations on it

**`paths(opts)`** – resolves the four file paths:
- `repo`: `opts.repo` → `$BLACKOUT_REPO` → `process.cwd()`
- `ledger`: `opts.ledger` → `$BLACKOUT_LEDGER` → `<repo>/.blackout/ledger.json`
- `city`: `opts.city` → `$BLACKOUT_CITY` → `<repo>/.blackout/city.json`
- `notes`: `opts.notes` → `$BLACKOUT_NOTES` → `<repo>/.blackout/notes.json`

The `--ledger`, `--city`, and `--notes` CLI flags are resolved from `process.cwd()`, not from `--repo`, because they are often pointed at the viewer's data files which are unrelated to the repo.

**`readLedger(file)`** – reads and parses `ledger.json`. Missing fields (`rules`, `context`, `compactions`, `violations`) are defaulted to `[]`. Never throws on a missing file.

**`updateLedger(file, fn)`** – the standard write pattern: `withLock → readLedger → fn(ledger) → set updatedAt → writeJsonAtomic`. `fn` returns whatever value the caller needs; the ledger is saved regardless. All writes go through this.

**`loadCity(p, { write })`** – reads `city.json`. If the file does not exist and `write` is true, runs `analyze(p.repo)` and saves the result. Caches by mtime+size to avoid redundant parses within one process invocation.

**`buildingFor(city, path)`** – returns the folder path of the building that owns `path`. Exact match first, then the longest prefix. Falls back to `"."` if the city has a root building, otherwise `null`.

**`rootBuilding(city)`** – the city's front door. `"."` if mapped, else the building with `slot: "building 1"`, else the shallowest folder.

**`inferFolder(city, text, files)`** – infers which building a rule governs from the text and optional file list. Scoring:
- File path in `files` → 1 vote per file for its building (wins immediately).
- Token in text: exact folder path → 10 pts; exact file path → 10; file name with extension → 6; folder name → 4; file stem → 3.
- Split votes when a name matches multiple buildings. Source folders beat tests/docs/examples unless the text talks about tests/docs.
- Best score ≥ 2.5 → that building. Otherwise the repo root (`rootBuilding`).

**`resolveFolder(city, folder)`** – normalises a loose folder argument to a building path: exact match, then trailing-name match, then `buildingFor` for a file path inside a building.

**`cityNames(city)`** – set of lowercase code names from folders and files, excluding `NOT_SOURCE` roles (`tests`, `docs`, `examples`, `sandbox`, `scripts`, `data`, `repo`) and very short or generic names (`index`, `main`, `readme`, `package`, `test`, `types`, etc.). Used as the `names` context for `classify`.

**`remember(p, { text, folder, files, source })`** – files a rule. Deduplicates by `similarity(text, existing.text) ≥ 0.9` (returns existing id on a match). Assigns the next `R<n>` id. Infers the folder from the text and files unless given explicitly. Source defaults to `"mcp"` (unconfirmed) when called from MCP; `"cli"` or `"hook:prompt-submit"` from those paths.

**`touch(p, { files, replace })`** – updates `ledger.context`. Adds to the front (most recent first), deduplicates, caps at 24. `replace: true` sets exactly the given files.

**`check(p, { summary })`** – runs `classify` for every live rule against the summary, records the compaction in `ledger.compactions`, updates rule states, returns `{ kept, weak, lost, restoreText, results }`.

**`restore(p, { ids })`** – marks rules `restored`, returns `{ restored, unknown, text }`. `text` is the grouped output from `groupedLines` with the restore header.

**`violation(p, { rule, note })`** – marks a rule `broken`, logs the violation. `rule` can be an id (`"R1"`) or a few words matched by `similarity`.

**`confirm(p, ids)`** – sets `confirmed: true` on the given rule ids. Only works on model-filed rules; already-confirmed rules are silently skipped.

**`confirmSeen(p, prompt)`** – checks if any rule the agent filed (source `"mcp"`) has similarity ≥ 0.8 to any sentence in the prompt. Confirms those rules and returns their ids. Called by the `prompt-submit` hook.

---

## `src/audit.mjs` – folder audits

**`LIMITS`** – the hard limits for `record_audit`. Checked before storage; `record_audit` returns an error message naming exactly what exceeded:
```js
{ contains: 600, rule: 240, rulesMin: 1, rulesMax: 5, detail: 160, detailsMin: 3, detailsMax: 6, model: 80 }
```

**`safeFolder(folder)`** – the audit's own path safety check: not absolute, no `..`, no empty segments, no hidden-folder start (`.`). Used in addition to `util.mjs`'s `normPath`.

**`folderBase(repo, folder)`** – resolves a folder to `{ realRepo, realBase }` using `realpathSync.native` on both ends. Returns `{ error: "unsafe" | "missing" | "outside" | "link" }` when the folder is a symlink, junction, outside the repo, or not a directory. This is the security check: a crafted `city.json` from an untrusted clone cannot point an audit subagent at `~/.ssh`.

**`folderFiles(repo, folder, { city, exclude, ignore })`** – lists the folder's own files (skipping nested buildings' subtrees, symlinks, hidden directories, `SKIP_DIRS` like `node_modules`, `dist`, etc., binaries, files > 2 MB, minified/map files). CRLF is normalised to LF before hashing so checkout style does not affect the hash. Returns `[{ path, lines, bytes, sha }]` sorted by path, or `null` if the folder is not on disk.

**`fingerprint(files)`** – sha256 of `"path\0contentHash\n"` for each file in path order, truncated to 16 hex chars. This is the audit hash stored in `notes.json` and compared to detect staleness.

**`hashFolder(repo, folder, opts)`** – convenience: `fingerprint(folderFiles(...))`. Returns `null` if the folder is not on disk.

**`readingOrder(folder, files)`** – sorts files in the order a reader should take them: entry files (`README`, `package.json`, `index.*`, `main.*`, etc.) first, then code by size, then other text, lockfiles last. Used to build the prompt's file list.

**`auditPlan(repo, city, notes, opts)`** – produces a batch of folders to audit. Options: `limit` (default 6, max 20), `only` (`"stale"`, `"never"`, or all), `folders` (re-audit specific ones regardless of freshness), `filesPerFolder` (default 20), `refresh` (include fresh audits without details). Stale folders come first, then by weight. Each batch item includes `folder`, `status`, `hash`, `fileCount`, `lines`, `listed`, `files`, `subdirs`, `summary`, `previous` (prior audit if any), and `prompt` (the complete subagent instructions — use it verbatim).

The `prompt` template includes: role and safety instructions, the folder path and repo root, file count and lines, the most useful files in reading order with their line counts, subdirectory totals, the analyzer's summary (labelled as a guess), and the previous audit if any (labelled as potentially outdated). The subagent must reply with exactly `{"contains": "…", "details": ["…"], "compactionRules": ["…"], "warnings": []}`.

**`recordAudit(repo, ledgerPath, notesPath, { folder, contains, details, compactionRules, hash, model }, { city })`** – stores the audit. Validation order:
1. `folder` is a building in `city.json` and passes `folderBase`.
2. `contains`: 20–600 chars after `collapse`.
3. `details` (optional): 3–6 items, each ≤ 160 chars, each passing `textProblem`, bullet stripped.
4. `compactionRules`: 1–5, each ≤ 240 chars, each passing `textProblem`, bullet stripped.
5. No duplicates within each field (case-insensitive).
6. If `hash` given, must be 16 hex chars; otherwise the current hash is computed.

Writes to `notes.json` under lock: `audit = { contains, details, at, hash, by: "audit-subagent", model? }`. Writes compaction rules to the ledger as `kind: "compaction"`, `source: "audit"`, `confirmed: false`. A new rule whose text matches a previous one at similarity ≥ 0.9 keeps the previous id. Returns `{ folder, hash, rules, removed, stale }` where `stale: true` means the folder's files changed between the plan and the record.

**`markStale(repo, notesPath, city, files)`** – for a list of changed files (or all audited folders when `files` is null), sets `audit.stale = true` and `audit.staleSince` in `notes.json` for any folder whose hash no longer matches. Returns `{ stale, still, fresh, checked }`. Called by the `post-tool-use` and `file-saved` hooks.

**`formatStale({ stale })`** – formats the stale message: `"Blackout: lib/core changed since its audit (re-audit with audit_plan({ only: 'stale' }) when this change is done)."` One message per stale folder, printed once per session per folder (the hook tracks which ones it has already reported).

**`scopeRules(rules, city, context)`** – filters rules for the current scope: all `kind: "user"` rules plus compaction rules only for folders that have a file in `context`. This is how the pre-compaction hook and `check_compaction` avoid flooding a large-repo session with hundreds of audit facts from folders nobody is working in.

---

## `src/grow.mjs` – the city grows

**`checkFolder(repo, city, folder)`** – validates a folder argument for `map_folder`. Rejects: empty, unsafe path, inside a skipped directory (`node_modules`, `dist`, hidden, etc.), in `city.generator.ignore`, not on disk, symlink or junction. Returns the normalised repo-relative path.

**`mapFolder(p, { folder, plot, by })`** – makes a folder a building. Calls `regrow(repo, city, { add: [{ path, plot, by }] })` which:
1. Builds the new set of folders.
2. Scans the repo for files, computes which files change building (old owner vs new owner).
3. Re-describes only the changed buildings and those linked to them (not a full re-analyze of the whole repo).
4. Recomputes links and weights for the affected buildings.
5. Writes city.json atomically with `rev + 1`. If another writer moved `rev` meanwhile, retries up to `ATTEMPTS = 4` times.

Plots are assigned append-only: a new folder takes the given plot or the lowest free one. A building mapped again with a different plot moves there. Plots 1–8 are the hero slots on the main street; 9+ grow outward via `plotPosition` in `layout.js`.

Returns `{ folder, plot, building, kind, files, lines, from, moved, rev, note }`. `from` is the building the files moved out of.

**`unmapFolder(p, { folder })`** – removes a building. Its plot is freed; its files move to the deepest mapped folder above it. The folder is added to `city.unmapped` so re-analyze leaves it out until the user explicitly maps it again. Rules filed there stay in the ledger and show in the building that now holds the files. Returns `{ folder, plot, to, moved, rules, note }`.

**`foldFolder(p, { folder, force })`** – folds every building inside `folder` into it. Buildings with rules, an audit, or files in context stay their own unless `force: true`. Rules filed in a folded building move to the parent (`foldedFrom` records the original folder). `city.folded[folder] = [children]` persists the fold across re-analyze. Returns `{ folder, folded, kept, rules, note }`.

**`unfoldFolder(p, { folder })`** – undoes a fold. If given the parent, maps all folded children back (lowest free plots). If given one folded child, maps just that one. Rules move back. Returns `{ folder, parent, unfolded, rules, note }`.

**`foldCandidates(city, { ledger, notes, min })`** – finds parents with ≥ `min` (default 8) look-alike subfolders. Look-alike means sharing a file-name pattern: `*.node.ts` in ≥ 90% of subfolders, or the same set of file names across ≥ 80% (as locales have), or the folder's own name replaced by `*` in ≥ 90%. Excludes workspace packages. Excludes subfolders with rules, audits, or context. Returns `[{ parent, children, buildings, files, lines, pattern, share, sample, keep? }]` sorted by most buildings saved.

**`autoMap(p, files)`** – when `touch_files` or the `post-tool-use` hook sees a file in a folder with no building, it checks whether the topmost un-mapped folder on the file's path (below the mapped ancestor) is new since the map was made and holds at least one source file. If so, it maps it automatically. Never auto-maps hidden folders, dependency/build dirs, or folders in `city.unmapped`. Returns `{ mapped, text }`.

---

## `src/hook.mjs` – Kiro hook event handlers

**`handleHook(p, event, raw, env)`** – the single export. Always resolves (never throws to the caller); errors are caught and printed as plain text. Returns the string to print on stdout (which Kiro adds to the agent's context). Exits 0 regardless.

**Event name normalisation** – `normEvent(e)` strips all non-letter characters and lowercases, then looks up in `EVENTS`. Both `PostCompact` and `post-compaction` resolve to `"post-compaction"`. All Kiro file event names (`PostFileSave`, `PostFileCreate`, `PostFileDelete`, etc.) map to `"file-saved"`.

**`filesIn(obj, repo)`** – recursively walks a JSON object and collects file paths. A string under a key whose name contains `path`, `file`, `filename`, `filepath`, `uri`, `dir`, or `directory` (case-insensitive) is treated as a path candidate. Any string that resolves to an existing file on disk is also included. The path is made relative to the repo. Used to extract file paths from `tool_input` and `tool_response` payloads.

**`prompt-submit`**:
1. Extract `prompt` from the event JSON: `j.prompt ?? j.user_prompt ?? j.userPrompt ?? env.USER_PROMPT ?? j.text`.
2. Call `confirmSeen(p, prompt)` – confirm any agent-filed rules the user just said again (similarity ≥ 0.8). Report confirmed ids.
3. If `env.BLACKOUT_RESTATE !== "0"`: call `restated(prompt, ledger)` to detect unrecorded losses (the user repeating a rule that wasn't caught by check_compaction), record them, print a restate notice.
4. If `env.BLACKOUT_CAPTURE !== "0"`: call `ruleSentences(prompt)` and `remember` each one with `source: "hook:prompt-submit"`. Print what was filed.

**`post-tool-use`**:
1. Extract files from `tool_input` and `tool_response` via `filesIn`.
2. If no files: return `""` (silent).
3. `touch(p, { files })`.
4. `autoMap(p, files)` – map new folders, return their note.
5. For read-only tools (name matches `/read|list|search|grep|glob|view|fetch/i`): return only the auto-map note.
6. For write-capable tools: also call `staleNote(p, files)` and return both.

**`file-saved`**: extract any path-like fields from the event JSON, call `staleNote(p, files)`. When no path is in the event, check all audited folders.

**`pre-compaction`**:
1. Load the ledger; filter to live rules in scope (`inScope(p, l)`, state ≠ `"lost"`).
2. If no rules: return `""`.
3. Call `forecast(l)` to get the at-risk set.
4. Sort: rules in `atRisk` first (within each group, by id).
5. Format with `groupedLines(ordered, head)`. The head notes that at-risk rules come first in each group.
6. Return the formatted string. Never exits 2 (which would cancel the compaction).

**`post-compaction`**:
1. Read the summary from `j.summary_path` (full text, preferred) or `j.summary` (truncated at ~3000 chars).
2. If no summary: return `""`.
3. Load the ledger; if no rules: return `""`.
4. `check(p, { summary })`.
5. If nothing weak or lost: return `"Blackout: compaction kept all N rules."`.
6. `restore(p, { ids: [...weak, ...lost] })`.
7. If `env.BLACKOUT_PROMOTE === "1"`: call `applyPromotion(planPromotion(ledger, { city }), repo, { write: true })`, append a promotion notice to the restore text.
8. Return the restore text.

**`agent-stop`**:
1. Load ledger; get `rulesFor(l, city, l.context)` – the rules governing the files in context.
2. Fall back to all rules if context is empty or no rules match.
3. Filter out `state === "broken"` (already reported).
4. Format with `groupedLines(list, head)` where head says to call `report_violation` and fix anything broken.

**`session-start`**:
1. Load ledger; `inScope(p, l)`, filter to state ≠ `"lost"`.
2. Format with `groupedLines(live, head)`.

---

## `src/notes.mjs` – folder notes and `folder_info`

**`NOTE_LIMITS`** – field length limits: `summary: 500`, `sign: 40`, `tagline: 48`, `role: 24`, `signs: [8, 32]` (8 items × 32 chars), `design: 24`, `theme: 60`, `details: [6, 160]` (6 items × 160 chars).

**`cleanField(field, value)`** – validates and cleans one field:
- `details`: split on newlines if not an array, run `textProblem` on each item, strip bullet markers, deduplicate case-insensitively, enforce count (3–6) and length (≤ 160) limits.
- `signs`: split on commas if not an array, `oneLine` each, enforce count (≤ 8) and length (≤ 32).
- `role`, `design`: must match `/^[a-z][a-z0-9-]{0,23}$/i`, lowercased before storage.
- All others: `oneLine`, enforce length. `""` or `null` → `null` (clears the field).

**`describe(p, city, { folder, by, ...fields })`** – writes a note. Resolves `folder` to a building path. Calls `cleanField` for each provided field. Writes under lock: merges into the existing note, sets `updatedAt` and `by`. Returns `{ folder, ...describeBuilding, note, changed }`.

**`folderInfo(p, city, folder, { ledger, notes })`** – the full graphify-style read of one folder:
- `what` / `whatSource`: the best available description of what the folder is. Priority: audit `contains` → note `summary` → analyzer `summary`. Source labelled accordingly.
- `details` / `detailsSource`: the audit's details if present, else the note's (labelled `"from the model"` or `"from the developer"`).
- `exports`: top exported symbols from `city.json`.
- `links`: directed (`{ out, in }`) if `city.folders[0].imports` exists, otherwise undirected `{ both }`.
- `inside`: the deepest mapped folder that contains this one (parent building).
- `contains`: all mapped subfolders.
- `outside`: `{ sign, tagline, role, signs, design, theme, by, updatedAt }` from the note (or defaults: sign defaults to the folder path).
- `rules`: all rules filed for this folder, with `{ id, text, state, kind, source, confirmed, label? }`.

---

## `mcp/server.mjs` – the MCP server

Stdio transport using `@modelcontextprotocol/sdk`. Version `0.1.0`.

**Repo resolution** – `where()` tries `$BLACKOUT_REPO` first, then the client's MCP workspace roots (via `server.server.listRoots()`), then `process.cwd()`. Cached after the first resolution.

**`safe(fn)`** – wraps every tool handler: calls `fn(args, paths)`, wraps the return in `{ content: [{ type: "text", text: JSON.stringify(...) }] }`, catches errors and returns `{ isError: true, content: [...] }`.

**Server instructions** (the string passed to the SDK's `instructions` field on `McpServer`): a compact paragraph covering the entire workflow — when to call `remember`, the trust labels, the compaction cycle, `describe_folder`, audits, the growing city, and folding. This text is what a model that has not read the steering file sees.

**19 registered tools:**

| Tool | `readOnlyHint` | `idempotentHint` | Notes |
|---|---|---|---|
| `remember` | false | true | Deduplicates by similarity; returns existing id on duplicate |
| `touch_files` | false | true | Auto-maps new folders; returns `mapped` and `note` when it does |
| `check_compaction` | false | — | Records compaction; updates rule states |
| `restore` | false | true | Marks restored; returns grouped text |
| `report_violation` | false | — | Marks broken; logs violation |
| `ledger` | true | — | Returns the full ledger JSON |
| `forecast` | true | — | Scopes to in-context audit facts before scoring |
| `promote` | true | true | Dry run only; always `write: false` regardless of arg |
| `city` | true | — | Without folder: rev + buildings. With folder: files + links + rules |
| `folder_info` | true | — | The full graphify read |
| `describe_folder` | false | true | Writes note fields; ignores fields not provided |
| `audit_plan` | true | — | Returns batch with ready prompts; `refresh` adds detail-less audits |
| `record_audit` | false | true | Validates strictly; returns error message on first failure |
| `history` | true | — | Git versions; never commits |
| `receipt` | true | — | Markdown receipt for a PR |
| `conflicts` | true | — | Heuristic pair detection |
| `provenance` | true | — | Per-rule history from the ledger |
| `map_folder` | false | true | Moves files between buildings; triggers `regrow` |
| `fold_candidates` | true | — | Returns list of candidates, biggest saving first |
| `fold_folder` | false | true | Folds; keeps buildings with rules/audit/context unless `force` |
| `unfold_folder` | false | true | Undoes a fold; moves rules back |
| `unmap_folder` | false | false | Not idempotent: calling twice on the same folder is an error |

Auto-approved tools (safe read tools, never destructive): `remember`, `touch_files`, `check_compaction`, `restore`, `ledger`, `city`, `forecast`, `folder_info`, `audit_plan`, `record_audit`, `receipt`, `conflicts`, `provenance`, `fold_candidates`.

---

## Test suite (`blackout/test/`)

Runner: Node.js built-in `node:test`. No external test framework. Run with `node --test "test/*.test.mjs"`. All 124 tests pass. `AXIOS_SRC=/path/to/axios npm test` adds the axios cross-check.

**`test/helpers.mjs`** – shared test utilities: a seeded LCG random generator (`lcg(seed)`), random ledger factories, temp directory helpers.

**Key test files and what they verify:**

| File | What it covers |
|---|---|
| `text.test.mjs` | `stem`, `tokens`, `parts`, `sentences`, `classify` state/overlap/weakKeep, `similarity`, `ruleSentences` |
| `forecast-promote.test.mjs` | 6 property tests over 200–300 seeded ledgers: risk is a probability, bands follow it, forecast is deterministic, promoted rules are safe, a longer list never lowers risk, R3+R5 rank first on the demo session, writing twice is a no-op, hand-edited files are never overwritten |
| `pbt.test.mjs` | 10 property tests: check+restore roundtrip, restore is idempotent, check is monotone (more summary never demotes), remember deduplicates, touch caps at 24, violation marks broken |
| `hook.test.mjs` | All 6 hook events with real ledger files; prompt-submit captures rules; post-tool-use marks context and stale; pre-compaction orders at-risk rules first; post-compaction restores; agent-stop prints checklist |
| `mcp.test.mjs` | All 19 MCP tools over a real stdio connection |
| `audit.test.mjs` | `hashFolder` stability, `recordAudit` validation (all LIMITS), stale detection, `scopeRules`, `safeFolder`, `folderBase` symlink rejection |
| `ledger.test.mjs` | `remember` dedup and folder inference, `touch` cap, `check`, `restore`, `violation`, `confirm`, `buildingFor`, `inferFolder` scoring |
| `grow.test.mjs` | `mapFolder`, `unmapFolder`, `foldFolder`, `unfoldFolder`, `autoMap`. Plot assignment is append-only. After map+unmap+remap, results match a full re-analyze of the new folder list. |
| `axios.test.mjs` | Runs `analyze` on an actual axios clone and cross-checks every file count, line count, link count against `web/src/district-data.js` (source of truth for the viewer's hardcoded numbers). Requires `AXIOS_SRC`. |
| `history.test.mjs` | `snapshot`, `readHistory`, `exportHistory` with real git operations in a temp repo |
| `trust.test.mjs` | `isConfirmed`, `trustLabel`, `groupedLines` for all source/kind combinations |
| `notes.test.mjs` | `cleanField` limits and rejection, `describe` merge, `folderInfo` source priority |
| `receipt.test.mjs` | Markdown receipt format and rule grouping |
| `restate.test.mjs` | Restatement detection at the 0.8 threshold |
| `conflicts.test.mjs` | Opposite/only-also/two-lists detection |
| `provenance.test.mjs` | Per-rule history aggregation |

---

## Invariants that must hold

- **Exit 0 always from hooks.** A non-zero exit from `prompt-submit` or `post-tool-use` blocks the agent. Exit 2 from `pre-compaction` cancels the compaction. Blackout must never do either.
- **No running repo code.** `analyze`, `audit`, and `grow` only read files. They never execute anything from the scanned repo, not even `git` (the repo name comes from `.git/config`'s origin URL; the commit from `.git/HEAD` and refs).
- **No symlinks or junctions.** `folderBase` checks with `realpathSync.native`. Symlinks in `folderFiles` are skipped by `lstatSync` + `isSymbolicLink()`.
- **Atomic writes under lock.** Every state file is written with `writeJsonAtomic` inside `withLock`. Never call `writeFileSync` on a state file directly.
- **`city.json` rev bumps on every write.** The viewer polls the first few hundred bytes; `rev` and `updatedAt` are the second and third keys. `stampCity` / `saveCity` enforce this.
- **Model text is always validated.** `textProblem` runs before anything a model wrote reaches a state file. `record_audit` and `describe` both call it.
- **Trust labels are correct and permanent.** `isConfirmed` and `trustLabel` determine the label; they look at `kind`, `source`, and `confirmed`. Audit rules keep `[set by the audit]` even after the user confirms them. Never suppress a trust label to make output look cleaner.
- **`promote` via MCP is a dry run.** `write: false` is hardcoded in the MCP handler regardless of what the caller passes.
- **`MARKER` guards steering files.** `applyPromotion` checks for `MARKER` before overwriting. A file without it is owned by a human and is never touched.
