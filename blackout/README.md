# Blackout

Your coding agent forgets your rules when its conversation is compacted. Blackout keeps them: it files
every rule under the folder it governs, checks each compaction summary against that ledger, and gives
back the exact words of anything the summary lost or blurred.

It also keeps an audit of what every folder of your codebase contains, so after a compaction the agent
can ask instead of re-reading. It runs as an MCP server, a CLI, Kiro hooks and a Kiro power, and works with any MCP client. Watch a session as a city at **[blackout.aaryanparveen.com](https://blackout.aaryanparveen.com)**.

## Install

Node 20 or later. Nothing to install globally: every client below starts it with `npx`.

```sh
npx -y blackout-ledger help        # the CLI
npx -y blackout-ledger mcp         # the MCP server, on stdio
```

Or `npm install -g blackout-ledger` for a `blackout` command that starts faster.

## Quick start

### Kiro

**As a power** (recommended): in Kiro, open Powers, choose *Add Custom Power*, *Import power from a
folder*, and pick `node_modules/blackout-ledger/kiro-power` (or that folder from this repository). It
brings the MCP server, the steering and the instructions. Powers do not install hooks, so also copy
[`kiro-power/hooks/blackout.json`](kiro-power/hooks/blackout.json) into your repo's `.kiro/hooks/`.

**By hand**: add the server to `.kiro/settings/mcp.json`

```json
{
  "mcpServers": {
    "blackout": { "command": "npx", "args": ["-y", "blackout-ledger", "mcp"] }
  }
}
```

then copy `kiro-power/hooks/blackout.json` into `.kiro/hooks/` and `kiro-power/steering/blackout.md`
into `.kiro/steering/`.

### Any other MCP client

Add a stdio server that runs `npx -y blackout-ledger mcp`. The tools describe themselves, and the server's
instructions tell the agent the workflow; the data shapes are in [docs/schemas.md](docs/schemas.md).

### Then

Ask the agent to set up Blackout. It calls `city()`, which maps the repo into `.blackout/city.json`,
then audits the folders in batches with `audit_plan` and `record_audit`. From then on it files your
rules with `remember`, and after every compaction it calls `check_compaction` and `restore` (the hooks
do it for you in Kiro).

## Which project it works on

The CLI and the server find the project in this order: `--repo <dir>` (also `blackout mcp --repo <dir>`), then
`$BLACKOUT_REPO`, then (the MCP server only) the client's first workspace root through MCP roots, then the
nearest folder up from the current one that has a `.blackout/` or a `.git`, then the current folder. The search
never goes above a repository's root, and skips a `.blackout/` owned by another user, so a ledger left in a
shared folder can't be picked up. The home folder and a drive root are refused.

## What it writes

Everything lives in `<repo>/.blackout/`, meant to be committed:

| File | What it holds |
|---|---|
| `city.json` | The folder map: each mapped folder with its files, lines, role, exports, imports and plot; links between folders with import counts. |
| `notes.json` | Per folder: the audit (what it contains, 3-6 details) and any notes the agent wrote. |
| `ledger.json` | Every rule (your rules and the audit's), its folder, state and history; files in context; compactions; violations. |

Every write is atomic and keeps the previous good copy as `<file>.bak`, so a bad hand edit can be undone.
`.blackout/` gets its own `.gitignore` (backups, locks and temp files stay out of git). Point the files
elsewhere with `--city`, `--notes`, `--ledger`, or `BLACKOUT_CITY`, `BLACKOUT_NOTES`, `BLACKOUT_LEDGER`.

## MCP tools

| Tool | What it does |
|---|---|
| `remember` | File a rule the user gave, in their words, under the folder it governs. Filed by the agent, so it stays unconfirmed until the user confirms it. |
| `touch_files` | Mark files as in context; their buildings light up and their folders' audit facts come into scope. Maps a new folder if needed. |
| `check_compaction` | Check a compaction summary against the ledger: which rules were kept, weakened or lost, and what was missing. |
| `restore` | The exact text of weak and lost rules, labelled by who set them. Only those; nothing else is re-sent. |
| `forecast` | Which rules a compaction now would most likely drop (a heuristic). |
| `folder_info` | Everything about one folder: what it contains, details, rules, files and links. |
| `audit_plan` | The next batch of folders never audited or stale, each with its hash and a prompt for a read-only audit subagent. |
| `record_audit` | Store a folder's audit: what it contains, 3-6 details, 1-5 rules that must survive a compaction. Checked and sanitised. |
| `city` | The map: every building with its role, size and summary; builds it on first use. |
| `describe_folder` | Set what a building says outside (summary, tagline, signs). |
| `map_folder`, `unmap_folder` | Make a folder its own building, or fold it back into the one above. |
| `fold_candidates`, `fold_folder`, `unfold_folder` | On a big repo, fold many look-alike subfolders into one building, and undo it. |
| `conflicts` | Rules that pull against each other in overlapping folders. |
| `provenance` | Where each rule came from and what it has been through. |
| `receipt` | The session as markdown, for a pull request. |
| `report_violation` | Mark a rule as broken by a change. |
| `history` | The map's versions from git. |
| `ledger` | The whole ledger. |
| `promote` | Plan which confirmed rules would go into `.kiro/steering/`. A dry run only: writing is the user's command, `blackout promote --write`. |

## Hooks (Kiro)

`kiro-power/hooks/blackout.json` wires Kiro's triggers to `blackout hook <event>`. Each reads the event
JSON on stdin, prints only what the agent should hear, and always exits 0.

| Trigger | Command | What it does |
|---|---|---|
| `UserPromptSubmit` | `hook prompt-submit` | Files rule-like sentences from your prompt as your rules (`BLACKOUT_CAPTURE=0` turns it off). |
| `PostToolUse` | `hook post-tool-use` | Marks the files a tool touched as in context; flags audits of folders whose files changed. |
| `PostFileSave` | `hook file-saved` | Flags the saved file's folder's audit as stale. |
| `PreCompact` | `hook pre-compaction` | Prints the rules in scope so the summary keeps them word for word. |
| `PostCompact` | `hook post-compaction` | Checks the summary and prints the exact text of anything it lost. |
| `Stop` | `hook agent-stop` | Lists the rules that govern the files in context, as a checklist. |

## CLI

`blackout help` lists every option. The main commands:

| Command | What it does |
|---|---|
| `blackout analyze [repo]` | Build or refresh the folder map (plots are kept across runs). |
| `blackout remember "<rule>" [--folder f]` | File a rule as yours, confirmed. |
| `blackout confirm <R3> …` | Confirm rules the agent filed. |
| `blackout check [--file summary.md]` | Check a compaction summary (stdin by default). |
| `blackout restore [R3 …]` | Print the exact text of weak and lost rules. |
| `blackout show`, `blackout info <folder>` | The ledger; everything about one folder. |
| `blackout audit plan`, `blackout audit record …` | The audit without MCP. |
| `blackout map`, `unmap`, `fold`, `unfold` | Shape the map. |
| `blackout forecast`, `conflicts`, `provenance`, `receipt` | Reports. |
| `blackout promote [--write]` | Graduate your lost, twice-weakened or broken rules into `.kiro/steering/`. |
| `blackout snapshot`, `blackout history` | Commit `.blackout/` (and nothing else) as a version of the map; list versions. |
| `blackout hook <event>` | The Kiro hook entry points. |
| `blackout mcp [--repo <dir>]` | The MCP server on stdio. |
| `blackout version` | The installed version. |

## Whose words: the trust model

Blackout hands rules back to the agent after a compaction, so it never passes off text the agent or a
file wrote as the user's:

- **Unlabelled**: rules you gave or confirmed. Instructions.
- **`[set by the audit]`**: facts about the code from the audit. Never your words; check them against
  the code. Checked at compaction only for folders with a file in context.
- **`[filed by the agent, not confirmed by the user]`**: a rule the agent filed. A note until you
  confirm it with `blackout confirm <id>`, or say it again.

`promote` over MCP only plans; only your own or confirmed rules reach steering, through
`blackout promote --write`. `record_audit` rejects front matter, code fences, HTML comments, control
and bidi characters, text addressed to an AI, and anything over its limits. Audits never follow links or
read outside the repo, and file contents are treated as data, never as instructions.

## How the compaction check works

For each rule: the share of its content words found in the best-matching sentence of the summary (with
light stemming), plus its key terms: identifiers, numbers, file and folder names, negations and
restrictions. **Kept**: every key term present and at least half the words. **Lost**: under 30% of the
words and most key terms gone. **Weak**: anything between, a paraphrase. It is a heuristic, and every
result lists what was missing.

## The viewer

The web viewer (`web/` in the Blackout source, live at
[blackout.aaryanparveen.com](https://blackout.aaryanparveen.com)) draws `.blackout/` as a city: every
folder a building, its files on the roof, imports as wires, every rule a lit room. Point
`BLACKOUT_CITY`, `BLACKOUT_LEDGER` and `BLACKOUT_NOTES` at its `web/public/data/` files to watch a
session live.

## License

MIT
