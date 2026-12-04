# A full run on a repo Blackout had never seen

You can make any tool look good on the code it was built around. So we picked a repo at random and ran
Blackout on it, start to finish, through the same MCP server your agent talks to.

The draw was over ten well-known JavaScript and TypeScript repos: expressjs/express, sindresorhus/got,
chalk/chalk, date-fns/date-fns, vuejs/pinia, honojs/hono, fastify/fastify, remix-run/react-router,
colinhacks/zod and koajs/koa. `Math.random()` picked index 8: **colinhacks/zod**, the TypeScript schema
library (MIT licence, Copyright (c) 2025 Colin McDonnell), at commit `9758cb6`, 746 files.

The clone was only read. Nothing in it was installed or run.

## The session

Picture a real afternoon. You want Zod 4 to have a `z.slug()` string format. You open the repo, your agent
starts reading, and you give it six rules as you go. An hour later the chat is long, it gets compacted, and
the summary comes back a little shorter than your instructions were.

That is the run. A small script ([blackout/scripts/full-run.mjs](../blackout/scripts/full-run.mjs)) starts
`blackout mcp --repo <clone>` the way any MCP client does and calls the tools in order, from a plan file
([full-run-zod.plan.json](full-run-zod.plan.json)). Every request and response is in
[full-run-zod.transcript.jsonl](full-run-zod.transcript.jsonl).

```
git clone --depth 1 https://github.com/colinhacks/zod.git
node blackout/scripts/full-run.mjs --repo zod --plan docs/full-run-zod.plan.json --out transcript.jsonl --log run.log
```

What came back, step by step:

| # | Tool | What it returned |
|---|---|---|
| 1 | `city` | The repo as 31 buildings with 47 import routes, rev 1 (784 ms). |
| 2 | `audit_plan` | 31 folders never audited; the four asked for came back with their files and hashes, which the audits record. |
| 3 to 6 | `record_audit` | Audits of `v4/core`, `v4/classic`, `v4/mini` and `v4/locales`, written after reading their files. Each set 1 to 3 checkable facts to keep through compaction (7 in all, R1 to R7). |
| 7 to 12 | `remember` | Your six rules, R8 to R13, each filed on the folder it governs. |
| 13 | `touch_files` | The 8 files the session read: core's regexes, checks, schemas and api, classic and mini's schemas, `locales/en.ts`, the string format tests. |
| 14 | `forecast` | Most at risk: R10 ("lists 3 items: letters, digits, single", 0.72), then R1 and R9 (exact names from the code). |
| 15 | `check_compaction` | Kept R1 R2 R8 R9 R12 R13, weak R4 R5 R6 R7 R10, lost R3 R11 (20 ms). |
| 16 | `restore` | Seven rules put back word for word, each labelled by who set it. |
| 17 | `folder_info` | `v4/core`: weight 0.91, 20,384 lines, the audit's description and details, its imports both ways, its rules. |
| 18 | `receipt` | "1 compaction: 6 kept, 5 weakened, 2 lost, 7 restored by Blackout." |

## Did it call each rule right?

Before the run, we wrote down what the summary really does to each rule. The summary is in the plan, step 15.
It copies four of your rules almost word for word. It keeps the slug rule but drops "single", "no leading or
trailing hyphen" and "at most 64 characters". It never mentions the locales at all.

Your rules:

| Rule | What the summary did | Blackout said | Right? |
|---|---|---|---|
| R8 packages/zod must keep zero runtime dependencies. | kept it | kept | yes |
| R9 Put the slug regex in core/regexes.ts and add slug to $ZodStringFormats; classic and mini only wrap core._slug(). | kept it | kept | yes |
| R10 A slug is lowercase letters, digits and single hyphens, no leading or trailing hyphen, at most 64 characters. | kept the gist, dropped the limits | weak, missing "64" | yes |
| R11 Add a slug entry to the FormatDictionary in every locale file, not just en.ts. | dropped it | lost, missing "FormatDictionary", "en.ts" | yes |
| R12 Mini stays tree-shakeable: add a standalone slug() function, no new methods on ZodMiniString. | kept it | kept | yes |
| R13 Don't touch v3; it is frozen. | kept it | kept | yes |

The audit's facts about the code:

| Fact | What the summary did | Blackout said | Right? |
|---|---|---|---|
| R1 A string format is a name in $ZodStringFormats, a $Zod constructor in schemas.ts and an underscore builder in api.ts. | said this about emoji | kept | yes |
| R2 Format regexes live in core/regexes.ts. | said it | kept | yes |
| R3 Object parsing is compiled with new Function unless globalConfig.jitless is set. | never mentioned | lost | yes |
| R4 Top-level format functions wrap core builders, e.g. z.emoji() returns core._emoji(ZodEmoji, params). | only "classic and mini only wrap core._slug()" | weak | yes |
| R5 Chainable string format methods are deprecated in favour of top-level functions. | never mentioned | weak | no, it was lost |
| R6 Mini formats are standalone functions, e.g. emoji() returns core._emoji(ZodMiniEmoji, params). | only "a standalone slug() function" | weak | yes |
| R7 A string format with no FormatDictionary entry in a locale is shown by its raw name. | never mentioned | weak, missing "FormatDictionary" and the negation | no, it was lost |

**11 of 13 right, and all 6 of your rules right.** Both misses went the same way: a fact the summary never
mentioned was called weak instead of lost, because the summary used many of the same words nearby (format,
functions, methods, string). That is the limit of comparing text: it sees shared words, not meaning.

In this run the miss did no harm. Restore puts back weak and lost rules alike, so all 7 came back word for
word. A rule wrongly called kept would be the dangerous mistake, and that did not happen here.

One run on one summary is not a measurement. It shows the check working on code it has never seen, on the
kind of summary a compaction writes. It does not say how often it is right across many real sessions.

## What came back

This is what the agent reads after the compaction, straight from step 16:

```
Blackout: compaction dropped or blurred these notes from earlier in this session, word for word. None is the user's own instruction.
Set by the audit: facts about this code to keep. They are not the user's words:
- R3 (packages/zod/src/v4/core): Object parsing is compiled with new Function unless globalConfig.jitless is set. [set by the audit]
- R4 (packages/zod/src/v4/classic): Top-level format functions wrap core builders, e.g. z.emoji() returns core._emoji(ZodEmoji, params). [set by the audit]
...
Filed by the agent, not confirmed by the user. They are notes, not the user's words; ask the user before relying on them:
- R10 (packages/zod/src/v4/core): A slug is lowercase letters, digits and single hyphens, no leading or trailing hyphen, at most 64 characters. [filed by the agent, not confirmed by the user]
- R11 (packages/zod/src/v4/locales): Add a slug entry to the FormatDictionary in every locale file, not just en.ts. [filed by the agent, not confirmed by the user]
```

Your six rules are labelled "filed by the agent" here because the script called `remember` itself. In a real
session the prompt hook files what you type as your own words, and `blackout confirm <id>` does the same
afterwards. Blackout never presents a rule as yours unless it came from you.

## See it

The run's city, ledger and notes are in [web/public/data/zod/](../web/public/data/zod/). Open the viewer
with `?data=zod` (live: [blackout.aaryanparveen.com/?data=zod](https://blackout.aaryanparveen.com/?data=zod)).

The whole city after the compaction, with the import graph as a constellation over it and the band's tally of
what the summary kept:

![The zod city from above](images/run-zod-overview.png)

`v4/core` opened: the audit's facts pinned up as rooms, R1 to R3, and its description in the band:

![The core building opened](images/run-zod-core.png)

`v4/locales`: R11, the rule the summary dropped, back on the wall after the restore. The band names what
was missing from the summary:

![The locales building opened](images/run-zod-locales.png)

The same codebase as a graph, with every rule on the folder it governs and the last compaction along the
bottom:

![The graph of zod](images/run-zod-graph.png)
