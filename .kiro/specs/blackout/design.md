# Design: Blackout

## Overview

Blackout is a Node package (`blackout-ledger`, ESM, Node 20+) with one data model and four ways in:
the CLI, the MCP server, the Kiro hooks, and the viewer. All of them read and write the same three JSON
files in `<repo>/.blackout/`.

```
            Kiro / MCP client 
   ┌────────────┬───────────────┬──────────────┐
   │ MCP (stdio)│ hooks (stdin) │ user (CLI)    │
   └─────┬──────┴───────┬───────┴──────┬────────┘
         │              │              │
   mcp/server.mjs   src/hook.mjs   bin/blackout.mjs
         └──────────────┼──────────────┘
                   src/*.mjs  (ledger, audit, analyze, grow, text, …)
                        │
        .blackout/city.json · notes.json · ledger.json
                        │
                web/ viewer (polls the files)
```

## Data

- **city.json** (written by `src/analyze.mjs`, grown by `src/grow.mjs`): `repo`, `rev`, `folders[]`
  (`path`, `files`, `lines`, `role`, `summary`, `exports`, `imports`, `weight`, `plot`, `slot`,
  `fileCount`, `folded`) and `links[]` (`[from, to, count]`). Plots are stable across runs: a folder
  keeps its plot, new folders take the lowest free one.
- **notes.json** (`src/notes.mjs`): per folder, what the model or the audit wrote: `summary`, signs,
  and `audit = { contains, details[], at, hash, by }`.
- **ledger.json** (`src/ledger.mjs`): `rules[]` with `id`, `folder`, `text`, `kind` (`user` or
  `compaction`), `source`, `confirmed`, `state` (`lit`, `weak`, `lost`, `restored`, `broken`),
  `history[]`; plus `context` (files in context), `compactions[]` and `violations[]`.

## Modules

| Module | Responsibility |
|---|---|
| `src/analyze.mjs` | Walks the repo (read only), splits big folders into mid-sized ones, counts lines, reads imports, writes city.json. |
| `src/grow.mjs` | `map` / `unmap` / `fold` / `unfold` / `candidates`; keeps plots stable; a fold's parent takes its lowest child plot. |
| `src/audit.mjs` | `auditPlan` (never audited or stale, by content hash), the subagent prompt, `recordAudit` with its limits and sanitising; never follows links. |
| `src/ledger.mjs` | Filing rules, confirming, states and history. |
| `src/text.mjs` | The compaction check: content-word overlap in the best-matching summary sentence (light stemming) plus key terms (identifiers, numbers, file and folder names, negations, restrictions). Kept, weak or lost, with what was missing. |
| `src/forecast.mjs` | Which rules a compaction now would most likely drop (a heuristic). |
| `src/restate.mjs`, `src/trust.mjs` | The restore text and its labels: user, set by the audit, filed by the agent. |
| `src/conflicts.mjs`, `src/provenance.mjs`, `src/receipt.mjs` | Opposing rules, each rule's history, the session as markdown. |
| `src/promote.mjs` | Plans (and, from the CLI only, writes) `.kiro/steering/blackout-<folder>.md`. |
| `src/hook.mjs` | One entry per Kiro trigger; reads the event JSON on stdin, prints only what the agent should hear, always exits 0. |
| `src/history.mjs` | The map's versions from git (`blackout snapshot` commits `.blackout/` only). |
| `src/writeup.mjs` | Drafts "How we used Kiro" from `.kiro/`, the power and the ledger. |
| `mcp/server.mjs` | The MCP server (`@modelcontextprotocol/sdk`, zod schemas) exposing the tools below. |

## MCP tools

`remember`, `touch_files`, `check_compaction`, `restore`, `report_violation`, `ledger`, `forecast`,
`promote` (dry run), `city`, `folder_info`, `describe_folder`, `audit_plan`, `record_audit`,
`history`, `receipt`, `conflicts`, `provenance`, `map_folder`, `unmap_folder`, `fold_candidates`,
`fold_folder`, `unfold_folder`.

## Hooks (Kiro)

| Trigger | Command | Effect |
|---|---|---|
| `UserPromptSubmit` | `blackout hook prompt-submit` | File rule-like sentences as the user's rules; confirm agent-filed ones the user repeats. |
| `PostToolUse` | `blackout hook post-tool-use` | Mark files in context; flag stale audits after writes. |
| `PostFileSave` | `blackout hook file-saved` | Flag the saved file's folder's audit as stale. |
| `PreCompact` | `blackout hook pre-compaction` | Print the rules in scope, labelled, for the summary to keep. |
| `PostCompact` | `blackout hook post-compaction` | Check the summary, restore weak and lost rules, print their exact text. |
| `Stop` | `blackout hook agent-stop` | Print the rules governing the files in context as a checklist. |

## Trust boundary

Text written by the agent or found in files is never presented as the user's words. Agent-filed rules
stay unconfirmed until the user confirms them from the CLI or repeats them; audit rules are always
labelled. Promotion into steering is the user's command only. Audit input is sanitised and length
limited; file contents are data.

## Packaging

- npm package `blackout-ledger`: bins `blackout` and `blackout-ledger` (both the CLI); `blackout mcp`
  starts the server, so `npx -y blackout-ledger mcp` is the published entry.
- Kiro power (`kiro-power/`): `plugin.json`, `mcp.json` (npx), `dev.kiro/INSTRUCTIONS.md` and
  `dev.kiro/steering/`, plus the legacy `POWER.md` and `steering/`; `hooks/blackout.json` is a template
  for `.kiro/hooks/`.
- Data shapes reference (`docs/schemas.md`).
- This repository's own `.kiro/` runs the local package (`node blackout/bin/blackout.mjs …`).

## Viewer

`web/` (Vite, three.js): reads `data/city.json`, `notes.json` and `ledger.json` (or `data/<name>/`
with `?data=<name>`), polls them, and draws the city with toon shading and ink outlines. Feature modules
in `web/src/features/` add life to the streets, first-person walking, flying, search, the Story's film
and the graph overlays.

## Testing

`node --test` over `blackout/test/*.test.mjs`: unit tests per module, an MCP round trip, hook events,
seeded property tests for the compaction check, and an optional run on the real axios source
(`AXIOS_SRC`).
