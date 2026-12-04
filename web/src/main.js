import "@fontsource/dela-gothic-one/latin-400.css";
import "@fontsource/zen-kaku-gothic-new/latin-400.css";
import "@fontsource/zen-kaku-gothic-new/latin-500.css";
import "@fontsource/zen-kaku-gothic-new/latin-700.css";
import "@fontsource/ibm-plex-mono/latin-400.css";
import "./style.css";
import { DATASET } from "./dataset.js"; // ?data=<name>: another mapped codebase, from data/<name>/

import * as THREE from "three";
// shadows, ink lines and bloom (imported before any material compiles: it patches the toon shadow)
import { createPipeline } from "./render.js";

import { loadCity, applyCityState } from "./city.js";
import { Director } from "./director.js";
import { Cast } from "./foreground.js";
import { placeAnamorphic } from "./anamorph.js";
import { placeKiro } from "./kiro.js";
import { buildShots, buildingShot, overviewShot, firstViewShot } from "./shots.js";
import { DemoPlayer } from "./demo.js";
import { LENGTH } from "./demo-script.js";
import { loadCityData, loadStoryLedger, LedgerFeed, ledgerIndex, SHORT } from "./ui/data.js";
import { World } from "./ui/world.js";
import { ExploreCamera } from "./ui/camera.js";
import { Band } from "./ui/band.js";
import { CityMap } from "./ui/map.js";
import { Graph } from "./ui/graph.js";
import { HistoryView } from "./ui/history.js"; // History tab: the map's versions from git (CONTRACTS §2c)
import { createClock } from "./feature-clock.js";
import { createSound } from "./feature-sound.js";
import { forecast } from "../../blackout/src/forecast.mjs"; // pure; vite.config.js allows the path

/*
 * Feature modules: every web/src/features/*.js is loaded here, so a feature ships as one new file and
 * nobody else edits main.js. A module exports `create(ctx)` and returns any of
 *   update(state, dt, time)  every drawn frame (Story, Explore, History), after the city state applies
 *   onTab(name, from)        a tab change
 *   onLedger(ledger, ix, risk) a new ledger (the resolved one the views read)
 * `ctx` is below in boot(). A feature that throws is logged and skipped; the rest still run.
 */
const FEATURES = import.meta.glob("./features/*.js", { eager: true });
let features = [];

/*
 * One screen: a top bar with five tabs, the picture, and the text band under it.
 *   Story         the scripted session (demo.js), subtitles and chapter rail in the band
 *   Explore       the live city: hover and click buildings, orbit, the ledger polled every 1.5 s
 *   Map / Graph   the picture swaps for a 2D sheet; the band reads whatever is pointed at
 *   History       the city as each git version of .blackout/ had it; a rail of versions in the band
 *   How it works  a page over everything
 * Nothing is scroll-driven, and no text ever sits on the picture.
 */

const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const canvas = document.getElementById("stage");
const BASE = import.meta.env.BASE_URL;

// [scale/perf: renderer creation and pixel ratio] No MSAA on the canvas: the composer draws one quad
// into it, so it bought nothing. A reversed float depth buffer where the GPU has EXT_clip_control:
// precise from the nearest to the farthest shot, and unlike the logarithmic one it keeps early depth
// rejection (render.js decodes either). The pixel ratio is capped at 1.5; render.js scales the
// render below it from the frame time.
const clipControl = (() => {
  try {
    const gl = document.createElement("canvas").getContext("webgl2");
    const ok = !!gl?.getExtension("EXT_clip_control");
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
    return ok;
  } catch {
    return false;
  }
})();
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, reversedDepthBuffer: clipControl, logarithmicDepthBuffer: !clipControl, powerPreference: "high-performance" });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
// [/scale/perf]
renderer.setSize(canvas.clientWidth || innerWidth, canvas.clientHeight || innerHeight, false);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;
renderer.localClippingEnabled = true;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(30, innerWidth / innerHeight, 0.3, 3000);
const pipeline = createPipeline({ renderer, scene, camera });

let city, director, player, cast, shots = {}, world, cam, data, band, map, graph, feed, history;
let sound, risk = null, resync = true;
let ledger = null, ix = null, applied = null, story = null;
let tab = "story", prevTab = "story";
let selected = null, hover = null;

// ───────────── sizing ─────────────
// the picture's size follows the canvas box, which sits between the top bar and the band
function fit() {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  camera.aspect = w / h;
  renderer.setSize(w, h, false);
  pipeline.setSize(w, h);
  if (city && director) {
    shots = buildShots(city, director); // framings follow the frame's shape, updated in place
    placeLettering();
    if (tab === "story") director.refit();
  }
}
new ResizeObserver(fit).observe(canvas);
fit();
new ResizeObserver(() => {
  if (tab === "map") map?.resize();
  if (tab === "graph") graph?.resize();
}).observe(document.getElementById("sheets"));

// the codebase first (city.json), then the city built from it
loadCityData(BASE)
  .then(async (d) => {
    const [c, l] = await Promise.all([loadCity(scene, BASE, d.json ?? undefined), loadStoryLedger(BASE)]);
    story = l;
    boot(c, d);
  })
  .catch((e) => {
    console.error(e);
    document.getElementById("loader").dataset.failed = "true";
  });

function placeLettering() {
  if (shots.title) {
    const t = director.keyCamera(shots.title, camera.aspect);
    placeKiro(city, t.cam, t.dist);
  }
  if (shots.moon && city.forgotten?.length) {
    const narrow = Math.min(1, camera.aspect / 1.5);
    const m = director.keyCamera(shots.moon, camera.aspect);
    placeAnamorphic(city.forgotten, m.cam, {
      rowY: 0.3, height: 3.1 * narrow, gap: 0.12,
      depths: [300, 222, 268, 210, 318, 240, 286, 214, 262], refDist: m.dist,
    });
  }
}

// ───────────── boot ─────────────
function boot(c, d) {
  city = c;
  data = d;
  cast = new Cast(city);
  pipeline.attach(city); // casters and receivers, the sun's and the moon's shadow rigs
  director = new Director(camera, cast, { reducedMotion: reduced });
  // the street clock is the context meter; it stands in front of lib/core (feature-clock.js)
  city.clock = createClock({ threshold: 85 });
  scene.add(city.clock.group);
  // sounds are off until the visitor turns them on (feature-sound.js)
  sound = createSound();
  shots = buildShots(city, director);
  placeLettering();
  world = new World(city, scene);
  cam = new ExploreCamera({ director, cast, canvas, reduced });
  player = new DemoPlayer({ shots, director, onEnd: () => tab === "story" && setTab("explore") });

  band = new Band(document.getElementById("info"), {
    data,
    // in ledger mode, the rules city.applyLedger pinned in a building (Story rules never show here)
    rulesOf: (p) => (city.mode === "ledger" ? (world.get(p)?.rules ?? []).map((r) => ({ ...r, state: city.ledgerRules?.[r.id] ?? "lit", history: [] })) : []),
    onFocus: (p) => focusBuilding(p),
    onBack: () => overview(),
    onToggleFiles: (p) => {
      graph.toggleFiles(p);
      band.building(p, { graph: true, filesShown: graph.expanded.has(p) });
    },
  });
  map = new CityMap(document.getElementById("map"), {
    data, world, city,
    onPick: (p) => focusBuilding(p),
    onHover: (p) => (p ? band.building(p, { selected: p === selected }) : restBand()),
  });
  graph = new Graph(document.getElementById("graph"), {
    data,
    onFocus: (p) => focusBuilding(p),
    onSelect: (n) => {
      if (!n) return restBand();
      // any node: a rule, a folder, or a file, symbol or summary read as itself (band.node)
      const p = n.kind === "folder" ? n.path : n.folder;
      band.node(n, { graph: true, filesShown: graph.expanded.has(p) });
    },
  });
  // notes.json: what the model and the audit wrote about each folder. The city repaints the signs and
  // lobby boards that changed; the band rereads whatever it shows.
  data.watchNotes((d) => {
    city.applyNotes?.({ folders: Object.fromEntries(d.notes) });
    world?.refresh();
    if (!hover) restBand();
  });
  feed = new LedgerFeed(BASE, onLedger);
  // ── History (ui/history.js) ──
  history = new HistoryView(document.getElementById("history"), {
    base: BASE, city, data,
    onApply: () => {
      applied = "history"; // leaving the tab re-applies the live ledger
      world.refresh();
      if (selected && !history.shows(selected)) overview();
      world.highlight(hover, selected);
    },
    onFocus: (p) => historyFocus(p),
    onBack: () => overview(),
  });
  // ── end History ──

  // ── feature modules (web/src/features/*.js) ──
  const ctx = {
    THREE, scene, camera, renderer, canvas, pipeline, base: BASE, reduced,
    city, data, director, cast, shots, world, band, map, graph, history, sound,
    get tab() { return tab; },
    get ledger() { return ledger; },
    get ix() { return ix; },
    get risk() { return risk; },
    get selected() { return selected; },
    get hover() { return hover; },
    focus: (p) => focusBuilding(p),
    overview: () => overview(),
    setTab: (n) => setTab(n),
    /** the page for a tab: "how", "map", "graph", "history", "story" (an element in index.html) */
    page: (name) => document.getElementById(name),
    /** pause(), resume(), step(dt): the frame loop (features/record.js) */
    loop,
  };
  for (const [file, mod] of Object.entries(FEATURES)) {
    try {
      const f = mod.create?.(ctx);
      if (f) features.push({ name: file.replace(/^\.\/features\/|\.js$/g, ""), ...f });
    } catch (e) {
      console.error(`feature ${file}`, e);
    }
  }

  setupTop();
  setupPicking();
  setupKeys();
  sound.mountToggle(document.getElementById("sound-slot"), { className: "sound" });

  director.cut(shots["title-open"]);
  player.enter(); // the Story is the first tab
  if (DATASET) {
    // the Story is scripted on axios: another codebase opens on its own city, live
    document.getElementById("tab-story").hidden = true;
    setTab("explore");
  }
  requestAnimationFrame(() => document.getElementById("loader")?.classList.add("is-done"));
  // the opening: the lens lengthens and the scattered letters lock into one word
  setTimeout(() => tab === "story" && !player.started && director.go(shots.title), reduced ? 0 : 900);

  if (import.meta.env.DEV) {
    let simT = 0;
    window.__bo = {
      /** the render pipeline: pipeline.resolution = 1 pins full resolution (for stills) */
      pipeline,
      step(sec, fps = 30) {
        for (let i = 0; i < Math.round(sec * fps); i++) tick(1 / fps, (simT += 1 / fps));
        return { shot: director.shot?.id, fov: +director.s.fov.toFixed(2), t: +player.t.toFixed(2), tab, selected, hover };
      },
      go: (id) => director.go(shots[id]),
      cut: (id) => director.cut(shots[id]),
      tab: (name) => setTab(name),
      play: () => player.start(),
      seek: (t) => player.seek(t, true),
      focus: (path) => focusBuilding(path),
      history: (i) => (i == null ? history : history.select(i)),
      overview: () => overview(),
      hover: (path) => setHover(path),
      /** force the canvas to a size (a hidden tab never runs the ResizeObserver) */
      size(w, h) {
        canvas.style.cssText += `;width:${w}px;height:${h}px`;
        fit();
      },
      director, player, city, shots, cast, world, data, clock: city.clock, sound, get ledger() { return ledger; }, map, graph, band,
      features,
    };
  }

  // [memory/smart rendering agent: the frame loop, through the end of `loop` below]
  loop.wake("boot", 3000);
}

/*
 * The frame loop (CONTRACTS 2i) draws only what the picture needs:
 *   full rate  while anything changes: the camera (a flight, a cut, the orbit easing), the Story playing,
 *              input, a wake, a busy hold (features/frame-budget.js holds it while the city settles)
 *   idle rate  IDLE_FPS in Story, Explore and History when nothing changes: the ambient life (flicker,
 *              ghosts, drizzle); with reduced motion, no frames at all until the next wake
 *   off        Map, Graph, How it works and How to use (no 3D on show), and a hidden tab: the animation
 *              loop itself stops, and a wake starts it again
 * Features ask for frames with ctx.loop.wake(reason, ms?) (full rate for a moment) and
 * ctx.loop.busy(name, on) (held while on). features/record.js pauses the clock and steps it by hand.
 */
const IDLE_FPS = 12, WAKE_MS = 1500;
const SCENE_TABS = new Set(["story", "explore", "history"]);
const loop = {
  paused: false, last: 0, sim: 0, drawn: 0, hot: 0, why: "", running: false, holds: new Set(), frames: 0, heldRes: false, fullRun: 0,
  pause() { this.paused = true; },
  resume() {
    this.paused = false;
    this.last = performance.now();
    this.wake("resume");
  },
  step(dt) { tick(dt, (this.sim += dt)); },
  /** full rate for `ms` from now */
  wake(reason = "", ms = WAKE_MS) {
    const until = performance.now() + ms;
    if (until > this.hot) (this.hot = until), (this.why = reason);
    this.start();
  },
  /** hold the full rate while `on` (one hold per name) */
  busy(name, on = true) {
    if (on) {
      if (this.holds.has(name)) return;
      this.holds.add(name);
      this.start();
    } else if (this.holds.delete(name)) this.wake(`${name} done`, 250);
  },
  /** what the picture needs now: "full", "idle" or "off" */
  get mode() {
    if (document.hidden || !SCENE_TABS.has(tab)) return "off";
    if ((tab === "story" && player?.playing) || this.holds.size || performance.now() < this.hot) return "full";
    return reduced ? "off" : "idle";
  },
  start() {
    if (this.running || !city) return;
    this.running = true;
    this.last = performance.now();
    renderer.setAnimationLoop(frame);
  },
  stop() {
    this.running = false;
    renderer.setAnimationLoop(null);
  },
  /** draw one frame now, whatever the rate (a resize cleared the canvas) */
  now() {
    if (!city || this.paused || !SCENE_TABS.has(tab) || document.hidden) return;
    const t = performance.now();
    tick(Math.min(0.05, Math.max(0, (t - this.last) / 1000)), t / 1000);
    this.last = this.drawn = t;
  },
};

function frame(now) {
  const mode = loop.mode;
  if (mode === "off") return loop.stop();
  if (mode === "idle" && now - loop.drawn < 1000 / IDLE_FPS - 4) return;
  // render.js sets the resolution from the frame interval: idle frames are slow on purpose, so the scale
  // holds while idle and is handed back once the full rate has run long enough to measure again
  const r = pipeline.resolution;
  if (mode === "idle") {
    if (r.auto) (pipeline.resolution = r.scale), (loop.heldRes = true);
    loop.fullRun = 0;
  } else if (loop.heldRes && ++loop.fullRun > 40) (pipeline.resolution = null), (loop.heldRes = false);
  // never negative: after a long boot the first frame's timestamp can precede loop.last, and a negative dt
  // makes every damped value overshoot (the KIRO letters blew up across the first view). An idle frame's
  // dt is its real interval (to 0.1 s), so the ambient life keeps its speed.
  const dt = Math.min(mode === "idle" ? 0.1 : 0.05, Math.max(0, (now - loop.last) / 1000));
  loop.last = loop.drawn = now;
  loop.frames++;
  if (!loop.paused) tick(dt, now / 1000);
}
document.addEventListener("visibilitychange", () => document.hidden || loop.wake("visible"));
// a resize clears the canvas: draw it again at once, before it is shown empty
new ResizeObserver(() => {
  loop.now();
  loop.wake("resize");
}).observe(canvas);
// [/memory/smart rendering agent]

// ───────────── tabs ─────────────
// UI polish (v8): "use" is the How to use page; like "how", a page over everything
const TABS = ["story", "explore", "map", "graph", "history", "how", "use", "runs"];
const PAGES = ["how", "use", "runs"];

function setupTop() {
  const list = document.querySelector(".tabs");
  const buttons = [...list.querySelectorAll("[role=tab]")];
  for (const b of buttons) b.addEventListener("click", () => setTab(b.dataset.tab));
  // arrow keys move along the tabs (WAI-ARIA tabs pattern, automatic activation)
  list.addEventListener("keydown", (e) => {
    const i = buttons.indexOf(document.activeElement);
    if (i < 0) return;
    const j = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: buttons.length - 1 }[e.key];
    if (j == null) return;
    e.preventDefault();
    const b = buttons[(j + buttons.length) % buttons.length];
    b.focus();
    setTab(b.dataset.tab);
  });
  document.querySelectorAll("[data-goto]").forEach((a) => a.addEventListener("click", (e) => {
    e.preventDefault();
    setTab(a.dataset.goto);
  }));
  const repo = data.repo;
  document.getElementById("repo").textContent = repo.name ?? "";
  document.getElementById("commit").textContent = repo.commit ?? "";
  document.getElementById("story-length").textContent = LENGTH; // "about two minutes" (demo-script.js)
}

// the Runs page: mark the run this page is showing
for (const a of document.querySelectorAll("#runs .run")) {
  if ((new URL(a.href).searchParams.get("data") ?? null) === (DATASET ?? null)) a.setAttribute("aria-current", "page");
}

function setTab(name) {
  if (!TABS.includes(name) || name === tab) return;
  const from = tab;
  if (!PAGES.includes(from)) prevTab = from; // UI polish (v8): either page
  tab = name;
  document.body.dataset.tab = name;
  for (const b of document.querySelectorAll(".tabs [role=tab]")) {
    const on = b.dataset.tab === name;
    b.setAttribute("aria-selected", String(on));
    b.tabIndex = on ? 0 : -1;
  }
  document.getElementById("map").hidden = name !== "map";
  document.getElementById("graph").hidden = name !== "graph";
  document.getElementById("how").hidden = name !== "how";
  document.getElementById("use").hidden = name !== "use"; // UI polish (v8)
  document.getElementById("runs").hidden = name !== "runs";
  document.getElementById("story").hidden = name !== "story";
  document.getElementById("history").hidden = name !== "history";
  for (const f of features) safely(f, "onTab", name, from);
  document.getElementById("info").hidden = !["explore", "map", "graph"].includes(name);

  if (PAGES.includes(name)) return; // a page over everything; the views underneath keep their state
  resync = true;
  if (history.active && name !== "history") history.hide(); // every building back, the live notes; the live ledger below

  if (name === "story") {
    setHover(null);
    cam.leave();
    // the Story's own rules and rooms
    if (city.useStory) {
      if (applied !== "story") city.useStory();
      applied = "story";
      world.refresh();
    } else applyLedger(story);
    player.enter();
    if (!player.started) director.go(shots.title);
    return;
  }
  player.leave();
  feed.start();
  if (name === "history") {
    // the city as a git version had it: history.show() applies that version's ledger and buildings
    document.getElementById("peek").hidden = true;
    cam.enter();
    if (from === "story" || !director.orbit) cam.fly(selected && history.shows(selected) ? buildingShot(world.get(selected)) : overviewShot());
    history.show();
    return;
  }
  if (ledger) applyLedger(ledger);
  if (name === "explore") {
    cam.enter();
    if (from === "story" || !director.orbit) {
      if (selected) focusBuilding(selected);
      else cam.fly(firstViewShot()); // open close on the busiest street; Overview and Esc still frame the whole city
    }
  }
  if (name === "map") {
    map.show();
    map.select(selected);
  }
  if (name === "graph") graph.show();
  restBand();
}

/** The band when nothing is pointed at: the selected building, or the view's idle summary. */
function restBand() {
  if (!band) return;
  // a feature holding the band (the clock read, a room) keeps it when the pointer leaves a building
  for (const f of features) if (f.restBand?.(tab)) return;
  if (tab === "graph") {
    const n = graph.nodes?.find((x) => x.id === graph.focus);
    if (n) return band.node(n, { graph: true, filesShown: graph.expanded.has(n.kind === "folder" ? n.path : n.folder) });
    return band.idle("graph");
  }
  if (selected) return band.building(selected, { selected: true });
  band.idle(tab === "map" ? "map" : "explore");
}

// ───────────── the ledger ─────────────
function onLedger(raw) {
  // the views read rules where the city files them: a ledger folder can be an ancestor path or an
  // old short key, so resolve it the way city.applyLedger does (city.folderOf / city.fileKey)
  const folder = (f) => city.folderOf?.(f)?.path ?? f;
  const file = (f) => city.fileKey?.(f) ?? f;
  const l = { ...raw, raw, rules: raw.rules.map((r) => ({ ...r, folder: folder(r.folder) })), context: raw.context.map(file) };
  ledger = l;
  ix = ledgerIndex(l, data);
  try {
    risk = forecast(l, { city: data }); // heuristic: which rules a compaction now would most likely drop
  } catch (e) {
    risk = null;
    console.warn("forecast", e);
  }
  // UI polish (v8): the top bar names only a real session's ledger; the band says scripted or demo
  const live = document.getElementById("live");
  live.dataset.live = String(!l.scripted && !l.demo);
  live.hidden = l.scripted || l.demo;
  live.title = "A real session: data/ledger.json, read every 1.5 s";
  band.setLedger(l, ix, risk);
  map.setLedger(ix);
  graph.setLedger(l, ix, risk);
  for (const f of features) safely(f, "onLedger", l, ix, risk);
  if (tab !== "story" && tab !== "history") applyLedger(l);
  if (tab !== "story" && tab !== "history" && !hover) restBand();
}

/** Rebuild the rooms for a ledger (city.applyLedger, once city.js has it). */
function applyLedger(l) {
  if (!l || applied === l || !city.applyLedger) return;
  applied = l;
  city.applyLedger(l.raw ?? l); // the ledger as written; the city resolves its folders itself
  world.refresh();
}

// ───────────── explore: picking, hover, focus ─────────────
function setupPicking() {
  const ndc = new THREE.Vector2();
  let down = null, pending = null, lastPick = 0, timer = 0;
  const toNdc = (e) => {
    const r = canvas.getBoundingClientRect();
    return ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  };
  const pickAt = (e) => world.pick(toNdc(e), camera);

  // hover picks at most every 50 ms, and always on the last position the pointer reached
  const run = () => {
    timer = 0;
    lastPick = performance.now();
    if (pending && (tab === "explore" || tab === "history")) setHover(pickAt(pending));
    pending = null;
  };
  canvas.addEventListener("pointermove", (e) => {
    if ((tab !== "explore" && tab !== "history") || e.buttons) return;
    pending = e;
    if (timer) return;
    const wait = 50 - (performance.now() - lastPick);
    if (wait <= 0) run();
    else timer = setTimeout(run, wait);
  });
  canvas.addEventListener("pointerleave", () => {
    pending = null;
    if (tab === "explore" || tab === "history") setHover(null);
  });
  canvas.addEventListener("pointerdown", (e) => (down = { x: e.clientX, y: e.clientY, b: e.button }));
  canvas.addEventListener("pointerup", (e) => {
    if ((tab !== "explore" && tab !== "history") || !down || down.b !== 0) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5 || director.wasDrag;
    down = null;
    if (moved) return;
    const p = pickAt(e);
    if (p) (tab === "history" ? historyFocus(p) : focusBuilding(p)); // empty sky or ground: nothing happens
  });
}

function setHover(path) {
  if (path === hover) return;
  hover = path;
  world.highlight(hover, selected);
  canvas.style.cursor = tab === "explore" || tab === "history" ? (hover ? "pointer" : "grab") : "";
  if (tab === "history") return; // History's band keeps the timeline
  const peek = document.getElementById("peek");
  if (!hover) {
    peek.hidden = true;
    if (tab === "explore") restBand();
    return;
  }
  if (selected && hover !== selected) {
    // keep the open building in the band; name the one under the pointer in a single line
    const f = data.folders.get(hover);
    // fileCount: city.json caps `files` for huge folders (CONTRACTS 2e)
    const n = f ? f.fileCount ?? f.files.length : 0;
    peek.textContent = `${hover}${f ? `: ${n} ${n === 1 ? "file" : "files"}` : ""}. Click to open.`;
    peek.hidden = false;
  } else {
    peek.hidden = true;
    band.building(hover, { selected: hover === selected });
  }
}

/**
 * The one way to a building, from the 3D city, the map, the graph or the band: switch to Explore,
 * build its interior if it has none yet, fly there, open the cutaway, and read it in the band.
 */
function focusBuilding(path) {
  const b = world.get(path);
  if (!b) return console.warn(`focus: no building for ${path}`);
  if (tab !== "explore") {
    selected = path; // so entering Explore flies here, not to the overview
    setTab("explore");
    if (director.orbit && director.shot?.id === `building:${path}`) return;
  }
  selected = path;
  b.ensureInterior?.();
  cam.enter();
  cam.fly(buildingShot(b));
  world.highlight(hover, selected);
  map.select(path);
  document.getElementById("peek").hidden = true;
  band.building(path, { selected: true });
}

function overview() {
  selected = null;
  world.highlight(hover, null);
  map.select(null);
  if (tab === "history") {
    history.focus(null);
    return cam.fly(overviewShot());
  }
  if (tab !== "explore") {
    setTab("explore");
    return cam.fly(overviewShot()); // Overview frames the whole city from any tab, not the first view
  }
  cam.fly(overviewShot());
  restBand();
}

/** History: fly to a building and open it, staying on the version on show. */
function historyFocus(path) {
  const b = world.get(path);
  if (!b || !history.shows(path)) return;
  selected = path;
  b.ensureInterior?.();
  cam.fly(buildingShot(b));
  world.highlight(hover, selected);
  map.select(path);
  history.focus(path);
}

function setupKeys() {
  addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (PAGES.includes(tab)) return setTab(prevTab); // UI polish (v8)
    if ((tab === "explore" || tab === "history") && selected) overview();
    else if (tab === "graph" && graph.focus) graph.select(null);
  });
}

/**
 * The city state in Explore: the selected building opened. Rule states and files in context come
 * from the ledger the city has applied (city.applyLedger); only a city without it gets them here.
 */
/**
 * The Explore (or History) state, recomputed only when what it is built from changes: the ledger, the
 * selection, the hover, the tab or the codebase model. It ran every frame (a file-to-folder lookup and a
 * file scan per context file, the busiest links sorted), the same answer each time.
 */
let exploreMemo = null;
function exploreState(ledger = live.ledger, ix = live.ix, risk = live.risk) {
  const key = [ledger, ix, risk, selected, hover, tab, data.folders, data.links];
  if (exploreMemo && exploreMemo.key.every((v, i) => v === key[i])) return exploreMemo.state;
  const state = buildExploreState(ledger, ix, risk);
  exploreMemo = { key, state };
  return state;
}

function buildExploreState(ledger, ix, risk) {
  const k = (p) => world.key(p);
  const own = !city.applyLedger;
  const rules = {}, files = {}, newFiles = {}, open = {};
  if (own) for (const r of ledger?.rules ?? []) rules[r.id] = r.state;
  for (const f of ledger?.context ?? []) {
    if (own) files[f] = true;
    const folder = data.folderOfFile(f);
    const short = !world.byPath && folder && SHORT[folder] ? `${SHORT[folder]}/${f.slice(folder.length + 1)}` : null;
    if (short && own) files[short] = true;
    // a file the codebase does not have yet was written this session
    if (folder && !data.folders.get(folder).files.some(([n]) => `${folder}/${n}` === f)) {
      newFiles[f] = true;
      if (short) newFiles[short] = true;
    }
  }
  let links = [], ghost = null;
  // the open building's routes light up; with nothing open, the hovered building's (both at most 10,
  // the busiest: links.js draws no more than that on top of its capped set)
  const busiest = (p) => [...data.linksOf(p)].sort((a, b) => (b.n ?? 0) - (a.n ?? 0)).slice(0, 10).map((l) => `${k(p)}-${k(l.path)}`);
  if (selected) {
    open[k(selected)] = true;
    links = busiest(selected);
    const broken = ix?.byFolder.get(selected)?.find((r) => r.state === "broken");
    if (broken) ghost = { folder: k(selected), rule: broken.id };
  } else if (hover && tab === "explore") links = busiest(hover);
  // the clock holds still while the ledger carries no meter
  return { rules, files, newFiles, open, links, night: false, blackout: false, forgotten: false, ghost, kiro: false, car: "home", meter: ledger?.meter ?? null, forecast: risk, say: null };
}

// the live session, for exploreState's defaults (History passes its version's instead)
const live = { get ledger() { return ledger; }, get ix() { return ix; }, get risk() { return risk; } };

// ───────────── frame ─────────────
/** Call a feature's hook; a feature that throws is switched off for that hook, logged once. */
function safely(f, hook, ...args) {
  if (!f[hook]) return;
  try {
    f[hook](...args);
  } catch (e) {
    console.error(`feature ${f.name}.${hook}`, e);
    f[hook] = null;
  }
}

const fogNight = new THREE.Color("#12081c");
function tick(dt, time) {
  // Map, Graph and the page cover the picture: nothing to draw
  if (tab !== "story" && tab !== "explore" && tab !== "history") return;
  let state;
  if (tab === "story") {
    state = player.update(dt);
    if (!player.started) state = { ...state, kiro: true };
  } else state = tab === "history" ? exploreState(history.ledger, history.ix, null) : exploreState();
  director.update(dt);
  city.sky.position.copy(camera.position);
  applyCityState(city, state, dt, time, camera);
  city.clock.update(state, dt);
  for (const f of features) safely(f, "update", state, dt, time);
  // a change of view adopts the new state silently; only changes within a view make a sound
  if (resync) sound.resync(state);
  else sound.update(state, dt);
  resync = false;

  const d = director.distance();
  // features/weather.js sets scene.userData.fogPressure (0–1) from the context meter: the fog closes in
  const p = scene.userData.fogPressure ?? 0;
  scene.fog.near = d + 70 * (1 - 0.6 * p);
  scene.fog.far = d + 560 * (1 - 0.55 * p);
  scene.fog.color.copy(city.sky.material.uniforms.uHorizon.value).lerp(fogNight, 0.35 + city.state.night * 0.5);
  pipeline.render(dt, director);
}
