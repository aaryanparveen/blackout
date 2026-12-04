---
inclusion: fileMatch
globs: "web/src/director.js,web/src/shots.js,web/src/foreground.js,web/src/demo-script.js,web/src/feature-clock.js,web/src/anamorph.js"
---

# Blackout – camera system, shots, and the flat-image trick

This file is the working reference for anyone touching `director.js`, `shots.js`, `foreground.js`, `demo-script.js`, or `anamorph.js`. The canonical clip analysis is the reference notes.

---

## The reference clip

The reference is a screen recording (736×420, 30 fps, 8.1 s).

### What the trick actually is

A small cast of foreground props builds a fixed composition for every shot. Two of them stay at nearly the same screen-space X position in every shot: a utility pole on the left and a no-parking sign pole on the right. These two are the proscenium arch. The background behind them swings completely between shots. The props themselves are physically repositioned in 3D space between shots so the frame always reads as a single flat image from that viewpoint — that is the name of the trick.

**The reference cast** (five orange cones, utility pole left, no-parking sign pole right, black railing bottom-right, blue car bottom-left, street lamp top-left) has four authored arrangements:

| Shot | Cone arrangement | Car position |
|---|---|---|
| One-point street shot | Recede in depth along the crosswalk (true perspective, shrinking with distance) | Far down the road |
| Flat facade elevation | Side-by-side in a single row at the foot of the facade, all the same size | Bottom-left corner, close |
| High crosswalk shot | In a row across the crosswalk | Mid-distance |
| Worm's-eye shot | Along the bottom edge of frame, poles shooting straight up | Bottom-left, low |

The cones literally move between arrangements during the cut window. The user's description: "the clip actively moves the items to the same level on shift to make it appear like a flat image."

**Transition mechanics:** cuts take 2–4 frames at 30 fps (0.07–0.13 s). The props physically slide to their new positions in that same window. It reads almost as an instant cut but you can see the props settle. No roll, no wobble, no float.

**Lenses alternate hard:** flat telephoto elevations (verticals parallel, no convergence — the facade is a flat drawing) against wide one-point / worm's-eye views (strong convergence). Never mix a telephoto lens with a one-point composition or a wide lens with a flat elevation.

**Holds are still:** a slow, steady push or truck over 1–2 s, never more than about 10% of the focal length in total travel. Nothing else moves during a hold.

**Shot order in the reference clip** (each 0.8–1.2 s): worm's-eye up at poles and wires → high angle on crosswalk → flat facade elevation → one-point down the street → three-quarter crosswalk → one-point → flat facade (held to the end).

---

## Blackout's cast

Halloween equivalents of the reference cast. Every Story shot has an authored arrangement of these exact props. The two pinned verticals must land at approximately the same screen-space X in every shot — that is what makes the flat-image illusion work. If they drift, the trick fails.

| Blackout prop | Reference equivalent | Story role |
|---|---|---|
| Row of jack-o'-lanterns (5–6) | Five orange cones | Recede, stand flat, or line the bottom edge depending on the shot |
| Utility pole, left | Utility pole | Pinned to the same screen-space X across all Story shots |
| Purple sign boards, right | No-parking sign pole | Pinned to the same screen-space X across all Story shots |
| Agent's car | Blue car | Normally parked bottom-left; moves to the building of each file being read (C5 traffic idea from brainstorm) |
| Black railing | Black railing | Bottom-right anchor; never moves |

---

## `foreground.js`

Owns the foreground cast. No other file edits the cast props.

**`createForeground(scene, city)`** → `cast`. Builds all five prop groups and places them in their neutral (Explore) position.

**`arrangeForeground(cast, shotId)`** – repositions all props to their authored arrangement for `shotId`. This is called by the director immediately before a cut, within the same 0.07–0.13 s cut window as the camera move. Arrangements are hand-authored per shot and stored as a table inside `foreground.js`:
```js
const ARRANGEMENTS = {
  "street":    { lanterns: "recede", car: "far",     railing: "right" },
  "worm":      { lanterns: "bottom", car: "close",   railing: "right" },
  "elevation": { lanterns: "flat",   car: "close",   railing: "right" },
  "crosswalk": { lanterns: "cross",  car: "mid",     railing: "right" },
  "clock":     { lanterns: "flat",   car: "close",   railing: "right" },
  "moon":      { lanterns: "bottom", car: "close",   railing: "right" },
  // building shots use a default flat arrangement
};
```
Each arrangement entry is `{ [propId]: { x, y, z, rx, rz, scale? } }` in world space. The two pinned poles are repositioned but their screen-space X is validated in `test/shots.test.mjs`.

**`cast.car`** – the agent's car prop. `cast.car.driveTo(building, duration)` moves it smoothly to that building's street position over `duration` seconds.

**Story-only.** The foreground trick is Story-only. In Explore and History, `arrangeForeground` is never called. The cast parks in its neutral position and the camera moves freely under orbit control.

---

## `director.js`

Owns the camera. The director has two modes that are mutually exclusive.

### Story mode (cuts and holds)

**`director.go(shot)`** – instant cut to a named shot. Steps:
1. Call `arrangeForeground(cast, shot.id)` to slide props into position.
2. Swing the camera to the shot's `position` and `target` over 0.07–0.13 s (2–4 display frames at 60 fps).
3. Set the lens to `shot.lens` (`"telephoto"` → ~135 mm equivalent, `"wide"` → ~24 mm; unset → 50 mm normal).
4. Hold `director.busy = true` during the swing. Release it when the camera arrives.
5. Begin the hold: a slow, steady push or truck (never more than 10% of focal-length travel per second). The hold lasts 3–4 s.

Cuts in the Story must be authored in `demo-script.js` with `shot: "<id>"`. The director does not guess the shot; the script drives every beat.

### Explore mode (smooth flight)

**`director.flyTo(shot, { duration })`** – smooth eased flight from the current position to `shot`. Default duration 1.2 s. Ease-in and ease-out. No foreground repositioning; the cast stays parked.

**`director.enableOrbit(target)`** – enables user orbit control centred on `target`. Drag to orbit, right-drag / two-finger to pan, scroll to dolly. Clamped: cannot go below the ground (y < 0.5 m above ground level), cannot dolly outside the city bounding box, cannot orbit past the vertical (no flipping). Disables while `director.busy`.

**`director.disableOrbit()`** – removes the orbit event listeners.

**`director.busy`** – true while a cut or flight is in progress. The frame loop uses this to stay at full rate. Features read it to suppress their own camera effects (e.g. the clock's label board does not animate while a cut is in progress).

---

## `shots.js`

Owns the shot definitions. `buildShots(city, director)` → `{ [id]: shot }`.

**Shot format:**
```js
{
  id: "street",
  position: new THREE.Vector3(x, y, z),
  target: new THREE.Vector3(x, y, z),
  fov: 45,                     // degrees; 20–30 for telephoto, 55–75 for wide
  lens: "telephoto" | "wide",  // optional; sets the depth-of-field bokeh style in the render pipeline
}
```

**Defined shots:**

| ID | Type | Subject | Notes |
|---|---|---|---|
| `"street"` | wide, one-point | Looking down the main street toward the horizon | Lanterns recede in depth |
| `"worm"` | wide, worm's-eye | Looking up at the utility poles and power wires | Poles frame the sky |
| `"elevation"` | telephoto, flat | The front face of the main street block | Verticals parallel, facade is a flat drawing |
| `"crosswalk"` | normal, high | Crosswalk at the intersection below the clock | Shows the whole foreground cast |
| `"overview"` | normal, elevated | The whole city from above-and-behind | Used for Explore's initial framing |
| `"clock"` | telephoto, flat | The street clock, face-on | Added by `feature-clock.js`; `clockShot(clock, aspect)` builds it |
| `"moon"` | telephoto, flat | The red moon with the FORGOTTEN letters locked in | Used for the first beat after compaction |

**Helper functions:**

`buildingShot(building)` – returns a flat telephoto elevation of `building.frame` (the facade face). The camera is placed 1.5× the building's width away, with the face fully filling the frame, slightly below eye level so the cutaway interior is visible. Used for every beat where the Story focusses on a specific building.

`overviewShot()` – elevated wide shot from behind and above, framing the entire city. Used as the Explore tab's default view and the Escape key's fallback.

`shots.js` **must be created before any other camera work starts**. It is a straight extraction of `buildShots` from `main.js` so imports never break. The function signature and the `def(id, shot)` helper are established here and are never re-exported from anywhere else.

---

## `demo-script.js`

The scripted Story sequence. It drives `state` changes on a timeline (seconds from Story start) and calls `director.go(shotId)` at each beat. It never reads from the live ledger; the Story has its own state object separate from Explore.

**`initialState()`** – returns the full starting state:
```js
{
  rules: {},        // { [ruleId]: state }
  files: {},        // { [path]: true }
  open: {},         // { [folder]: true }
  links: [],        // active wire ids
  night: false,
  blackout: false,
  forgotten: false,
  ghost: null,      // { folder, rule }
  kiro: false,
  meter: null,
  atRisk: [],       // ids forecast as at risk
  forecast: null,
}
```

**Key beats in the Story (approximate timings):**

| Time | Event | Shot | State change |
|---|---|---|---|
| 0 | Cold open: 11:52 on the clock, forecast plate visible | `"clock"` | `meter: 84, atRisk: ["R3","R5"]` |
| 0–8 | Paper notes appear setting the scene | `"street"` | None |
| 8 | Agent's car drives to `lib/core` | Building shot | `files: { "lib/core/Axios.js": true }` |
| 10 | R2 filed (from hook) | Building shot | `rules: { R2: "lit" }` |
| 15 | R1 filed | `"street"` | `rules: { R1: "lit" }` |
| 22 | Opening `lib/core` | Building shot | `open: { "lib/core": true }` |
| 28 | R3 and R5 filed | Building shot | `rules: { R3: "lit", R5: "lit" }` |
| 33.5 | Forecast: 84%, AT RISK plate opens on clock | `"clock"` | `meter: 84, atRisk: ["R3","R5"]` |
| 35 | Compaction: bell tolls, blackout, hands sweep through midnight | `"clock"` | `blackout: true, forgotten: true` |
| 36.1 | FORGOTTEN letters lock across the moon | `"moon"` | — |
| 37 | Power out, lights die street by street | `"street"` | `night: true` |
| 40 | R3 and R5 shown as lost | Building shot | `rules: { R3: "lost", R5: "lost" }` |
| 42 | Restore: rules come back, torn notices repaired | Building shot | `rules: { R3: "restored", R5: "restored" }` |
| 45 | Power restored, graveyard: one tombstone appears | Graveyard shot | `blackout: false, night: false` |
| 50 | Agent adds `p-retry` (violation incoming) | Building shot | — |
| 52 | R1 violated: WANTED poster | Building shot | `rules: { R1: "broken" }` |
| 55 | `blackout promote --write`: R3, R5 turn to stone | Building shot | `rules: { R3: "promoted", R5: "promoted" }` |
| 65 | Pull out to overview, receipt | `"overview"` | — |

The cold open (beat at t=0) is the striking image: the clock already at 11:52 with the forecast plate open and `AT RISK R3 R5` visible. No title card before this.

**After the compaction beat (t=35), the camera stays on `"clock"` for the full three bell tolls** (0 s, 0.95 s, 1.90 s) before cutting to `"moon"` at t=36.1. The hands must visibly sweep through midnight during this window.

**Story state is separate from Explore state.** The Story drives `state` directly from `demo-script.js`. It never calls `onLedger` or reads from `web/public/data/ledger.json`. The two tabs have independent state objects.

---

## `anamorph.js`

Owns the two pieces of anamorphic lettering. Each is 3D geometry (not sprites or billboards) that reads correctly only from one specific camera position.

**KIRO** – four large letters placed in the city. From the opening shot (the flat street elevation, shot `"elevation"`), they align into one word. From any other angle they are scattered across rooftops. The letters are placed so that the projection of each letter's centre onto the `"elevation"` shot's image plane lands at the correct position for `K`, `I`, `R`, `O` left-to-right.

**FORGOTTEN** – in red. During `state.forgotten === true` (rising edge when compaction begins), the letters animate from their scattered positions across rooftops to their locked positions spanning the full width of the red moon as seen from the `"clock"` shot. The animation takes 1 s. When `state.forgotten` clears, they drift apart over 2 s.

**The anamorphic camera position** for each word is a constant stored in `anamorph.js` as a `THREE.Vector3`. It must exactly match the `position` of the corresponding shot in `shots.js`. If a shot position changes, the matching constant in `anamorph.js` must be updated in the same commit.

`anamorph.js` exports:
- `createAnamorph(scene, shots)` – builds both letter groups, registers the shot positions.
- `anamorphUpdate(state, dt)` – called in `tick()` after `applyCityState`. Drives the FORGOTTEN animation.

---

## Pacing rules

These are constraints, not suggestions. Breaking them breaks the flat-image illusion or the story arc.

1. **Cut window: 0.07–0.13 s.** The camera swings and the props move in this window simultaneously. If the swing takes longer, the props arrive before the camera and the trick is visible as a trick.
2. **Hold duration: 3–4 s** with a slow push (< 10% focal-length travel per second). The hold must feel still.
3. **Never roll the camera.** No wobble, no handheld effect, no Dutch angle.
4. **Lenses alternate.** Flat telephoto shots must use a long lens (fov 20–30°). One-point and worm's-eye shots must use a wide lens (fov 55–75°). Mixing lens type with composition type is wrong.
5. **Pinned verticals.** The utility pole and sign pole must land within ±3% of the canvas width from their reference screen-X across all Story shots. Validated by `test/shots.test.mjs`.
6. **Clock beat.** After the compaction cut to `"clock"`, hold for all three tolls (2.85 s minimum) before cutting to `"moon"`. The hands sweeping through midnight is the only visual confirmation of compaction; cutting away early means the audience misses it.
7. **Props move before the audience looks.** `arrangeForeground` is called before `director.go` returns, so the props begin moving at the same instant the camera begins moving. Never call them in sequence.
8. **Story foreground only.** `arrangeForeground` is called only during Story shots. In Explore, History, and all other tabs, the cast is parked and never moved.

---

## Shot validation test (`test/shots.test.mjs`)

The test renders each Story shot off-screen at 1280×720 using `OffscreenCanvas` (or a canvas mock in the test environment), projects the two pinned poles' world positions through the shot's view-projection matrix, and asserts:

1. The utility pole's screen-space X is within ±3% of the canvas width from a reference value measured against the first Story shot.
2. The sign pole's screen-space X is within ±3%.
3. No prop's arrangement for shot A matches another prop's arrangement for a different shot B unless the shot types are the same (i.e. `"clock"` and `"elevation"` share the flat arrangement).

If this test fails, the camera or foreground positions have drifted. Fix both together.
