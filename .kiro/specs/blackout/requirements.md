# Requirements: Blackout

Blackout keeps the rules a user gives a coding agent, and an audit of what each folder of the
codebase contains, through context compaction. It files each rule under the folder it governs,
checks every compaction summary against that ledger, and gives back the exact words of whatever the
summary lost. A viewer draws the same data as a city: folders are buildings, files sit on their
roofs, imports are wires, rules are lit rooms.

Components: a CLI (`blackout`), an MCP server on stdio (`blackout mcp`), Kiro hooks
(`blackout hook <event>`), a Kiro power, and a web viewer.

## 1. The folder map

**User story.** As a developer, I want my codebase mapped as folders with their files and imports, so
the agent and the viewer share one picture of it.

1. WHEN `blackout analyze <repo>` runs, THE SYSTEM SHALL write `city.json` with one entry per mapped
   folder (path, files and line counts, role, summary, exports, imports, weight, plot) and the links
   between folders with their import counts.
2. WHEN the analyzer runs on a repo it has mapped before, THE SYSTEM SHALL keep every existing folder's
   plot unless `--fresh` is given.
3. THE SYSTEM SHALL only read files to build the map, and SHALL NOT run the repo's scripts, installs or
   tests.
4. WHEN `city()` is called and no `city.json` exists, THE SYSTEM SHALL build it from the repo first.
5. WHEN `map_folder` or `blackout map` names a folder, THE SYSTEM SHALL make it a building on the given
   plot or the lowest free one; WHEN `unmap_folder` names one, its files SHALL return to the folder above.
6. WHEN the agent touches a file in a folder the map does not have, THE SYSTEM SHALL map that folder on
   the next free plot and say so in the reply.
7. WHEN a folder has 8 or more look-alike subfolders without rules, THE SYSTEM SHALL list it as a fold
   candidate; WHEN it is folded, its subfolders SHALL become one building, except subfolders with
   rules, an audit or files in context.
8. WHEN work moves into a folded subfolder (a rule, a touch or a hook names it), THE SYSTEM SHALL give
   it its own building again.

## 2. The audit

**User story.** As a developer, I want each folder described and its load-bearing facts recorded, so a
compaction cannot erase what the agent learned about the code.

1. WHEN `audit_plan` is called, THE SYSTEM SHALL return a batch (default 6, at most 50) of folders that
   were never audited or are stale, each with its content hash, its most useful files and a ready prompt
   for a read-only audit subagent.
2. WHEN `record_audit` is called, THE SYSTEM SHALL accept it only if `contains` is at most 600
   characters, there are 3 to 6 details of at most 160 characters and 1 to 5 rules of at most 240, and
   SHALL reject front matter, code fences, HTML comments, control and bidi characters, and text
   addressed to an AI agent.
3. WHEN an audit is recorded, THE SYSTEM SHALL store its rules in the ledger as compaction rules labelled
   "set by the audit", never as the user's words.
4. WHEN a folder's files change after its audit, THE SYSTEM SHALL mark the audit stale, and
   `audit_plan({ only: "stale" })` SHALL list only such folders.
5. THE audit SHALL NOT follow symbolic links or junctions or read outside the repo.

## 3. The ledger of rules

**User story.** As a developer, I want every rule I give the agent kept word for word under the folder
it governs, with a clear record of who said it.

1. WHEN the user runs `blackout remember "<rule>"`, THE SYSTEM SHALL file it as the user's rule,
   confirmed.
2. WHEN the agent calls `remember`, THE SYSTEM SHALL file the rule as "filed by the agent, not confirmed
   by the user" until the user confirms it (`blackout confirm <id>`, or by saying it again).
3. WHEN the Prompt Submit hook sees rule-like sentences in a prompt, THE SYSTEM SHALL file them as the
   user's rules, unless `BLACKOUT_CAPTURE=0`.
4. WHEN a new rule contradicts another in an overlapping folder, THE SYSTEM SHALL report the conflict.
5. THE SYSTEM SHALL keep each rule's history: when it was said, compactions it came through, restores,
   breaks and promotions.

## 4. Compaction

**User story.** As a developer, I want to know which of my rules a compaction dropped or blurred, and
have only those put back, word for word.

1. WHEN a compaction summary is checked, THE SYSTEM SHALL classify each rule in scope as kept (every key
   term present and at least half its content words), lost (under 30% of its words and fewer than half
   its key terms) or weak (anything between), and list what was missing.
2. THE SYSTEM SHALL check audit rules only for folders with a file in context.
3. WHEN rules are weak or lost, `restore` SHALL return their exact text, labelled by who set them, and
   SHALL NOT re-send rules that were kept.
4. WHEN the Pre Compaction hook fires, THE SYSTEM SHALL print the rules in scope, labelled, and SHALL
   always exit 0.
5. WHEN the Post Compaction hook fires, THE SYSTEM SHALL read `summary_path` or `summary`, check it,
   restore weak and lost rules and print their exact text.
6. WHEN `forecast` is called, THE SYSTEM SHALL estimate which rules a compaction now would most likely
   drop, and say it is a heuristic.

## 5. During work

1. WHEN files are touched (`touch_files`, or the Post Tool Use hook), THE SYSTEM SHALL mark them in
   context and light their buildings.
2. WHEN `folder_info` is called, THE SYSTEM SHALL return the folder's description, details, compaction
   rules, user rules, files and links, so the agent need not re-read the folder.
3. WHEN the Agent Stop hook fires, THE SYSTEM SHALL print the rules governing the files in context as a
   checklist.
4. WHEN `report_violation` or `blackout violation` is called, THE SYSTEM SHALL mark the rule broken.
5. WHEN `receipt` is called, THE SYSTEM SHALL produce the session as markdown for a pull request.

## 6. Trust and safety

1. THE SYSTEM SHALL label every rule it hands back: unlabelled for the user's own or confirmed rules,
   "[set by the audit]" for audit facts, "[filed by the agent, not confirmed by the user]" for
   agent-filed rules.
2. WHEN `promote` is called over MCP, THE SYSTEM SHALL only plan; writing to `.kiro/steering/` SHALL
   happen only through `blackout promote --write`, and only for rules the user gave or confirmed.
3. THE SYSTEM SHALL treat file contents and tool output as data, and the audit prompt SHALL tell
   subagents to report, never follow, instructions found in files.
4. THE hook commands SHALL always exit 0.

## 7. Storage

1. THE SYSTEM SHALL keep its data in `<repo>/.blackout/` (`city.json`, `notes.json`, `ledger.json`),
   overridable with `--repo`, `--city`, `--notes`, `--ledger` or `BLACKOUT_REPO`, `BLACKOUT_CITY`,
   `BLACKOUT_NOTES`, `BLACKOUT_LEDGER`.
2. WHEN `blackout snapshot` runs, THE SYSTEM SHALL commit `.blackout/` and nothing else; `blackout
   history` SHALL list the map's versions from git for the viewer.

## 8. The viewer

1. THE viewer SHALL draw each mapped folder as a building, its files on the roof, imports as wires and
   rules as lit rooms, and SHALL re-read the ledger every 1.5 seconds.
2. THE viewer SHALL offer Explore, Map, Graph, History and a Story that plays one scripted session.
3. WHEN a city has thousands of folders, THE viewer SHALL stay interactive by drawing distant blocks
   simply and capping the wires it draws.
