---
inclusion: fileMatch
globs: "web/src/features/**,web/src/feature-*.js,web/src/sky.js,blackout/src/forecast.mjs,blackout/src/promote.mjs,blackout/bin/extras.mjs,design/BRAINSTORM.md"
---

# Blackout – brainstorm decisions and integration patches

This file captures the decisions made during the brainstorm session (`design/BRAINSTORM.md`), what was built, what patches still need applying to other modules, and what comes next. Written as working notes so anyone continuing the work does not have to re-read the full brainstorm document.

---

## Three directions, one chosen

We considered three directions and eliminated two:

**Direction 1 – Deeper Kiro (forecast, promote, PBT, more MCP tools):** Strong on Impact and Kiro usage depth, but invisible in the video unless the city shows it. No demo moment.

**Direction 2 – More spectacle (weather, traffic, graveyards, sound):** Strong on Design and Presentation, but risks theatre that carries no information, breaking product principle 4. A city-wide blackout effect that shows nothing real is decoration.

**Direction 3 – One story arc: warn → strike → heal (chosen):** Each pick is a working feature AND a visible beat in the demo video:
- **Warn.** The forecast names the rules the summary will likely drop. A plate drops open on the street clock: `AT RISK R3 R5`.
- **Strike.** The clock hits midnight, a bell tolls three times, power goes out street by street.
- **Heal.** The lost rules come back word for word. Fragile rules are promoted into Kiro steering so the next compaction cannot touch them — paper notices turn to stone in place.

This direction scores on all five criteria simultaneously: Impact (a real developer need), Kiro usage (forecast MCP tool, promote writing steering, the hook ordering), Design (the clock face, the plate, the bell), Innovation (forecast as a heuristic that explains itself, promoting to `fileMatch` steering), Presentation (the arc has a beginning, middle, and end in under 3 minutes).

---

## What was built (all in new files)

### 1. `blackout/src/forecast.mjs` – compaction risk forecast

**Status: complete. 6 property tests pass in `test/forecast-promote.test.mjs`.**

The module is pure (no I/O, no Node built-ins) so the browser viewer can import it directly. `forecast(ledger, { city })` returns `{ kind: "heuristic", note, rules, atRisk }`.

The scoring is a logit fed through a sigmoid. Starting at −1.6:

- **Enumeration (≥ 3 comma-separated items):** +1.3 to +1.9 depending on list length. Summaries flatten lists: `"GET, HEAD, OPTIONS, PUT, DELETE"` becomes `"standard HTTP methods"`. The list items become `fragile` word indices.
- **Literals (numbers, ALL_CAPS, camelCase identifiers, paths, backtick-quoted):** +0.25 per literal, capped at +1.0. These only survive a summary if copied exactly.
- **Code names (file stems and folder leaves from `codeNames(city)`):** +0.3 per match, capped at +0.9. `dispatchRequest` or `AxiosError` in a rule is a name the summary writer does not know to preserve.
- **Negation (no, never, don't, avoid, cannot…):** +0.5. Hard negatives are routinely softened to `"minimal"` or `"avoid"`.
- **Length (> 8 words):** +0.04 per extra word, capped at +0.4. Long rules have more to lose.
- **Out-of-context folder:** +0.6 when the rule's folder is not in `ledger.context`. Summaries compress what is not active.
- **Age rank (0–1, oldest = 1):** +0.4 × rank. The oldest rules have been carried the longest and are farthest from the recent conversation.
- **Past losses (n compactions that dropped this rule):** +0.8 per loss, capped at +1.6. A rule that was lost once will likely be lost again.
- **Past weakening (≥ 2 compactions paraphrased it):** +0.4 per weakening, capped at +0.8.
- **Promoted rules:** early return with `risk: 0, band: "safe"`, reason `"in Kiro steering, which Kiro reloads after a compaction"`.

Bands: `"lost"` (risk ≥ 0.55), `"weak"` (≥ 0.3), `"safe"`. `atRisk` lists ids with band `"lost"` or `"weak"`.

`fragile` is an array of whitespace-word indices (same indexing as `weakKeep`) of the words most likely to vanish. This feeds the viewer's at-risk notice animation (lifting corners) and will feed room-paint's word-level strikethrough once K4 stone-and-paper is built.

The result is labelled `kind: "heuristic"` and every output from the CLI and MCP server includes the word "heuristic". It is not a measurement.

The demo session ranking: R3 and R5 rank first (R3 has a 5-item enumeration; R5 has `GET, HEAD, OPTIONS, PUT, DELETE` as literals and a hard `"only"`). R1 ranks as "may weaken" (a negation and `"dependencies"` are code-adjacent but no enumeration). This is pinned by a property test that fails if the ranking changes.

`bin/extras.mjs` has the CLI shim for `blackout forecast` and `blackout promote` from before they were added to the main CLI. The main CLI now has both. Keep `extras.mjs` for compatibility.

---

### 2. `blackout/src/promote.mjs` – promote fragile rules to Kiro steering

**Status: complete. Property tests pass.**

`planPromotion(ledger, { rules, dir, city })` is pure and deterministic. `applyPromotion(plan, repo, { write })` writes the files.

**What earns promotion (from `fragility(ledger)`):**
- Lost by any compaction → `"lost by N compactions (first <ISO>)"`
- Weakened by ≥ 2 compactions → `"paraphrased by N compactions"`
- Marked broken, or appeared in `ledger.violations` → `"broken: <what happened>"`
- In `ledger.restatements` (user had to repeat it) → `"said again by the user N times"`
- Passed explicitly in `rules` array → `"promoted by hand"`

**What gets skipped:**
- `isConfirmed(r) === false`: model-filed unconfirmed rules, and audit facts (`kind: "compaction"`) the user has not explicitly confirmed with `blackout confirm <id>`. This is non-negotiable: steering loads into every session.
- Unsafe folder names (the folder becomes part of the file name and the `fileMatchPattern` YAML value).
- Folders not in `city.json` when the city is known.

**Output file format** for a folder rule (e.g. `lib/core`):

```markdown
---
inclusion: fileMatch
fileMatchPattern: "lib/core/**"
---
<!-- blackout:managed -->
# Rules for lib/core

The developer gave these rules in chat. Each one has been lost or weakened by a context compaction, or broken,
so Blackout keeps it here word for word. Kiro loads this file whenever it works on files in `lib/core`, and again after every compaction.
Edit or delete rules freely; Blackout rewrites this file only while the marker above is still in it.

- No new runtime dependencies.
  <!-- R1: lost by 1 compaction (first 2026-12-04T10:12:00Z) -->
```

Root rules use `inclusion: always` with no `fileMatchPattern`. The slug is `lib/core` → `blackout-lib-core.md`, root → `blackout-root.md`.

**`MARKER = "<!-- blackout:managed -->"`** – the sentinel. Its presence means "rewrite freely". Its absence means "a human took over". `applyPromotion` checks for it before overwriting. A human who removes the marker from a file owns it permanently; Blackout adds to `refused` and prints a note.

**Running twice is a no-op.** The plan is deterministic; the file content is deterministic; `applyPromotion` checks `old === f.content` and adds to `unchanged` without writing.

**`BLACKOUT_PROMOTE=1`** in the hook config causes the `post-compaction` hook to call `applyPromotion({ write: true })` automatically after each compaction. Off by default: writing steering mid-session should be the developer's deliberate choice. The MCP `promote` tool always passes `write: false` regardless of what the caller sends.

---

### 3. `web/src/feature-clock.js` – the midnight clock

**Status: complete. Screenshots in `design/brainstorm-shots/`.**

A 7 m Victorian post clock in toon style with ink outlines, standing on the pavement in front of `lib/core` (the building tagged `"building 2"`, "Civic Hall"), facing up the main street. Visible in the street shot, crane shot, and worm's-eye shot.

**Semantics:**
- One full revolution of the hour hand = one context window (0% to `threshold`%). 
- `threshold` defaults to 85. At 84% the hands read 11:52.
- Hands only ever move forward. After a compaction the hands sweep through midnight and continue into the next session's day: 22% → 3:06 am. The sweep through midnight is the visible beat of compaction (not a cut to black; the hands move).

**The dial:**
- Red eleventh-hour marker (the zone of risk).
- A red moon glyph in place of the twelve. This is not decorative: midnight IS the compaction threshold.
- The maker's name `CONTEXT` engraved on the face.
- A small window in the lower half showing the exact percentage as digits.

**During `state.blackout === true`:**
- Hands freeze at twelve.
- The face pulses red three times, synchronised with the bell at 0.95 s intervals (beat 1 at t=0, beat 2 at t=0.95, beat 3 at t=1.90).
- The face tints red under the moon.

**Forecast plate:**
- When `state.atRisk` or `state.forecast` is non-empty and the hands are past ten o'clock (74% context), a small rectangular plate drops open below the dial on a hinge, bouncing once to a stop. It reads `AT RISK R3 R5` (or however many ids, truncated with `…` if more than four).
- The plate folds away at midnight.
- This is a physical object in the world, not an HTML overlay.

**`clockShot(clock, aspect)`** – returns a director shot: a flat telephoto elevation of the dial, slightly below eye level (so the face fills the frame), with the forecast plate in the lower third. The return value matches the shot format used by `shots.js`. It is added to the shots table as `"clock"` by `buildShots`.

**Every mesh** has `userData.building = "clock"` so raycasting resolves it to the clock building. Clicking the clock calls `band.clock(read)` showing the context read in the band: % used, threshold, at-risk rules, last compaction time and what it lost/kept.

**One clock only.** No clock faces on buildings. No clock tower, no clock gable, no clock element on any other building. The street clock is the only context meter.

---

### 4. `web/src/feature-sound.js` – night sounds

**Status: complete. All 11 cues balanced and verified through `OfflineAudioContext`.**

All synthesis is WebAudio API. Zero audio samples. Zero licensed content.

**The 11 cues:**

| Cue | Trigger | Synthesis |
|---|---|---|
| Church bell | midnight (`state.blackout` rising edge) | 3 tolls, inharmonic partials, 0.95 s apart. Each toll: a sum of partials at ~1.0×, 2.76×, 5.40× the fundamental (a minor third bell profile), decaying exponentially. |
| Power drop | `state.blackout` rising edge, 50 ms after bell beat 1 | A short `BiquadFilterNode` sweep from 2 kHz down to 60 Hz over 0.4 s, combined with a low-frequency thud. |
| Paper flutter | A rule transitions to `"lost"` | Band-pass filtered white noise, attack 2 ms, decay 150 ms. Pitched slightly differently per rule so multiple losses are distinguishable. |
| Pencil scrape | A rule transitions to `"weak"` | Filtered noise with a frequency glide from 800 Hz down to 200 Hz over 80 ms. |
| Drawing pin | A rule transitions to `"lit"` or `"restored"` | A short percussive click: an `OscillatorNode` at 1200 Hz with a 5 ms exponential decay. |
| Relay clicks | `PostToolUse` pulse in the city-feed | Very short (8 ms) bandpass impulse at 400 Hz. Rate-limited: at most one per 200 ms. |
| Sour sting | A rule transitions to `"broken"` | A dissonant minor-second chord (two detuned sawtooth waves at 220 Hz and 233 Hz), 0.3 s, with tremolo. |
| Theremin moan | The ghost is visible in `state.ghost` | A slow sine wave at 330 Hz with LFO vibrato (5 Hz, ±20 Hz depth), rising to 440 Hz over 2 s when the ghost moves, fading after. |
| Low drone | `state.forgotten === true` (FORGOTTEN letters) | A sub-bass tone at 55 Hz, slight chorus, fades in over 1 s and out when state clears. |
| Clock ticks | `state.meter > 60` | A dry click at 2 kHz every interval matching the story clock's visual sweep. Louder (gain increases) as `meter` approaches 100. |
| Wind | `state.night === true` | Filtered noise (shelf filter, centre ~300 Hz), gentle modulation. Cross-fades with crickets. |
| Crickets | `state.night === false` | Repeating short noise bursts at 4–8 kHz, irregular interval 100–300 ms. |

**Enabling:** silent on load. Speaker icon button (class `icon`) in the top rail. M key toggles. `localStorage` persists the choice. `?sound=1` enables after the first user gesture (for deterministic recording without having to click).

**Scrub protection:** if a seek (History tab, `?record` mode) lands more than 5 state changes in the same frame, all sound cues are suppressed for that frame. This prevents pile-ups during fast scrubbing.

**`sound.mountToggle(null)`** inserts the speaker button after the restart button in the rail. The `.rail` CSS needs 5 `auto` columns (currently 4); see integration patch 8 below.

---

## Integration patches still needed

These are changes that belong to other modules' files. They are written here as literal patches so their owners can apply them without reading the full brainstorm document.

### Patch 1: `web/src/main.js` – create, update, and mount

Add to the import block (after `import { Graph } from "./ui/graph.js";`):
```js
import { createClock } from "./feature-clock.js";
import { createSound } from "./feature-sound.js";
import { forecast } from "../../blackout/src/forecast.mjs";
```

On the state variables line, append: `, sound, risk = null`

In `boot(c, d)`, before `shots = buildShots(city, director);`:
```js
city.clock = createClock({ threshold: 85 });
scene.add(city.clock.group);
sound = createSound();
```

In `boot`, after `setupKeys();`:
```js
document.getElementById("restart").after(sound.mountToggle(null));
```

In `onLedger(l)`, after `ix = ledgerIndex(l, data);`:
```js
risk = forecast(l, { city: data });
```

In `exploreState()`, replace `meter: 0` with:
```js
meter: ledger?.meter ?? null, forecast: risk
```

In `tick(dt, time)`, after `applyCityState(city, state, dt, time, camera);`:
```js
city.clock.update(state, dt);
sound.update(state, dt);
```

In `window.__bo = { ... }` (DEV block), add: `clock: city.clock, sound,`

### Patch 2: `web/src/shots.js` – the clock shot

Add to imports:
```js
import { clockShot } from "./feature-clock.js";
```

In `buildShots`, just before `return shots;`:
```js
if (city.clock) def("clock", clockShot(city.clock, aspect));
```

### Patch 3: `web/src/demo-script.js` – warn, then strike, on the clock

Replace `{ t: 33.5, do: (s) => (s.meter = 84) }` with:
```js
{ t: 33.5, shot: "clock",
  say: { who: "Blackout", hook: "Post Tool Use", text: "84% of the context. If Kiro compacted now, R3 and R5 would most likely be lost." },
  do: (s) => { s.meter = 84; s.atRisk = ["R3", "R5"]; } }
```

In the compaction event at `t: 35`, change `shot: "moon"` to `shot: "clock"` (so the hands reach midnight before we see the moon). Add after it:
```js
{ t: 36.1, shot: "moon" }
```

In `initialState()`, add `atRisk: []` to the returned object.

### Patch 4: `blackout/bin/blackout.mjs` – forecast and promote commands

Already integrated in the current CLI source. No action needed. `bin/extras.mjs` is a compatibility shim and can stay.

### Patch 5: `blackout/mcp/server.mjs` – forecast and promote tools

Already integrated in the current MCP server source. No action needed.

### Patch 6: `blackout/src/hook.mjs` – at-risk ordering and auto-promote

Already integrated:
- `pre-compaction` calls `forecast(l)` and sorts at-risk rules first within each trust group.
- `post-compaction` checks `env.BLACKOUT_PROMOTE === "1"` and calls `applyPromotion({ write: true })`.

### Patch 7: `web/vite.config.js` – allow importing from `blackout/`

The viewer imports `blackout/src/forecast.mjs` (pure, no Node built-ins). The dev server blocks cross-directory imports by default. Change:
```js
server: { port: 5178, strictPort: true }
```
to:
```js
server: { port: 5178, strictPort: true, fs: { allow: [".."] } }
```

### Patch 8: `web/src/style.css` – room for the speaker button

The `.rail` grid currently has 4 columns. The speaker button needs a 5th. Replace:
```css
.rail { display: grid; grid-template-columns: auto 1fr auto auto; align-items: center; gap: 20px; }
```
with:
```css
.rail { display: grid; grid-template-columns: auto 1fr auto auto auto; align-items: center; gap: 20px; }
```

---

## Runner-ups (next, in priority order)

These are ranked by value × (6 − effort), the same scoring from the brainstorm session:

### 1. O1 – Try the checker (`features/checker.js`)
On the How it works tab, a box where the visitor pastes any compaction summary and types a rule. The real `blackout/src/text.mjs` `classify()` runs in-browser (the module is pure, no Node built-ins) and shows the result: state, overlap percentage, missing key terms, and word-level highlighting (surviving words lit, missing ones struck through). Judges get something real to touch. Estimated effort: one day. Requires patch 7 (vite `fs.allow`) and a small mount point in `features/checker.js`.

### 2. K4 – Stone and paper (needs `interiors.js`, `room-paint.js`)
Steering and spec rules hang in rooms as carved stone plaques that never fall. Chat rules are paper notices. After `blackout promote --write`, the paper notice for that rule turns to stone in place (an animation: the paper texture dissolves, the stone surface rises). This is the single best answer to "Kiro already reloads steering after compaction": you can see it. Requires the data area to publish a `rule.promoted` flag and the rooms area to read it in `room-paint.js`.

### 3. U4 + C2 – Words on the wall (needs `room-paint.js`)
Weak notices show which words the paraphrase dropped. The surviving words (from `rule.weakKeep`) are painted normally; the missing words are struck through in red pencil. At-risk notices (from `forecast.fragile`) lift a corner and flutter gently as the clock nears midnight. These are room-paint changes only; `forecast.fragile` already provides the word indices.

### 4. U10 – Retention benchmark
Scripted CLI v3 `/compact` sessions with planted rules of different types (enumeration, negation, identifiers, plain prose), measuring what percentage of each type survives. Published as an open dataset in `web/public/data/benchmark/`. The brainstorm notes this is the strongest Innovation story (the innovation criterion names public datasets) but it requires real CLI v3 compaction data, not simulated. Only worth doing with real data; labelling a simulated benchmark as real would violate product principle 3.

### 5. O3 – Plant your own rule (`features/plant.js`)
On the Explore tab, a small input box: type a rule, choose a folder, and click "Plant". The rule is filed into an in-browser sandbox ledger (not the real ledger), a building lights up, and "Compact now" runs a simulated summary through the real checker. The simulation labels the summary as invented. Judges get to see the full cycle: file a rule, lose it, restore it. Estimated effort: 2 days. Requires a mock ledger state that does not write to disk.

---

## Ideas that scored below the bar (documented to avoid re-litigating)

- **K8 – Kiro Crew panel:** a bonus prize target, but the effort (5/5) is too high for the remaining time. Crew also needs a separate app repo.
- **U7 – Red string between conflicting rules:** the conflicts detection exists (`blackout/src/conflicts.mjs`) but the city-side rendering (a red string between buildings) needs the data area. Low priority because rule conflicts are rare in a single session.
- **K5 – Hook pulses down wires:** when a hook fires, a pulse travels down the import wire from the building that was touched. Visually striking, but the wires are already thin and the effect would require knowing which wire, which requires knowing the tool's output file, which is approximated at best.
- **P4 – Deterministic capture:** `?record` currently renders at 2.5–5 fps (the Story is 1,232 frames at 60 fps, so a full capture takes 20–35 minutes). Making this faster would require `OffscreenCanvas` + a worker, which is a substantial refactor. Not worth it before submission unless everything else is done.
- **U10 retention dataset with invented data:** explicitly forbidden by product principle 3. Only with real CLI v3 compaction sessions.
