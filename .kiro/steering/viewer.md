---
inclusion: fileMatch
globs: "web/**,tools/**"
---

# Blackout viewer – detailed contracts

This file is the working reference for anyone editing the web viewer (`web/`). The canonical source for data schemas is `design/CONTRACTS.md`. For module ownership see the ownership table at the bottom of this file.

## Stack and conventions

- **Vite + vanilla JS + three.js r187.** No React, no framework, no TypeScript. No build step for `blackout/`.
- Dev server: `npm run dev` from `web/` → `http://localhost:5178`. The vite config allows `fs.allow: [".."]` so the viewer can import `blackout/src/forecast.mjs` (pure, no deps) directly.
- One entry point: `web/src/main.js`. Feature modules are loaded via `import.meta.glob("./features/*.js", { eager: true })`. Nobody edits `main.js` to add a feature; a new file in `features/` is enough.
- No scroll-driven modes. One fixed screen. The 3D picture never sits under text — text lives in the band below or in an overlay page.
- Tabs: **Story** · **Explore** · **Map** · **Graph** · **History** · **How it works** · **How to use**. Data attributes: `data-tab="story"` etc.
- URL params: `?data=<name>` loads from `web/public/data/<name>/`. `?record` captures Story to WebM + WAV. `?sound=1` turns on sound after the first click (for recording).

## Data files and polling

| File | Generator | Polled by | Interval |
|---|---|---|---|
| `web/public/data/city.json` | `blackout analyze` | viewer, on `rev` change | 1.5 s |
| `web/public/data/ledger.json` | MCP server / CLI | viewer | 1.5 s |
| `web/public/data/notes.json` | MCP server / CLI | viewer | 1.5 s |
| `web/public/data/history.json` | `blackout history` | History tab on open | once |
| `web/public/data/n8n/{city,ledger,notes}.json` | agent audit run | `?data=n8n` | same |

The viewer checks `city.rev` (the second JSON key) and `updatedAt` before triggering a full parse. Polling happens on Story, Explore and History tabs; Map, Graph, How it works and How to use draw no 3D and do not poll.

## Module APIs (source of truth: `design/CONTRACTS.md` §2)

### `city.js`

- `await loadCity(scene, base, cityData)` → `city`
- `city.buildings: Map<path, Building>` where `Building = { path, kind: 'hero'|'district', node, box, frame, roof, interior|null, open(amount) }`. Every mesh in a building has `userData.building = path` so a raycast hit resolves to a building.
- `city.applyLedger(ledger)`: diffs and rebuilds only rooms whose rules changed.
- `city.applyNotes(notes)`: applies facade overrides from notes.json.
- `city.applyCityData(data)`: diffs folders against what is built, calls `district.place` / `district.remove`.
- `applyCityState(city, state, dt, time, camera)`: drives every frame. State keys are folder paths:
  - `state.rules: { [id]: state }` — rule states (lit, weak, lost, broken, restored)
  - `state.files: { [path]: true }` — files in the agent's context
  - `state.open: { [folder]: true }` — open cutaways
  - `state.links: ["lib/core-lib/helpers"]` — active import wires
  - `state.night: bool`, `state.blackout: bool`, `state.forgotten: bool`
  - `state.ghost: { folder, rule }` — ghost's current location
  - `state.kiro: bool`
  - `state.meter: number | null` — 0–100 context fill; null = unknown
  - `state.forecast: { atRisk: [id], rules: [...] }` — from `blackout/src/forecast.mjs`
  - `state.atRisk: [id]` — shorthand used by the clock feature
- `city.settling`: true while lights, cutaway, notices, broken-rule ghost or FORGOTTEN letters are still moving. Used by the frame budget to stay at full rate.
- `city.viewPx: number` — drawing buffer height, set by frame-budget.js for half/full room resolution decisions.
- `city.repaintRooms()`: called on `webglcontextrestored`.
- `city.clock` — attached by `main.js` after `createClock()`; `feature-clock.js` reads it.

### `director.js` and `shots.js`

- `director.go(shot)` — instant cut (0.6–0.9 s in Story)
- `director.flyTo(shot, { duration })` — smooth flight, default ~1.2 s (Explore)
- `director.enableOrbit(target)` / `director.disableOrbit()` — drag to orbit, right-drag / two-finger to pan, wheel to dolly, clamped above ground and inside city
- `director.busy` — true while a cut or flight is in progress; wakes the frame loop
- Pacing: Story cuts 0.6–0.9 s, holds 3–4 s. The pinned-foreground trick (see `steering/camera.md`) is Story-only.
- `shots.js` exports `buildShots(city, director)` → `{ [id]: shot }` and helpers `buildingShot(building)` (flat elevation of its cutaway) and `overviewShot()`. The file is created before anything else in the camera area's work so imports never break.
- `clockShot(clock, aspect)` from `feature-clock.js` returns a flat telephoto elevation of the dial; added to `shots` in `buildShots` as `"clock"`.

### Feature module API (`web/src/features/*.js`)

`main.js` calls `import.meta.glob("./features/*.js", { eager: true })`. Each feature exports `create(ctx)` and returns any of:

- `update(state, dt, time)` — called every drawn frame after `applyCityState`. `state` is the full city state.
- `onTab(name, from)` — on a tab change.
- `onLedger(ledger, ix, risk)` — on a new resolved ledger (ix is `ledgerIndex(ledger, data)`, risk is `forecast(ledger, { city: data })`).

**`ctx` contents:**

| Key | Type | Contents |
|---|---|---|
| `THREE` | module | three.js |
| `scene` | Object3D | the root scene |
| `camera` | PerspectiveCamera | main camera |
| `renderer` | WebGLRenderer | |
| `canvas` | HTMLCanvasElement | |
| `pipeline` | object | post-processing passes |
| `base` | string | URL base for model loads |
| `reduced` | bool | true when the browser prefers reduced motion |
| `city` | City | from `loadCity` |
| `data` | object | parsed city.json |
| `director` | Director | |
| `cast` | object | foreground props |
| `shots` | object | all shots |
| `world` | object | ground, sky, fog |
| `band` | Band | UI band below the canvas |
| `map` | Map | 2D map tab |
| `graph` | Graph | graph tab |
| `history` | History | history tab |
| `sound` | Sound | from `createSound()` |
| `tab` | getter | current tab name |
| `ledger` | getter | latest ledger |
| `ix` | getter | latest ledgerIndex result |
| `risk` | getter | latest forecast result |
| `selected` | getter | selected building path or null |
| `hover` | getter | hovered building path or null |
| `focus(path)` | function | fly to and select a building |
| `overview()` | function | fly to overview shot |
| `setTab(name)` | function | switch tab |
| `page(name)` | function | returns the DOM element of a tab page |
| `loop` | FrameLoop | see frame loop below |

**Isolation rules:**
- A feature that throws is logged and that hook is switched off; nothing else breaks.
- A feature brings its own CSS (`import "./x.css"`), mounts its own DOM inside `ctx.page(...)` or the stage, and never restyles another module's elements.
- No side-panel overlays, no floating HTML labels. Text belongs in the band or painted into the world (toon style, ink outlines).

### Frame loop (`ctx.loop`, `features/frame-budget.js`)

Modes: `"full"` (every display frame) · `"idle"` (12 fps ambient; `dt` is real interval, max 0.1 s) · `"off"` (loop stopped).

| Trigger | Mode |
|---|---|
| Story playing | full |
| Camera moving or in a cut | full |
| Input anywhere on page | full (1.5 s wake) |
| Tab change, new ledger | full (1.5 s wake) |
| `city.settling` | full |
| `district.busy()` or district frame > 5 ms | full |
| New geometry or texture on GPU | full |
| Idle, nothing animating | idle |
| Map, Graph, How it works, How to use, hidden tab | off |

API for features:
- `ctx.loop.wake(reason, ms = 1500)` — full rate for ms. Use for one-off changes (click, new ledger, repaint).
- `ctx.loop.busy(name, on)` — hold full rate while `on`. Call from `update()` with the live condition. Release when done; never leave a held loop.
- `pause()`, `resume()`, `step(dt)` — for `features/record.js`.

### Rendering rules

- **Dynamic resolution.** `render.js` reads frame intervals. While idle the scale is locked; after 40 full-rate frames it is handed back.
- **Resizes** draw a frame at once (a resize clears the canvas).
- **Rooms at half size first.** Each room and notice is painted at half size, then at full size once the camera is close enough. `room.res` is `0.5` or `1`. `city.viewPx` is set each frame by frame-budget.js.
- **Canvases freed on upload.** Once `texture.onUpdate` fires, the canvas is shrunk to 0×0. After a lost context, `city.repaintRooms()` rebuilds them. Nothing re-uploads an existing room texture: a repaint creates new canvases and textures.
- **Cutaways kept.** At most 4 open besides the Story's. The longest-closed one is freed. The Story's cutaways are only in the folders its rules are filed in.
- **Blender buildings in the way.** In Explore and History a hero building between the lens and an open facade eases see-through with a 4×4 ordered dither (~22% pixels dropped, marked as mist so ink skips them). It qualifies only if a footprint sample sits ≥ 1.2 m inside the camera–facade triangle. Neighbours beside the open building stay solid.
- **Far views / overview** must be cheap on an integrated GPU: dynamic resolution, reduced-resolution post-processing, impostors or merged blocks, shadows limited to near casters, no per-frame work for sub-pixel objects.
- **Main bundle target:** ~1.5 MB (456 kB gzipped).

### Unused buildings

A building with no rules in the ledger and no file in context has every room empty, dark, and cobwebbed (cobwebs, dust, sheet over furniture). Windows are unlit. Unmapped hero slots and filler blocks around the mapped area render but sit inside heavy fog: desaturated, sunk into mist, not pickable, no signs. Mapped buildings stay clear.

### Generated buildings (`district.js`, `layout.js`)

Every plot past 8 is generated algorithmically from the set of archetypes (shophouse, tower, station, library, workshop, warehouse, lab, shrine…). Parameterised by folder data: lines set height and floors, files set bays, `design`/`theme` picks the archetype, weight sets prominence. Seeded by folder path so the same folder always looks the same. Every generated building publishes `building.grid` (see CONTRACTS.md §2c).

**Height from rooms.** A generated building is as tall as the rooms it holds:
- Rooms = 1 lobby + 1 per rule (user and audit rules) + workrooms: 1 per 8 files up to 64 files, then `8 + ⌈6·log2(files / 64)⌉`. Workrooms grow with the log past 64 so a folder of thousands of files becomes a landmark tower, not a needle.
- Floors = `1 + ⌈(rooms − 1) / bays⌉`. Bays come from the plot width (2–6).
- Filing a rule through MCP adds a room; when the floors above are full, the building rises a storey in place. Hero buildings keep their modelled height.

**Scale targets:**
- axios (small): ~390 draw calls, 14 ms/frame.
- 1,000 buildings: ~440 draw calls, 23 ms/frame.
- n8n (3,076 buildings): ~480 draw calls, 34 ms/frame (RTX 4060). Street life under 3 ms/frame on Intel UHD.
- Far buildings batch per block with painted atlas fronts; wires, lamps and ghosts thin by distance.

## Room painting rules (CONTRACTS.md §2i Rooms)

- Notices: only the whole sheet is painted up front. Torn sheet, fallen corner, strike-through painted the first time the notice tears.
- A sheet's back is the front texture at 86% opacity (14% ink shows through), mixed in sRGB as the painted backs were.
- The BROKEN stamp is one shared texture.
- Interiors for district buildings are built lazily when first opened and evicted (least recently used), keeping a few. Geometry and materials are shared.

## `city.json` fields

```
repo: { name, commit, date }
folders[]: { path, files [[name, lines]], role, slot?, plot, fileCount, lines, dirs, weight, summary, summarySource,
             exports [[name, kind]], imports [[folder, n]], by: "analyze"|"map"|"auto-map" }
links: [[from, to, weight]]
rev: int
updatedAt: ISO
unmapped: [path]
folded: { [parent]: [children] }
foldCandidates: [{ folder, count, pattern }]
```

Rule of thumb: **folder paths are the building key everywhere**. The old short keys (`core`, `adapters`, etc.) map to their paths in CONTRACTS.md §1.

## `ledger.json` fields

```
session: ISO
rules[]: { id, folder, text, kind: "user"|"compaction", source, confirmed, state, weakKeep, createdAt, history, promoted? }
context: [path]
compactions[]: { at, kept, weak, lost, restored }
violations[]: { at, rule, note }
meter?: 0-100
updatedAt: ISO
```

Rule state ∈ `lit | weak | lost | broken | restored`. `weakKeep` = word indices that survived a paraphrase.

## `notes.json` fields

```
folders: { [path]: { summary?, sign?, tagline?, role?, signs?, design?, theme?, details?, updatedAt, by,
                     audit?: { contains, details, at, hash, by, model?, stale?, staleSince? } } }
updatedAt: ISO
```

## Viewer tabs in detail

| Tab | Key file(s) | Live 3D? | Notes |
|---|---|---|---|
| Story | `demo.js`, `demo-script.js`, `shots.js` | yes | Scripted axios session. `?record` enables frame-step capture. Notes and subtitles are painted into every frame. The Story explains itself with paper notes before the action and small notes during. No "Scripted session" label in UI. |
| Explore | `main.js` (orbit logic), `features/city-feed.js` | yes | Live ledger poll every 1.5 s. Click to fly. Press `/` for searchlight. Opens close on the most populated / audited / ruled block. |
| Map | `ui/map.js` | no | 2D code cartography: districts, buildings, import routes, rule pins. |
| Graph | `ui/graph.js` | no | Folders, files, symbols, rules, notes; weighted import edges; draggable nodes; `/` search. Above ~300 folders: degree/k-core cut by default, rule-bearing and in-context folders always kept. |
| History | `ui/history.js` | yes (scrub) | Map versions from git via `history.json`. Buildings appear/disappear, rooms and signs change. |
| How it works | `features/checker.js` | no | Explanation + live checker: paste a summary, see each rule kept/weak/lost. Runs real `blackout/src/text.mjs`. No "Back to the city" button. |
| How to use | `features/install.js` | no | Install, connect to Kiro or any MCP client, everyday flow. Install card with copy button. |

## Street-life features (`features/streetlife.js` and siblings)

- Kiro ghosts drift along sidewalks, gather at buildings in context, scatter at compaction.
- Streetlights line every street (generated blocks included). Must hold through every shot (perspective changes must not break lamps or their glow).
- Flicker: street lamps, some window lights, lanterns.
- At compaction: lights go out street by street (the blackout), come back on restore.
- Reads `city.streets` from `streets.js`: `{ segments: [{ a: [x,z], b: [x,z], width, sidewalk }] }`.

## The midnight clock (`web/src/feature-clock.js`)

- 7 m Victorian post clock, toon and ink style, on the pavement in front of `lib/core` ("Civic Hall"), facing up the street.
- One turn of the hour hand = one context window. `threshold` (default 85%) sits at twelve. 84% → 11:52.
- Dial: red eleventh hour, red moon at twelve, `CONTEXT` maker, window showing exact percentage.
- Hands only move forward. After compaction they sweep through midnight into the next day.
- `state.blackout` hold: stays at twelve, dial pulses red three times with the bell, face turns red.
- **Forecast plate:** from ten o'clock, if `state.atRisk` names rules, a plate drops open under the dial with a small bounce: `AT RISK R3 R5`. Folds away at midnight.
- `clockShot(clock, aspect)` → flat telephoto elevation in director's shot format.
- Every mesh: `userData.building = "clock"`. Clicking the clock shows context read in the band: % used, threshold, at-risk rules, last compaction.
- **One clock only.** No clock faces on buildings: no clock tower, no clock gable.

## Night sounds (`web/src/feature-sound.js`)

All WebAudio synthesis, no samples, no licensed music.

| Cue | Trigger |
|---|---|
| Church bell (3 tolls, 0.95 s apart) | midnight / compaction |
| Power drop | blackout |
| Paper flutter | a rule is lost |
| Pencil scrape | a rule is weakened |
| Drawing pin | rule filed or restored |
| Relay clicks | tool calls |
| Sour sting | broken rule |
| Theremin moan | ghost |
| Low drone | FORGOTTEN letters |
| Clock ticks (louder from 60%) | context filling |
| Wind at night, crickets at dusk | ambient |

Silent until the visitor turns it on (speaker button or M key). Choice persisted. `?sound=1` turns it on for recording. Scrubbing > 5 changes in one frame plays nothing.

## File ownership (source of truth: `design/CONTRACTS.md` §3)

| Owner | Files |
|---|---|
| backend | `blackout/**` (CLI, MCP, Kiro power, skill), `web/public/data/*.json` generation |
| data | `city.js`, `codebase.js`, `district.js`, `district-data.js`, `layout.js`, `dressing.js`, `exterior-paint.js`, `rooftops.js`, `links.js`, `interiors.js`, `room-paint.js`, `kiro.js`, `anamorph.js` |
| camera | `director.js`, `shots.js`, `foreground.js`, `demo-script.js` |
| UI | `main.js`, `index.html`, `style.css`, `demo.js`, `ui/**`, `render.js` (hooks only if needed) |
| street life | `features/streetlife.js`, `features/street-*.js`, `ghost.js` (keep `makeGhost()` API) |
| city extras | `features/{weather,graveyard,searchlight,moons,pulses,wanted,conflict-string}.js`, `sky.js` (moon phases only) |
| onboarding | `features/{checker,install,plant,sound-prompt,record}.js`, `feature-sound.js`, `demo-script.js`, `shots.js` (cold-open shot only) |
| backend extras | new `blackout/src/{receipt,restate,conflicts,writeup}.mjs`, new tests, `blackout/BRAINSTORM_INTEGRATION.md` |

Do not edit a file you do not own. Patches that need another owner's file go in `design/BRAINSTORM.md` under "Integration" for the owner to apply.
