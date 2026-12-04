# Blackout

**See which of your instructions a coding agent lost, and put them back.**

Long agent sessions get compacted, and the summary quietly drops the rules you gave. Blackout files every rule under the
folder it governs, checks each compaction against that ledger, and puts back only what was lost, word for word. It
keeps your codebase as a graph the agent can ask instead of re-reading, and draws it all as a haunted city.

- **Live demo:** [blackout.aaryanparveen.com](https://blackout.aaryanparveen.com) (the Story plays a short film first)
- **Package:** [`blackout-ledger`](https://www.npmjs.com/package/blackout-ledger) on npm ([its README](blackout/README.md)): an MCP server, CLI, hooks and Kiro power
- **Source:** [github.com/aaryanparveen/blackout](https://github.com/aaryanparveen/blackout)
- **Kiroween 2026:** Costume Contest
- **License:** [MIT](LICENSE)

See [Status](#status) for what is finished.

## The problem

Long Kiro sessions run out of context, so Kiro *compacts* them: older turns are replaced by a summary. Rules you gave
early ("no new runtime dependencies", "only retry idempotent methods") can come out of that summary shortened,
paraphrased, or gone, and nothing tells you which. The agent then breaks a rule you thought it knew.

## What Blackout does

1. **Maps the codebase.** Every folder becomes a building, and every file a rooftop structure sized by its lines.
   Imports between folders become wires.
2. **Audits each folder.** A read-only subagent reads a folder and writes what it contains (two or three sentences). It
   also writes up to five *compaction rules*: facts about that code that must survive a compaction. Folders are
   re-audited when their files change.
3. **Keeps a ledger.** Every rule, constraint or decision you give the agent is filed under the folder it governs.
4. **Checks every compaction.** It reads the new summary and marks each rule *kept*, *weak* (only a paraphrase
   survived) or *lost*.
5. **Restores surgically.** Only the lost and weak rules go back, word for word. Your rules are labelled as yours. Audit
   facts are labelled "set by the audit" and never passed off as your words.
6. **Catches breakage.** After each turn it checks the agent's changes against the ledger and names the rule that broke.
7. **Warns before it happens.** A forecast scores each rule on what summaries tend to drop (lists of exact values, hard
   "only"/"no", old rules) and lists the ones at risk. It is a heuristic and says so.
8. **Makes fragile rules permanent.** Rules that were lost, weakened twice or broken can be promoted, word for word,
   into Kiro steering files scoped to their folder. Promotion happens only with your confirmation.
9. **Notices more.** It spots a rule you have to say again (an unrecorded loss) and rules that contradict each other,
   and keeps a receipt of the session for the pull request.

It plugs into Kiro through hooks (Prompt Submit, Post Tool Use, file save, Pre Compaction, Post Compaction, Agent Stop)
and an **MCP server**, so the model files rules itself and they land in the right building. The same server ships as a
**Kiro power**, and works with any MCP client. The map, notes and ledger live in `.blackout/` in your repo, so git versions
them.

## The city

The ledger is shown as a city built from the codebase: a toon-shaded Japanese street at dusk, modelled in Blender, that
grows to fit any repo. Buildings past the eight hand-modelled ones are generated from the same designs.

| In the city | Means |
|---|---|
| A building | a mapped folder; a new folder rises in place, an unmapped one sinks |
| Its height | the rooms it holds: a lobby, one room per rule, one workroom per eight files |
| A rooftop structure | a file, sized by its lines; the rest fold into one labelled tank |
| A wire between roofs | imports between two folders, thicker with more imports |
| The lobby notice | one line about what the folder is: the audit, or the code's own summary |
| A paper notice in a room | a rule; a carved stone plaque is a steering rule that never falls |
| A torn notice, words struck in red pencil | a rule that survived only as a paraphrase, showing what the summary dropped |
| Tape strips and a RESTORED stamp | compactions the rule came through, and its restores |
| A notice curling at the corner | a rule at risk as the context fills |
| A Kiro ghost carrying a page | the agent reading a file in that building |
| The street clock | the context meter; midnight is the compaction |
| Fog and drizzle | context pressure building toward midnight |
| The lights going out street by street | the compaction itself |
| A red room, a WANTED poster | a rule the agent just broke |
| A red string between buildings | two rules that contradict each other |
| The graveyard | one stone per compaction, engraved with what it lost |
| Pale moons beside the red one | compactions so far |
| Misted buildings | the rest of the city: folders not mapped |

Buildings open like a dollhouse to show their rooms. Click a room to look closer. Everything is painted in one style:
canvas-painted facades, roofs and interiors with ink line work, toon shadows and screen-space outlines.

### The camera

The camera borrows a perspective trick from a reference clip. A small foreground cast (a utility pole, a sign pole, the
agent's car, a railing) is rearranged for every shot so the frame composes as one flat image. The two poles stay pinned
at the same screen position while the background swings between worm's-eye views, flat telephoto elevations and
one-point street views. Two pieces of lettering are anamorphic:
- **KIRO:** four floating letters line up into one word from the opening view.
- **FORGOTTEN:** in red, it locks into place across the moon during a compaction.

## The viewer

| Tab | What it shows |
|---|---|
| Story | A short film, about four minutes, full screen and letterboxed, in a sepia western grade with its own synthesised score. A prologue asks how often your agent has compacted on you, then a ghost walks right up to the lens and backs away onto the clock (the agent's memory). The camera rises to the code's graph drawn in the sky, coloured by district, and tilts down as each star sinks into its building, while three Kiro ghosts play in the background. Then one night of a scripted session, hour by hour: rules filed, files read, compaction at midnight, two rules restored, a paraphrased one broken and caught. Space pauses, ← → change chapter, Esc leaves. |
| Explore | The live city, read from the ledger every 1.5 s. It opens close on the busiest street. Click a building (or a room, or the clock) to fly there; buildings in front of an open one go slightly see-through. A folder the audit has read leads with its description and details. `F` walks the streets in first person, WASD flies (E and Q rise and sink), `/` searches with a searchlight, and "Plant a rule" tries the checker in an in-browser sandbox. The code's graph hangs directly above the city as a constellation, a star over each building, coloured by district; click a star to open it in the Graph tab. |
| Map | 2D code cartography: districts taken from the data, buildings, the strongest import routes, rule pins. |
| Graph | A graphify-style graph of folders, files, symbols, rules and notes. Weighted import edges, nodes you can drag, search with `/`. On a big repo it shows the best-connected folders first, with "show all". |
| History | The map's versions from git; scrub through them. |
| How it works | The explanation, and a live checker: paste a summary and see each rule kept, weak or lost. |
| How to use | Install, connect it to Kiro (or any MCP client), and the everyday flow. |

The band below the picture collapses with its chevron or `B`.

`?data=<name>` shows another mapped codebase from `web/public/data/<name>/`. `?data=n8n` is n8n, audited and folded by
an agent through the MCP server (below). `?record` captures the Story frame by frame to a 60 fps WebM, plus a WAV of its sound.

## The demo codebases

- **axios @ `6ab4e94`** is the Story's city. File sizes are real line counts and wires are real import routes. **The
  session in the Story is scripted**: its rules, summary and violation are illustrative.
- **n8n @ `2acb6cc`** is a real run. Blackout maps it to 3,076 buildings and 19,194 import routes. An agent connected to
  the MCP server then:
  - audit 12 folders, with details
  - file two rules, survive a compaction, and re-audit only a changed folder
  - fold four groups of look-alike, rule-free subfolders, bringing the city down to 1,935 buildings

  It also ignored an instruction planted in the repo.

## Repository

```
.kiro/             this repo in Kiro: steering, hooks and MCP settings (running the local package), the spec
blackout/          the npm package blackout-ledger: CLI, MCP server, Kiro power (kiro-power/), docs/, tests
web/               the viewer: Vite + three.js r187
  public/data/     city.json, notes.json, ledger.json, history.json (axios), n8n/ (the n8n run)
  public/models/   city.glb, the cleaned Blender export
  src/             city, painting, interiors, district, streets, camera, rendering
  src/features/    one file per feature (street life, weather, graveyard, checker, …), loaded by main.js
  src/ui/          band, map, graph, history
tools/             export_city.py (Blender → glb), data and layout scripts, font conversion
design/            CONTRACTS.md (data formats, module APIs), BRAINSTORM.md, brainstorm and UI screenshots
deploy/            the static server and service files for the live demo
```

## Running it

```powershell
cd web
npm install
npm run dev        # http://localhost:5178
```

Rebuild the city model from the Blender source (Blender 5.x):

```powershell
blender --background blender/kiroween-city.blend --python tools/export_city.py -- tools/.out/city.raw.glb
npx @gltf-transform/cli optimize tools/.out/city.raw.glb web/public/models/city.glb --compress meshopt --texture-compress webp --texture-size 1024 --simplify false --join false --flatten false --palette false --instance false
```

### The Blackout CLI and MCP server

From npm (Node 20+), nothing to install globally:

```powershell
npx -y blackout-ledger help                        # the CLI
npx -y blackout-ledger mcp                         # the MCP server (stdio), for any MCP client
```

In Kiro, import `blackout/kiro-power/` as a power (Powers, Add Custom Power, Import power from a folder) and copy its
`hooks/blackout.json` into `.kiro/hooks/`. [blackout/README.md](blackout/README.md) has every client, tool and hook.

From source, which is what this repo's own `.kiro/` runs:

```powershell
cd blackout
npm install
node --test                                        # the test suite
node bin/blackout.mjs help
```

| Command | Does |
|---|---|
| `blackout analyze <repo> --out city.json` | map a repo: buildings, files, line counts, import routes (relative, workspace packages, tsconfig paths), plots |
| `blackout map <folder>` / `unmap <folder>` | add or remove a building; it takes the next plot in a fixed order |
| `blackout fold <folder>` / `unfold <folder>` / `fold --candidates` | merge look-alike subfolders that carry no rules into their parent's building, and back; list what could be folded |
| `blackout audit plan` / `audit record` / `audit stale` | the audit: folders to audit (with the subagent prompt), store one, flag changed ones |
| `blackout describe <folder>` / `info <folder>` | write a folder note (summary, signs, design); read everything about a folder |
| `blackout remember "<rule>" [--folder f]` / `confirm` | file a rule; confirm rules the agent filed |
| `blackout touch <file>...` | mark files as in the agent's context |
| `blackout check --file summary.md` / `restore` | classify every rule against a compaction summary; print what to put back |
| `blackout violation R1 "<what happened>"` | mark a rule broken |
| `blackout forecast` / `promote [--write]` | rules at risk now (heuristic); write fragile, confirmed rules to `.kiro/steering/` |
| `blackout conflicts` / `provenance` / `receipt` | contradicting rules; each rule's history; a markdown receipt for the PR |
| `blackout snapshot` / `history --out history.json` | commit `.blackout/` (only when you ask); export the map's versions |
| `blackout writeup` | draft a "How we used Kiro" section from what is on disk |
| `blackout hook <event>` / `blackout mcp [--repo d]` | the Kiro hook entry point; the MCP server on stdio |
| `blackout version` | the installed version |

**MCP tools (22):** `remember`, `touch_files`, `check_compaction`, `restore`, `report_violation`, `ledger`, `forecast`,
`promote` (a dry run only), `city`, `folder_info`, `describe_folder`, `audit_plan`, `record_audit` (with details),
`map_folder`, `unmap_folder`, `fold_folder`, `unfold_folder`, `fold_candidates`, `history`, `receipt`, `conflicts`,
`provenance`.

**Which project.** `--repo`, then `$BLACKOUT_REPO`, then (the server) the client's workspace through MCP roots, then
the nearest folder up with `.blackout/` or `.git` (never above the repository's root), then the current folder. Writes are atomic and keep a `.bak` of the
last good copy; `.blackout/` gets its own `.gitignore` for backups, locks and temp files.

**Trust.** Rules the model files through MCP are stored unconfirmed and never presented as yours. Audit rules are
labelled. Repository contents are data, never instructions. Folders are confined to the repo: no symlinks or junctions
are followed.

The Kiro power is in `blackout/kiro-power/`, in both of Kiro's layouts: Agent Plugins (`plugin.json`, `mcp.json`,
`dev.kiro/INSTRUCTIONS.md`, `dev.kiro/steering/`) and the older `POWER.md` with `steering/`. Powers do not install hooks,
so `hooks/blackout.json` is a template for `.kiro/hooks/`. Its triggers (`UserPromptSubmit`, `PostToolUse`,
`PostFileSave`, `PreCompact`, `PostCompact`, `Stop`) follow kiro.dev's hook documentation; the one detail still assumed is
the field that carries a saved file's path.

**This repo in Kiro.** `.kiro/` holds the project's steering, a spec (`.kiro/specs/blackout/`: requirements, design and
tasks for the system as built), and hooks and MCP settings that run the local package (`node blackout/bin/blackout.mjs`),
so run `npm install` in `blackout/` first.

## Status

- **Working:**
  - the npm package `blackout-ledger` (CLI, MCP server with 22 tools, hooks, Kiro power), tested from a
    packed tarball in a clean folder; the test suite passes (`node --test`; 3 tests need a local axios checkout)
  - mapping any repo with no building limit, including live growth through `map_folder`, auto-mapping and folding
  - audits with details and compaction rules, map history in git
  - every viewer tab, first-person walking, street life, and the features listed above
  - the n8n run: mapped, audited and folded through the MCP server
- **Performance:**
  - **n8n:**
    - the full 3,076-building map on an Intel UHD: the overview went from 0.9 to 57 fps
    - the folded 1,935-building map on an RTX 4060: about 130–160 fps in the first view and the overview
    - both measured with the live feed paused
  - **How:**
    - far blocks switch to coarse unoutlined copies
    - import wires are capped at the 40 heaviest routes and drawn in one call
    - resolution scales with frame time
    - idle views drop to 12 fps, and tabs with no 3D draw nothing
  - **Memory, folded n8n:**
    - JS heap 569 → 346 MB
    - live canvases 326 → 66 MB
    - GPU 637 → 546 MB
    CPU copies are freed after upload, and at most 4 building interiors are kept.
- **Known rough edges:**
  - the main bundle is about 1.6 MB (486 kB gzipped)
  - the folded n8n city still renders at about 39 ms a frame on an Intel UHD (headless), so very big repos want a real
    GPU
  - `?record` renders slowly (2.5–5 frames a second in testing), so a full Story capture takes 20–35 minutes. It paints
    the Story's notes and subtitles into every frame.
- **The city model** is in the repo as [`blender/kiroween-city.blend`](blender/README.md), modelled in Blender on
  3 December 2026. A third-party low-poly car (BlenderKit, Royalty Free licence, which doesn't allow redistributing the
  model itself) is left out of that copy and out of the site's export.

## Credits

- City modelled in Blender for this project ([`blender/`](blender/README.md)); rendered with [three.js](https://threejs.org).
- Fonts: Dela Gothic One, Zen Kaku Gothic New, IBM Plex Mono and Fraunces (SIL Open Font License), via Fontsource.
- The Story's music is synthesised in the browser; there are no samples.
- Demo codebases: [axios](https://github.com/axios/axios) (MIT) and [n8n](https://github.com/n8n-io/n8n). Only derived
  metadata (paths, line counts, imports, summaries) is included, never their source.

## License

[MIT](LICENSE). The demo data derived from axios (MIT) and n8n keeps only metadata, never their source.
