# Blackout: brainstorm, picks and integration patches

Written 2026-12-04, while the backend, data, camera and UI work was under way (see `CONTRACTS.md`).
Everything it added lives in **new files**. Changes that touch another area's file are written below as
patches under "Integration".

## How this was run

The brainstorm started from a few questions, answered from `CONTRACTS.md`, the hackathon's judging
criteria and the code, and written down as assumptions:

| Question | Assumption |
|---|---|
| Who are we designing for? | Judges first. They watch 3 minutes, so every pick must make a moment for the video. Kiro developers second: every pick must also work for real, outside the demo. |
| Which criteria matter most? | All five count equally (20% each). Kiro-team judges will look hardest at **Kiro usage** and **UX**, so picks that go deeper into Kiro features beat pure spectacle. |
| What must not change? | The art direction: toon shading, ink lines, dusk sky, midnight under a red moon, no floating HTML labels. Content lives in the world. |
| What is the deadline budget? | About half a day, with several areas of the code changing at once. A pick must ship in new files, behind small hooks. |
| What can we claim? | Only what is true. A heuristic is labelled as one. The demo is labelled scripted. No invented metrics. |
| Screenshots? | Of the built result, in `design/brainstorm-shots/`. |

## Three directions considered

1. **Deeper Kiro: the backend does more.** Forecast, promotion to steering, PBT, more MCP tools.
   Strong on Impact and Kiro usage, but nothing shows in the video unless the city shows it.
2. **More spectacle in the city.** Weather, traffic, graveyards, sound. Strong on Design and Presentation,
   but risks theatre that carries no information, which breaks principle 4.
3. **One story arc: warn, strike, heal (recommended and chosen).** Each pick is a working feature *and*
   a visible beat in the city:
   - **Warn.** Before midnight, the forecast names the rules the summary will probably drop. A plate drops open on the street clock: `AT RISK R3 R5`.
   - **Strike.** The clock reaches twelve, a bell tolls three times, and the power goes out.
   - **Heal.** The lost rules are restored word for word. Fragile rules are then promoted into Kiro steering, so the next compaction cannot drop them.

## All ideas, scored

V = value against the five criteria (1–5). E = effort (1–5, 5 = most work). Fit: **new** = can be
built in new files; **patch** = needs a small hook in someone else's file; **owner** = belongs to
another area's files. Priority = V × (6 − E).

### Usefulness
| # | Idea | V | E | Fit | Pri |
|---|---|---|---|---|---|
| U1 | **Compaction forecast**: "what would be lost if Kiro compacted now". Each rule is scored on what summaries drop: lists, exact values, names from the code, hard "no/only", folders outside the current context, age, and past losses | 5 | 2 | new | **20** |
| U2 | **Promote to steering**: rules a compaction lost, two compactions weakened, or the agent broke are written word for word into Kiro steering, scoped to their folder with `fileMatch` | 5 | 2 | new | **20** |
| U3 | Reinforce before compaction: the Pre Compaction hook orders the restated rules by risk, at-risk ones first | 4 | 1 | patch | 20 |
| U4 | Word-level strike-through on weak notices: show which words the paraphrase dropped, using `weakKeep` | 4 | 2 | owner | 16 |
| U5 | Session receipt: a markdown audit of rules, losses, restores and violations, for the PR description | 3 | 1 | new | 15 |
| U6 | Restatement detector: if the developer says a rule again, count it as an unrecorded loss | 3 | 2 | owner | 12 |
| U7 | Rule conflict detection: rules in overlapping folders with opposite polarity are linked by a red string | 3 | 3 | new+owner | 9 |
| U8 | Rule heat map: buildings tinted by rules × losses × violations (mostly covered by the Map tab) | 2 | 2 | owner | 8 |
| U9 | Provenance stamps: each notice shows when it was said and how many compactions it survived (one tape mark per restore) | 2 | 2 | owner | 8 |
| U10 | Retention benchmark: scripted CLI v3 sessions with planted rules, `/compact`, retention per model published as an open dataset (the Innovation criterion names datasets) | 5 | 5 | new | 5 |

### Kiro integration depth
| # | Idea | V | E | Fit | Pri |
|---|---|---|---|---|---|
| K1 | Folder-scoped steering via `inclusion: fileMatch` (part of U2): the rule's folder becomes its `fileMatchPattern` | 5 | 1 | new | 25 |
| K2 | MCP tools `forecast` and `promote`, so the model can ask "what am I about to forget?" | 4 | 1 | patch | 20 |
| K3 | Property-based tests for the checker (verbatim summary ⇒ kept, empty summary ⇒ all lost, restore is idempotent). PBT is a named Kiro feature | 4 | 2 | new | 16 |
| K4 | Stone and paper: spec and steering rules are carved plaques that never fall, chat rules are paper notices. This answers "Kiro already reloads steering" in one image | 5 | 3 | owner | 15 |
| K5 | Visible hooks: each hook firing sends a pulse down a wire to the building it touched | 3 | 3 | owner | 9 |
| K6 | Generate the write-up's "How we used Kiro" section from `.kiro/` and the ledger | 2 | 1 | new | 10 |
| K7 | Offer cross-repo rules ("always pnpm") to Kiro Memory | 2 | 3 | new | 6 |
| K8 | A Kiro Crew app panel (bonus prize) | 3 | 5 | new | 3 |

### The city metaphor
| # | Idea | V | E | Fit | Pri |
|---|---|---|---|---|---|
| C1 | **Midnight clock**: a street clock is the context meter. Noon is a fresh session and midnight is the compaction threshold. The eleventh hour is painted red and the twelve is a red moon. The hands never run backwards, and it strikes at compaction | 5 | 2 | new | **20** |
| C2 | At-risk notices flutter as midnight nears: the forecast shown on the notices themselves | 4 | 2 | owner | 16 |
| C3 | A wanted poster on the facade for a broken rule, naming the offending change ("p-retry") | 3 | 2 | owner | 12 |
| C4 | Weather as context pressure: fog thickens and drizzle starts as the meter rises | 3 | 2 | owner | 12 |
| C5 | Traffic as tool calls: the car, or lanterns, run to the building of each file read | 3 | 3 | owner | 9 |
| C6 | Graveyard lot: one tombstone per compaction, engraved with what it lost | 3 | 3 | new+owner | 9 |
| C7 | Searchlight search: type a word, and a beam finds the building whose rule matches | 3 | 3 | new | 9 |
| C8 | Moon phases: one moon in the sky per compaction so far | 2 | 2 | owner | 8 |

### Presentation (the 3-minute video)
| # | Idea | V | E | Fit | Pri |
|---|---|---|---|---|---|
| P1 | **Night sounds**: a synthesized soundscape driven by state, with a bell at midnight, paper for a lost rule, a pin for a restored one, a ghost's moan, and ticks that rise with context. No samples and no music, so nothing needs a license | 5 | 2 | new | **20** |
| P2 | Cold open on the clock: 11:52, `AT RISK R3 R5`, bell, blackout. The striking image comes first, with no title card | 4 | 1 | patch | 20 |
| P3 | Live split-screen proof: real Kiro CLI on the left, the city polling `ledger.json` on the right (a recording plan, not code) | 5 | 2 | – | 20 |
| P4 | Deterministic capture (`?record`): fixed 1920×1080, no chrome, frame-stepped for a smooth capture of a heavy scene | 3 | 3 | new+patch | 9 |
| P5 | Render the Story's soundtrack offline to WAV for the editor | 2 | 2 | new | 8 |
| P6 | Chapter titles painted on a billboard in the world, not in HTML | 2 | 3 | owner | 6 |

### Onboarding
| # | Idea | V | E | Fit | Pri |
|---|---|---|---|---|---|
| O1 | Try the checker: paste any summary and see each rule marked kept, weak or lost, with the dropped words struck. It runs the real `blackout/src/text.mjs`, which is pure | 4 | 2 | new+patch | 16 |
| O2 | Install card: one real command and a copy button, then the three hooks it adds | 3 | 1 | owner | 15 |
| O3 | Plant your own rule: the visitor types a rule, it is filed into a building, and "Compact now" runs a simulated, labelled summary through the real checker | 5 | 4 | new+patch | 10 |
| O4 | First visit: the Story autoplays with a one-tap "sound on" prompt | 2 | 1 | owner | 10 |

## The picks

Four picks, chosen by priority, because each ships in new files and because together they tell one
arc. A judge sees the warning, the strike and the healing. A developer gets two commands that change
how Kiro keeps their rules.

### 1. Compaction forecast (U1 + U3, K2): built
*Why:* it is the user's own prompt ("what would be lost if we compacted now") and it turns Blackout
from a post-mortem into a warning. It also gives the clock its best moment.

- `blackout/src/forecast.mjs` is pure, with no imports, so the CLI, the MCP server and the viewer can all use it. `forecast(ledger, { city })` returns `{ rules: [{ id, folder, text, risk, band, fragile, reasons }], atRisk }`.
- `band` is `lost` (risk ≥ 0.55), `weak` (≥ 0.3) or `safe`. `fragile` holds word indices in the same indexing as `weakKeep`.
- Promoted rules always score safe, because Kiro reloads steering.
- It is labelled `kind: "heuristic"` everywhere it prints. Each reason is plain English, for example `lists 5 items: GET, HEAD, OPTIONS, PUT, DELETE, each an exact value; hard "only", which summaries soften`.
- On the demo session it ranks R3 and R5 first and R1 as "may weaken". That matches the scripted summary, and a test pins it.
- CLI: `node blackout/bin/extras.mjs forecast [--json] [--reinforce]`.

**Files:** new `blackout/src/forecast.mjs`, `blackout/bin/extras.mjs` and `blackout/test/forecast-promote.test.mjs`. Patches 3, 4, 5 and 7 below.

### 2. Promote to steering (U2 + K1, K2): built
*Why:* it closes the loop with Kiro's own system. Steering survives compaction and chat does not, so
a rule that has shown it is fragile graduates into steering. The steering file is scoped to the
folder the rule governs (`inclusion: fileMatch`, `fileMatchPattern: "lib/core/**"`), and a rule
filed at the root gets `inclusion: always`. This is deep, idiomatic Kiro usage that a Kiro PM will recognise.

- `blackout/src/promote.mjs`:
  - `planPromotion(ledger)` is pure and deterministic. It promotes rules lost by any compaction, paraphrased by two, or broken.
  - `applyPromotion(plan, repo, { write })` writes `.kiro/steering/blackout-<folder>.md`.
  - It only ever rewrites files that still carry `<!-- blackout:managed -->`, so a developer who edits the file and removes the marker takes it over.
- Running it twice changes nothing.
- CLI: `node blackout/bin/extras.mjs promote [--write] [--rule R3]`. It is a dry run by default, and its exit code is always 0 so it is safe inside a hook.

**Files:** new `blackout/src/promote.mjs` and `blackout/bin/extras.mjs`. Patches 4, 5 and 6 below.

### 3. Midnight clock (C1 + the forecast plate, P2): built
*Why:* it puts the context meter in the world, where principle 4 says it belongs. It also makes "midnight" a
mechanism rather than a mood: the hour hand reaching twelve *is* the compaction threshold. It is the
best flat-elevation subject in the city for the reference-clip camera, a dial seen face-on.

- `web/src/feature-clock.js` builds a 7 m Victorian post clock in the city's toon and ink style. It stands on the pavement in front of `lib/core` ("Civic Hall"), facing up the street, and is visible in the street, crane and worm shots.
- One turn of the hour hand is one context window. `threshold` (default 85%) sits at twelve, so 84% reads 11:52.
- The dial has a red eleventh hour, a red moon in place of the twelve, the maker's name `CONTEXT`, and a window showing the exact percentage.
- **Hands only move forward.** After a compaction they sweep through midnight into the next day: 22% reads 3:06 am.
- While `state.blackout` holds, they stay at twelve, the dial pulses red three times in step with the bell, and the face turns red under the moon.
- **Forecast plate:** from ten o'clock, if `state.atRisk` (or `state.forecast`) names rules, a plate drops open under the dial with a small bounce: `AT RISK R3 R5`. It folds away at midnight.
- `clockShot(clock, aspect)` returns a flat telephoto elevation in the director's shot format.
- Every mesh carries `userData.building = "clock"`.

**Files:** new `web/src/feature-clock.js`. Patches 1, 2 and 3 below.

### 4. Night sounds (P1): built
*Why:* Presentation is 20% of the score and the city is currently silent. Every sound marks a change
of state, so the soundtrack carries information rather than mood.

- `web/src/feature-sound.js`, all WebAudio synthesis:
  - a church bell made from inharmonic partials, tolling three times at midnight, 0.95 s apart (the clock's pulses match);
  - the power dropping;
  - paper fluttering as a lost notice falls;
  - a pencil scrape when a rule is weakened;
  - a drawing pin for a rule filed or restored;
  - relay clicks for tool calls;
  - a sour sting for a broken rule, and a theremin moan for the ghost;
  - a low drone for the red word;
  - clock ticks that grow louder from 60% context;
  - wind at night and crickets at dusk.
- It is silent until the visitor turns it on with the speaker button (class `icon`) or the M key. The choice is remembered, and `?sound=1` turns it on for recording after one click.
- A seek that lands more than five changes in one frame plays nothing, so scrubbing never piles sounds up.

**Files:** new `web/src/feature-sound.js`. Patch 1 below.

## Integration

Apply these after the owners finish. Each one names the file, the anchor line to find, and the code.

### Patch 1: `web/src/main.js` (UI area): create, update and mount
After the import line `import { Graph } from "./ui/graph.js";` add:
```js
import { createClock } from "./feature-clock.js";
import { createSound } from "./feature-sound.js";
import { forecast } from "../../blackout/src/forecast.mjs"; // pure; needs patch 7 for the dev server
```
On the line `let city, director, player, cast, shots = {}, world, cam, data, band, map, graph, feed;` append `, sound, risk = null`.

In `boot(c, d)`, **before** the line `shots = buildShots(city, director);` add:
```js
  city.clock = createClock({ threshold: 85 }); // stands in front of lib/core; shots.js frames it (patch 2)
  scene.add(city.clock.group);
  sound = createSound();
```
In `boot`, after `setupKeys();` add:
```js
  document.getElementById("restart").after(sound.mountToggle(null)); // speaker button beside Restart (patch 8)
```
In `onLedger(l)`, after `ix = ledgerIndex(l, data);` add:
```js
  risk = forecast(l, { city: data }); // heuristic: which rules a compaction now would most likely drop
```
In `exploreState()`, in the returned object, replace `meter: 0` with:
```js
meter: ledger?.meter ?? null, forecast: risk
```
(The clock holds still when `meter` is null; see patch 5 for where a real meter comes from.)

In `tick(dt, time)`, after `applyCityState(city, state, dt, time, camera);` add:
```js
  city.clock.update(state, dt);
  sound.update(state, dt);
```
In the `window.__bo = { ... }` object (DEV only), add `clock: city.clock, sound,` for testing.

### Patch 2: `web/src/shots.js` (camera area): the clock shot
After `import { useLegacyKeys } from "./demo-script.js";` add:
```js
import { clockShot } from "./feature-clock.js";
```
In `buildShots`, just before `return shots;` add:
```js
  // the midnight clock (feature-clock.js): a flat telephoto elevation of the dial and its plate
  if (city.clock) def("clock", clockShot(city.clock, aspect));
```

### Patch 3: `web/src/demo-script.js` (camera area): warn, then strike, on the clock
Replace the event `{ t: 33.5, do: (s) => (s.meter = 84) },` with:
```js
  { t: 33.5, shot: "clock", say: { who: "Blackout", hook: "Post Tool Use", text: "84% of the context. If Kiro compacted now, R3 and R5 would most likely be lost." },
    do: (s) => { s.meter = 84; s.atRisk = ["R3", "R5"]; } }, // what blackout/src/forecast.mjs says for this ledger (pinned by a test)
```
In the compaction event at `t: 35`, change `shot: "moon"` to `shot: "clock"`, so the hands meet at twelve and the first toll lands on the clock. Then add a new event after it:
```js
  { t: 36.1, shot: "moon" },
```
In `initialState()`, add `atRisk: [],` to the returned object.

### Patch 4: `blackout/bin/blackout.mjs` (backend): two commands
Add to the imports:
```js
import { forecast, formatForecast } from "../src/forecast.mjs";
import { applyPromotion, formatPromotion, planPromotion } from "../src/promote.mjs";
```
In `HELP`, after the `blackout show [--json]` line, add:
```
  blackout forecast [--json] [--reinforce]                          (which rules a compaction now would likely drop: a heuristic)
  blackout promote [--write] [--rule R3]                            (graduate lost, twice-weakened or broken rules into .kiro/steering)
```
In `switch (cmd)`, before `case "city":` add:
```js
    case "forecast": {
      let city = null;
      try { city = loadCity(p, { write: false }); } catch {}
      const f = forecast(readLedger(p.ledger), { city });
      return out(opt.json ? f : formatForecast(f));
    }
    case "promote": {
      const plan = planPromotion(readLedger(p.ledger), { rules: pos });
      const result = applyPromotion(plan, p.repo, { write: !!opt.write });
      if (result.promoted && opt.write) updateLedger(p.ledger, (l) => { for (const r of l.rules) if (result.promoted[r.id]) r.promoted = result.promoted[r.id]; });
      return out(opt.json ? { ...plan, result } : formatPromotion(plan, result, { write: !!opt.write }));
    }
```
(Add `updateLedger` to the import from `../src/ledger.mjs`.) Until this lands, `node blackout/bin/extras.mjs forecast|promote` does the same.

### Patch 5: `blackout/mcp/server.mjs` (backend): two MCP tools
Add to the imports:
```js
import { forecast } from "../src/forecast.mjs";
import { applyPromotion, planPromotion } from "../src/promote.mjs";
```
After the `"ledger"` tool's `registerTool(...)` call, add:
```js
server.registerTool(
  "forecast",
  {
    title: "What would a compaction drop now?",
    description:
      "A heuristic forecast, not a measurement: each live rule scored for what conversation summaries tend to drop " +
      "(lists, exact values, names from the code, hard 'no'/'only', folders outside your current context, old rules, past losses). " +
      "Call it when the context is filling up; restate the rules in band 'lost' or 'weak' in your own working notes.",
    inputSchema: {},
    annotations: { readOnlyHint: true },
  },
  safe(() => {
    let city = null;
    try { city = loadCity(p, { write: false }); } catch {}
    return forecast(readLedger(p.ledger), { city });
  }),
);

server.registerTool(
  "promote",
  {
    title: "Promote fragile rules to Kiro steering",
    description:
      "Write every rule that a compaction lost, two compactions weakened, or that was broken, word for word, into " +
      ".kiro/steering/blackout-<folder>.md with inclusion: fileMatch on its folder, so Kiro reloads it after every compaction. " +
      "Dry run unless write is true. Never overwrites a steering file without Blackout's marker.",
    inputSchema: {
      write: z.boolean().optional().describe("Write the files (default false: report what would be written)."),
      rules: z.array(z.string()).optional().describe("Extra rule ids to promote regardless of history."),
    },
    annotations: { readOnlyHint: false, idempotentHint: true },
  },
  safe(({ write, rules }) => {
    const plan = planPromotion(readLedger(p.ledger), { rules: rules ?? [] });
    return { ...plan, result: applyPromotion(plan, p.repo, { write: !!write }) };
  }),
);
```
Where a real context meter comes from: if a Kiro hook payload carries token usage, store it as
`ledger.meter` (a 0–100 number) in the `post-tool-use` handler, and the clock will follow it live in Explore.

### Patch 6: `blackout/src/hook.mjs` (backend): optional automatic promotion
Add to the imports: `import { applyPromotion, planPromotion } from "./promote.mjs";`

In the `post-compaction` branch, just before its final `return r.text;`, add an opt-in step and
append its line to the returned text:
```js
    if (env.BLACKOUT_PROMOTE === "1") {
      const res = applyPromotion(planPromotion(readLedger(p.ledger)), p.repo, { write: true });
      if (res.written.length) return `${r.text}\nBlackout promoted ${Object.keys(res.promoted).join(", ")} to Kiro steering (${res.written.join(", ")}).`;
    }
```
Off by default: writing steering mid-session should be the developer's choice (`BLACKOUT_PROMOTE=1`
in the power's hook config, or `blackout promote --write` by hand).

### Patch 7: `blackout/src/hook.mjs` (backend): reinforce at-risk rules first, and `web/vite.config.js`
In the `pre-compaction` branch, replace the `return [ ... ].join("\n");` with:
```js
    const f = forecast(l); // import { forecast } from "./forecast.mjs";
    const risky = new Set(f.atRisk);
    const ordered = [...live].sort((a, b) => (risky.has(b.id) ? 1 : 0) - (risky.has(a.id) ? 1 : 0));
    return [
      "Blackout: the conversation is about to be compacted. Keep these rules word for word in the summary" +
        (risky.size ? ` (the first ${risky.size} are the kind summaries most often drop or paraphrase)` : "") + ":",
      ...ordered.map((r) => `- ${r.id} (${r.folder}): ${r.text}`),
    ].join("\n");
```
The viewer imports the forecast from outside `web/`. A production build resolves that path already;
the dev server needs one more allowed folder. In `web/vite.config.js`, replace
`server: { port: 5178, strictPort: true },` with:
```js
  server: { port: 5178, strictPort: true, fs: { allow: [".."] } }, // the viewer imports blackout/src/forecast.mjs
```

### Patch 8: `web/src/style.css` (UI area): room for the speaker button
Replace `.rail { display: grid; grid-template-columns: auto 1fr auto auto; align-items: center; gap: 20px; }` with:
```css
.rail { display: grid; grid-template-columns: auto 1fr auto auto auto; align-items: center; gap: 20px; }
```

### Patch 9: `blackout/package.json` (backend): ship the new files
`src/` and `bin/` are already in `files`. If the CLI keeps `extras.mjs` separate, add it to `bin`:
`"blackout-extras": "bin/extras.mjs"`. Not needed once patch 4 lands.

## Runner-ups (next, in order)
1. **O1 Try the checker**, a box on the How-it-works page. It runs the real `blackout/src/text.mjs` `classify()` (pure) on a pasted summary, and shows each rule as kept, weak or lost, with dropped words struck. It gives judges something real to touch and costs a day or less.
2. **K4 Stone and paper.** Steering and spec rules hang as carved stone plaques that never fall, and chat rules are paper notices. After `promote`, a notice turns to stone in place. This is the single best answer to "Kiro already reloads steering". It needs `interiors.js` and `room-paint.js` (data area).
3. **U4 + C2 Words on the wall.** Weak notices strike through the words the paraphrase dropped (`weakKeep`), and at-risk notices lift a corner and flutter as the clock nears midnight (`forecast.fragile`). Data agent.

Later: the U10 retention dataset, run on real CLI v3 `/compact` sessions (the strongest Innovation
story, but only with real data), the U5 session receipt, and P4 deterministic capture.

## Verification
- `node --test blackout/test/forecast-promote.test.mjs`: 6 tests pass. The properties are checked over 200–300 seeded random ledgers:
  - risk is a probability and the bands follow it;
  - the forecast is deterministic, and promoted rules are safe;
  - a longer list or a past loss never lowers risk;
  - the demo session ranks R3 and R5 first;
  - promotion picks exactly the fragile rules, verbatim, in their folder's file with the right front matter;
  - writing twice is a no-op, and a hand-edited file is never overwritten.
- `npx vite build` in `web/` passes on the shared tree. The feature modules are not imported there yet. They were built separately in a lab entry, together with `blackout/src/forecast.mjs`, and that build also passes.
- All 11 sound cues were rendered through an `OfflineAudioContext` and balanced: every one is audible, and none clips.
- Screenshots of the clock in the running city are in `design/brainstorm-shots/`:
  - `clock-0-street.jpg`: on the street;
  - `clock-1-eleventh-hour.jpg`: 11:52 at 84%;
  - `clock-5-at-risk-plate.jpg`: the plate drops open;
  - `clock-2-midnight-strike.jpg`: the strike;
  - `clock-3-compaction-held.jpg`: held at twelve under the red moon;
  - `clock-4-after-midnight.jpg`: 3:06 am at 22%;
  - `sound-toggle-in-rail.jpg`: the speaker button.
