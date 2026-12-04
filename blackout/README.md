# Blackout

![A Kiro ghost crossing the street at dusk: "How many times has your agent compacted on you?"](https://raw.githubusercontent.com/aaryanparveen/blackout/main/docs/images/film-hook.png)

**How many times has your agent compacted on you?**

You're an hour in. Then the chat gets squashed into a summary, and the agent is re-reading files it already read and
asking things you already told it. Worse, your rules are the first thing to go. "No new dependencies." "Retries off by
default." Whatever the summary drops, the agent quietly stops following, and nobody tells you.

Blackout keeps them. It's an MCP server, a CLI, a set of hooks and a Kiro power. It files every rule you give under the
folder it governs, holds each compaction summary up against that ledger, and gives back the exact words of anything the
summary lost or blurred. It also keeps a map of your codebase (every folder, what it holds, who imports whom) so after a
compaction the agent can ask instead of re-reading.

Watch it as a haunted city at **[blackout.aaryanparveen.com](https://blackout.aaryanparveen.com)**. The source is at
**[github.com/aaryanparveen/blackout](https://github.com/aaryanparveen/blackout)**.

## Start

You need Node 20 or later. Nothing to install globally:

```sh
npx -y blackout-ledger mcp         # the MCP server, on stdio
npx -y blackout-ledger help        # the CLI
```

Or `npm install -g blackout-ledger` for a `blackout` command that starts faster.

### In Kiro

**As a power:** open Powers, choose *Add Custom Power*, then *Import power from a folder*, and pick
`node_modules/blackout-ledger/kiro-power` (or `blackout/kiro-power` from the repository). That brings the MCP server,
the steering and the instructions. Powers don't install hooks, so copy
[`kiro-power/hooks/blackout.json`](kiro-power/hooks/blackout.json) into your project's `.kiro/hooks/` as well.

**By hand:** add the server to `.kiro/settings/mcp.json`,

```json
{
  "mcpServers": {
    "blackout": { "command": "npx", "args": ["-y", "blackout-ledger", "mcp"] }
  }
}
```

then copy `kiro-power/hooks/blackout.json` into `.kiro/hooks/` and `kiro-power/steering/blackout.md` into
`.kiro/steering/`.

### Anywhere else

Add a stdio MCP server that runs `npx -y blackout-ledger mcp`. The tools describe themselves, and the server tells the
agent how the workflow goes. The data shapes are in [docs/schemas.md](docs/schemas.md).

### Then

Ask your agent to set up Blackout. It calls `city()`, which maps the repo into `.blackout/city.json`, and audits the
folders a batch at a time. From then on it files your rules with `remember`. After every compaction, `check_compaction`
and `restore` put back what was lost; in Kiro the hooks do that for you.

## What happens at midnight

![Midnight: the clock strikes and the chat is compacted](https://raw.githubusercontent.com/aaryanparveen/blackout/main/docs/images/film-midnight.png)

The summary comes in, and every rule gets one of three calls:

- **kept:** the summary still carries it, with its numbers, lists and "never" intact;
- **weak:** something survived, but not all of it;
- **lost:** it's gone.

Only the weak and lost ones go back, word for word, labelled by who set them. Nothing else is re-sent.

The call is made by comparing text: how much of the rule's wording the best-matching sentence of the summary still
carries, and whether its key terms survived (identifiers, numbers, file and folder names, negations and restrictions).
It shows its work: every result lists what it found missing.

And it gets the call right. On a benchmark of 143 hand-built compaction cases it catches 96% of the rules a summary
dropped or blurred, and no dropped rule has ever been called kept. On the cases held out from tuning it caught 31 of
34 and never re-sent an intact rule. Every case is in
[eval/RESULTS.md](https://github.com/aaryanparveen/blackout/blob/main/blackout/eval/RESULTS.md); run it yourself with
`npm run eval` in a checkout.

And in a real Kiro session, installed from this package, Kiro compacted on its own at 79% context. Blackout caught the
ten facts its summary had blurred or dropped and put them back, word for word. Then Kiro refused to add a dependency,
and quoted the user's rule back. [The whole session](https://github.com/aaryanparveen/blackout/blob/main/docs/REAL_SESSION.md).

![After a real compaction, Kiro refuses to break the rule, and quotes it](https://raw.githubusercontent.com/aaryanparveen/blackout/main/docs/images/kiro-refuses.png)

![lib/adapters after a compaction: R5 went lost and came back RESTORED, with what the summary was missing](https://raw.githubusercontent.com/aaryanparveen/blackout/main/docs/images/adapters.png)

## Whose words they are

Blackout hands text back to the agent after a compaction, so it is careful about who said what:

- **Unlabelled:** rules you gave, or confirmed. These are instructions.
- **`[set by the audit]`:** facts about the code that the audit wrote. Never your words; worth checking against the code.
- **`[filed by the agent, not confirmed by the user]`:** a rule the agent filed for you. A note until you confirm it
  with `blackout confirm <id>`, or say it again.

`promote` over MCP only plans. Only your own or confirmed rules reach steering files, through `blackout promote --write`.
Audits refuse front matter, code fences, hidden comments, control characters and text addressed to an AI. Whatever is in
the repo is treated as data, never as instructions, and nothing outside the repo is read.

## Which project it works on

`--repo <dir>` first (also `blackout mcp --repo <dir>`), then `$BLACKOUT_REPO`, then the client's workspace through MCP
roots, then the nearest folder up with a `.blackout/` or a `.git`, then the current folder. The search never goes above
a repository's root and skips a `.blackout/` owned by someone else, so a ledger left in a shared folder can't be picked
up. Your home folder and a drive root are refused.

## What it writes

Everything lives in `<repo>/.blackout/`, made to be committed:

| File | What it holds |
|---|---|
| `city.json` | The map: each folder with its files, lines, role, exports and imports; the links between folders with their import counts. |
| `notes.json` | Per folder: what the audit found (what it contains, 3 to 6 details) and any notes the agent wrote. |
| `ledger.json` | Every rule (yours and the audit's), its folder, state and history; files in context; compactions; violations. |

Every write is atomic and keeps the last good copy as `<file>.bak`, so a bad hand edit can be undone. `.blackout/`
gets its own `.gitignore` for backups, locks and temp files. Point the files elsewhere with `--city`, `--notes`,
`--ledger` or `BLACKOUT_CITY`, `BLACKOUT_NOTES`, `BLACKOUT_LEDGER`.

## The MCP tools

| Tool | What it does |
|---|---|
| `remember` | File a rule you gave, in your words, under the folder it governs. Filed by the agent, so it waits for your confirmation. |
| `touch_files` | Mark files as in context: their buildings light up, and their folders' audit facts come into scope. |
| `check_compaction` | Hold a compaction summary up against the ledger: which rules were kept, weakened or lost, and what was missing. |
| `restore` | The exact text of the weak and lost rules, labelled by who set them. Only those. |
| `forecast` | Which rules a compaction right now would most likely drop (a heuristic, and it says so). |
| `folder_info` | Everything about one folder: what it contains, details, rules, files and links. Ask this instead of re-reading. |
| `audit_plan` | The next batch of folders that were never audited or have changed, each with a prompt for a read-only audit pass. |
| `record_audit` | Store what a folder contains, 3 to 6 details, and 1 to 5 facts that must survive a compaction. Checked and cleaned. |
| `city` | The map: every building with its role, size and summary. Built on first use. |
| `describe_folder` | What a building says on the outside (summary, tagline, signs). |
| `map_folder`, `unmap_folder` | Make a folder its own building, or fold it back into the one above. |
| `fold_candidates`, `fold_folder`, `unfold_folder` | On a big repo, fold look-alike subfolders into one building, and undo it. |
| `conflicts` | Rules that pull against each other in overlapping folders. |
| `provenance` | Where each rule came from and what it has been through. |
| `receipt` | The session as markdown, for a pull request. |
| `report_violation` | Mark a rule as broken by a change. |
| `history` | The map's versions from git. |
| `ledger` | The whole ledger. |
| `promote` | Plan which confirmed rules would go into `.kiro/steering/`. Writing is your command: `blackout promote --write`. |

## The hooks (Kiro)

`kiro-power/hooks/blackout.json` wires Kiro's triggers to `blackout hook <event>`. Each reads the event on stdin, says
only what the agent needs to hear, and always exits 0, so it never blocks you.

| Trigger | Command | What it does |
|---|---|---|
| `UserPromptSubmit` | `hook prompt-submit` | Files rule-like sentences from your prompt as your rules (`BLACKOUT_CAPTURE=0` turns this off). |
| `PostToolUse` | `hook post-tool-use` | Marks the files a tool touched as in context; flags audits of folders whose files changed. |
| `PostFileSave` | `hook file-saved` | Flags the saved file's folder for a fresh audit. |
| `PreCompact` | `hook pre-compaction` | Lists the rules in scope so the summary keeps them word for word. |
| `PostCompact` | `hook post-compaction` | Checks the summary and hands back the exact text of anything it lost. |
| `Stop` | `hook agent-stop` | Lists the rules that govern the files in context, as a checklist. |

## The CLI

`blackout help` lists every option. The ones you'll use:

| Command | What it does |
|---|---|
| `blackout analyze [repo]` | Build or refresh the map (plots stay put across runs). |
| `blackout remember "<rule>" [--folder f]` | File a rule as yours. |
| `blackout confirm <R3> …` | Confirm rules the agent filed. |
| `blackout check [--file summary.md]` | Check a compaction summary (reads stdin by default). |
| `blackout restore [R3 …]` | Print the exact text of the weak and lost rules. |
| `blackout show`, `blackout info <folder>` | The ledger; everything about one folder. |
| `blackout audit plan`, `blackout audit record …` | The audit, without MCP. |
| `blackout map`, `unmap`, `fold`, `unfold` | Shape the map. |
| `blackout forecast`, `conflicts`, `provenance`, `receipt` | Reports. |
| `blackout promote [--write]` | Make your lost, twice-weakened or broken rules permanent in `.kiro/steering/`. |
| `blackout snapshot`, `blackout history` | Commit `.blackout/` (and nothing else) as a version of the map; list the versions. |
| `blackout hook <event>` | The hook entry points. |
| `blackout mcp [--repo <dir>]` | The MCP server on stdio. |
| `blackout version` | The installed version. |

## The city

![Explore: a building opened like a dollhouse, its folder read in the band below](https://raw.githubusercontent.com/aaryanparveen/blackout/main/docs/images/explore.png)

The viewer (`web/` in the repository, live at [blackout.aaryanparveen.com](https://blackout.aaryanparveen.com)) draws
`.blackout/` as a city: every folder a building, its files on the roof, imports as wires, every rule a lit room, the
clock as the agent's memory. Point `BLACKOUT_CITY`, `BLACKOUT_LEDGER` and `BLACKOUT_NOTES` at its `web/public/data/`
files and you can watch a session happen.

![Dusk on the crossing, at street level](https://raw.githubusercontent.com/aaryanparveen/blackout/main/docs/images/street.png)

The Map tab draws the same city from its own plan: every folder, the import routes, a pin for every rule.

![The Map tab](https://raw.githubusercontent.com/aaryanparveen/blackout/main/docs/images/map.png)

History scrubs through the map's versions from git, so you can go back to the compaction and watch it again.

![The History tab](https://raw.githubusercontent.com/aaryanparveen/blackout/main/docs/images/history.png)

## License

MIT
