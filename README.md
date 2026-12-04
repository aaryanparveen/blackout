# Blackout

[![npm](https://img.shields.io/npm/v/blackout-ledger?label=npm%20blackout-ledger)](https://www.npmjs.com/package/blackout-ledger) [![license](https://img.shields.io/badge/license-MIT-blue)](LICENSE) [![live demo](https://img.shields.io/badge/live-blackout.aaryanparveen.com-orange)](https://blackout.aaryanparveen.com)

![A Kiro ghost crossing the street at dusk: "How many times has your agent compacted on you?"](docs/images/film-hook.png)

**How many times has your agent compacted on you?**

You're an hour in. The agent knows the codebase, knows what you asked for, knows the rules you set along the way. Then
the chat gets squashed into a summary, and suddenly it's re-reading files it already read and asking things you already
told it.

Long chats wear a model down. Its attention sinks into the first few tokens and the middle blurs, so the agent compacts:
everything it knew gets squeezed into one short summary. And your rules are the first thing to go. "No new
dependencies." "Retries off by default." Whatever the summary drops, the agent quietly stops following, and nobody tells
you.

![A ghost presses its face to the lens](docs/images/film-lens.png)

So we built Blackout. It's an MCP server and a Kiro power that keep what your agent knows outside the chat, where a
compaction can't reach it. Then it draws all of it as a haunted city you can walk through.

- **Watch it:** [blackout.aaryanparveen.com](https://blackout.aaryanparveen.com). The Story tab plays a short film; Explore is the live city.
- **Use it:** [`blackout-ledger`](https://www.npmjs.com/package/blackout-ledger) on npm. One command, any MCP client. ([Its README](blackout/README.md).)
- **Read it:** [github.com/aaryanparveen/blackout](https://github.com/aaryanparveen/blackout), [MIT](LICENSE).
- **Kiroween 2026:** Costume Contest.

## It turns your code into a graph

![The code's graph drawn as a constellation over the city](docs/images/film-graph.png)

Every folder, the files inside it, and every import between them. Point Blackout at a repo and it reads the structure
(never runs anything) and keeps the result in `.blackout/` next to your code, where git can version it.

Your rules live on that graph too. Say "remember: no new runtime dependencies" and the agent files it, through the MCP
server, on the folder it governs. An audit pass reads each folder once and writes down what it holds, so later the agent
can ask the graph instead of opening every file again: what a folder contains, what it imports, what imports it, which
rules live there.

## Then it draws the graph as a city

Folders are buildings. Their files sit on the roofs, sized by their lines. Imports are the wires strung between them. A
lit room is one of your rules, pinned to the wall in your exact words.

| In the city | What it means |
|---|---|
| A building | a folder. A new folder rises; one that goes away sinks. |
| Its height | the rooms it holds: a lobby, a room per rule, a workroom per eight files |
| Things on the roof | files, sized by their lines |
| Wires between roofs | imports between two folders, thicker with more of them |
| A notice in a room | a rule, in your words. A carved stone plaque is one made permanent. |
| A torn notice, words struck through in red | a rule that only survived as a paraphrase, showing what the summary dropped |
| Tape strips and a RESTORED stamp | the compactions a rule came through, and its restores |
| A Kiro ghost carrying a page | the agent reading a file in that building |
| The street clock | the agent's memory filling up. Midnight is the compaction. |
| Fog and drizzle | pressure building toward midnight |
| The lights going out, street by street | the compaction itself |
| A red room and a WANTED poster | a rule the agent just broke |
| A red string between buildings | two rules that contradict each other |
| The graveyard | one stone per compaction, carved with what it lost |
| Stars over the city | the import graph again, as a constellation. Click one to open that folder in the Graph tab. |

It's a toon-shaded street at dusk, modelled in Blender for this project, that grows to fit any repo. Buildings past
the eight hand-modelled ones are generated from the same designs, so a 2,000-folder monorepo still looks like a city.

![Dusk on the crossing: lib/core on the left, lib/defaults and lib/ down the street, ghosts out for a walk](docs/images/street.png)

## Midnight

![The street clock. Its dial is the agent's context, filling toward twelve](docs/images/clock.png)

The clock in the street is the agent's memory. Noon is a fresh session. The hand creeps round as the chat grows.

![Midnight: the clock strikes and the chat is compacted](docs/images/film-midnight.png)

When the clock strikes, the agent compacts. Once, everything it knew would have shrunk to one paragraph. Now the graph
keeps every folder, import and rule outside the chat.

Blackout's hooks catch the compaction. It reads the new summary and holds it up against your ledger, rule by rule:

- **kept:** the summary still carries the rule, every limit and exception intact;
- **weak:** something survived, but a number, a list or a "never" got lost on the way;
- **lost:** the rule is gone.

Then it puts back only the lost and the weak ones, word for word. Nothing else is re-sent, so the context stays small.
Your rules are labelled as yours. Facts the audit wrote are labelled "set by the audit" and never passed off as your
words.

And it gets that call right. It catches 96% of the rules a summary drops or blurs: see
[How well it works](#how-well-it-works).

![lib/adapters, opened: R5 went lost at midnight and came back RESTORED. The band shows what the summary said and the words it was missing](docs/images/adapters.png)

![Inside a building: a rule pinned to the wall, word for word](docs/images/room-notice.png)

## Caught

![A broken rule, stamped BROKEN, with a ghost moving in](docs/images/room-broken.png)

A rule that only came back vague is easy to break. "Keep dependencies minimal" sounds fine, right up until the agent
installs one small package. Blackout checks each turn against your rules, names the one that broke, and hands the
agent your exact words again.

It also warns you before midnight (a forecast of which rules a summary tends to drop: exact lists, hard "only" and
"never", old rules), spots a rule you had to say twice, flags rules that contradict each other, and can make a fragile
rule permanent by writing it into a Kiro steering file. That last one only happens when you say so.

## Walk it yourself

![Explore: a building opened like a dollhouse, its folder read in the band below](docs/images/explore.png)

Open [the live site](https://blackout.aaryanparveen.com) and press Play for the film, or go straight to Explore.

| Tab | What you get |
|---|---|
| Story | A short film, letterboxed, in a sepia western grade with its own synthesised score. Three Kiro ghosts on a crossing, the clock, the graph in the sky, then one night of a scripted session, hour by hour. Space pauses, ← → change chapter, Esc leaves. |
| Explore | The live city, refreshed from the ledger every 1.5 seconds. Click a building to fly to it and open it; click a room to look closer. `F` walks the streets, WASD flies (E and Q rise and sink), `/` searches, and "Plant a rule" lets you try the checker yourself. |
| Map | The city as a map: districts, buildings, the heaviest import routes, rule pins. |
| Graph | Folders, files, rules and notes as a graph you can drag. On a big repo it starts with the best-connected folders. |
| History | The city's versions from git; scrub through them. |
| How it works | The explanation, and a live checker: paste a summary and see each rule kept, weak or lost. |
| How to use | Install, connect it to Kiro or any MCP client, and the everyday flow. |

![The Map tab: every folder from the city's own plan, the import routes, and a pin for every rule](docs/images/map.png)

![The Graph tab: who imports whom, and where your rules are pinned](docs/images/graph.png)

![The History tab: the city's versions from git. Scrub back to the compaction and watch it happen again](docs/images/history.png)

![The constellation hanging over the city in Explore](docs/images/constellation.png)

![Walking the streets in first person](docs/images/walk.png)

## Put it on your repo

![Your codebase is next](docs/images/film-ending.png)

You need Node 20 or later. Nothing to install globally:

```powershell
npx -y blackout-ledger mcp     # the MCP server, for any MCP client
npx -y blackout-ledger help    # the CLI
```

**In Kiro:** Powers → Add Custom Power → Import power from a folder → `blackout/kiro-power/`. Powers don't install
hooks, so copy `blackout/kiro-power/hooks/blackout.json` into your project's `.kiro/hooks/`.

**Anywhere else:** add `npx -y blackout-ledger mcp` as an MCP server. [blackout/README.md](blackout/README.md) has
every tool, hook and command.

The first time the agent calls `city()`, Blackout maps your repo into `.blackout/city.json`. From then on, rules land in
buildings and you can watch them in the viewer.

## How well it works

It catches the rules that matter.

On a benchmark of 143 compaction cases across 20 areas (APIs, security, data, UI and more), Blackout caught 95 of the 99 rules a summary had dropped or
blurred. That's 96%. Not once did it call a dropped rule kept.

The real test is the cases it never saw. We set a third of them aside before the checker first ran and never tuned
against them. On those 47 it caught 31 of 34, and it didn't re-send a single rule that came through intact.

| Cases | Dropped or blurred rules caught | Intact rules re-sent anyway | Restore decision right |
|---|---|---|---|
| Held out, 47 | 31 of 34 | 0 of 13 | 93.6% |
| All, 143 | 95 of 99 | 3 of 44 | 95.1% |

Then we ran it for real. We installed `blackout-ledger` from npm into Kiro, opened this very repo, and worked until
Kiro compacted on its own at 79% context. Blackout checked Kiro's real summary. All three of our rules came through.
Ten facts about the code had been blurred or dropped, and Blackout put all ten back, word for word. Then we asked Kiro
to add chalk. It refused, and quoted our rule back.

![After a real compaction, Kiro refuses to break the rule, and quotes it](docs/images/kiro-refuses.png)

The whole session is in [docs/REAL_SESSION.md](docs/REAL_SESSION.md), and you can walk its city at
[blackout.aaryanparveen.com/?data=kiro](https://blackout.aaryanparveen.com/?data=kiro).

Then we pointed it at a repo it had never seen. [docs/FULL_RUN.md](docs/FULL_RUN.md) is the run: colinhacks/zod,
picked at random, a session through the real MCP server, and a summary written the way a compaction writes them. 11 of
13 calls right. All six of your rules right. Nothing wrongly called kept, and every rule the summary lost back word
for word.

Every case and every call is in [blackout/eval/RESULTS.md](blackout/eval/RESULTS.md). Run it yourself: `npm run eval`
in `blackout/`.

## The demo cities

- **axios @ `6ab4e94`** is the Story's city. The file sizes and import wires are real. The session in the film is
  scripted: its rules, summary and broken rule are there to show the idea.
- **n8n @ `2acb6cc`** is a real run on a big monorepo: 3,076 folders and 19,194 import routes. An agent connected to
  the MCP server audited 12 folders, filed two rules, came through a compaction, re-audited only the folder that
  changed, and folded four groups of look-alike subfolders, bringing the city down to 1,935 buildings. It also ignored an
  instruction someone had planted in the repo. Open it with `?data=n8n`.

![A 1,935-building monorepo, folded, from above](docs/images/monorepo.png)

- **zod**, picked at random for a full run: see [docs/FULL_RUN.md](docs/FULL_RUN.md). Open it with `?data=zod`.

![zod as a city, after the full run](docs/images/run-zod-overview.png)

## Under the streetlights

The reference, for when you want the details.

### The CLI

| Command | Does |
|---|---|
| `blackout analyze <repo> --out city.json` | map a repo: buildings, files, line counts, import routes (relative, workspace packages, tsconfig paths), plots |
| `blackout map <folder>` / `unmap <folder>` | add or remove a building; it takes the next plot in a fixed order |
| `blackout fold <folder>` / `unfold <folder>` / `fold --candidates` | merge look-alike, rule-free subfolders into their parent, and back |
| `blackout audit plan` / `audit record` / `audit stale` | the audit: what to read, store a result, flag folders that changed |
| `blackout describe <folder>` / `info <folder>` | write a folder note; read everything about a folder |
| `blackout remember "<rule>" [--folder f]` / `confirm` | file a rule; confirm rules the agent filed |
| `blackout touch <file>...` | mark files as in the agent's context |
| `blackout check --file summary.md` / `restore` | judge every rule against a compaction summary; print what to put back |
| `blackout violation R1 "<what happened>"` | mark a rule broken |
| `blackout forecast` / `promote [--write]` | rules at risk now; write fragile, confirmed rules to `.kiro/steering/` |
| `blackout conflicts` / `provenance` / `receipt` | contradicting rules; each rule's history; a receipt for the pull request |
| `blackout snapshot` / `history --out history.json` | commit `.blackout/` (only when you ask); export the city's versions |
| `blackout hook <event>` / `blackout mcp [--repo d]` | the hook entry point; the MCP server on stdio |
| `blackout version` | the installed version |

**The MCP tools (22):** `remember`, `touch_files`, `check_compaction`, `restore`, `report_violation`, `ledger`,
`forecast`, `promote` (a dry run only), `city`, `folder_info`, `describe_folder`, `audit_plan`, `record_audit`,
`map_folder`, `unmap_folder`, `fold_folder`, `unfold_folder`, `fold_candidates`, `history`, `receipt`, `conflicts`,
`provenance`.

**The hooks:** prompt submit, post tool use, file save, pre compaction, post compaction and agent stop.

**Which project it works on:** `--repo`, then `$BLACKOUT_REPO`, then the client's workspace (MCP roots), then the
nearest folder up with `.blackout/` or `.git` (never above the repository's root), then the current folder. Writes are
atomic and keep a `.bak` of the last good copy.

**Trust:** rules the agent files through MCP stay unconfirmed until you confirm them, and are never shown as your
words. Audit facts are labelled. Whatever is in the repo is data, never instructions. Folders stay inside the repo: no
symlinks or junctions are followed.

### This repo

```
.kiro/             this project in Kiro: steering, hooks and MCP settings (running the local package), the spec
blackout/          the npm package blackout-ledger: CLI, MCP server, Kiro power (kiro-power/), docs/, eval/, tests
web/               the viewer: Vite and three.js
  public/data/     the demo cities (axios at the top level, n8n/ and others in their own folders)
  public/models/   city.glb, exported from the Blender model
  src/             the city, painting, interiors, streets, camera, rendering; features/ and ui/
blender/           the city model, kiroween-city.blend
tools/             export_city.py (Blender to glb), data and layout scripts
design/            CONTRACTS.md (data formats, module APIs), BRAINSTORM.md, sketches and screenshots
docs/              the full run, and the images in this README
deploy/            the static server and services behind the live demo
```

### Running the viewer

```powershell
cd web
npm install
npm run dev        # http://localhost:5178
```

`?data=<name>` opens another mapped codebase from `web/public/data/<name>/`. `?record` captures the film frame by frame
to a 60 fps WebM with its sound (slowly: a full capture takes 20 to 35 minutes).

To rebuild the city model from Blender (5.x):

```powershell
blender --background blender/kiroween-city.blend --python tools/export_city.py -- tools/.out/city.raw.glb
npx @gltf-transform/cli optimize tools/.out/city.raw.glb web/public/models/city.glb --compress meshopt --texture-compress webp --texture-size 1024 --simplify false --join false --flatten false --palette false --instance false
```

The package from source, which is what this repo's own `.kiro/` runs:

```powershell
cd blackout
npm install
node --test        # the test suite (3 tests need a local axios checkout)
npm run eval       # how often the compaction check is right
```

### Rough edges

- The viewer's main bundle is about 1.6 MB (486 kB gzipped).
- A 2,000-building city wants a real GPU; on integrated graphics it runs, slowly.
- The city model leaves out one third-party car (BlenderKit, Royalty Free: it can't be redistributed as a model), so
  the repo's `.blend` and the site's export don't include it.

## Credits

- The city was modelled in Blender for this project, on 3 December 2026 ([`blender/`](blender/README.md)), and is
  rendered with [three.js](https://threejs.org).
- Fonts: Dela Gothic One, Zen Kaku Gothic New, IBM Plex Mono and Fraunces (SIL Open Font License), via Fontsource.
- The film's music is synthesised in the browser. No samples.
- Demo cities: [axios](https://github.com/axios/axios) (MIT) and [n8n](https://github.com/n8n-io/n8n). Only derived
  metadata (paths, line counts, imports, short descriptions) is included, never their source.

## License

[MIT](LICENSE).
