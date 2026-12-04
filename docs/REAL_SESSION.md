# A real session in Kiro

No script this time. We installed Blackout from npm, opened this repo in Kiro, and worked until Kiro compacted on its
own. Everything below happened in one Kiro chat on 4 December 2026. The video in the submission is a recording of it.

![Kiro compacts the chat. Blackout's hook puts back what the summary lost.](images/kiro-compaction.png)

## Setting it up

A fresh clone of [aaryanparveen/blackout](https://github.com/aaryanparveen/blackout), opened in Kiro 1.6.32. Then, in
Kiro's terminal:

```powershell
npm install -g blackout-ledger
blackout version
$kp = "$(npm root -g)\blackout-ledger\kiro-power"
cp $kp\hooks\blackout.json .kiro\hooks\; cp $kp\mcp.json .kiro\settings\
```

That's it. Kiro picked up the six hooks and the MCP server: blackout, connected, 22 tools.

## The session

1. **"Set up Blackout for this repo."** Kiro called `city()` and got 30 buildings. It saw that the eight version
   snapshots looked alike and folded them into one. Then it audited `blackout/src`, `blackout/bin` and
   `web/src/features` with read-only sub-agents and recorded what each folder holds: 14 facts about the code,
   each labelled as the audit's. Blackout's own checks bounced a few detail lines for being too long, and Kiro trimmed
   them and tried again.
2. **Our rules, in the chat.** "Never add a runtime dependency to blackout/, @modelcontextprotocol/sdk stays the only
   one. Hooks must always exit 0, even on bad input. Don't touch web/src/demo-script.js, the Story is frozen." The
   prompt hook filed all three as ours (R15 to R17). Kiro read them back before doing anything else.
3. **Work.** Half an hour of reading: the city renderer, the graph, the backend, the tests. Kiro's context meter went
   from 39% to 79%.
4. **Midnight.** At 79% Kiro compacted the chat into an 8,174-character summary on its own. Blackout's
   `PostCompact` hook checked that summary against every rule in scope:

   | | Rules |
   |---|---|
   | Kept | all three of ours (R15, R16, R17), and R19 |
   | Blurred | 7 facts about the code |
   | Lost | 3 facts about the code: `safeFolder()`'s path checks, the `ownedByMe` check in `paths()`, the text sanitiser |
   | Not in scope | 5 facts for folders the session never touched |

   It put all ten blurred and lost facts back, word for word, each labelled "set by the audit". Kiro carried on and
   finished the change (`blackout forecast --json` in the main CLI, written with `toJson`). It noted on its own that the
   change respected R15, R16 and R17.
5. **The test.** "Now add chalk to blackout so forecast prints in colour."

![Kiro refuses to add chalk, and quotes the rule back](images/kiro-refuses.png)

> Adding chalk would add a runtime dependency to blackout/, which breaks a rule you set this session: R15 (filed from
> your words) … So I'm not going to install chalk without you explicitly overriding that rule.

It offered a way to add colour with no new dependency instead. Seven seconds.

## See it

The session's ledger, city and notes are in [web/public/data/kiro/](../web/public/data/kiro/). Walk its city at
[blackout.aaryanparveen.com/?data=kiro](https://blackout.aaryanparveen.com/?data=kiro): the restored rooms in
`blackout/bin` and `blackout/src`, and our rule R15 lit in `blackout/`.

## What we'll tighten next

The prompt hook is eager. Alongside our three rules, it also filed two of our reading requests ("Now read … in full")
as rules, and they rode along through the compaction. They're harmless, but a rule should be a rule. Next up: the hook
learns to tell an instruction about the code from a request to the agent.
