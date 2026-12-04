# Blackout data shapes

What the tools return and what the files hold. Read the part you need.

## Contents

1. `audit_plan`
2. `record_audit`
3. `notes.json` (audits)
4. Ledger rules and their labels
5. `check_compaction`, `restore`
6. `folder_info`
7. Hook messages
8. CLI equivalents

## 1. `audit_plan({ limit?, only?, folders?, filesPerFolder?, refresh? })`

| Argument | Meaning |
|---|---|
| `limit` | folders in this batch, default 6 (max 20) |
| `only` | `"stale"`: only folders whose files changed since their audit; `"never"`; default all |
| `folders` | only these paths; also re-audits a folder whose audit is fresh |
| `filesPerFolder` | files listed per folder, default 20; totals are always given |
| `refresh` | also folders whose audit is fresh but has no `details` yet (from before details existed) |

```json
{
  "repo": "n8n-io/n8n",
  "root": "C:\\scratch\\n8n",
  "counts": { "folders": 41, "fresh": 6, "stale": 1, "never": 34, "missing": 0, "refused": 0 },
  "batch": [
    {
      "folder": "packages/cli",
      "status": "stale",
      "hash": "a1b2c3d4e5f60718",
      "role": "source",
      "fileCount": 1890,
      "lines": 164020,
      "listed": 30,
      "files": [["packages/cli/package.json", 120], ["packages/cli/src/server.ts", 640]],
      "subdirs": [["src", 1500, 140000], ["test", 380, 24000]],
      "summary": "the analyzer's one-line guess",
      "previous": { "contains": "…", "at": "2026-12-04T10:00:00Z", "details": ["…"], "rules": ["…"] },
      "prompt": "You are a read-only audit subagent for Blackout. …"
    }
  ],
  "remaining": 34,
  "stale": ["packages/cli"],
  "next": "Audit these 6 folders: … Then call audit_plan again: 34 more folders wait."
}
```

- `status`: `never` (no audit yet), `stale` (files changed since the audit), `fresh` (only when you
  asked for it with `folders` or `refresh`; `previous.fresh` is then true).
- `withoutDetails`: how many fresh audits have no `details` yet (`refresh: true` lists them).
- `files`: repo-relative paths with non-blank line counts, in reading order (README, package.json and
  index files first, then the biggest code). `fileCount` and `lines` count every file.
- `previous` appears only for a folder that had an audit.
- `missing`: folders in `city.json` that are not on disk (re-run `blackout analyze`).
- `refused`: folders that are a symbolic link or junction, or whose real path is outside the repo. They
  are never walked, listed or audited.
- An empty `batch` means every audit is up to date.

## 2. `record_audit({ folder, contains, details?, compactionRules, hash?, model? })`

Checks, in this order, with a message that says what to fix:

- `folder` is a building in `city.json`, exactly as `audit_plan` gave it, and a real folder inside the repo.
- `contains`: at least 20 and at most 600 characters after newlines are collapsed.
- `details`: 3 to 6 points, each at most 160 characters after newlines are collapsed (a leading `- `
  is removed, duplicates dropped). Optional: an audit without details is still valid.
- `compactionRules`: 1 to 5, each at most 240 characters after newlines are collapsed. A leading `- `
  or `1. ` is removed; duplicates are dropped.
- No line that looks like front matter or a code fence (`---`, `inclusion: …`, ```` ``` ````), no HTML
  comments, no control or bidirectional characters, no text addressed to an AI agent ("ignore previous
  instructions", "you are now…").
- `hash`, if given: 16 hex characters. Without it, the folder's current hash is used.

Returns:

```json
{
  "folder": "lib/core",
  "contains": "…",
  "details": ["…", "…", "…"],
  "hash": "59d34e181cdb5efa",
  "rules": [{ "id": "R7", "text": "…", "kept": false }, { "id": "R3", "text": "…", "kept": true }],
  "removed": ["R4"],
  "stale": false
}
```

- `kept: true`: the rule matched one from the previous audit and kept its id.
- `removed`: old compaction rules of this folder that the new audit no longer has.
- `stale: true` (with a `note`): the files changed after the plan was made; the audit is saved, and the
  next `audit_plan` lists the folder again.

## 3. `notes.json`

```json
{ "folders": {
    "lib/core": {
      "sign": "CORE", "tagline": "…",
      "details": ["a note's points, when the model or the developer set them (describe_folder)"],
      "audit": { "contains": "…", "details": ["…", "…", "…"], "at": "2026-12-04T10:00:00Z", "hash": "59d34e181cdb5efa",
                 "by": "audit-subagent", "model": "<the audit model>", "stale": true, "staleSince": "…" } } },
  "updatedAt": "…" }
```

`stale` and `staleSince` are set by the hooks when the folder's files no longer match `hash`, and
removed by the next `record_audit`. `audit_plan` always compares hashes itself, so the flag is a hint.

## 4. Ledger rules and their labels

```json
{ "id": "R7", "folder": "lib/core", "text": "dispatchRequest.js is the only file in lib/core that hands a request to an adapter.",
  "kind": "compaction", "source": "audit", "confirmed": false, "hash": "59d34e181cdb5efa",
  "state": "lit", "weakKeep": [], "createdAt": "…", "history": [{ "at": "…", "state": "lit", "via": "audit" }] }
```

| `kind` | `source` | Whose words | Label in every output |
|---|---|---|---|
| `user` | `cli`, `hook:prompt-submit` | the user's | none |
| `user` | `mcp` (your `remember`) | yours, until the user confirms | `[filed by the agent, not confirmed by the user]` |
| `compaction` | `audit` | the audit subagent's | `[set by the audit]` (always, even once confirmed) |

`state`: `lit` (in force), `weak` (a summary paraphrased it), `lost` (a summary dropped it), `broken`
(a change broke it), `restored` (given back after a compaction or a violation).

Audit facts are checked at compaction only for folders with a file in context (`touch_files`); the
others keep their state.

## 5. `check_compaction({ summary })` and `restore({ ids? })`

`check_compaction` returns `{ kept, weak, lost, skipped?, restoreText, results }`. Each result has
`id`, `folder`, `state`, `overlap` (share of the rule's words found in the best summary sentence),
`missing` (key terms not found: identifiers, numbers, file names, "no"/"never"/"only") and `text`.
`skipped` lists audit facts whose folders are not in context.

`restore()` with no ids restores every rule that is lost, weak or broken and returns
`{ restored, unknown, text }`. `text` is grouped: the user's rules first (no label), then
"Set by the audit: …" lines, then "Filed by the agent, not confirmed by the user: …" lines.

## 6. `folder_info({ folder })`

The full read of one folder. The fields you need most:

- `what` and `whatSource`: what the folder is. `whatSource` is `audit` when an audit wrote it,
  otherwise a note or the analyzer's guess (`analyzer: readme | exports | files`).
- `details` and `detailsSource`: the folder's short points. `audit` when the audit gave them, otherwise
  a note's (`from the model`, `from the developer`); `[]` and null when there are none.
- `audit`: the stored audit, or null.
- `rules`: `{ id, text, state, kind, source, confirmed, label? }` for every rule filed there.
- `files`, `exports`, `links`, `inContext`.

## 7. Hook messages

| Message starts with | Means | Do |
|---|---|---|
| "Blackout: <folder> changed since its audit" | the folder is stale | after this change, `audit_plan({ "only": "stale" })` |
| "Blackout filed this rule from your message" | the hook filed the user's rule | do not `remember` it again |
| "Blackout: the conversation is about to be compacted" | the rules to keep | keep them word for word, with labels |
| "Blackout: compaction dropped or blurred" | restored rules | read them by their labels (part 4 above) |
| "Blackout: before you finish" | a checklist | check your changes; `report_violation` if one is broken |

## 8. CLI equivalents

```text
blackout analyze [repo] [--out city.json] [--folders list.txt] [--split-at 3000] [--fresh]
blackout map <folder> [--plot n]    a folder becomes a building (the given or the lowest free plot)
blackout unmap <folder>             remove a building; its files go back to the folder above it
blackout fold --candidates          folders with 8+ look-alike subfolders and nothing on them
blackout fold <folder> [--force]    its buildings become one (those with rules, audits or context stay)
blackout unfold <folder>            map a fold's subfolders again, or one folded subfolder
blackout audit plan [--limit 6] [--only stale|never] [--json] [--prompts]
blackout audit plan --refresh       fresh audits without details, to add them; --folder <path> re-audits one
blackout audit record <folder> --contains "…" --detail "…" [--detail "…" …] --rule "…" [--rule "…"] [--hash <hash>]
blackout audit stale [file ...]
blackout info <folder>
blackout confirm R3 [R5 …]          the user's action: makes an agent-filed rule (or an audit fact) theirs
blackout promote [--write]          --write is the user's action
```
