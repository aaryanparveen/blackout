/*
 * The city: a fixed environment (the Blender street, the district plan, the painted style, the sky)
 * whose content is data. Folders are buildings, files are rooftop structures, imports are wires,
 * and the rules a session files land as rooms. See design/CONTRACTS.md.
 *
 *   const city = await loadCity(scene, base, cityData?)
 *     cityData   parsed data/city.json (CONTRACTS §1). Omitted: fetched from `${base}data/city.json`
 *                (and, failing that, built from codebase.js + district-data.js).
 *
 *   city.buildings          Map(path → Building); also readable as city.buildings[path], and by the
 *                           old short keys (city.buildings.core, .get("core")).
 *   Building = { path, kind: 'hero'|'district', slot, node, box, frame, roof, interior|null,
 *                folder: { path, label, files, role, summary, exports, weight, … }, notes, rules, used, cut,
 *                open(amount = 1, { instant }),   // peel the facade (0 closes); builds the rooms if needed
 *                ensureInterior({ now }) }        // build the cutaway now; now: paint every room this call
 *     Every mesh of a building has userData.building = path (district buildings: their front and an
 *     invisible pick box), so the first raycast hit that carries it names the building.
 *     roof.towers: Map(file name → { box, h, file, mesh? }); interior: { rooms, uStart, width, top, group }.
 *     Rooms: with building.grid (CONTRACTS 2c, published by the exteriors) one room per window bay and
 *     floor, at the facade's own floor levels and bay widths (bays too narrow to furnish share a room),
 *     the ground floor per grid.ground.kind; without a grid, a uniform floors × bays grid. Either way the
 *     ground floor holds the lobby: a paper notice like the rule notices with one line about what the
 *     folder is, lit even when the floors above are shut. A grid published after a
 *     cutaway was built rebuilds it. A Blender slot with no folder stays as dark scenery
 *     (b.unused, listed in city.unusedSlots, its meshes userData.unused and never userData.building):
 *     no plate, roof, signs or wires.
 *
 *   city.applyNotes(notes)     folder notes (CONTRACTS 2b/2d/2e): data/notes.json, written by the MCP's
 *                              describe_folder and by the audit. The UI polls it like the ledger and
 *                              passes what it read. The demo's own notes (data/demo/notes.json, used
 *                              only when its `repo` is this city's) stay underneath, field by field.
 *                              Merges each folder's analyzer defaults (city.json) with its note into
 *                              building.notes = { path, label, summary, summarySource, analyzerSummary,
 *                                exports, weight, sign, tagline, role, signs, design, theme, audit, what,
 *                                whatSource, by, updatedAt, folderRole }
 *                              `what` is the first line about the folder (the audit's `contains`, else the
 *                              summary); sign defaults to the folder's label; tagline, role, design and
 *                              theme are null and signs [] unless a note sets them. Calls
 *                              building.repaintFacade?.() for each building whose outside (sign, tagline,
 *                              role, signs, design, theme) changed, and repaints changed lobby boards.
 *                              Returns { changed, repainted } (folder paths). The notes read at load are
 *                              also on each city.json folder as `folder.notes` before any facade is
 *                              painted, so the first paint can use them; that first pass repaints nothing.
 *   city.applyCityData(data)   a new city.json (features/city-feed.js polls it): refreshes folder data,
 *                              asks the district to place(folder, plot) new folders (they rise) and
 *                              remove(path) gone ones (they sink), then notes and rooms. A Blender
 *                              building is never removed live. Returns { added, removed, updated,
 *                              pending } (pending: not placed or removed yet).
 *
 *   city.applyLedger(ledger)   the live session (CONTRACTS ledger schema). Rules become rule rooms in
 *                              their folder; rule state drives each notice; ledger.context lights the
 *                              files' rooftop structures and workstations; a folder with neither is
 *                              abandoned (dark windows, cobwebbed rooms). Only rooms whose contents
 *                              changed are repainted, a few per frame. Returns { rules, unplaced, repaint }.
 *                              Each rule also carries what its notice shows (noticeOf): stone (a rule
 *                              Kiro reloads: `promoted`, or a steering or spec `source`), tape (one per
 *                              compaction it came through, from blackout/src/provenance.mjs), stamps (one
 *                              per restore), and the words the last paraphrase dropped (weakKeep and
 *                              the check's `missing`, read with text.mjs). A generated building whose
 *                              rooms are full rises a storey (district.setRooms, CONTRACTS 2f).
 *   city.useStory()            back to the scripted Story (its rules, its rooms, every window lit).
 *   city.storyLedger           the Story as a ledger (folders as paths).
 *   city.mode                  "story" | "ledger"
 *   city.folderOf(folder)      a ledger folder (path, ancestor path or old key) → Building | null
 *   city.fileKey(file)         a context file (or an old short-key path) → its canonical path
 *
 *   applyCityState(city, state, dt, time, camera)   every frame. state keys are folder paths (old short
 *     keys still work): rules {id: lit|weak|lost|broken|restored}, files {"src/app/main.js": true},
 *     newFiles, open {"src/app": true}, links ["src/app-src/util"], dark, night, blackout,
 *     forgotten, ghost {folder, rule}, kiro. In ledger mode, rules and files default to the ledger's.
 */
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { toon, flat, INK } from "./materials.js";
import { loadFonts, text3d } from "./type3d.js";
import { facadeFrame } from "./facade.js";
import { buildInterior, updateInterior, setRooms, pumpRooms, paintNow, pendingRooms, disposeInterior, uniformSlots, paperStates, repaintAll } from "./interiors.js";
import { roomsOf, floorsFor } from "./layout.js";
import { buildRooftop, updateRooftop, roofHeight } from "./rooftops.js";
import { buildLinks, updateLinks } from "./links.js";
import { makeSky, makeBats, updateBats, MOON_DIR } from "./sky.js";
import { makeGhost } from "./ghost.js";
import { LEGACY, SLOTS, STORY, builtinCity } from "./codebase.js";
import { DISTRICT } from "./district-data.js";
// painted facades over the Blender buildings, and the district of the rest of the repo
import { dressBuildings, updateFacades } from "./dressing.js";
import { buildDistrict } from "./district.js";
import { buildKiro, updateKiro } from "./kiro.js";
import * as E from "./exterior-paint.js";
// the checker's own word analysis and the rules' provenance (pure modules of the CLI), when present
const BO = import.meta.glob(["../../blackout/src/text.mjs", "../../blackout/src/provenance.mjs"], { eager: true });
const TEXT = BO["../../blackout/src/text.mjs"] ?? {};
const PROV = BO["../../blackout/src/provenance.mjs"] ?? {};

const PLAZA = new THREE.Vector3(0, 0, 34);
const original = (o) => o.userData.name ?? o.name;

/** Which face of each Blender building opens, when it has no name plate to tell us (by Blender slot). */
const DEFAULT_SIDE = { "building 5": "+z", "building 6": "-x", "building 8": "+z" };

/** The cutaway rooms of the Blender buildings (by slot): rule rooms first (top floor), then the folder's biggest files. */
const INTERIORS = {
  "building 1": { floors: 2, bays: 3, roomW: 5.4, floorH: 4.4, depth: 4.6 },
  "building 2": { floors: 3, bays: 4, roomW: 5.6, floorH: 4.4, depth: 5 },
  "building 4": { floors: 3, bays: 3, roomW: 5.6, floorH: 4.6, depth: 5 },
  "building 3": { floors: 3, bays: 2, roomW: 5.4, floorH: 4.2, depth: 4.6 },
};
/** the Blender slot that is the city's gateway (the repo root's building) */
const GATEWAY = "building 1";
/** the other Blender buildings: as many floors as fit under the roof, up to four */
const HERO_SPEC = { floors: 4, bays: 3, roomW: 5.6, floorH: 4.4, depth: 5 };
/** district buildings: the street floors only, behind the painted front; the rest stays shut */
const DISTRICT_SPEC = { floors: 3, bays: 4, roomW: 5.4, floorH: 4.4, depth: 4.6 };

/**
 * Cutaways kept built, the open ones included, besides the Story's (CONTRACTS 2i): past these, the
 * one closed longest ago is freed, rooms, canvases and all; it is built again when next opened.
 */
const MAX_INTERIORS = 4;
let frameNo = 0; // when each cutaway was last open or asked for

const LIT = new THREE.Color(0.888, 0.323, 0.027).multiplyScalar(1.6);
const DARK_WINDOW = new THREE.Color(0.024, 0.019, 0.037);
const PUMPKIN_GLOW = new THREE.Color(1.0, 0.434, 0.027).multiplyScalar(1.7);
const EMPTY = Object.freeze({});
const NONE = Object.freeze([]);

/** Buildings by folder path; old short keys ("core") resolve too. */
class Buildings extends Map {
  get(k) {
    return super.get(k) ?? (LEGACY[k] !== undefined ? super.get(LEGACY[k]) : undefined);
  }
  has(k) {
    return super.has(k) || (LEGACY[k] !== undefined && super.has(LEGACY[k]));
  }
  /** let code index it like the old object: buildings["src/app"], buildings.<short key> */
  alias(k) {
    if (k in this || k in Map.prototype) return;
    Object.defineProperty(this, k, { get: () => this.get(k), enumerable: false, configurable: true });
  }
}

async function fetchCity(base) {
  try {
    const res = await fetch(`${base}data/city.json`, { cache: "no-cache" });
    if (res.ok) return await res.json();
    console.warn(`[city] data/city.json: ${res.status}, using the built-in demo city`);
  } catch (e) {
    console.warn("[city] data/city.json unreadable, using the built-in demo city", e);
  }
  return builtinCity(DISTRICT);
}

const cleanPath = (p) => String(p ?? "").replace(/\\/g, "/").replace(/^\.?\/+/, "").replace(/\/+$/, "");
const labelOf = (path) => (path.includes("/") ? path : `${path}/`);

/** city.json → folders with clean paths, files largest first, at most one folder per slot */
function readCity(data) {
  const seen = new Set(), slots = new Set();
  const folders = [];
  for (const f of data?.folders ?? []) {
    const path = cleanPath(f.path);
    if (!path || seen.has(path)) continue;
    seen.add(path);
    // files largest first; a pair already clean ([name, lines ≥ 1]) is kept as it is, not copied (n8n
    // carries about 200,000 of them)
    const files = [];
    for (const x of f.files ?? []) {
      if (!Array.isArray(x) || !x[0]) continue;
      files.push(x.length === 2 && typeof x[0] === "string" && typeof x[1] === "number" && x[1] >= 1 ? x : [String(x[0]), Math.max(1, +x[1] || 1)]);
    }
    files.sort((a, b) => b[1] - a[1]);
    let slot = SLOTS[f.slot] && !slots.has(f.slot) ? f.slot : null;
    if (slot) slots.add(slot);
    folders.push({
      path, files, role: f.role ?? null, slot, label: labelOf(path), lines: files.reduce((a, x) => a + x[1], 0),
      // files is capped for huge folders: fileCount is the real count (rooms are counted from it)
      fileCount: Number.isInteger(f.fileCount) && f.fileCount >= files.length ? f.fileCount : files.length,
      // what the analyzer says about it (CONTRACTS 2b), and its plot (2e) when the data has one
      summary: typeof f.summary === "string" ? f.summary : null,
      summarySource: f.summarySource ?? null,
      exports: Array.isArray(f.exports) ? f.exports.filter((e) => Array.isArray(e) && e[0]).map(([n, k]) => [String(n), String(k ?? "")]) : [],
      weight: Number.isFinite(+f.weight) ? +f.weight : null,
      imports: Array.isArray(f.imports) ? f.imports : [],
      plot: Number.isInteger(f.plot) ? f.plot : null,
    });
  }
  const paths = new Set(folders.map((f) => f.path));
  const links = (data?.links ?? []).map(([a, b, n]) => [cleanPath(a), cleanPath(b), +n || 0]).filter(([a, b, n]) => a !== b && paths.has(a) && paths.has(b) && n >= 3);
  return { repo: data?.repo ?? {}, folders, links };
}

// ───────────────────────────── folder notes ─────────────────────────────

async function fetchJSON(url) {
  try {
    const res = await fetch(url, { cache: "no-cache" });
    if (!res.ok || !(res.headers.get("content-type") ?? "").includes("json")) return null;
    return await res.json();
  } catch {
    return null;
  }
}

const NOTE_KEYS = ["summary", "sign", "tagline", "role", "signs", "design", "theme", "audit", "by", "updatedAt"];
const OUTSIDE_KEYS = ["sign", "tagline", "role", "signs", "design", "theme"];

/** The demo's notes count only for the demo's repo. */
function demoLayer(demo, repoName) {
  if (!demo?.folders || (demo.repo && demo.repo !== repoName)) return {};
  return demo.folders;
}

/** A folder's note: the live note's fields over the demo's. */
function noteFor(city, path) {
  const live = city.notesLive?.folders?.[path] ?? null;
  const demo = city.notesDemo?.[path] ?? null;
  if (!live && !demo) return {};
  const out = {};
  for (const k of NOTE_KEYS) {
    const v = live?.[k] !== undefined ? live[k] : demo?.[k];
    if (v !== undefined && v !== null && v !== "") out[k] = v;
  }
  return out;
}

/** Analyzer defaults (the city.json folder) plus the note: building.notes. */
function mergeNote(folder, note) {
  const audit = note.audit && typeof note.audit === "object" ? note.audit : null;
  const summary = typeof note.summary === "string" ? note.summary : folder.summary ?? null;
  const summarySource = typeof note.summary === "string" ? "note" : folder.summarySource ?? null;
  const signs = Array.isArray(note.signs) ? note.signs.map(String).filter(Boolean).slice(0, 8) : [];
  return {
    path: folder.path,
    label: folder.label,
    summary,
    summarySource,
    analyzerSummary: folder.summary ?? null,
    exports: folder.exports ?? [],
    weight: folder.weight ?? null,
    sign: typeof note.sign === "string" ? note.sign : folder.label,
    tagline: typeof note.tagline === "string" ? note.tagline : null,
    role: typeof note.role === "string" ? note.role : null,
    signs,
    design: typeof note.design === "string" ? note.design : null,
    theme: typeof note.theme === "string" ? note.theme : null,
    audit,
    what: typeof audit?.contains === "string" && audit.contains ? audit.contains : summary,
    whatSource: typeof audit?.contains === "string" && audit.contains ? "audit" : summarySource,
    by: note.by ?? null,
    updatedAt: note.updatedAt ?? null,
    folderRole: folder.role ?? null,
  };
}
const outsideSig = (n) => JSON.stringify(OUTSIDE_KEYS.map((k) => n?.[k] ?? null));

/** The first sentence of a text, at most about 120 characters: the lobby notice's one line. */
function oneLine(t) {
  const s = String(t ?? "").replace(/\s+/g, " ").trim();
  if (!s) return null;
  const first = s.split(/(?<=[.!?])\s+(?=[A-Z0-9`"'(])/)[0];
  return first.length <= 120 ? first : `${first.slice(0, 117).replace(/\s+\S*$/, "")}…`;
}

/** What a lobby's notice says (its spec's signature repaints it when this changes): one line about the folder. */
function lobbySpec(b) {
  const n = b.notes ?? {};
  const files = b.folder.fileCount ?? b.folder.files?.length ?? 0;
  return {
    kind: "lobby",
    info: { path: b.folder.label ?? b.path, what: oneLine(n.what) ?? `${files} file${files === 1 ? "" : "s"}. Not described yet.` },
  };
}

/** Merge notes into every building; repaint the outsides and lobbies that changed. */
function applyNotes(city, live, { initial = false } = {}) {
  if (live !== undefined) city.notesLive = live && typeof live === "object" ? live : null;
  const changed = [], repainted = [];
  for (const b of city.list) {
    const folder = city.folderData.get(b.path) ?? b.folder;
    const next = mergeNote(folder, noteFor(city, b.path));
    const sig = outsideSig(next);
    const was = b.notesSig;
    b.notes = next;
    b.notesSig = sig;
    if (was !== undefined && was !== sig) changed.push(b.path);
    if (!initial && was !== undefined && was !== sig && typeof b.repaintFacade === "function") {
      try {
        b.repaintFacade();
        repainted.push(b.path);
      } catch (e) {
        console.warn(`[city] repaintFacade(${b.path})`, e);
      }
    }
    if (b.interior) setRooms(b.interior, roomSpecs(b, b.interior.capacity), { lobby: lobbySpec(b) });
  }
  return { changed, repainted };
}

export async function loadCity(scene, base = "./", cityData = null) {
  const t0 = performance.now();
  const [gltf, raw] = await Promise.all([
    new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(`${base}models/city.glb`),
    cityData ?? fetchCity(base),
    loadFonts(base),
  ]);
  const data = readCity(raw);
  // folder notes: the live file the MCP writes, over the demo's (only for the demo's repo); every
  // city.json folder carries its merged note before anything is painted
  const [notesLive, notesDemo] = await Promise.all([fetchJSON(`${base}data/notes.json`), fetchJSON(`${base}data/demo/notes.json`)]);
  const notesState = { notesLive, notesDemo: demoLayer(notesDemo, data.repo?.name) };
  for (const f of data.folders) f.notes = mergeNote(f, noteFor(notesState, f.path));
  const root = gltf.scene;
  scene.add(root);
  root.updateMatrixWorld(true);

  // ── materials: toon everywhere, ink outlines, glowing things unlit ──────────────────────
  const ink = flat(INK);
  const converted = new Map();
  const convert = (m) => {
    if (converted.has(m)) return converted.get(m);
    let out;
    const glowing = m.emissive && m.emissive.getHex() !== 0;
    if (m.name === "InkOutline") out = ink;
    else if (m.emissiveMap) out = flat(0xffffff, { map: m.emissiveMap });
    else if (glowing) out = flat(m.emissive.clone().multiplyScalar(m.emissiveIntensity ?? 1));
    else out = toon(m.color.clone(), { brick: m.userData?.web_brick });
    out.name = m.name;
    converted.set(m, out);
    return out;
  };
  const byName = new Map();
  root.traverse((o) => {
    byName.set(original(o), o);
    if (o.isMesh) o.material = convert(o.material);
  });
  const heroCam = byName.get("Camera");
  if (heroCam) heroCam.visible = false;

  // ── sky, light ──────────────────────────────────────────────────────────────────────────
  const sky = makeSky();
  scene.add(sky);
  const hemi = new THREE.HemisphereLight(0xffa184, 0x2a1640, 1.7);
  const sun = new THREE.DirectionalLight(0xff8a62, 1.9);
  sun.position.set(-60, 90, 120);
  const moonLight = new THREE.DirectionalLight(0xff2a1a, 0);
  moonLight.position.copy(MOON_DIR).multiplyScalar(300);
  scene.add(hemi, sun, moonLight);
  scene.fog = new THREE.Fog(0x2a1238, 200, 700);
  const bats = makeBats();
  scene.add(bats);

  // ── the Blender buildings: one per slot, holding the folder the data gives that slot ────
  const bySlot = new Map(data.folders.filter((f) => f.slot).map((f) => [f.slot, f]));
  const lightState = { night: 0, moon: 0, power: 1, kiro: 1, forgotten: 0 };
  const heroes = [];
  for (const [slot, style] of Object.entries(SLOTS)) {
    const node = byName.get(slot);
    if (!node) continue;
    const folder = bySlot.get(slot) ?? { path: null, label: "TO LET", files: [], role: null };
    const box = new THREE.Box3().setFromObject(node);
    const plate = [...node.children].find((c) => /Plane\.\d+/.test(original(c))) ?? (slot === "building 2" ? byName.get("building 2.001") : null);
    let side = DEFAULT_SIDE[slot];
    let focus = box.getCenter(new THREE.Vector3());
    if (plate) {
      focus = plate.getWorldPosition(new THREE.Vector3());
      const d = { "+x": Math.abs(focus.x - box.max.x), "-x": Math.abs(focus.x - box.min.x), "+z": Math.abs(focus.z - box.max.z), "-z": Math.abs(focus.z - box.min.z) };
      side = Object.keys(d).sort((a, b) => d[a] - d[b])[0];
    }
    const frame = facadeFrame(box, side, focus);
    let plateWidth = 0;
    if (plate) {
      const pb = new THREE.Box3().setFromObject(plate);
      const ps = pb.getSize(new THREE.Vector3());
      plateWidth = Math.abs(frame.right.x) > 0.5 ? ps.x : ps.z;
    }
    // each building owns its materials, so it can be cut open on its own
    const own = new Map();
    const windows = flat(LIT.clone());
    node.traverse((o) => {
      if (!o.isMesh) return;
      if (o.material.name === "WindowLit") o.material = windows;
      else {
        if (!own.has(o.material)) own.set(o.material, o.material.clone());
        o.material = own.get(o.material);
      }
    });
    const mats = [...own.values(), windows];
    const b = {
      path: folder.path, kind: "hero", slot, style, key: style, folder, node, box, frame, windows, mats, plate, plateWidth,
      lit: 1, life: 1, cut: 0, want: 0, interior: null, roof: null, rules: [], ctx: [], used: true,
    };
    if (folder.path) {
      node.traverse((o) => (o.userData.building = folder.path));
      if (plate) plate.traverse((o) => (o.userData.building = folder.path));
      b.notes = folder.notes;
    } else {
      // no folder for this slot (a repo with fewer folders): the building stays as the street's scenery,
      // dark, unnamed and not pickable (no userData.building), for the fog to take (city.unusedSlots);
      // no plate, roof, signs or wires
      b.unused = true;
      windows.color.copy(DARK_WINDOW);
      node.traverse((o) => (o.userData.unused = true));
      if (plate) plate.visible = false;
    }
    heroes.push(b);
  }
  const mapped = heroes.filter((h) => h.path);
  const unusedSlots = heroes.filter((h) => h.unused).map(({ node, box, slot, frame }) => ({ node, box, slot, frame }));

  // rooftops: one structure per file (the Story's new file hides until the agent writes it); none
  // on a hidden slot
  for (const b of mapped) {
    b.roof = buildRooftop({ key: b.path, lang: b.style, node: b.node, box: b.box }, b.folder, b.frame, PLAZA, STORY.fresh[b.path] ?? []);
    root.add(b.roof.group);
  }

  // painted facades: their wall materials join b.mats here, before the cutaway clips b.mats (the
  // hidden slots get no facade or name board)
  const repo = String(data.repo?.name ?? "repo").split("/").pop() || "repo";
  root.add(await dressBuildings(mapped, { repo }));

  // ── the jack-o'-lanterns: scenery, candles that survive a blackout ──────────────────────
  const pumpkins = [];
  root.traverse((o) => {
    if (o.isMesh && o.material.name === "PumpkinGlow") {
      const glow = flat(PUMPKIN_GLOW.clone());
      o.material = glow;
      pumpkins.push({ glow, seed: pumpkins.length });
    }
  });

  // ── the agent's car ─────────────────────────────────────────────────────────────────────
  const carParts = ["Props_CarBody", "Props_CarGlass", "Props_Tire", "Props_TailLight"].map((n) => byName.get(n)).filter(Boolean);
  const carBox = new THREE.Box3();
  carParts.forEach((p) => carBox.expandByObject(p));
  const car = new THREE.Group();
  car.position.copy(carBox.getCenter(new THREE.Vector3())).setY(0);
  root.add(car);
  car.updateMatrixWorld(true);
  carParts.forEach((p) => car.attach(p));
  car.userData.home = car.position.clone();

  // ── ghost of a broken rule ──────────────────────────────────────────────────────────────
  const ghost = makeGhost();
  ghost.visible = false;
  ghost.userData.s = 0;
  scene.add(ghost);

  // ── anamorphic lettering ────────────────────────────────────────────────────────────────
  // KIRO: the four letters modelled in Blender, re-pivoted on their centres (kiro.js)
  const kiro = buildKiro({ byName }, root);
  // FORGOTTEN: red letters that only line up from the moon shot
  const red = flat(new THREE.Color(1.6, 0.05, 0.04));
  const forgotten = [..."FORGOTTEN"].map((ch) => {
    const t = text3d(ch, { size: 1, depth: 0.3, font: "display", material: red, outline: 0.06 });
    t.position.y = -0.5;
    const pivot = new THREE.Group();
    pivot.add(t);
    pivot.visible = false;
    scene.add(pivot);
    return { node: pivot, width: t.userData.width, height: 1, base: 1 };
  });

  // things the camera director may slide flat (props in front of a facade)
  const actors = [];
  root.traverse((o) => {
    if (o.parent !== root) return;
    const n = original(o);
    if (/^(Props_|Planters_|Pumpkin_)/.test(n) && !carParts.includes(o)) {
      actors.push({ node: o, home: o.position.clone(), world: o.getWorldPosition(new THREE.Vector3()) });
    }
  });

  // ── the district: one building per folder without a slot, plus the blocks and skyline ───
  const linked = new Set(data.links.flatMap(([a, b]) => [a, b]));
  const district = await buildDistrict(root, heroes, data.folders.filter((f) => !f.slot), { linked, plaza: PLAZA });
  const folderData = new Map(data.folders.map((f) => [f.path, f]));
  for (const d of district.buildings) asDistrictBuilding(d, folderData.get(d.path) ?? { path: d.path, label: labelOf(d.path), files: d.folder?.files ?? [] });

  // import wires between the rooftop poles
  const poles = new Map();
  for (const b of heroes) if (b.path) poles.set(b.path, b.roof);
  for (const d of district.buildings) if (d.roof.anchor) poles.set(d.path, d.roof);
  const links = buildLinks(data.links, poles);
  root.add(links.group);

  // ── the map of buildings ────────────────────────────────────────────────────────────────
  const buildings = new Buildings();
  for (const b of [...heroes.filter((h) => h.path), ...district.buildings]) buildings.set(b.path, b);
  for (const [k] of buildings) buildings.alias(k);
  for (const k of Object.keys(LEGACY)) if (buildings.has(k)) buildings.alias(k);
  const list = [...buildings.values()];

  const city = {
    root, scene, byName, buildings, list, links, sky, hemi, sun, moonLight, bats, pumpkins, car, ghost, kiro, forgotten, actors,
    state: lightState,
    district: district.buildings, // [{ name, path, role, box, frame, ... }] for camera shots
    plan: district.plan, // the district's plan: streets, blocks, buildings[path].rect (the 2D map reads it)
    streets: district.streets, // the street network in use: { segments: [{ a, b, width, sidewalk }] } (street lamps)
    data, repo, mode: "story", ledger: null, ledgerRules: {}, ledgerFiles: {},
    storyLedger: STORY,
    unusedSlots, // Blender buildings with no folder: [{ node, box, slot, frame }], scenery in the fog (CONTRACTS 2g)
    folderData, notesLive: notesState.notesLive, notesDemo: notesState.notesDemo, districtApi: district, heroes,
    // longest path first, so a file finds its deepest folder
    byLength: [...buildings.keys()].sort((a, b) => b.length - a.length),
  };

  // ── resolving keys ──────────────────────────────────────────────────────────────────────
  const fileMemo = new Map(), linkMemo = new Map();
  city.memo = { fileMemo, linkMemo, ownerMemo: new Map() };
  // per-frame bookkeeping (n8n has 3,000 buildings): the cutaways built, and the roofs with a lit file
  city.interiors = new Set();
  city.roofsLit = new Set();
  city.lightsDirty = new Set(); // buildings whose use changed since the last frame
  city.easing = new Set(); //      buildings whose lights are still on their way
  city.litSet = new Set(); //      buildings with their lights on (a change of power reaches only these)
  city.lightSig = null;
  city.pathOf = (k) => (buildings.get(k) ? buildings.get(k).path : k);
  // the deepest folder of a file that is a building: its ancestors, nearest first (a lookup each, not
  // a walk over every building)
  const own = (p) => Map.prototype.get.call(buildings, p);
  city.folderOfFile = (key) => {
    for (let i = key.lastIndexOf("/"); i > 0; i = key.lastIndexOf("/", i - 1)) {
      const b = own(key.slice(0, i));
      if (b) return b;
    }
    return null;
  };
  city.fileKey = (raw) => {
    if (fileMemo.has(raw)) return fileMemo.get(raw);
    if (fileMemo.size > 20000) fileMemo.clear(); // a long session's files: the memo never grows past this
    let key = cleanPath(raw);
    if (!city.folderOfFile(key)) {
      const i = key.indexOf("/");
      const head = key.slice(0, i);
      if (i > 0 && LEGACY[head] && buildings.has(LEGACY[head])) key = `${LEGACY[head]}${key.slice(i)}`;
    }
    fileMemo.set(raw, key);
    return key;
  };
  city.folderOf = (folder) => {
    const f = cleanPath(folder);
    if (buildings.get(f)) return buildings.get(f);
    // the nearest ancestor that is a building
    for (let p = f; p.includes("/"); ) {
      p = p.slice(0, p.lastIndexOf("/"));
      if (buildings.get(p)) return buildings.get(p);
    }
    // a parent of buildings: the biggest of them
    const kids = list.filter((b) => b.path.startsWith(f + "/")).sort((a, b) => (b.folder.lines ?? 0) - (a.folder.lines ?? 0));
    if (kids.length) return kids[0];
    // the repo root: the gateway
    if (!f || f === ".") return heroes.find((h) => h.slot === GATEWAY && h.path) ? buildings.get(heroes.find((h) => h.slot === GATEWAY).path) : null;
    return null;
  };
  const linkIds = new Set(links.items.map((l) => l.id));
  city.linkId = (id) => {
    if (linkIds.has(id)) return id;
    if (linkMemo.has(id)) return linkMemo.get(id);
    if (linkMemo.size > 20000) linkMemo.clear();
    let out = id;
    for (let i = id.indexOf("-"); i > 0; i = id.indexOf("-", i + 1)) {
      const a = buildings.get(id.slice(0, i)), b = buildings.get(id.slice(i + 1));
      if (a && b) {
        out = `${a.path}-${b.path}`;
        break;
      }
    }
    linkMemo.set(id, out);
    return out;
  };

  // ── buildings that open ─────────────────────────────────────────────────────────────────
  for (const b of list) canOpen(city, b);
  // whatever changes the city asks the frame loop for frames (features/frame-budget.js sets city.wake)
  city.wake = null;
  const woken = (why, fn) => (...a) => {
    const out = fn(...a);
    city.wake?.(why);
    return out;
  };
  city.applyLedger = woken("ledger", (ledger) => applyLedger(city, ledger));
  city.useStory = woken("story", () => applyLedger(city, STORY));
  city.applyNotes = woken("notes", (notes) => applyNotes(city, notes));
  city.applyCityData = woken("city", (raw) => applyCityData(city, raw));
  /** paint every room again (after a lost WebGL context: their canvases were freed once uploaded) */
  city.repaintRooms = () => {
    repaintAll();
    city.wake?.("repaint");
  };
  /** true while something in the city is still on its way (applyCityState sets it each frame) */
  city.settling = false;

  // every building's merged note (no repaint: the facades were just painted from folder.notes)
  applyNotes(city, undefined, { initial: true });
  // the Story's rules land in their folders; the cutaways the Story files them in are painted now (its
  // shots read them at boot) and stay built. Another codebase has none of the Story's folders: its
  // Blender buildings are built when first opened, like the rest.
  applyLedger(city, STORY);
  for (const b of heroes) if (b.path && INTERIORS[b.slot] && b.rules.length) {
    ensureInterior(city, b, { now: true });
    b.keep = true;
  }

  console.info(`[city] ${buildings.size} folders (${heroes.filter((h) => h.path).length} Blender, ${district.buildings.length} district), ${links.items.length} wires: ${Math.round(performance.now() - t0)} ms`);
  return city;
}

// ───────────────────────────── rooms from the ledger ─────────────────────────────

/** Most rooms one cutaway paints (each is a few MB of texture); past it, the upper floors stay shut. */
const MAX_ROOMS = 30;
/** Ground floors that are one open space: the lobby takes the middle of it. */
const WIDE_GROUND = new Set(["lobby", "portico", "platform"]);
const SLAB = 0.34; // interiors.js T

/**
 * Rooms behind the facade's own windows (building.grid, CONTRACTS 2c): one per window bay and floor at
 * the facade's floor levels. A room's sides fall midway between two bays; bays too narrow to furnish
 * at that floor height share a room. The ground floor follows grid.ground.kind: lobby, portico and
 * platform are one open lobby in the middle (other bays beside it are rooms), shopfront and plain are a
 * room per bay with the lobby nearest the middle. Returns null when the grid cannot be used.
 */
export function gridSlots(grid, face, { need = 0 } = {}) {
  const levels = [...(grid?.floorH ?? [])].map(Number).filter(Number.isFinite).sort((a, b) => a - b);
  const bays = (grid?.bays ?? []).filter((x) => Array.isArray(x) && x.length >= 2).map(([a, c]) => [Math.min(+a, +c), Math.max(+a, +c)]).filter(([a, c]) => Number.isFinite(a) && c - a > 0.3).sort((x, y) => x[0] - y[0]);
  if (levels.length < 2 || !bays.length) return null;
  const gaps = bays.slice(1).map((bb, i) => Math.max(0, bb[0] - bays[i][1]));
  const pad = Math.min(0.6, gaps.length ? Math.min(...gaps) / 2 : 0.4);
  const lo = (face?.uMin ?? -Infinity) + 0.3, hi = (face?.uMax ?? Infinity) - 0.3;
  const edges = [Math.max(lo, bays[0][0] - pad)];
  for (let i = 1; i < bays.length; i++) edges.push((bays[i - 1][1] + bays[i][0]) / 2);
  edges.push(Math.min(hi, bays.at(-1)[1] + pad));
  // how wide a room must be to furnish, at the upper floors' height (painted rooms scale with height)
  const heights = levels.slice(1).map((y, i) => y - levels[i]);
  const upper = heights.length > 1 ? heights.slice(1).sort((a, b) => a - b)[Math.floor((heights.length - 1) / 2)] : heights[0];
  const s = THREE.MathUtils.clamp((upper - SLAB) / 3.6, 0.78, 1.55);
  const minW = 2 * (1.75 * s + 0.15);
  const groups = [];
  for (let start = 0, i = 1; i < edges.length; i++) {
    if (edges[i] - edges[start] >= minW || i === edges.length - 1) {
      groups.push([edges[start], edges[i]]);
      start = i;
    }
  }
  if (groups.length > 1 && groups.at(-1)[1] - groups.at(-1)[0] < minW) groups.at(-2)[1] = groups.pop()[1];
  // the ground floor
  const mid = (edges[0] + edges.at(-1)) / 2;
  const centre = groups.reduce((best, g, i) => (Math.abs((g[0] + g[1]) / 2 - mid) < Math.abs((groups[best][0] + groups[best][1]) / 2 - mid) ? i : best), 0);
  let a = centre, z = centre;
  if (WIDE_GROUND.has(grid.ground?.kind)) {
    // widen the lobby to the bays around the middle, up to about 8 m, while the rooms left still hold
    // what the building needs (a Blender building keeps its modelled grid: its lobby gives way instead)
    const upper = Math.max(0, levels.length - 2) * groups.length;
    while (groups[z][1] - groups[a][0] < 8 && (a > 0 || z < groups.length - 1)) {
      // take the neighbour that keeps the lobby nearest the middle of the face
      const off = (lo, hi) => Math.abs((groups[lo][0] + groups[hi][1]) / 2 - mid);
      const goLeft = a > 0 && (z === groups.length - 1 || off(a - 1, z) <= off(a, z + 1));
      const [na, nz] = goLeft ? [a - 1, z] : [a, z + 1];
      if (groups[nz][1] - groups[na][0] > 12) break;
      if (upper + groups.length - (nz - na + 1) < need) break;
      [a, z] = [na, nz];
    }
  }
  const ground = [...groups.slice(0, a), [groups[a][0], groups[z][1], true], ...groups.slice(z + 1)];
  // floors from the top down, the ground floor last; past MAX_ROOMS the top floors stay shut
  const nF = levels.length - 1;
  let keep = nF;
  while (keep > 1 && ground.length + (keep - 1) * groups.length > MAX_ROOMS) keep--;
  const slots = [];
  for (let f = keep - 1; f >= 1; f--) for (const [u0, u1] of groups) slots.push({ u0, u1, y0: levels[f], y1: levels[f + 1], floor: f, lobby: false });
  for (const [u0, u1, lobby] of ground) slots.push({ u0, u1, y0: levels[0], y1: levels[1], floor: 0, lobby: !!lobby });
  return { slots, top: levels[keep], all: keep === nF };
}

/** Floors, bays and the cutaway's extent for a building; no painting. From its grid when it has one. */
function layoutOf(b) {
  const grid = b.grid ?? null;
  const need = b.kind === "hero" ? b.rules?.length ?? 0 : 0;
  // the cached layout holds while its rooms fit the rules (or this many rules were already tried)
  if (b.layout && b.layout.grid === grid && (need <= b.layout.capacity || need === b.layout.need)) return b.layout;
  const f = grid?.face ?? b.frame;
  const hero = b.kind === "hero";
  const depth = hero ? (INTERIORS[b.slot] ?? HERO_SPEC).depth : Math.min(DISTRICT_SPEC.depth, b.depth - 1.5);
  const fromGrid = grid ? gridSlots(grid, f, { need }) : null;
  if (grid && !fromGrid) console.warn(`[city] ${b.path}: building.grid has no usable floors or bays; using the uniform rooms`);
  if (fromGrid) {
    const { slots, top, all } = fromGrid;
    // a hero's whole face sweeps away; a district front, or floors left shut, keep the facade above the rooms
    const ceil = hero && all ? null : top + 0.2;
    b.layout = { grid, face: f, depth, slots, top, sweepTop: hero ? b.box.max.y + 1 : top + 1, ceil };
  } else if (hero) {
    const spec = INTERIORS[b.slot] ?? HERO_SPEC;
    const usable = Math.floor((f.uMax - f.uMin - 2) / spec.roomW);
    const bays = Math.max(1, Math.min(spec.bays, usable));
    // fit the floors under the building's real roof, found by casting down inside the rooms
    const probe = f.toWorld(0, 0, spec.depth * 0.6);
    const roofY = roofHeight(b.node, probe.x, probe.z, b.box.max.y);
    const floors = Math.max(1, Math.min(spec.floors, Math.floor((roofY - 0.6) / spec.floorH)));
    const floorH = (roofY - 0.55) / floors;
    const W = bays * spec.roomW;
    const slots = uniformSlots({ floors, bays, roomW: spec.roomW, floorH, uStart: THREE.MathUtils.clamp(-W / 2, f.uMin + 1, f.uMax - 1 - W) });
    b.layout = { grid, face: f, depth, slots, top: roofY, sweepTop: b.box.max.y + 1, ceil: null };
  } else {
    const spec = DISTRICT_SPEC;
    const usable = Math.floor((f.uMax - f.uMin - 2) / spec.roomW);
    const bays = Math.max(1, Math.min(spec.bays, usable));
    const floors = Math.max(1, Math.min(spec.floors, Math.floor((b.H - 0.6) / spec.floorH)));
    const floorH = floors === 1 ? Math.min(4.8, b.H - 0.95) : spec.floorH;
    const top = 0.35 + floors * floorH;
    const W = bays * spec.roomW;
    const slots = uniformSlots({ floors, bays, roomW: spec.roomW, floorH, uStart: THREE.MathUtils.clamp(-W / 2, f.uMin + 1, f.uMax - 1 - W) });
    // the cut stops at the rooms' ceiling: above it the painted front stays
    b.layout = { grid, face: f, depth, slots, top, sweepTop: top + 1, ceil: top + 0.2 };
  }
  b.layout.capacity = b.layout.slots.filter((x) => !x.lobby).length;
  b.layout.need = need;
  return b.layout;
}

/**
 * What each slot of a building shows: its rules, then its files (in context first), then storage.
 * Slots fill from the top floor down. A generated building lists its newest rule first, so the room
 * a new rule takes is on the top floor, behind the windows of the storey it may just have added.
 */
function roomSpecs(b, cap) {
  if (!b.used) return Array.from({ length: cap }, () => ({ kind: "abandoned" }));
  const rules = (b.kind === "district" ? [...b.rules].reverse() : b.rules).map((rule) => ({ kind: "rule", rule }));
  const all = b.folder.files.map(([name, lines]) => ({ kind: "file", name, lines, key: `${b.path}/${name}` }));
  const ctx = new Set(b.ctx);
  const known = new Set(all.map((x) => x.key));
  // a file the agent made that the analysis never saw still gets a desk
  const extra = b.ctx.filter((k) => !known.has(k)).map((k) => ({ kind: "file", name: k.slice(b.path.length + 1), lines: 0, key: k }));
  const files = ctx.size ? [...extra, ...all.filter((x) => ctx.has(x.key)), ...all.filter((x) => !ctx.has(x.key))] : all;
  const out = [...rules, ...files].slice(0, cap);
  while (out.length < cap) out.push({ kind: "empty" });
  return out;
}

function ensureInterior(city, b, { now = false, carry: carried = null } = {}) {
  b.seen = frameNo;
  // a grid published (or replaced) after the cutaway was built: build it again to fit
  // (a building that grew a storey publishes a new grid); its notices keep their places
  let carry = carried;
  if (b.interior && b.layout && b.layout.grid !== (b.grid ?? null)) {
    carry = paperStates(b.interior);
    disposeInterior(b.interior);
    b.interior = null;
  }
  if (b.interior) {
    if (now) paintNow(b.interior);
    return b.interior;
  }
  const L = layoutOf(b);
  const it = (b.interior = buildInterior(L.face, { depth: L.depth, slots: L.slots, rooms: roomSpecs(b, L.capacity), lobby: lobbySpec(b), defer: !now, building: b.path, carry }));
  city.interiors.add(b); // the per-frame work walks only the buildings that have a cutaway
  city.scene.add(it.group);
  // the cutaway: the facade in front of the rooms, down to just before their back walls, swept
  // away from the top down (district fronts, and floors left shut: only as high as the rooms)
  const f = L.face;
  const cut = L.depth - 0.3;
  const uA = it.uStart - 0.25, uB = it.uStart + it.width + 0.25;
  // the planes stay the same objects for the building's life: materials (and any clone of them,
  // like a hover tint) share the one array, and a rebuilt cutaway only moves them
  const P = (b.planes ??= { depth: new THREE.Plane(), sweep: new THREE.Plane(), left: new THREE.Plane(), right: new THREE.Plane(), ceil: new THREE.Plane() });
  P.depth.set(f.out.clone().negate(), f.out.dot(f.origin) - cut);
  P.sweep.set(new THREE.Vector3(0, -1, 0), 999);
  P.left.set(f.right.clone().negate(), uA + f.right.dot(f.origin));
  P.right.set(f.right.clone(), -f.right.dot(f.origin) - uB);
  // no ceiling: a plane every point is on the clipped side of, so it never stops the cut
  P.ceil.set(new THREE.Vector3(0, 1, 0), L.ceil ? -L.ceil : -1e6);
  b.clipPlanes ??= [];
  b.clipPlanes.length = 0;
  b.clipPlanes.push(P.depth, P.sweep, P.left, P.right, P.ceil);
  for (const m of b.mats) {
    m.clippingPlanes = b.clipPlanes;
    m.clipIntersection = true;
  }
  return it;
}

/** A building can be opened: ensureInterior and open(). */
function canOpen(city, b) {
  b.ensureInterior = (o) => ensureInterior(city, b, o);
  b.open = (amount = 1, { instant = false } = {}) => {
    b.want = THREE.MathUtils.clamp(+amount || 0, 0, 1);
    if (b.want > 0) ensureInterior(city, b);
    if (instant) b.instant = true;
    return b;
  };
  return b;
}

/**
 * A new city.json (CONTRACTS 2e): folder data refreshed in place; folders that are new go to the
 * district's place(folder, plot), folders that are gone to its remove(path), when district.js has
 * them (otherwise they wait in `pending`). Then notes and rooms follow.
 */
function applyCityData(city, raw) {
  const data = readCity(raw);
  const out = { added: [], removed: [], updated: [], pending: [] };
  const want = new Map(data.folders.map((f) => [f.path, f]));
  const api = city.districtApi ?? {};
  for (const f of data.folders) {
    const old = city.folderData.get(f.path);
    city.folderData.set(f.path, f);
    const b = city.buildings.get(f.path);
    if (b && b.path === f.path) {
      if (JSON.stringify([old?.files, old?.fileCount, old?.summary, old?.exports, old?.weight]) !== JSON.stringify([f.files, f.fileCount, f.summary, f.exports, f.weight])) {
        b.folder = { ...b.folder, ...f, label: b.folder.label ?? f.label };
        b.ruleSeen = undefined; // its file count may change its height: look again
        out.updated.push(f.path);
      }
      continue;
    }
    // its note first, so the facade is painted with it as it rises
    f.notes = mergeNote(f, noteFor(city, f.path));
    const placed = typeof api.place === "function" ? api.place(f, f.plot) : null;
    if (!placed) {
      out.pending.push(f.path);
      continue;
    }
    if (placed.kind !== "hero") asDistrictBuilding(placed, f);
    addBuilding(city, placed);
    out.added.push(f.path);
  }
  for (const b of [...city.list]) {
    if (want.has(b.path)) continue;
    // a Blender building is the fixed street: it stays until the next load, which hides its slot
    if (b.kind === "hero" || typeof api.remove !== "function") {
      out.pending.push(`-${b.path}`);
      continue;
    }
    api.remove(b.path); // it sinks into the ground
    removeBuilding(city, b);
    city.folderData.delete(b.path);
    out.removed.push(b.path);
  }
  city.data = { ...city.data, repo: data.repo, folders: data.folders, links: data.links };
  if (out.added.length || out.removed.length || out.updated.length) {
    applyNotes(city);
    if (city.ledger) applyLedger(city, city.ledger);
  }
  return out;
}

function asDistrictBuilding(d, f) {
  return Object.assign(d, {
    kind: "district", slot: null, key: d.path, mats: d.mats ?? [d.frontMat].filter(Boolean), folder: { ...f, ...(d.folder ?? {}), label: f.label ?? labelOf(d.path) },
    life: 1, cut: 0, want: 0, interior: null, rules: [], ctx: [], used: true, notes: f.notes ?? null,
  });
}

function addBuilding(city, b) {
  city.buildings.set(b.path, b);
  city.buildings.alias(b.path);
  city.list.push(b);
  if (b.kind === "district" && !city.district.includes(b)) city.district.push(b);
  city.byLength = [...city.buildings.keys()].sort((x, y) => y.length - x.length);
  city.memo.fileMemo.clear();
  city.memo.ownerMemo.clear();
  city.lightsDirty.add(b);
  canOpen(city, b);
}

function removeBuilding(city, b) {
  if (b.interior) disposeInterior(b.interior);
  b.interior = null;
  city.interiors.delete(b);
  city.roofsLit.delete(b);
  city.easing.delete(b);
  city.litSet.delete(b);
  city.lightsDirty.delete(b);
  city.buildings.delete(b.path);
  const i = city.list.indexOf(b);
  if (i >= 0) city.list.splice(i, 1);
  const j = city.district.indexOf(b);
  if (j >= 0) city.district.splice(j, 1);
  city.byLength = [...city.buildings.keys()].sort((x, y) => y.length - x.length);
  city.memo.fileMemo.clear();
  city.memo.ownerMemo.clear();
}

// ───────────────────────────── what a notice shows ─────────────────────────────

const wordsOf = (t) => String(t ?? "").trim().split(/\s+/).filter(Boolean); // the indexing of weakKeep
const SMALL = new Set("a an the is are was were be to of in on at by for with and or as it its this that from into than then so".split(" "));
const weighMemo = new Map();
/** Does a word count for the checker: a content word, a negation, a restriction (text.mjs ruleTerms)? */
function weighs(word) {
  let v = weighMemo.get(word);
  if (v) return v;
  if (typeof TEXT.ruleTerms === "function") {
    const t = TEXT.ruleTerms(word);
    v = { content: t.content.length > 0, neg: !!t.neg, only: !!t.only };
  } else {
    const w = word.toLowerCase().replace(/[^a-z0-9']/g, "");
    v = { content: !!w && !SMALL.has(w), neg: /^(no|not|never|without|don't|cannot|avoid)$/.test(w), only: /^(only|except|unless)$/.test(w) };
  }
  weighMemo.set(word, v);
  return v;
}
const bare = (w) => w.toLowerCase().replace(/^[`"'(]+|[`"'),.;:!?]+$/g, "");

/**
 * The words a paraphrase dropped (word indices): every word that counts for the checker and is not
 * in weakKeep; and those of them that are key terms the checker reported missing (an identifier,
 * a number, "(negation)", "(only)"). Nothing when there is no weakKeep to go by.
 */
function droppedWords(text, keep, missing) {
  if (!keep?.length) return { dropped: null, keyDropped: null };
  const ws = wordsOf(text), kept = new Set(keep);
  const dropped = [];
  ws.forEach((w, i) => {
    const t = weighs(w);
    if (!kept.has(i) && (t.content || t.neg || t.only)) dropped.push(i);
  });
  const key = new Set();
  for (const m of missing ?? []) {
    const want = String(m).toLowerCase();
    for (const i of dropped) {
      const w = ws[i], t = weighs(w);
      if (want === "(negation)" ? t.neg : want === "(only)" ? t.only : bare(w) === want || bare(w).includes(want)) key.add(i);
    }
  }
  return { dropped: dropped.length ? dropped : null, keyDropped: key.size ? [...key] : null };
}

/** A rule's compactions and restores: blackout/src/provenance.mjs when present, else the ledger's compactions. */
function provenanceOf(r, ledger) {
  if (typeof PROV.ruleProvenance === "function") {
    const p = PROV.ruleProvenance(r, ledger);
    return { survived: (p.compactions?.kept ?? 0) + (p.compactions?.weak ?? 0), restored: p.restored ?? 0 };
  }
  const id = String(r.id);
  let survived = 0, restored = 0;
  for (const c of ledger?.compactions ?? []) {
    if ((c.kept ?? []).map(String).includes(id) || (c.weak ?? []).map(String).includes(id)) survived++;
    if ((c.restored ?? []).map(String).includes(id)) restored++;
  }
  restored = Math.max(restored, (r.history ?? []).filter((h) => h?.state === "restored").length);
  return { survived, restored };
}

/**
 * What a rule's notice shows besides its words (CONTRACTS ledger rule, K4, U4, U9):
 *   stone       Kiro reloads it: promoted to steering (rule.promoted), or its source is steering or a spec
 *   stoneLabel  what is carved in the plaque's foot
 *   tape        compactions it came through on the wall (kept or weakened): a strip of tape each
 *   stamps      times it was put back: a RESTORED stamp each
 *   dropped, keyDropped   the words the last paraphrase dropped, for the strike-through
 */
function noticeOf(r, ledger, story) {
  const src = String(r.source ?? "");
  const promoted = typeof r.promoted === "string" ? r.promoted : r.promoted ? "steering" : null;
  const stone = !!promoted || /steering|spec/i.test(src) || r.kind === "steering" || r.kind === "spec";
  const file = promoted && promoted.includes("/") ? promoted.split("/").pop() : null;
  const stoneLabel = !stone ? null : /spec/i.test(src) || r.kind === "spec" ? "KIRO SPEC" : file ? `KIRO STEERING · ${file}` : "KIRO STEERING";
  const { survived, restored } = story ? { survived: 0, restored: 0 } : provenanceOf(r, ledger);
  // the last check that weakened it says which key terms went missing
  const last = [...(ledger?.compactions ?? [])].reverse().find((c) => c?.details?.[r.id]);
  let keep = Array.isArray(r.weakKeep) && r.weakKeep.length ? r.weakKeep.map(Number) : null;
  // the Story's scripted paraphrase keeps the rule's last word (what the real checker keeps of it)
  if (!keep && story) keep = [wordsOf(r.text).length - 1];
  return { stone, stoneLabel, tape: survived, stamps: restored, ...droppedWords(r.text, keep, last?.details?.[r.id]?.missing) };
}

/**
 * A generated building is as tall as its rooms (CONTRACTS 2f): a lobby, a room per rule, a workroom
 * per 8 files. When the rooms no longer fit behind its windows, the district raises it a storey in
 * place (district.setRooms) and its cutaway is rebuilt to the new grid, the new room on the top floor.
 * While they fit, only the count is kept in step, so nothing is rebuilt.
 */
function growFor(city, b) {
  const n = b.rules.length;
  const api = city.districtApi;
  if (typeof api?.setRooms !== "function" || !(b.bays > 0) || !(b.floors > 0)) {
    // no district.setRooms yet (exteriors): the building keeps its height; rules past its rooms wait unshown
    return;
  }
  const floors = floorsFor(roomsOf({ rules: n, files: b.folder?.fileCount ?? (b.folder?.files ?? []).length }), b.bays);
  if (floors === b.floors) {
    b.ruleCount = n; // what district.js composes it from next time
    return;
  }
  const grid = b.grid;
  api.setRooms(b.path, { rules: n });
  // the new grid: the open cutaway is built again now, so its rooms rise with the storey
  if (b.grid !== grid && b.interior) ensureInterior(city, b);
}

function applyLedger(city, ledger) {
  const story = !!ledger?.story;
  city.mode = story ? "story" : "ledger";
  city.ledger = ledger;
  const rulesOf = new Map(city.list.map((b) => [b, []]));
  const ctxOf = new Map(city.list.map((b) => [b, []]));
  const states = {};
  const unplaced = [];
  const sorted = [...(ledger?.rules ?? [])].filter((r) => r && r.id != null && r.text).sort((a, b) => String(a.createdAt ?? "").localeCompare(String(b.createdAt ?? "")));
  for (const r of sorted) {
    const b = city.folderOf(r.folder);
    if (!b) {
      unplaced.push(String(r.id));
      continue;
    }
    const rule = { id: String(r.id), folder: b.path, label: b.folder.label, text: String(r.text), kind: r.kind ?? "user", ...noticeOf(r, ledger, story) };
    if (Array.isArray(r.weakKeep) && r.weakKeep.length) rule.weakKeep = r.weakKeep.map(Number);
    rulesOf.get(b).push(rule);
    if (r.state) states[rule.id] = r.state;
  }
  const files = {};
  for (const raw of ledger?.context ?? []) {
    const key = city.fileKey(raw);
    if (!key || files[key]) continue;
    files[key] = true;
    const b = city.folderOfFile(key);
    if (b) ctxOf.get(b).push(key);
  }
  city.ledgerRules = states;
  city.ledgerFiles = files;
  let repaint = 0;
  for (const b of city.list) {
    b.rules = rulesOf.get(b);
    b.ctx = ctxOf.get(b);
    if (b.ctx.length > 1) {
      // its files in context, biggest first (only built where there are some to sort)
      const lines = new Map(b.folder.files.map(([n, l]) => [`${b.path}/${n}`, l]));
      b.ctx.sort((x, y) => (lines.get(y) ?? 0) - (lines.get(x) ?? 0));
    }
    const used = b.rules.length > 0 || b.ctx.length > 0;
    if (used !== b.used) city.lightsDirty.add(b);
    b.used = used;
    // a generated building's height follows its rooms: only when its rule count changed
    if (b.kind === "district" && b.ruleSeen !== b.rules.length) {
      b.ruleSeen = b.rules.length;
      growFor(city, b);
    }
    // a Blender building with more rules than rooms: its lobby gives way to more rooms (a new layout)
    if (b.interior && b.kind === "hero" && b.layout && b.rules.length > b.layout.capacity && b.rules.length !== b.layout.need) {
      const carry = paperStates(b.interior);
      disposeInterior(b.interior);
      b.interior = null;
      city.interiors.delete(b);
      ensureInterior(city, b, { carry });
    }
    if (b.interior) repaint += setRooms(b.interior, roomSpecs(b, b.interior.capacity), { lobby: lobbySpec(b) });
  }
  return { mode: city.mode, rules: sorted.length - unplaced.length, unplaced, context: Object.keys(files).length, repaint };
}

// ───────────────────────────── every frame ─────────────────────────────

const mapKeys = (obj, fn) => {
  if (!obj) return EMPTY;
  let out = null;
  for (const k in obj) if (obj[k]) (out ??= {})[fn(k)] = obj[k];
  return out ?? EMPTY;
};

/**
 * Rules at risk: rule id → 1 (the forecast's "lost" band, or named in state.atRisk) or 0.55 (its
 * "weak" band). From state.forecast (blackout/src/forecast.mjs) and state.atRisk (["R3", "R5"]).
 */
function riskOf(city, s) {
  const m = city.riskMemo;
  if (m && m.a === s.atRisk && m.f === s.forecast) return m.map;
  const map = new Map();
  for (const r of s.forecast?.rules ?? []) if (r?.band === "lost" || r?.band === "weak") map.set(String(r.id), r.band === "lost" ? 1 : 0.55);
  for (const id of Array.isArray(s.atRisk) ? s.atRisk : []) map.set(String(id), 1);
  city.riskMemo = { a: s.atRisk, f: s.forecast, map };
  return map;
}

/** The frame's state with every key a folder path, the ledger filled in where the state is silent. */
function effective(city, s) {
  const ledger = city.mode === "ledger";
  const has = (o) => o && Object.keys(o).length > 0;
  let rules = s.rules ?? EMPTY;
  let files = mapKeys(s.files, city.fileKey);
  if (ledger) {
    rules = has(s.rules) ? { ...city.ledgerRules, ...s.rules } : city.ledgerRules;
    files = has(files) ? { ...city.ledgerFiles, ...files } : city.ledgerFiles;
  }
  return {
    night: s.night,
    rules,
    files,
    // the forecast on the notices themselves (C2): which rules a compaction now would drop, and how
    // near the midnight clock is to striking (the meter over its threshold; no meter: a middling hour)
    risk: riskOf(city, s),
    near: Number.isFinite(s.meter) ? THREE.MathUtils.clamp(s.meter / (city.clock?.threshold ?? 85), 0, 1) : 0.4,
    newFiles: mapKeys(s.newFiles, city.fileKey),
    open: mapKeys(s.open, city.pathOf),
    dark: mapKeys(s.dark, city.pathOf),
    links: s.links?.length ? s.links.map(city.linkId) : NONE,
    ghost: s.ghost ? { folder: city.pathOf(s.ghost.folder), rule: s.ghost.rule } : null,
  };
}

/**
 * Free the cutaways closed longest ago while more than MAX_INTERIORS are built (the Story's own do not
 * count, and an open one is never freed); they are rebuilt when next opened.
 */
function trimInteriors(city) {
  let built = 0, idle = null;
  for (const b of city.interiors) {
    if (!b.interior || b.keep) continue;
    built++;
    if (b.cut > 0.01 || b.want > 0 || b.seen === frameNo) continue;
    (idle ??= []).push(b);
  }
  if (!idle || built <= MAX_INTERIORS) return;
  idle.sort((a, b) => (a.seen ?? 0) - (b.seen ?? 0));
  for (const b of idle.slice(0, Math.min(idle.length, built - MAX_INTERIORS))) {
    disposeInterior(b.interior);
    b.interior = null;
    city.interiors.delete(b);
    b.cut = 0;
    if (b.plate) b.plate.visible = true;
  }
}

/**
 * District roofs: a structure lights while its file is in context. Only the structures of the files in
 * context (ctx: their keys) and those still lit (b.litTowers) are looked at, not the whole roof (an n8n
 * folder can carry 400); city.roofsLit keeps the roofs with a structure still lit.
 */
function updateDistrictRoof(city, b, files, k, ctx) {
  const towers = b.roof.towers;
  const lit = (b.litTowers ??= new Set());
  if (ctx) {
    const cut = b.path.length + 1;
    for (const key of ctx) {
      const t = towers.get(key.slice(cut));
      if (t) lit.add(t);
    }
  }
  for (const t of lit) {
    // a roof built again (a new storey) has new structures: drop the old ones
    if (towers.get(t.name) !== t) {
      lit.delete(t);
      continue;
    }
    const on = files[t.file] ? 1 : 0;
    if (t.lit !== on) {
      t.lit = THREE.MathUtils.lerp(t.lit, on, k);
      if (!on && t.lit < 0.002) t.lit = 0;
      else if (on && t.lit > 0.998) t.lit = 1;
      E.fileLevel.set(t.file, t.lit);
    }
    if (!on && t.lit === 0) lit.delete(t);
  }
  if (lit.size) city.roofsLit.add(b);
  else city.roofsLit.delete(b);
}

/**
 * The generated buildings with a file in context, each with the keys of those files (only their roofs
 * need a look this frame), and the Blender buildings with one; memoised per files object.
 */
function hotRoofs(city, files) {
  const m = city.hotMemo;
  if (m && m.files === files) return m;
  const map = new Map(), heroes = new Set();
  const owner = city.memo.ownerMemo;
  for (const f in files) {
    if (!files[f]) continue;
    let b = owner.get(f);
    if (b === undefined) owner.set(f, (b = city.folderOfFile(f) ?? null));
    if (!b) continue;
    if (b.kind === "hero") {
      heroes.add(b);
      continue;
    }
    const list = map.get(b);
    if (list) list.push(f);
    else map.set(b, [f]);
  }
  return (city.hotMemo = { files, map, heroes });
}

/** move v toward its target at rate k; snap onto it once within eps, so a settled light costs nothing */
const ease = (v, want, k, eps = 5e-4) => {
  const n = v + (want - v) * k;
  return Math.abs(want - n) < eps ? want : n;
};

const _grow = new THREE.Matrix4();
/** An open cutaway follows its district building's rise or growth (the node scales about the ground). */
function followNode(b) {
  const sy = b.node.scale.y, py = b.node.position.y;
  const moving = sy !== 1 || py !== 0;
  if (!moving && !b.interior.moved) return;
  const g = b.interior.group;
  g.matrix.copy(b.layout.face.matrix());
  if (moving) g.matrix.premultiply(_grow.makeScale(1, sy, 1).setPosition(0, py, 0));
  g.matrixWorldNeedsUpdate = true;
  b.interior.moved = moving;
}

// ───────────── Blender buildings in the way of an open facade: see-through ─────────────
/*
 * As the district's generated buildings (district.js view(): an ordered dither drops about a fifth of
 * their pixels, marked as mist so the ink pass draws nothing over them), a Blender building that stands
 * between the lens and the open facade (Explore and History) eases see-through. Only in the way, never
 * beside it: a footprint must sit at least WEDGE_IN m inside the camera–facade triangle on every edge.
 * The dither is patched into the building's own materials while it fades and taken out after.
 */
const WEDGE_IN = 1.2;
const FADE_HEAD = "uniform float uBFade;\nconst float BFADE_BAYER[16] = float[16](0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);";
const FADE_DROP = `if (uBFade > 0.003) {
  ivec2 bq = ivec2(mod(gl_FragCoord.xy, 4.0));
  if ((BFADE_BAYER[bq.x + bq.y * 4] + 0.5) / 16.0 < uBFade * 0.22) discard;
}`;
const FADE_MARK = "if (uBFade > 0.003) gl_FragColor.a = 0.7;";
const WEDGE = { ax: 0, az: 0, bx: 0, bz: 0, cx: 0, cz: 0, e: [[0, 0, 0, 0, 1], [0, 0, 0, 0, 1], [0, 0, 0, 0, 1]] };

/** the camera–facade triangle on the ground, each edge as (px, pz, dx, dz, sign) for signed distances */
const WP = new Float64Array(6);
function setWedge(b, cam) {
  // the open facade's two ends on the ground (fixed for a building: worked out once)
  const f = b.frame;
  const ends = (b.wedgeEnds ??= (() => {
    const a = f.toWorld(f.uMin, 0, 0), z = f.toWorld(f.uMax, 0, 0);
    return [a.x, a.z, z.x, z.z];
  })());
  WP[0] = cam.position.x, WP[1] = cam.position.z, WP[2] = ends[0], WP[3] = ends[1], WP[4] = ends[2], WP[5] = ends[3];
  for (let i = 0; i < 3; i++) {
    const j = (i + 1) % 3, k = (i + 2) % 3;
    const px = WP[2 * i], pz = WP[2 * i + 1], qx = WP[2 * j], qz = WP[2 * j + 1], ox = WP[2 * k], oz = WP[2 * k + 1];
    const len = Math.hypot(qx - px, qz - pz) || 1;
    const sd = ((qx - px) * (oz - pz) - (qz - pz) * (ox - px)) / len;
    const e = WEDGE.e[i];
    e[0] = px, e[1] = pz, e[2] = (qx - px) / len, e[3] = (qz - pz) / len, e[4] = Math.sign(sd) || 1;
  }
}
function wedgeIn(x, z) {
  const E = WEDGE.e;
  for (let i = 0; i < 3; i++) {
    const e = E[i];
    if (e[4] * (e[2] * (z - e[1]) - e[3] * (x - e[0])) <= WEDGE_IN) return false;
  }
  return true;
}
/** some sample of a footprint (its corners, edge midpoints and centre) well inside the triangle */
function inWedge(box) {
  const x0 = box.min.x, x1 = box.max.x, z0 = box.min.z, z1 = box.max.z;
  for (let i = 0; i < 3; i++) {
    const x = i === 0 ? x0 : i === 1 ? x1 : (x0 + x1) / 2;
    for (let j = 0; j < 3; j++) if (wedgeIn(x, j === 0 ? z0 : j === 1 ? z1 : (z0 + z1) / 2)) return true;
  }
  return false;
}

/** the materials only this Blender building uses (none shared with another building or the street) */
function heroMaterials(city, h) {
  const heroOf = new Map();
  for (const x of city.heroes) {
    const mark = (o) => heroOf.set(o, x);
    x.node?.traverse(mark);
    x.roof?.group?.traverse(mark);
    x.plate?.traverse(mark);
  }
  const byPath = new Map(city.heroes.filter((x) => x.path).map((x) => [x.path, x]));
  const owner = new Map();
  const skip = new Set();
  for (const b of city.interiors) b.interior?.group?.traverse((o) => skip.add(o));
  city.root.traverse((o) => {
    if (!o.isMesh || skip.has(o)) return;
    const x = heroOf.get(o) ?? byPath.get(o.userData.building) ?? null;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (!m) continue;
      if (!owner.has(m)) owner.set(m, x);
      else if (owner.get(m) !== x) owner.set(m, null);
    }
  });
  const out = [];
  for (const [m, x] of owner) if (x === h) out.push(m);
  return out;
}

const BASE_KEY = THREE.Material.prototype.customProgramCacheKey;
function patchFade(m, u) {
  const own = Object.prototype.hasOwnProperty.call(m, "onBeforeCompile"), prev = m.onBeforeCompile;
  const ownKey = Object.prototype.hasOwnProperty.call(m, "customProgramCacheKey"), prevKey = m.customProgramCacheKey;
  const key = `${prevKey === BASE_KEY ? prev.toString() : prevKey.call(m)}|bfade`;
  m.userData.unfade = () => {
    if (own) m.onBeforeCompile = prev;
    else delete m.onBeforeCompile;
    if (ownKey) m.customProgramCacheKey = prevKey;
    else delete m.customProgramCacheKey;
    delete m.userData.unfade;
    m.needsUpdate = true;
  };
  m.onBeforeCompile = function (sh, r) {
    prev.call(this, sh, r);
    sh.uniforms.uBFade = u;
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", `#include <common>\n${FADE_HEAD}`)
      .replace("#include <clipping_planes_fragment>", `#include <clipping_planes_fragment>\n${FADE_DROP}`)
      .replace(/(#include <(opaque|output)_fragment>)/, `$1\n${FADE_MARK}`);
  };
  m.customProgramCacheKey = () => key;
  m.needsUpdate = true;
}

/** ease each Blender building toward see-through while it stands in front of the open facade */
function fadeHeroes(city, dt, camera) {
  const tab = document.body?.dataset?.tab;
  let focus = null;
  if (camera && (tab === "explore" || tab === "history")) {
    for (const b of city.interiors) {
      if (!b.interior || !((b.want ?? 0) > 0 || (b.cut ?? 0) > 0.002)) continue;
      if (!focus || (focus.kind === "hero" && b.kind !== "hero")) focus = b; // a generated one first, as district.js
    }
  }
  if (focus?.frame) setWedge(focus, camera);
  const kf = 1 - Math.exp(-Math.min(0.1, dt) * 6);
  let moving = false;
  for (const h of city.heroes) {
    if (!h.box || !h.node) continue;
    const to = focus && h !== focus && focus.frame && h.node.visible && inWedge(h.box) ? 1 : 0;
    if (!to && !h.fadeV) continue;
    if (!h.fadeU) h.fadeU = { value: 0 };
    if (!h.fadeMats) {
      h.fadeMats = heroMaterials(city, h);
      for (const m of h.fadeMats) patchFade(m, h.fadeU);
    }
    h.fadeV = THREE.MathUtils.lerp(h.fadeV ?? 0, to, kf);
    if (!to && h.fadeV < 0.01) h.fadeV = 0;
    if (Math.abs(h.fadeV - to) > 0.01) moving = true;
    h.fadeU.value = h.fadeV;
    if (!h.fadeV) {
      for (const m of h.fadeMats) m.userData.unfade?.();
      h.fadeMats = null;
    }
  }
  return moving;
}

const NIGHT_HEMI = new THREE.Color(0x5a3a8a), DUSK_HEMI = new THREE.Color(0xffa184);
const NO_LINKS = Object.freeze({ links: NONE });
/** what the rooms measure the camera by (interiors.js wantsSharper), one object for every frame */
const VIEW = { camera: null, fwd: new THREE.Vector3(), tanHalf: 1, px: 1080 };

/**
 * Push the whole city toward a state. Called every frame. Sets city.settling: true while anything
 * is still on its way (lights, the cutaway's sweep, notices, rooms waiting for paint, the ghost, the
 * lettering), which keeps the frame loop at its full rate (CONTRACTS 2i).
 */
export function applyCityState(city, s, dt, time, camera) {
  const k = (rate) => 1 - Math.exp(-dt * rate);
  const st = city.state;
  frameNo++;
  const wantNight = s.night ? 1 : 0, wantPower = s.blackout ? 0 : 1;
  st.night = ease(st.night, wantNight, k(s.night ? 1.6 : 0.9), 1e-4);
  st.moon = ease(st.moon, wantNight, k(s.night ? 0.7 : 1.4), 1e-4);
  st.power = ease(st.power, wantPower, k(s.blackout ? 9 : 2), 1e-4);
  const night = st.night, moon = st.moon, power = st.power;
  let settling = night !== wantNight || moon !== wantNight || power !== wantPower;

  const u = city.sky.material.uniforms;
  u.uNight.value = night;
  u.uMoon.value = moon;
  u.uTime.value = time;
  // the moon rises from below the far rooftops
  const rise = THREE.MathUtils.degToRad(-4 + 9.5 * moon);
  u.uMoonDir.value.set(MOON_DIR.x, Math.tan(rise), -1).normalize();
  city.moonLight.position.copy(u.uMoonDir.value).multiplyScalar(300);
  city.moonLight.intensity = 3.2 * moon;
  city.hemi.intensity = THREE.MathUtils.lerp(1.7, 0.35, night);
  city.hemi.color.copy(DUSK_HEMI).lerp(NIGHT_HEMI, night);
  city.sun.intensity = THREE.MathUtils.lerp(1.9, 0.05, night);
  updateBats(city.bats, time, moon, camera);

  const eff = effective(city, s);
  const ledger = city.mode === "ledger";
  const blackout = night > 0.5 && power < 0.5;
  // lights: out in a blackout; in a live session, out in every folder nobody uses. Every building is
  // looked at only when the mode or the dark set changes; a change of power only reaches the buildings
  // that have their lights on (city.litSet: in a live session, the few in use); otherwise only those
  // whose use changed (applyLedger) or that are still easing. n8n: 3,000 buildings, nearly all settled.
  // b.lit stays a plain number: the facades read it for every building, every frame.
  const kLitUp = k(2.5), kLitDown = k(10), kLifeUp = k(2.5), kLifeDown = k(6);
  const dark = eff.dark;
  let darkSig = "";
  for (const p in dark) if (dark[p]) darkSig += `${p}|`;
  const sig = darkSig ? `${ledger ? 1 : 0}:${darkSig}` : ledger ? "1:" : "0:"; // (no string built most frames)
  const lights = (b) => {
    const alive = !ledger || b.used ? 1 : 0;
    const on = !dark[b.path] && alive === 1;
    if (on !== !!b.lightOn) {
      b.lightOn = on;
      if (on) city.litSet.add(b);
      else city.litSet.delete(b);
    }
    const want = on ? power : 0;
    const life0 = b.life;
    if (b.lit !== want || life0 !== alive) {
      b.lit = ease(b.lit, want, want < b.lit ? kLitDown : kLitUp);
      b.life = ease(life0, alive, alive < life0 ? kLifeDown : kLifeUp);
      if (b.windows) b.windows.color.copy(DARK_WINDOW).lerp(LIT, b.lit);
      else if (b.life !== life0) E.fileLevel.set((b.lifeKey ??= `~life:${b.path}`), b.life);
    }
    const easing = b.lit !== want || b.life !== alive;
    if (easing !== !!b.easing) {
      b.easing = easing;
      if (easing) city.easing.add(b);
      else city.easing.delete(b);
    }
  };
  if (sig !== city.lightSig) {
    city.lightSig = sig;
    city.lightPower = power;
    city.lightsDirty.clear();
    for (const b of city.list) lights(b);
  } else {
    if (power !== city.lightPower) {
      city.lightPower = power;
      for (const b of city.litSet) lights(b);
    }
    for (const b of city.lightsDirty) lights(b);
    city.lightsDirty.clear();
    for (const b of city.easing) lights(b);
  }

  // cutaways: built for what the state opens; only buildings with one are swept
  for (const p in eff.open) {
    const b = eff.open[p] ? city.buildings.get(p) : null;
    if (b && !b.interior) ensureInterior(city, b);
  }
  // the camera, for the rooms it comes close to (they are painted again at full size)
  if (camera) {
    VIEW.camera = camera;
    camera.getWorldDirection(VIEW.fwd);
    VIEW.tanHalf = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
    VIEW.px = city.viewPx ?? Math.round(innerHeight * Math.min(devicePixelRatio || 1, 1.5));
  }
  const kOpen = k(1.8), kShut = k(3);
  for (const b of city.interiors) {
    if (!b.interior) continue;
    // sweep the facade away from the top down
    const target = Math.max(eff.open[b.path] ? 1 : 0, b.want ?? 0);
    if (target > 0 || b.cut > 0.01) b.seen = frameNo;
    b.cut = b.instant ? target : ease(b.cut, target, target > b.cut ? kOpen : kShut, 1e-4);
    b.instant = false;
    if (b.cut !== target) settling = true;
    const top = b.layout.sweepTop;
    b.planes.sweep.constant = top - b.cut * (top + 2);
    b.interior.group.visible = b.cut > 0.01;
    if (b.plate) b.plate.visible = b.cut < 0.35;
    // a generated building rising (or growing a storey): its rooms rise and stretch with it
    if (b.node && b.kind === "district") followNode(b);
    if (b.interior.group.visible && updateInterior(b.interior, eff, dt, time, blackout, camera ? VIEW : null)) settling = true;
  }

  // roofs: a Blender one while a structure of it is lit or growing, or a file of it is in context
  // (rooftops.js keeps roof.live); a generated one only while a file of it is in context or lit
  const hotM = hotRoofs(city, eff.files), hot = hotM.map;
  for (const b of city.heroes) if (b.path && b.roof && (!b.roof.live || b.roof.live.size || hotM.heroes.has(b))) updateRooftop(b.roof, eff, dt);
  const kRoof = k(5);
  for (const [b, ctx] of hot) updateDistrictRoof(city, b, eff.files, kRoof, ctx);
  for (const b of city.roofsLit) if (!hot.has(b)) updateDistrictRoof(city, b, eff.files, kRoof, null);
  // rooms waiting for paint: a few per frame, open buildings first
  pumpRooms(8);
  if (pendingRooms() > 0) settling = true;
  trimInteriors(city);
  if (city.easing.size) settling = true;
  updateLinks(city.links, power > 0.5 ? eff : NO_LINKS, dt);
  // painted windows and signs: dark in a blackout, red at night (Blender facades follow b.lit). This also
  // runs the district's work queue (a few ms a frame while it builds): how long it took tells the frame
  // loop the district is still building (features/frame-budget.js), when district.js has no busy() of its own
  const tf = performance.now();
  updateFacades(power, night);
  city.facadeMs = performance.now() - tf;

  for (const p of city.pumpkins) {
    const f = 0.9 + 0.1 * Math.sin(time * 13 + p.seed * 2.3) * Math.sin(time * 7.1 + p.seed);
    p.glow.color.copy(PUMPKIN_GLOW).multiplyScalar(f * (1 + night * 0.6));
  }

  // ghost: rises out of the room where its rule was broken (live: any broken rule in an open building)
  const g = city.ghost;
  let haunt = eff.ghost && city.buildings.get(eff.ghost.folder)?.interior ? eff.ghost : null;
  if (!haunt && ledger) {
    for (const b of city.interiors) {
      if (b.cut < 0.5 || !b.interior) continue;
      const r = b.rules.find((x) => eff.rules[x.id] === "broken");
      if (r) {
        haunt = { folder: b.path, rule: r.id };
        break;
      }
    }
  }
  if (haunt && !city.buildings.get(haunt.folder).interior.rooms.some((r) => r.rule?.id === haunt.rule)) haunt = null;
  g.userData.s = THREE.MathUtils.lerp(g.userData.s, haunt ? 1 : 0, k(haunt ? 2.5 : 5));
  if (Math.abs(g.userData.s - (haunt ? 1 : 0)) > 0.01) settling = true;
  g.visible = g.userData.s > 0.01;
  if (haunt) g.userData.at = haunt;
  if (g.visible && g.userData.at) {
    const b = city.buildings.get(g.userData.at.folder);
    const room = b?.interior?.rooms.find((r) => r.rule?.id === g.userData.at.rule);
    if (room) {
      const p = b.interior.roomPoint(room, -2.2 * g.userData.s);
      g.position.copy(p);
      g.position.y += -1.2 + 2.2 * g.userData.s + Math.sin(time * 2.1) * 0.25;
      g.scale.setScalar(1.25 * g.userData.s);
      g.rotation.y = Math.atan2(camera.position.x - g.position.x, camera.position.z - g.position.z) + Math.sin(time * 0.9) * 0.25;
    } else g.visible = false;
  }

  // Blender buildings between the lens and an open facade go a little see-through
  if (fadeHeroes(city, dt, camera)) settling = true;

  // lettering
  updateKiro(city, s, dt, time);
  st.forgotten = THREE.MathUtils.lerp(st.forgotten, s.forgotten ? 1 : 0, k(s.forgotten ? 2.2 : 4));
  if (Math.abs(st.forgotten - (s.forgotten ? 1 : 0)) > 0.005) settling = true;
  const fg = city.forgotten;
  for (let i = 0; i < fg.length; i++) {
    const a = THREE.MathUtils.clamp(st.forgotten * 1.6 - i * 0.07, 0, 1);
    fg[i].node.visible = a > 0.01;
    fg[i].node.children[0].scale.setScalar(a);
  }
  city.settling = settling;
}

/** rooms still waiting to be painted (debugging, loading UI) */
export { pendingRooms };
