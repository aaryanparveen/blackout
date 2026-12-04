import * as THREE from "three";
import { INK } from "./materials.js";
import { facadeFrame } from "./facade.js";
import { roofBatch, partsMesh, atF, poleAt } from "./rooftops.js";
import { plotPosition, blockStreets, blockLots, facadeText, roomsOf, floorsFor, fillerBlocks, GRID, LIB_BOXES } from "./layout.js";
import { createStreets, BLENDER_PAVING, PAVE_Y } from "./streets.js";
import * as E from "./exterior-paint.js";

/*
 * The district: every mapped folder past the eight Blender buildings, each on its plot (layout.js
 * plotPosition: a fixed sequence of lots, block by block outward from the main street). A block's
 * ground, pavements, streets and street furniture appear when its first plot is used (streets.js).
 * Around them stands the rest of the city, unnamed, sunk in mist (CONTRACTS 2g).
 *
 * A building is generated from an archetype, the painted designs of the city (lab, library, works,
 * twin heights, station, civic hall, shop houses, closed shop, kiosk, shrine gate …), chosen by its
 * note's `design` (or the folder's role), tinted by its `theme`, seeded by its path. Its height comes
 * from its rooms (CONTRACTS 2f): a lobby, a room per rule, a workroom per 8 files, as many floors as
 * its bays need. Its main block carries the painted front the cutaway opens on, and its archetype
 * adds parts in its lot: sawtooth sheds and stacks, a portico and a dome, a greenhouse, platform
 * canopies and train-shed vaults, a lantern tower, a row of little shop houses, roll shutters and
 * boards, a kiosk; wings step down behind. Its roof carries its biggest files as painted structures,
 * the rest folded into one tank (rooftops.js).
 *
 * Every building publishes `grid` (CONTRACTS 2c) and `repaintFacade()` (its text from its note).
 *
 * Scale (CONTRACTS 2e: thousands of buildings stay interactive). The district is cut into chunks of
 * CHUNK × CHUNK blocks; a chunk is three draws, whatever it holds:
 *   walls   every massing box, roof slab, parapet and painted side wall: one geometry over the
 *           shared template atlas (exterior-paint.js wallAtlas)
 *   paint   roof structures, archetype parts and every front, painted into the chunk's own atlas;
 *           fronts at K_IMP px a metre (the far look), small structures last so a far chunk draws
 *           only the big ones
 *   ink     the hulls of all of it
 * Every vertex carries its building's code (exterior-paint.js BSTATE), so one building's parts hide,
 * rise, sink or lift inside the merged meshes without a rebuild. Up close (more than NEAR_PX screen
 * pixels a metre), hovered or opened, a building gets its own full painting in front (a "skin"); an
 * opened one also gets its own clipped parts, so the cutaway works as it did. Fronts are painted
 * lazily, nearest first, a few milliseconds a frame; chunks lost in the fog are not drawn.
 *
 * Picking: each building has a pick box (`pick:<path>`, userData.building) with an invisible
 * material: rays hit it (ui/world.js), the renderer never draws it. A hover (world.js swaps the
 * box's material for its tinted clone) lifts the whole building and gives it its full painting.
 *
 *   const district = await buildDistrict(root, heroes, folders, { linked, plaza, repo })
 *   district.place(folder, plot?) → building     district.remove(path)     district.blocksInUse()
 *   district.setRooms(path, { rules, files? })   district.streets.segments (city.streets)
 *   district.flush()   district.stats()   district.mist()
 */

const CHUNK = 4; // blocks a chunk spans, each way
const K_IMP = 4; // px a metre of a front painted into its chunk (the far look)
const K_FULL = 13; // px a metre of a front's own painting (up close)
const NEAR_PX = 7; // screen px a metre past which a front gets its own painting
const NEAR_MAX = 28; // own paintings shown at once, nearest first (hovered and opened ones on top)
const NEAR_KEEP = 64; // own paintings kept; the least recently seen go
const MINOR_PX = 4.5; // screen px a metre past which a chunk draws its small rooftop structures
const INK_PX = 6; // screen px a metre past which a chunk draws its ink hulls (0.05 m: a third of a pixel)
const FAR_PX = 3.4; // screen px a metre under which a chunk shows its coarse copy
const BUDGET = 5; // ms a frame for painting fronts

const col = (hex) => new THREE.Color(hex);
const C = {
  ink: INK.clone(), roof: col(E.TAR), parapet: col(E.mix(E.WALLS[4], E.INK, 0.15)), cap: col(E.mix(E.PAPER, E.WALLS[4], 0.45)),
  white: new THREE.Color(1, 1, 1), lot: col("#3b3340"), fillRoof: col(E.mix(E.TAR, E.WALLS[4], 0.25)), ground: col("#33262c"),
};

// ───────────── Mass: boxes, their ink, and painted walls, in one geometry over the wall atlas ─────────────
const FACES = [
  { key: "+x", n: [1, 0, 0], u: [0, 0, -1], v: [0, 1, 0] },
  { key: "-x", n: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0] },
  { key: "+y", n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, -1] },
  { key: "-y", n: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1] },
  { key: "+z", n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0] },
  { key: "-z", n: [0, 0, -1], u: [-1, 0, 0], v: [0, 1, 0] },
];
const WALLS = new Set(["+x", "-x", "+z", "-z", "-y"]);
const NO_BOTTOM = new Set(["-y"]);
const _p = new THREE.Vector3(), _n = new THREE.Vector3();

class Mass {
  constructor(atlas) {
    Object.assign(this, { P: [], N: [], C: [], U: [], T: [], B: [], I: [], code: -1, atlas, white: atlas.white });
  }
  get count() {
    return this.P.length / 3;
  }
  vert(p, n, c, u, v, tile) {
    this.P.push(p.x, p.y, p.z);
    this.N.push(n.x, n.y, n.z);
    this.C.push(c.r, c.g, c.b);
    this.U.push(u, v);
    this.T.push(tile[0], tile[1], tile[2], tile[3]);
    this.B.push(this.code);
  }
  /** Box between corners; ink is the hull width; skip leaves faces out (the hull keeps them). */
  span(x0, y0, z0, x1, y1, z1, color, { ink = 0.06, skip = null } = {}) {
    const c = [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], h = [Math.abs(x1 - x0) / 2, Math.abs(y1 - y0) / 2, Math.abs(z1 - z0) / 2];
    this._box(c, h, color, skip, false);
    if (ink > 0) this._box(c, h.map((v) => v + ink), C.ink, NO_BOTTOM, true);
    return this;
  }
  _box(c, h, color, skip, flip) {
    for (const f of FACES) {
      if (skip && skip.has(f.key)) continue;
      const hn = Math.abs(f.n[0]) * h[0] + Math.abs(f.n[1]) * h[1] + Math.abs(f.n[2]) * h[2];
      const hu = Math.abs(f.u[0]) * h[0] + Math.abs(f.u[1]) * h[1] + Math.abs(f.u[2]) * h[2];
      const hv = Math.abs(f.v[0]) * h[0] + Math.abs(f.v[1]) * h[1] + Math.abs(f.v[2]) * h[2];
      _n.set(...f.n);
      if (flip) _n.negate();
      for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        _p.set(c[0] + f.n[0] * hn + f.u[0] * hu * su + f.v[0] * hv * sv, c[1] + f.n[1] * hn + f.u[1] * hu * su + f.v[1] * hv * sv, c[2] + f.n[2] * hn + f.u[2] * hu * su + f.v[2] * hv * sv);
        this.vert(_p, _n, color, 0.5, 0.5, this.white);
      }
      const b = this.count - 4;
      if (flip) this.I.push(b, b + 2, b + 1, b, b + 3, b + 2);
      else this.I.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }
  }
  /** Ink bars along a box's vertical corners and top edges. */
  edges(x0, y0, z0, x1, y1, z1, t = 0.08) {
    for (const x of [x0, x1]) for (const z of [z0, z1]) this.span(x - t, y0, z - t, x + t, y1 + t, z + t, C.ink, { ink: 0 });
    this.span(x0 - t, y1 - t, z0 - t, x1 + t, y1 + t, z0 + t, C.ink, { ink: 0 });
    this.span(x0 - t, y1 - t, z1 - t, x1 + t, y1 + t, z1 + t, C.ink, { ink: 0 });
    this.span(x0 - t, y1 - t, z0 - t, x0 + t, y1 + t, z1 + t, C.ink, { ink: 0 });
    this.span(x1 - t, y1 - t, z0 - t, x1 + t, y1 + t, z1 + t, C.ink, { ink: 0 });
  }
  /** A painted wall from a to b along the ground, y0..y1, facing n; u, v count template tiles. */
  wall(a, b, y0, y1, n, u0, u1, v0, v1, kind) {
    const base = this.count, tile = this.atlas.region(kind);
    for (const [p, y, u, v] of [[a, y0, u0, v0], [b, y0, u1, v0], [b, y1, u1, v1], [a, y1, u0, v1]]) {
      _p.set(p.x, y, p.z);
      _n.set(n.x, 0, n.z);
      this.vert(_p, _n, C.white, u, v, tile);
    }
    this.I.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.P, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.N, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.C, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.U, 2));
    g.setAttribute("aTile", new THREE.Float32BufferAttribute(this.T, 4));
    g.setAttribute("aB", new THREE.Float32BufferAttribute(this.B, 1));
    g.setIndex(this.count > 65535 ? new THREE.Uint32BufferAttribute(this.I, 1) : new THREE.Uint16BufferAttribute(this.I, 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

// ───────────────────────────── what each folder is ─────────────────────────────
/** archetype names a note's `design` may use, to the painted role that draws them */
export const DESIGNS = {
  lab: "lab", clinic: "clinic", works: "factory", factory: "factory", warehouse: "factory", cafe: "cafe", apartment: "apartment", tower: "apartment",
  heights: "apartment", library: "library", archive: "archive", showroom: "showroom", toyshop: "toyshop", workshop: "printshop", printshop: "printshop",
  station: "station", civic: "civic", hall: "civic", shophouse: "shops", shops: "shops", arcade: "shops", registry: "registry", office: "registry",
  closed: "closed", wings: "wings", kiosk: "kiosk", shrine: "gateway", gate: "gateway", gateway: "gateway",
};
/** a theme (note `theme`) tints the walls */
const THEMES = {
  pumpkin: E.mix(E.PUMPKIN, E.WALLS[3], 0.55), teal: E.mix(E.WALLS[1], E.TEAL, 0.35), blood: E.mix(E.WALLS[1], E.BLOOD, 0.3), plum: E.WALLS[1],
  bone: E.mix(E.PAPER, E.WALLS[0], 0.4), moss: E.mix(E.TEAL, E.WALLS[4], 0.45), ash: E.mix(E.WALLS[4], E.PAPER, 0.25), night: E.DEEP,
};
/** the folder's role from conventions every repo shares, then the analyzer's hint, then its path's seed */
const HINT = { tests: "lab", test: "lab", docs: "library", doc: "library", examples: "showroom", example: "showroom", data: "archive", assets: "archive", scripts: "printshop", tools: "printshop", config: "registry", build: "factory", ci: "factory", core: "civic", adapters: "station", helpers: "shops", platform: "wings" };
const GENERAL = ["apartment", "printshop", "shops", "cafe", "toyshop", "registry", "lab", "library", "station", "civic", "factory", "closed"];
function roleOf(path, hint, design) {
  if (design && DESIGNS[design]) return DESIGNS[design];
  const seg = (re) => re.test(path);
  const tests = seg(/(^|\/)(tests?|spec|specs|__tests__)(\/|$)/i);
  if (seg(/(^|\/)(smoke|e2e|integration|bench|benchmarks?|perf)(\/|$)/i)) return "factory";
  if (tests && seg(/(^|\/)(browser|web|ui|frontend)(\/|$)/i)) return "cafe";
  if (tests && seg(/(^|\/)(modules?|packages?|types?)(\/|$)/i)) return "apartment";
  if (tests && seg(/(^|\/)(setup|fixtures?|mocks?|helpers?|utils?)(\/|$)/i)) return "clinic";
  if (tests) return "lab";
  if (seg(/(^|\/)(data|assets|static|public)(\/|$)/i)) return "archive";
  if (seg(/(^|\/)(docs?|documentation|guides?|pages)(\/|$)/i)) return "library";
  if (seg(/(^|\/)(examples?|demos?|samples?)(\/|$)/i)) return "showroom";
  if (seg(/(^|\/)(sandbox|playground)(\/|$)/i)) return "toyshop";
  if (seg(/(^|\/)(scripts?|tools?|bin)(\/|$)/i)) return "printshop";
  if (HINT[hint]) return HINT[hint];
  return GENERAL[E.hashStr(path) % GENERAL.length];
}
/** the side walls' template painting, per role */
const TEMPLATE_OF = {
  lab: "lab", clinic: "lab", factory: "factory", cafe: "office", apartment: "apartment", library: "library", archive: "library", showroom: "office", toyshop: "shop", printshop: "shop",
  station: "office", civic: "library", shops: "shop", registry: "office", closed: "shop", wings: "tower", kiosk: "shop", gateway: "library",
};
/** what the ground floor behind the front is (building.grid.ground.kind) */
const GROUND_OF = {
  lab: "lobby", clinic: "lobby", factory: "plain", cafe: "shopfront", apartment: "lobby", library: "portico", archive: "lobby", showroom: "shopfront", toyshop: "shopfront", printshop: "shopfront",
  station: "platform", civic: "portico", shops: "shopfront", registry: "lobby", closed: "shopfront", wings: "lobby", kiosk: "shopfront", gateway: "portico",
};
const OUT = { "+x": new THREE.Vector3(1, 0, 0), "-x": new THREE.Vector3(-1, 0, 0), "+z": new THREE.Vector3(0, 0, 1), "-z": new THREE.Vector3(0, 0, -1) };
/** a building's wall top for n floors (the ground floor and n - 1 above it) */
const floorsH = (n) => E.TEMPLATE.ground + Math.max(0, n - 1) * E.TEMPLATE.floor + 0.6;
const SIGN_EM = 1.3;

/** Split a path into one or two balanced lines at a slash. */
function signLines(text, maxW, size) {
  if (E.measure(text, size) <= maxW || !text.includes("/")) return [text];
  let best = [text], score = Infinity;
  for (let i = 1; i < text.length - 1; i++) {
    if (text[i - 1] !== "/") continue;
    const a = text.slice(0, i), b = text.slice(i);
    const s = Math.max(E.measure(a, size), E.measure(b, size));
    if (s < score) (score = s), (best = [a, b]);
  }
  return best;
}

/** the note over the analyzer's default, field by field */
function textOf(rec) {
  const n = rec.notes ?? {};
  const t = rec.text;
  const pick = (k) => (n[k] != null && n[k] !== "" ? String(n[k]) : t[k]);
  const signs = Array.isArray(n.signs) && n.signs.length ? n.signs.map(String) : t.signs;
  const role = n.role && E.STYLE[n.role] ? n.role : t.role;
  return { sign: pick("sign"), tagline: pick("tagline"), signs, role, theme: n.theme ?? null };
}

const R = (xa, za, xb, zb) => ({ x0: Math.min(xa, xb), x1: Math.max(xa, xb), z0: Math.min(za, zb), z1: Math.max(za, zb) });
const inside = (a, b, m = 0) => a.x0 >= b.x0 + m - 1e-6 && a.x1 <= b.x1 - m + 1e-6 && a.z0 >= b.z0 + m - 1e-6 && a.z1 <= b.z1 - m + 1e-6;
const grow = (r, d) => ({ x0: r.x0 - d, x1: r.x1 + d, z0: r.z0 - d, z1: r.z1 + d });
/** distance from p to an axis-aligned rect (x, z) or box (with its y span) */
const distTo = (r, y0, y1, p) => {
  const dx = Math.max(r.x0 - p.x, 0, p.x - r.x1), dy = Math.max(y0 - p.y, 0, p.y - y1), dz = Math.max(r.z0 - p.z, 0, p.z - r.z1);
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
};

// the pick box: drawn never (its material is not visible), hit by rays; a toon material, so a hover
// (ui/world.js) swaps in a tinted clone of it, which is how the district sees what is hovered
const proxyGeo = new THREE.BoxGeometry(1, 1, 1);
const sensorMat = new THREE.MeshToonMaterial({ color: 0xffffff, visible: false });
// render.js casts no shadow from materials named "Wire" (thin power lines): nor from a pick box,
// which keeps thousands of them out of its casters (it walks them every frame)
sensorMat.name = "Wire";
sensorMat.userData.pickProxy = true;

/** Four painted walls of a box, template-mapped; `except` leaves the front for its painting. */
function paintBox(m, x0, z0, x1, z1, y0, y1, ur, kind, except = null) {
  const off = Math.floor(ur * 8) / 4;
  const sides = [
    ["+z", new THREE.Vector3(x0, 0, z1), new THREE.Vector3(x1, 0, z1), OUT["+z"]],
    ["-z", new THREE.Vector3(x1, 0, z0), new THREE.Vector3(x0, 0, z0), OUT["-z"]],
    ["+x", new THREE.Vector3(x1, 0, z1), new THREE.Vector3(x1, 0, z0), OUT["+x"]],
    ["-x", new THREE.Vector3(x0, 0, z0), new THREE.Vector3(x0, 0, z1), OUT["-x"]],
  ];
  for (const [key, A, B, n] of sides) {
    if (except === key) continue;
    const len = A.distanceTo(B);
    const reps = Math.max(1, Math.round(len / E.TEMPLATE.w));
    m.wall(A, B, y0, y1, n, off, off + reps, y0 / E.TEMPLATE.h, y1 / E.TEMPLATE.h, kind);
  }
}

/** Roof slab, parapet, coping and ink for one box. */
function massBox(g, x0, z0, x1, z1, y0, y1, { parapet = true, edges = true, ink = 0.08 } = {}) {
  g.span(x0, y0, z0, x1, y1, z1, C.roof, { skip: WALLS, ink });
  if (edges) g.edges(x0, y0, z0, x1, y1, z1, 0.07);
  if (!parapet) return;
  const t = 0.28, ph = 0.8, pi = ink > 0 ? 0.04 : 0, ci = ink > 0 ? 0.03 : 0;
  g.span(x0, y1, z0, x1, y1 + ph, z0 + t, C.parapet, { ink: pi });
  g.span(x0, y1, z1 - t, x1, y1 + ph, z1, C.parapet, { ink: pi });
  g.span(x0, y1, z0, x0 + t, y1 + ph, z1, C.parapet, { ink: pi });
  g.span(x1 - t, y1, z0, x1, y1 + ph, z1, C.parapet, { ink: pi });
  g.span(x0 - 0.05, y1 + ph, z0 - 0.05, x1 + 0.05, y1 + ph + 0.1, z0 + t + 0.05, C.cap, { ink: ci });
  g.span(x0 - 0.05, y1 + ph, z1 - t - 0.05, x1 + 0.05, y1 + ph + 0.1, z1 + 0.05, C.cap, { ink: ci });
}

function disposeTree(o) {
  o.traverse((m) => {
    if (!m.isMesh) return;
    if (m.geometry !== proxyGeo) m.geometry?.dispose();
    for (const mt of [m.material].flat()) {
      if (!mt || mt === sensorMat || mt.userData?.shared) continue;
      if (mt.userData?.u) E.dropPainted(mt, { keepMaps: mt.userData.sharedMaps });
      else mt.dispose();
    }
  });
}

/** A soft round sheet of mist (its alpha), for the cards that lie over the unnamed blocks. */
/** Soft cloud (its alpha), for the sheets of mist that drift over the unnamed blocks. */
const mistTexture = (() => {
  let t = null;
  return () => {
    if (t) return t;
    const S = 256;
    const cv = Object.assign(document.createElement("canvas"), { width: S, height: S });
    const c = cv.getContext("2d");
    const r = E.rng(1337);
    // puffs of soft white inside a soft disc: a cloud, never a square
    for (let i = 0; i < 26; i++) {
      const a = r() * Math.PI * 2, rad = r() * S * 0.3, x = S / 2 + Math.cos(a) * rad, y = S / 2 + Math.sin(a) * rad, s = S * (0.12 + r() * 0.16);
      const g = c.createRadialGradient(x, y, 0, x, y, s);
      g.addColorStop(0, `rgba(255,255,255,${0.28 + r() * 0.2})`);
      g.addColorStop(1, "rgba(255,255,255,0)");
      c.fillStyle = g;
      c.fillRect(0, 0, S, S);
    }
    c.globalCompositeOperation = "destination-in";
    const e = c.createRadialGradient(S / 2, S / 2, S * 0.2, S / 2, S / 2, S / 2);
    e.addColorStop(0, "rgba(0,0,0,1)");
    e.addColorStop(1, "rgba(0,0,0,0)");
    c.fillStyle = e;
    c.fillRect(0, 0, S, S);
    t = new THREE.CanvasTexture(cv);
    return t;
  };
})();
const MIST_TIME = { value: 0 };
/** a sheet of mist drifts slowly about where it lies (its phase per card), and thins at a glance */
function driftingMist(mat) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = MIST_TIME;
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float aPhase;\nuniform float uTime;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\ntransformed.x += sin(uTime * 0.05 + aPhase) * 6.0;\ntransformed.z += cos(uTime * 0.037 + aPhase * 1.7) * 5.0;");
  };
  mat.customProgramCacheKey = () => "mist-drift";
  return mat;
}

// ───────────── the work queue: chunk meshes and streets, a few milliseconds a frame ─────────────
const jobs = [];
const animations = [];
const tickers = [];
E.onFrame(() => {
  const t0 = performance.now();
  while (jobs.length && performance.now() - t0 < 6) jobs.shift()();
  for (let i = animations.length - 1; i >= 0; i--) if (animations[i]()) animations.splice(i, 1);
  for (const fn of tickers) fn(t0);
  E.BSTATE.flush();
});

/**
 * @param root     the city root
 * @param heroes   the Blender buildings [{ style, box, frame, node, unused? }]
 * @param folders  city.json folders without a Blender slot: [{ path, files: [[name, lines]], fileCount?, lines?, role, plot?, rules?, notes? }]
 * @param o        { linked: paths that get a wires' pole, plaza: the point the poles turn to, repo: its name }
 */
export async function buildDistrict(root, heroes, folders, { linked = new Set(), plaza = new THREE.Vector3(0, 0, 34), repo = "repo" } = {}) {
  await E.fontsReady();
  const t0 = performance.now();
  const WA = E.wallAtlas();
  const group = new THREE.Group();
  group.name = "district";
  root.add(group);

  // the Blender street's paving, buildings and main street: the network keeps off them
  const keepOut = [...BLENDER_PAVING, ...Object.values(LIB_BOXES).map((b) => grow({ x0: b.min.x, x1: b.max.x, z0: b.min.z, z1: b.max.z }, 1.5)), { x0: -9.5, x1: -2.3, z0: -205, z1: -46 }];
  const net = createStreets({ root, keepOut });
  group.add(net.group);

  const blocks = new Map(); // key → { block, members: Map(path → rec), chunk }
  const chunks = new Map(); // key → { key, blocks: Set(bk), group, dirty, atlas, rect, near, texDirty }
  const byPath = new Map();
  const out = [];
  const inOut = new Set();
  const plan = { buildings: {}, streets: [], blocks: [], fillers: [], reserved: [], issues: [] };
  let streetsDirty = false, mistDirty = false;
  const taken = new Set();
  let nextPlot = 9;
  const freePlot = () => {
    while (taken.has(nextPlot)) nextPlot++;
    return nextPlot;
  };
  // building indices into BSTATE
  const freeIdx = [];
  let nextIdx = 0;
  const allocIdx = () => (freeIdx.length ? freeIdx.pop() : nextIdx++);
  const freeIdxOf = (rec) => {
    if (rec.idx == null) return;
    E.BSTATE.clear(rec.idx);
    freeIdx.push(rec.idx);
    rec.idx = null;
  };

  // ── the view, as last drawn: caught by the chunks' meshes as they render ──
  let cam = null, viewH = 900, sceneRef = null, frameNo = 0, rendererRef = null;
  const grab = (renderer, scene, camera) => {
    if (!camera.isPerspectiveCamera) return;
    if (!rendererRef) {
      rendererRef = renderer;
      // a lost WebGL context drops what was uploaded and freed: every chunk, skin and front is built again
      renderer.domElement.addEventListener("webglcontextrestored", () => {
        for (const rec of out) (rec.imp = null), dropSkin(rec);
        for (const ch of chunks.values()) markChunk(ch, true);
        E.restorePainted(); // (the hero roofs, parts and faces, painted again from their own recipes)
      });
    }
    cam = camera;
    sceneRef = scene;
    viewH = renderer.domElement.clientHeight || renderer.domElement.height || viewH;
  };
  // a probe the renderer visits every frame and never draws (no vertices): it tells the district the view
  const probe = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  probe.name = "district:view";
  probe.frustumCulled = false;
  probe.onBeforeRender = grab;
  group.add(probe);

  // ── chunks ──
  const chunkKeyOf = (block) => `${Math.floor(block.i / CHUNK)},${Math.floor(block.j / CHUNK)}`;
  function chunkFor(bk) {
    const key = chunkKeyOf(bk.block);
    let ch = chunks.get(key);
    if (!ch) chunks.set(key, (ch = { key, blocks: new Set(), group: null, dirty: false, atlas: null, rect: null, near: true, texDirty: false, d: 0 }));
    ch.blocks.add(bk);
    bk.chunk = ch;
    return ch;
  }
  function disposeChunk(ch) {
    if (!ch.group) return;
    group.remove(ch.group);
    disposeTree(ch.group);
    ch.group.userData.map?.dispose();
    ch.group.userData.mask?.dispose();
    ch.group = null;
    ch.atlas = null;
  }
  /** rebuild a chunk's three meshes from its buildings */
  function rebuildChunk(ch) {
    ch.dirty = false;
    disposeChunk(ch);
    const recs = [];
    for (const bk of ch.blocks) for (const r of bk.members.values()) if (!r.gone) recs.push(r);
    if (!recs.length) {
      chunks.delete(ch.key);
      return;
    }
    const tb = performance.now();
    const mass = new Mass(WA), massFar = new Mass(WA);
    const roofs = roofBatch({ k: 20, coded: true });
    for (const rec of recs) rec.contribute(mass, roofs, massFar);
    // twin heights: a skybridge across the alley to a neighbour of the same design in the same row
    const apts = recs.filter((r) => r.role === "apartment");
    for (let i = 0; i < apts.length; i++) {
      for (let j = i + 1; j < apts.length; j++) {
        const A = apts[i], B = apts[j];
        if (A.faces !== B.faces) continue;
        const [L, Rt] = A.rect.x1 < B.rect.x0 ? [A, B] : [B, A];
        const gap = Rt.rect.x0 - L.rect.x1;
        if (gap <= 0 || gap > 5 || Math.abs(A.frame.origin.z - B.frame.origin.z) > 0.5) continue;
        const lo = Math.min(A.H, B.H);
        roofs.code(A.idx * 4);
        const P = roofs.partsFor(A.path);
        for (const [k, cd] of [[0.4, 0.45], [0.72, 0.3]]) {
          const y = E.TEMPLATE.ground + Math.max(0, Math.round((lo * k - E.TEMPLATE.ground) / E.TEMPLATE.floor)) * E.TEMPLATE.floor + 0.15;
          if (y < E.TEMPLATE.ground || y + 3.2 > lo - 0.8) continue;
          const depth = Math.min(A.depth, B.depth) * cd + 2;
          const z = A.frame.origin.z - A.frame.out.z * depth;
          P.skybridge(new THREE.Vector3(L.rect.x1 - 0.05, y, z), new THREE.Vector3(Rt.rect.x0 + 0.05, y, z), { w: 2.6, h: 3.0 });
        }
      }
    }
    const g = new THREE.Group();
    g.name = `chunk:${ch.key}`;
    const walls = new THREE.Mesh(mass.build(), WA.material);
    walls.name = `chunk:${ch.key}:walls`;
    walls.castShadow = walls.receiveShadow = true;
    g.add(walls);
    const wallsFar = new THREE.Mesh(massFar.build(), WA.material);
    wallsFar.name = `chunk:${ch.key}:walls:far`;
    wallsFar.receiveShadow = true;
    wallsFar.visible = false;
    g.add(wallsFar);
    g.userData.walls = walls;
    g.userData.wallsFar = wallsFar;
    ch.isFar = false; // (the meshes start in their near look)
    const rm = roofs.finish(`chunk:${ch.key}`);
    if (rm) {
      const { painted, ink } = rm.userData;
      painted.castShadow = painted.receiveShadow = true;
      for (const m of [painted, ink]) {
        // far off: the small structures go; farther, the ink hulls too (thinner than a pixel there:
        // the screen-space ink still draws the silhouettes)
        const isInk = m === ink;
        m.onBeforeRender = () => {
          const geo = m.geometry;
          geo.setDrawRange(0, isInk && !ch.inked ? 0 : ch.near ? Infinity : geo.userData.major);
        };
      }
      g.add(rm);
      Object.assign(g.userData, { map: rm.userData.map, mask: rm.userData.mask, painted, ink, far: rm.userData.far });
      ch.atlas = rm.userData.atlas;
      const A = ch.atlas;
      A.W = A.canvas.width;
      A.H = A.canvas.height;
      // after the first upload the canvases are dropped (a few MB each, tens of chunks): later front paintings go
      // straight to the GPU (blitImp); a lost context builds every chunk again (see the restore below)
      // (only when both are up to date on the GPU and no painting waits; its fronts' paintings go with it)
      E.freeOnUpload([rm.userData.map, rm.userData.mask], {
        ready: () => !ch.texDirty,
        free: () => {
          A.canvas = A.mask = null;
          A.items = null;
          A.keys = null;
          for (const rec of out) if (rec.imp && !rec.impQueued && rec.impIt?.atlas === A) rec.imp = null;
        },
      });
    }
    // once on the GPU, the attributes no raycast reads (colour, tile, codes, slots) drop their arrays
    g.traverse((o) => o.isMesh && dropAfterUpload(o.geometry));
    // where the chunk stands (its buildings' footprints and heights), for the view's checks
    const bb = walls.geometry.boundingBox;
    ch.rect = { x0: bb.min.x, x1: bb.max.x, z0: bb.min.z, z1: bb.max.z, y0: 0, y1: bb.max.y + 20 };
    ch.group = g;
    ch.ms = performance.now() - tb;
    ch.size = ch.atlas ? [ch.atlas.canvas.width, ch.atlas.canvas.height] : null;
    group.add(g);
    g.updateMatrixWorld(true);
  }
  function markChunk(ch, now = false) {
    if (!ch) return;
    if (now) return rebuildChunk(ch);
    if (ch.dirty) return;
    ch.dirty = true;
    jobs.push(() => ch.dirty && rebuildChunk(ch));
  }
  function markStreets(now = false) {
    const run = () => {
      streetsDirty = false;
      net.rebuild();
      publishPlan(true);
    };
    if (now) return run();
    if (streetsDirty) return;
    streetsDirty = true;
    jobs.push(() => streetsDirty && run());
  }
  function markMist(now = false) {
    if (now) return buildMist();
    if (mistDirty) return;
    mistDirty = true;
    jobs.push(() => mistDirty && buildMist());
  }
  let planDirty = false, building = true;
  /** the plan for the 2D map: after a change (batched while the district is first built) */
  function publishPlan(now = false) {
    if (building && !now) return;
    if (!now) {
      if (planDirty) return;
      planDirty = true;
      return jobs.push(() => planDirty && publishPlan(true));
    }
    planDirty = false;
    plan.streets.length = 0;
    for (const s of net.segments) plan.streets.push({ name: s.name, kind: Math.abs(s.a[1] - s.b[1]) < 1e-6 ? "cross" : "side", from: s.a, to: s.b, width: s.width });
    plan.blocks.length = 0;
    for (const bk of blocks.values()) plan.blocks.push({ name: bk.block.key, quarter: "grid", rect: { ...bk.block.rect }, members: [...bk.members.keys()] });
  }

  // ── the rest of the city: unnamed blocks and the Blender buildings with no folder, in mist ──
  let mistGroup = null;
  // ── the horizon: a ground to it and a skirt at it, in the fog's colour, so no sky shows below the skyline ──
  const horizon = (() => {
    const g = new THREE.Group();
    g.name = "mist:horizon";
    const flag = (m) => {
      // alpha 0.7: render.js draws no ink on it, nor round it
      Object.assign(m, { opacity: 0.7, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.ZeroFactor, blendEquationAlpha: THREE.AddEquation, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.ZeroFactor });
      return m;
    };
    const groundMat = flag(new THREE.MeshBasicMaterial({ color: C.ground }));
    groundMat.name = "MistGround";
    const ground = new THREE.Mesh(new THREE.CircleGeometry(1, 48).rotateX(-Math.PI / 2), groundMat);
    ground.name = "mist:ground";
    ground.position.y = -0.06;
    const skirtMat = flag(new THREE.MeshBasicMaterial({ color: E.MIST.uFogTint.value, side: THREE.BackSide, fog: false }));
    skirtMat.name = "MistSkirt";
    const skirt = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 48, 1, true).translate(0, 0.5, 0), skirtMat);
    skirt.name = "mist:skirt";
    for (const m of [ground, skirt]) {
      m.frustumCulled = false;
      m.renderOrder = -1;
      g.add(m);
    }
    group.add(g);
    return { g, ground, skirt, groundMat };
  })();
  /** the ground reaches as far as the camera sees; the skirt stands just inside that, up to eye level */
  function placeHorizon() {
    const far = Math.min(cam.far * 0.92, 4000);
    horizon.ground.position.set(cam.position.x, -0.3, cam.position.z);
    horizon.ground.scale.set(far, 1, far);
    horizon.skirt.position.set(cam.position.x, -30, cam.position.z);
    horizon.skirt.scale.set(far * 0.98, Math.max(1, cam.position.y + 30), far * 0.98);
    // the ground far off is fog; up close (under the city) it is the street's own dark
    horizon.groundMat.color.copy(C.ground).lerp(E.MIST.uFogTint.value, 0.35);
    // the skirt is the fog itself, where the ground fades into it
    if (sceneRef?.fog) horizon.skirt.material.color.copy(sceneRef.fog.color);
    horizon.g.updateMatrixWorld(true);
  }

  function buildMist() {
    mistDirty = false;
    if (mistGroup) {
      group.remove(mistGroup);
      disposeTree(mistGroup);
    }
    mistGroup = new THREE.Group();
    mistGroup.name = "mist";
    const used = [...blocks.values()].map((b) => b.block).filter((b) => !b.gate);
    const fill = fillerBlocks(used, { rings: 3 });
    plan.fillers.length = 0;
    const g = new Mass(WA);
    const cards = [];
    // how far (in blocks) a filler stands from the mapped ones: low by them, so it never hides them
    const ring = (b) => {
      let d = Infinity;
      for (const u of used) d = Math.min(d, Math.max(Math.abs(u.i - b.i), Math.abs(u.j - b.j)));
      return d;
    };
    for (const b of fill) {
      const r = b.rect;
      const near = b.j < 0 ? 0 : Math.min(3, ring(b));
      plan.fillers.push({ name: b.key, rect: { ...r } });
      // its lot, a step up from the road
      g.span(r.x0 - 1, 0, r.z0 - 1, r.x1 + 1, PAVE_Y, r.z1 + 1, C.lot, { ink: 0 });
      const rr = E.rng(E.hashStr(`fill:${b.key}`));
      for (const lot of blockLots(b)) {
        if (rr.chance(0.12)) continue; // an empty lot now and then
        const lr = lot.rect;
        const w = lot.width - GRID.lotGap, d = rr.range(10, lot.depth - 1.5);
        const cx = (lr.x0 + lr.x1) / 2;
        const fz = lot.faces === "+z" ? lr.z1 - 0.6 : lr.z0 + 0.6;
        const x0 = cx - w / 2, x1 = cx + w / 2, z0 = lot.faces === "+z" ? fz - d : fz, z1 = lot.faces === "+z" ? fz : fz + d;
        // low: they sit in the ground mist under the city's skyline, never against the sky of a long lens
        const H = floorsH(near <= 1 ? rr.int(1, 2) : near === 2 ? rr.int(1, 3) : rr.int(2, 5));
        const kind = E.WALL_KINDS[Math.floor(rr() * E.WALL_KINDS.length)];
        paintBox(g, x0, z0, x1, z1, PAVE_Y, H, rr(), kind);
        massBox(g, x0, z0, x1, z1, 0, H, { edges: false, ink: 0, parapet: rr.chance(0.6) });
      }
      cards.push({ rect: grow(r, 10), y: 1.2 }, { rect: grow(r, 6), y: 4.5 }, { rect: grow(r, 2), y: 10 });
    }
    // the empty lots of blocks in use (a folder unmapped or folded away): the same misted scenery, so a
    // block never shows a hole; a folder mapped onto the plot later takes it back (the mist is redrawn)
    for (const bk of blocks.values()) {
      const held = new Set([...bk.members.values()].filter((r) => !r.gone).map((r) => r.lot?.index));
      const rr = E.rng(E.hashStr(`hole:${bk.block.key}`));
      for (const lot of blockLots(bk.block)) {
        if (held.has(lot.index)) continue;
        const lr = lot.rect;
        const w = lot.width - GRID.lotGap, dd = rr.range(10, lot.depth - 1.5);
        const cx = (lr.x0 + lr.x1) / 2;
        const fz = lot.faces === "+z" ? lr.z1 - 0.6 : lr.z0 + 0.6;
        const x0 = cx - w / 2, x1 = cx + w / 2, z0 = lot.faces === "+z" ? fz - dd : fz, z1 = lot.faces === "+z" ? fz : fz + dd;
        const H = floorsH(rr.int(1, 3));
        const kind = E.WALL_KINDS[Math.floor(rr() * E.WALL_KINDS.length)];
        paintBox(g, x0, z0, x1, z1, PAVE_Y, H, rr(), kind);
        massBox(g, x0, z0, x1, z1, 0, H, { edges: false, ink: 0, parapet: rr.chance(0.6) });
        cards.push({ rect: grow(lr, 2), y: 1.2 });
        plan.fillers.push({ name: `${bk.block.key}:${lot.index}`, rect: { ...lr } });
      }
    }
    // the Blender buildings nobody uses: their own materials, sunk in the same mist
    for (const h of heroes) {
      h.node?.traverse((o) => {
        if (!o.isMesh) return;
        if (o.userData.unused && !o.userData.mistFrom) {
          o.userData.mistFrom = o.material;
          o.material = Array.isArray(o.material) ? o.material.map(E.mistMaterial) : E.mistMaterial(o.material);
        } else if (!o.userData.unused && o.userData.mistFrom) {
          o.material = o.userData.mistFrom;
          delete o.userData.mistFrom;
        }
      });
      if (h.unused && h.box) {
        const r = { x0: h.box.min.x, x1: h.box.max.x, z0: h.box.min.z, z1: h.box.max.z };
        cards.push({ rect: grow(r, 6), y: 1.2 }, { rect: grow(r, 3), y: 5 });
      }
    }
    if (g.count) {
      const m = new THREE.Mesh(g.build(), WA.mistMaterial);
      m.name = "mist:blocks";
      m.receiveShadow = true;
      mistGroup.add(m);
    }
    if (cards.length) {
      // ground-hugging sheets of mist over them, one draw
      const P = [], U = [], I = [], F = [];
      const pr = E.rng(4242);
      for (const { rect: r, y } of cards) {
        const b = P.length / 3, ph = pr() * Math.PI * 2;
        // a card a little larger than its block, turned a little, so the sheets overlap unevenly
        const cx = (r.x0 + r.x1) / 2, cz = (r.z0 + r.z1) / 2, hx = (r.x1 - r.x0) * 0.62, hz = (r.z1 - r.z0) * 0.62, a = pr() * 0.6 - 0.3;
        const ca = Math.cos(a), sa = Math.sin(a);
        for (const [u, v] of [[-1, 1], [1, 1], [1, -1], [-1, -1]]) P.push(cx + u * hx * ca - v * hz * sa, y, cz + u * hx * sa + v * hz * ca);
        U.push(0, 0, 1, 0, 1, 1, 0, 1);
        F.push(ph, ph, ph, ph);
        I.push(b, b + 1, b + 2, b, b + 2, b + 3);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
      geo.setAttribute("uv", new THREE.Float32BufferAttribute(U, 2));
      geo.setAttribute("aPhase", new THREE.Float32BufferAttribute(F, 1));
      geo.setIndex(I);
      geo.computeBoundingSphere();
      geo.boundingSphere.radius += 10;
      const mat = driftingMist(new THREE.MeshBasicMaterial({ map: mistTexture(), color: E.MIST.uFogTint.value, transparent: true, opacity: 0.7, depthWrite: false, side: THREE.DoubleSide }));
      // blend the colour, keep what is underneath in alpha (render.js reads alpha 0.7 as mist: no ink)
      Object.assign(mat, { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendEquationAlpha: THREE.AddEquation, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor });
      mat.name = "MistCards";
      mat.color = E.MIST.uFogTint.value; // follows the scene's fog
      const cm = new THREE.Mesh(geo, mat);
      cm.name = "mist:cards";
      cm.renderOrder = 2;
      mistGroup.add(cm);
    }
    group.add(mistGroup);
    mistGroup.updateMatrixWorld(true);
  }

  // ── a front's painting: the board's size, the quick fill, the far painting and the near one ──
  /** the name board over the roofline, and so the painting's height */
  function boardOf(rec) {
    const t = textOf(rec);
    const ls = E.measure(t.sign, SIGN_EM) + 1.6 <= rec.W - 0.6 ? [t.sign] : signLines(t.sign, 0, SIGN_EM);
    const boardH = ls.length * 1.4 + 0.9;
    const bw = Math.min(rec.W - 0.6, Math.max(...ls.map((s) => E.measure(s, SIGN_EM))) + 1.6);
    const legs = 1.0;
    return { t, ls, top: rec.H + legs + boardH, board: { x: (rec.W - bw) / 2, y: rec.H + legs, w: bw, h: boardH } };
  }
  function artOf(rec, k) {
    const { t, ls, top, board } = boardOf(rec);
    const f = {
      W: rec.W, H: rec.H, top, wins: rec.lay.wins.map((w) => ({ ...w })), groundH: rec.lay.groundH, bands: t.role === "apartment" ? null : rec.lay.bands,
      label: rec.path, sub: t.tagline, signs: t.signs, lines: ls, main: true, seed: E.hashStr(rec.path), role: t.role,
      board, crow: E.hashStr(rec.path) % 5 < 2, wall: THEMES[t.theme] ?? undefined, rail: E.hashStr(rec.path) % 2 ? "bars" : undefined,
    };
    return E.paintFacade(t.role, f, { k });
  }
  /** before its painting is done: its wall, windows and board in flat colour (a few rects) */
  function quickFront(p, rec) {
    const { t, board } = boardOf(rec);
    const st = E.STYLE[t.role] ?? E.STYLE.apartment;
    const wall = THEMES[t.theme] ?? st.wall;
    p.rect(0, 0, rec.W, rec.H, wall, 0);
    p.rect(0, 0, rec.W, 0.55, E.mix(wall, E.INK, 0.38), 0);
    p.rect(0, rec.H - 0.5, rec.W, rec.H, st.cornice ?? E.DEEP, 0);
    const r = E.rng(E.hashStr(rec.path + "quick"));
    for (const w of rec.lay.wins) {
      const lit = r.chance(0.18);
      p.rect(w.x, w.y, w.x + w.w, w.y + w.h, lit ? E.WIN_LIT : E.mix(E.DEEP, E.INK, 0.35), 0);
      if (lit) p.glowRect("win", w.x, w.y, w.x + w.w, w.y + w.h, 1);
    }
    p.rect(board.x, board.y, board.x + board.w, board.y + board.h, E.DEEP, 0);
    p.rect(board.x + 0.3, board.y + 0.35, board.x + board.w - 0.3, board.y + board.h - 0.35, st.accent ?? E.PUMPKIN, 0);
  }
  /** paint a front's far look (once; again after its note changes), and put it in its chunk's atlas */
  function paintImp(rec) {
    rec.imp = artOf(rec, K_IMP);
    rec.impQueued = false;
    // (once in its atlas the painting is dropped: a chunk built again paints it again)
    if (blitImp(rec)) rec.imp = null;
  }
  /** put a front's far painting in its chunk's atlas: into the canvas while it is kept, else straight onto the GPU */
  function blitImp(rec) {
    const ch = blocks.get(rec.block)?.chunk, it = rec.impIt, A = ch?.atlas;
    if (!rec.imp || !it || !A || it.atlas !== A) return false;
    const ms = A.ms;
    if (A.canvas) {
      const c = A.canvas.getContext("2d"), m = A.mask.getContext("2d");
      c.clearRect(it.px, it.py, it.pw, it.ph);
      c.drawImage(rec.imp.canvas, it.px, it.py, it.pw, it.ph);
      m.fillStyle = "#000";
      m.fillRect(it.px * ms, it.py * ms, it.pw * ms, it.ph * ms);
      m.drawImage(rec.imp.mask, it.px * ms, it.py * ms, it.pw * ms, it.ph * ms);
      ch.texDirty = true;
      return false; // (kept: the canvas is uploaded later, and may be painted again before then)
    }
    if (!rendererRef) return false;
    const u = ch.group.userData;
    for (const [src, dst, s, W, H] of [[rec.imp.canvas, u.map, 1, A.W, A.H], [rec.imp.mask, u.mask, ms, Math.ceil(A.W * ms), Math.ceil(A.H * ms)]]) {
      const t = new THREE.CanvasTexture(src);
      const x = Math.round(it.px * s), y = Math.max(0, H - Math.round((it.py + it.ph) * s));
      if (x + src.width > W || y + src.height > H) continue;
      rendererRef.copyTextureToTexture(t, dst, null, new THREE.Vector2(x, y));
      t.dispose();
    }
    return true;
  }
  /** the front's own full painting, standing in front of the chunk's (up close, hovered, opened) */
  function makeSkin(rec) {
    const art = artOf(rec, K_FULL);
    const mat = E.facadeMaterial(art, { alphaTest: 0.5, name: `Front:${rec.path}`, level: () => rec.lit ?? 1, alive: () => rec.life ?? 1 });
    if (rec.clipPlanes?.length) (mat.clippingPlanes = rec.clipPlanes), (mat.clipIntersection = true);
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(rec.W, art.H), mat);
    const n = OUT[rec.faces];
    plane.position.set(rec.frame.origin.x, art.H / 2, rec.frame.origin.z).addScaledVector(n, 0.05);
    plane.rotation.y = Math.atan2(n.x, n.z);
    plane.name = `front:${rec.path}`;
    plane.castShadow = plane.receiveShadow = true;
    rec.node.add(plane);
    plane.updateMatrix();
    plane.matrixAutoUpdate = false;
    rec.node.updateMatrixWorld(true);
    rec.mats.push(mat);
    rec.skin = { plane, mat, seen: frameNo };
    E.freeOnUpload([mat.map, mat.userData.u.uPMask.value]); // (a lost context drops every skin: see grab)
    rec.frontMat = mat;
    skins.add(rec);
  }
  function dropSkin(rec) {
    const s = rec.skin;
    if (!s) return;
    rec.node.remove(s.plane);
    s.plane.geometry.dispose();
    const i = rec.mats.indexOf(s.mat);
    if (i >= 0) rec.mats.splice(i, 1);
    E.dropPainted(s.mat);
    rec.skin = null;
    rec.frontMat = null;
    skins.delete(rec);
  }
  /** an opened building's parts in front of its rooms, on its own mesh so the cutaway clips them */
  function makeClip(rec) {
    if (!rec.clipParts.length) return (rec.clip = { group: null, mats: [] });
    const clip = partsMesh(rec.path, { level: () => rec.lit ?? 1, alive: () => rec.life ?? 1 });
    for (const p of rec.clipParts) p(clip.parts);
    const cm = clip.finish();
    rec.clip = cm ?? { group: null, mats: [] };
    if (cm) {
      rec.node.add(cm.group);
      rec.node.updateMatrixWorld(true);
      rec.mats.push(...cm.mats);
      if (rec.clipPlanes?.length) for (const m of cm.mats) (m.clippingPlanes = rec.clipPlanes), (m.clipIntersection = true);
    }
  }
  function dropClip(rec) {
    const c = rec.clip;
    if (!c) return;
    if (c.group) {
      rec.node.remove(c.group);
      disposeTree(c.group);
    }
    for (const m of c.mats) {
      const i = rec.mats.indexOf(m);
      if (i >= 0) rec.mats.splice(i, 1);
    }
    rec.clip = null;
  }

  // ── one building ──
  function compose(folder, plot, { animate = false } = {}) {
    const path = folder.path;
    const pos = plotPosition(plot);
    if (!pos.lot) return null;
    const lot = pos.lot, lr = lot.rect;
    const rec = byPath.get(path) ?? { lit: 1, life: 1, notes: folder.notes ?? null, mats: [] };
    if (folder.notes) rec.notes = folder.notes;
    const role = roleOf(path, folder.role, rec.notes?.design);
    rec.text = facadeText(path, role, { files: folder.files ?? [], repo });
    const rr = E.rng(E.hashStr(path));
    const faces = lot.faces, n = OUT[faces];
    const roof = rec.roof ?? { key: path, towers: new Map() };
    // the footprint: the lot's width less the alleys; its depth from the folder's lines (CONTRACTS 2e: the
    // real totals, `lines` and `fileCount`, since `files` may be capped)
    const fileCount = Number.isFinite(+folder.fileCount) ? +folder.fileCount : (folder.files ?? []).length;
    const lines = folder.lines ?? (folder.files ?? []).reduce((x, [, l]) => x + l, 0);
    const W = Math.max(8, lot.width - GRID.lotGap);
    const D = THREE.MathUtils.clamp(10 + 2.2 * Math.log2(Math.max(lines, 60) / 60), 10, lot.depth - 1.2);
    // the front line, a little in from the lot's street edge; the footprint runs back from it
    let rect;
    if (faces === "+z" || faces === "-z") {
      const fz = faces === "+z" ? lr.z1 - 0.6 : lr.z0 + 0.6;
      const cx = (lr.x0 + lr.x1) / 2;
      rect = faces === "+z" ? R(cx - W / 2, fz - D, cx + W / 2, fz) : R(cx - W / 2, fz, cx + W / 2, fz + D);
    } else {
      const fx = faces === "+x" ? lr.x1 - 0.6 : lr.x0 + 0.6;
      const cz = (lr.z0 + lr.z1) / 2;
      rect = faces === "+x" ? R(fx - D, cz - W / 2, fx, cz + W / 2) : R(fx, cz - W / 2, fx + D, cz + W / 2);
    }
    // its height from its rooms (CONTRACTS 2f)
    const bayW0 = (E.BAYS[role] ?? [4.4])[0];
    const bays = THREE.MathUtils.clamp(Math.floor((W - 1) / Math.max(3.6, bayW0)), 2, 6);
    const ruleCount = rec.ruleCount ?? (Array.isArray(rec.rules) ? rec.rules.length : +folder.rules || 0);
    const rooms = roomsOf({ rules: ruleCount, files: fileCount });
    // (a gate lot in the opening shots' foreground stays low: lot.maxFloors)
    const floors = Math.min(floorsFor(rooms, bays), lot.maxFloors ?? Infinity);
    const H = floorsH(floors);
    const box = new THREE.Box3(new THREE.Vector3(rect.x0, 0, rect.z0), new THREE.Vector3(rect.x1, H, rect.z1));
    const frame = facadeFrame(box, faces, box.getCenter(new THREE.Vector3()));
    roof.face = { origin: frame.origin.clone(), out: frame.out.clone() }; // (links.js: an open building's facade)
    const F = { o: frame.origin.clone(), r: frame.right.clone(), f: frame.out.clone() };
    const toWorldRect = (a0, a1, c0, c1) => {
      const p = atF(F, a0, 0, c0), q = atF(F, a1, 0, c1);
      return R(p.x, p.z, q.x, q.z);
    };
    const yardBack = lot.depth - D - 1.2;
    // the front: its window grid is fixed by its rooms; its painting follows the note
    const lay = E.layoutWindows(role, W, H, rr, { bays });

    // what it adds to its chunk's meshes: its massing, its archetype's parts, its roof's files
    const parts = []; // (P) => void: parts that go into the chunk's meshes
    const vols = []; // [a0, a1, c0, c1, h, parapet]: wings
    const keep = []; // roof spots the files keep clear of: { x, z, r }
    const clipParts = []; // (P) => void: parts in front of the rooms, clipped with the cutaway
    const ground = GROUND_OF[role] ?? "lobby";
    const lowH = (k) => floorsH(Math.max(1, Math.round(floors * k)));
    const volume = (a0, a1, c0, c1, h, parapet = true) => {
      if (!inside(toWorldRect(a0, a1, c0, c1), lr, 0.3)) return false;
      vols.push([a0, a1, c0, c1, h, parapet]);
      return true;
    };
    const roofSpot = (a, c, r) => {
      const p = atF(F, a, 0, c);
      keep.push({ x: p.x, z: p.z, r });
    };
    if (role === "factory") {
      // the works: a sawtooth shed behind and its stacks; or north lights on its own roof
      const sd = Math.min(yardBack, 16);
      if (sd >= 5) {
        const sh = Math.min(H, 8.6);
        if (volume(-W / 2, W / 2, D, D + sd, sh, false)) parts.push((P) => P.sawtooth(F, { a0: -W / 2, a1: W / 2, c0: D + 0.1, c1: D + sd - 0.1, y: sh, rise: 2.6, tooth: 4.4 }));
        parts.push((P) => P.stack(F, -(W / 2 - 1.8), D + sd - 2, sh, { rad: 1.3, h: H + 8 - sh }));
        if (W > 15) parts.push((P) => P.stack(F, W / 2 - 1.8, D + sd - 2.2, sh, { rad: 1.1, h: H + 3 - sh }));
      } else {
        const td = Math.min(D * 0.45, 9);
        parts.push((P) => P.sawtooth(F, { a0: -W / 2 + 0.4, a1: W / 2 - 0.4, c0: D - td, c1: D - 0.4, y: H, rise: 2.2, tooth: 3.4 }));
        roofSpot(0, D - td / 2, Math.max(W, td) / 2);
        parts.push((P) => P.stack(F, W / 2 - 1.6, D - td - 1.6, H, { rad: 0.9, h: 10 }));
        roofSpot(W / 2 - 1.6, D - td - 1.6, 1.6);
      }
    } else if (role === "library" || role === "archive") {
      // a portico on the street; a domed reading room behind (or on the roof)
      const pw = Math.min(W - 3, 9.5);
      if (role === "library") clipParts.push((P) => P.portico(F, 0, { w: pw, d: 2.6, colH: Math.min(4.6, lay.groundH + 0.3), cols: pw > 8 ? 4 : 2 }));
      const rad = Math.min(W * 0.27, 6);
      if (yardBack >= rad * 2 + 0.6) parts.push((P) => P.dome(F, 0, D + rad + 0.4, 0, { rad, drumH: Math.max(4, H - 2.4) }));
      else {
        const r2 = Math.min(rad, D * 0.28);
        parts.push((P) => P.dome(F, 0, D * 0.6, H + 0.8, { rad: r2, drumH: 2.2 }));
        roofSpot(0, D * 0.6, r2 + 0.6);
      }
    } else if (role === "apartment") {
      if (yardBack >= 6) volume(-W / 2 + 1, W / 2 - 1, D, D + Math.min(yardBack, 9), lowH(0.5));
    } else if (role === "lab" || role === "clinic") {
      // a glasshouse behind; or a rooftop lab
      if (yardBack >= 6) {
        const gd = Math.min(yardBack - 0.4, 10);
        parts.push((P) => P.greenhouse(F, 0, D + 0.3 + gd / 2, 0, { w: W - 2, d: gd, h: 4.2 }));
      } else {
        const gw = Math.min(W * 0.5, 9), gd = Math.min(D * 0.4, 7);
        parts.push((P) => P.greenhouse(F, -W / 2 + gw / 2 + 0.6, D - gd / 2 - 0.6, H, { w: gw, d: gd, h: 3.2 }));
        roofSpot(-W / 2 + gw / 2 + 0.6, D - gd / 2 - 0.6, Math.max(gw, gd) / 2 + 0.4);
      }
    } else if (role === "station") {
      // platform canopies over the street; a train-shed vault per line on the roof
      clipParts.push((P) => P.canopy(F, -W / 2 + 0.3, W / 2 - 0.3, Math.min(3.6, lay.groundH - 0.5), { d: 2.2 }));
      const nv = Math.max(1, Math.min(3, Math.floor(W / 7)));
      for (let i = 0; i < nv; i++) {
        const a = -W / 2 + (i + 0.5) * (W / nv), vw = Math.min(W / nv - 0.8, 8);
        const c0 = Math.min(5, D * 0.3), c1 = D - 0.8;
        const lc = [E.PUMPKIN, E.TEAL, E.WALLS[0]][i % 3];
        parts.push((P) => P.vault(F, a, c0, c1, H, { w: vw, col: lc }));
        roofSpot(a, (c0 + c1) / 2, Math.max(vw, c1 - c0) / 2);
      }
    } else if (role === "civic" || role === "gateway") {
      if (role === "civic") clipParts.push((P) => P.portico(F, 0, { w: Math.min(W - 3, 10), d: 2.8, colH: Math.min(4.8, lay.groundH + 0.4), cols: 4 }));
      const tc = Math.min(D * 0.55, 8);
      // a lantern tower (the street clock is the city's only clock: CONTRACTS 2g)
      parts.push((P) => P.lanternTower(F, 0, tc, H, { w: 4.2, h: 9 + Math.min(floors, 12) }));
      roofSpot(0, tc, 3.6);
    } else if (role === "shops") {
      // a row of little shop houses on the front edge, each its own width, height and depth
      const r2 = E.rng(E.hashStr(path + "row"));
      for (let a = -W / 2 + 0.3, v = 0; a < W / 2 - 3; v++) {
        const w = Math.min(r2.range(4, 7), W / 2 - 0.3 - a), d = r2.range(3, Math.max(3.2, Math.min(6.5, D - 2))), h = r2.range(2.4, 6);
        if (w < 3) break;
        const aa = a, vv = v;
        parts.push((P) => P.storefront(F, aa + w / 2, 0.3 + d / 2, H, w, h, d, vv));
        roofSpot(aa + w / 2, 0.3 + d / 2, Math.max(w, d) / 2 + 0.3);
        a += w + 0.15;
      }
    } else if (role === "closed") {
      clipParts.push((P) => {
        const k = Math.max(1, Math.round(W / 5));
        for (let i = 0; i < k; i++) P.shutterBox(F, -W / 2 + (i * W) / k + 0.35, -W / 2 + ((i + 1) * W) / k - 0.35, lay.groundH - 0.8);
        const r3 = E.rng(E.hashStr(path + "boards"));
        for (const w of lay.wins) if (r3.chance(0.3)) P.boards(F, -W / 2, w.x, w.y, w.w, w.h, r3);
      });
    } else if (role === "kiosk") {
      clipParts.push((P) => P.kiosk(F, 0, { w: Math.min(W - 2, 4.6) }));
    }
    // and a wing behind, stepped down, where the lot has room
    if (!["factory", "apartment", "lab", "clinic", "library", "archive"].includes(role) && yardBack >= 6) volume(-W / 2 + 0.8, W / 2 - W * 0.3, D, D + Math.min(yardBack, 11), lowH(0.6));

    // the wires' pole: where it stands is known now, so links.js can string the wires before the roof is built
    let pole = null;
    if (linked.has(path)) {
      const px = THREE.MathUtils.clamp(plaza.x, rect.x0 + 1.2, rect.x1 - 1.2), pz = THREE.MathUtils.clamp(plaza.z, rect.z0 + 1.2, rect.z1 - 1.2);
      pole = { x: px, z: pz, y: H, toward: plaza };
      Object.assign(roof, poleAt(pole));
    }
    // a roof shows its biggest files, the rest fold into one tank: more of them on a bigger roof
    const roofArea = (rect.x1 - rect.x0 - 0.8) * (rect.z1 - rect.z0 - 0.8);
    const cap = THREE.MathUtils.clamp(Math.floor(roofArea / 40), 4, 10);

    const wallKind = TEMPLATE_OF[role] ?? "office";
    const contribute = (mass, roofs, massFar) => {
      const code = rec.idx * 4;
      mass.code = code;
      const wr_ = E.rng(E.hashStr(path + "walls"));
      paintBox(mass, rect.x0, rect.z0, rect.x1, rect.z1, 0, H, wr_(), wallKind, faces);
      for (const [a0, a1, c0, c1, h] of vols) {
        const wr = toWorldRect(a0, a1, c0, c1);
        paintBox(mass, wr.x0, wr.z0, wr.x1, wr.z1, 0, h, wr_(), wallKind);
      }
      massBox(mass, rect.x0, rect.z0, rect.x1, rect.z1, 0, H);
      for (const [a0, a1, c0, c1, h, parapet] of vols) {
        const wr = toWorldRect(a0, a1, c0, c1);
        massBox(mass, wr.x0, wr.z0, wr.x1, wr.z1, 0, h, { parapet });
      }
      // the far look: the same painted walls and roof slabs; no parapet, edges or ink
      if (massFar) {
        massFar.code = code;
        const wf = E.rng(E.hashStr(path + "walls"));
        paintBox(massFar, rect.x0, rect.z0, rect.x1, rect.z1, 0, H, wf(), wallKind, faces);
        for (const [a0, a1, c0, c1, h] of vols) {
          const wr = toWorldRect(a0, a1, c0, c1);
          paintBox(massFar, wr.x0, wr.z0, wr.x1, wr.z1, 0, h, wf(), wallKind);
          massBox(massFar, wr.x0, wr.z0, wr.x1, wr.z1, 0, h, { parapet: false, edges: false, ink: 0 });
        }
        massBox(massFar, rect.x0, rect.z0, rect.x1, rect.z1, 0, H, { parapet: false, edges: false, ink: 0 });
      }
      roofs.code(code);
      const P = roofs.partsFor(path);
      for (const p of parts) roofs.far ? roofs.far(() => p(P)) : p(P);
      roof.towers.clear();
      const towers = roofs.add({ files: folder.files ?? [], x0: rect.x0 + 0.4, x1: rect.x1 - 0.4, z0: rect.z0 + 0.4, z1: rect.z1 - 0.4, y: H, out: n, lang: role, seed: E.hashStr(path), path, reserve: keep, cap, total: { count: fileCount, lines } });
      for (const t of towers) {
        const tb = new THREE.Box3().setFromCenterAndSize(new THREE.Vector3(t.c.x, H + t.h / 2, t.c.z), new THREE.Vector3(t.s, t.h, t.s));
        // a fold stands for each of its files
        for (const name of t.fold ?? [t.name]) roof.towers.set(name, { name, box: tb, h: t.h, file: `${path}/${name}`, lit: 0, fold: t.fold ? t.name : null });
      }
      rec.top = H + Math.max(0, ...towers.map((t) => t.h));
      if (pole) roofs.pole(pole);
      // the parts the cutaway clips (hidden here while the building is open: its own mesh stands in)
      roofs.code(code + 2);
      const P2 = roofs.partsFor(path);
      for (const p of clipParts) roofs.far ? roofs.far(() => p(P2)) : p(P2);
      // its front, far look (hidden while its own painting stands in front)
      roofs.code(code + 1);
      const { top } = boardOf(rec);
      rec.frontTop = top;
      rec.impIt = roofs.front({ key: path, W, H: top, o: frame.origin, right: frame.right, out: n, k: K_IMP, path, paint: (p, it) => {
        if (rec.imp) {
          p.c.save();
          p.c.setTransform(1, 0, 0, 1, 0, 0);
          p.c.drawImage(rec.imp.canvas, it.px, it.py, it.pw, it.ph);
          p.c.restore();
          if (p.m) {
            p.m.save();
            p.m.setTransform(1, 0, 0, 1, 0, 0);
            p.m.drawImage(rec.imp.mask, it.px * p.ms, it.py * p.ms, it.pw * p.ms, it.ph * p.ms);
            p.m.restore();
          }
        } else {
          quickFront(p, rec);
          // (painted before, dropped once blitted: paint it again for this new atlas)
          if (!rec.impQueued) (rec.impQueued = true), impQueue.push(rec);
        }
      } });
      rec.impIt.atlas = roofs.A;
      roofs.code(code);
    };

    // ── its own objects: a node (its painting and clipped parts go here when it has them) and a pick box ──
    if (rec.node) {
      dropSkin(rec);
      dropClip(rec);
      rec.node.parent?.remove(rec.node);
      disposeTree(rec.node);
    }
    const node = new THREE.Group();
    node.name = `district:${path}`;
    const proxy = new THREE.Mesh(proxyGeo, sensorMat);
    proxy.name = `pick:${path}`;
    proxy.position.set((rect.x0 + rect.x1) / 2, (H + 1) / 2, (rect.z0 + rect.z1) / 2);
    proxy.scale.set(rect.x1 - rect.x0 + 0.3, H + 1, rect.z1 - rect.z0 + 0.3);
    proxy.userData.building = path;
    node.userData.building = path;
    node.add(proxy);
    proxy.updateMatrix();
    proxy.matrixAutoUpdate = false;
    proxy.frustumCulled = false; // never drawn: no need to test it against the view
    // a still building: its matrices are set when it moves (rise), not walked every frame
    node.matrixAutoUpdate = false;
    node.matrixWorldAutoUpdate = false;

    // the grid of the front: its floors and window bays, the rooms stand behind them
    const levels = [0.55, ...lay.bands, lay.bands.length ? lay.bands[lay.bands.length - 1] + lay.floorH : H - 0.6];
    const grid = {
      face: frame,
      floors: levels.length - 1,
      floorH: levels,
      bays: Array.from({ length: lay.nb }, (_, i) => [lay.x0 + i * lay.bayW - W / 2, lay.x0 + (i + 1) * lay.bayW - W / 2]),
      ground: { kind: ground, h: lay.groundH },
    };

    const repaintFacade = () => {
      // a new design (archetype) composes the building again; anything else paints its front again
      const design = rec.notes?.design;
      if (design && DESIGNS[design] && DESIGNS[design] !== rec.role) return api.place({ ...rec.folder, notes: rec.notes }, rec.plot, { animate: false, now: true });
      const { top } = boardOf(rec);
      if (Math.abs(top - (rec.frontTop ?? top)) > 1e-3) markChunk(blocks.get(rec.block)?.chunk, true); // the board's height changed
      paintImp(rec);
      if (rec.skin) {
        dropSkin(rec);
        makeSkin(rec);
      }
      return rec;
    };

    if (rec.idx == null) rec.idx = allocIdx();
    Object.assign(rec, {
      name: path, path, role, sub: rec.text.tagline, lines, files: fileCount, box, plot,
      top: H, frame, grid, node, front: proxy, proxy, faces, rect, W, H, depth: D, roof, folder: { ...folder, notes: undefined },
      rooms, bays, floors, block: pos.block.key, lot, lay, clipParts, contribute, repaintFacade, settled: !animate, gone: false,
    });
    rec.frontMat ??= null;
    E.BSTATE.set(rec.idx, { dy: 0, hide: 0, tint: 0 });
    if (!rec.imp && !rec.impQueued) {
      rec.impQueued = true;
      impQueue.push(rec);
    } else if (rec.imp) rec.imp = null, impQueue.push(rec), (rec.impQueued = true); // a new size or design: paint again
    return rec;
  }

  /** a building rises out of the ground (dir 1) or sinks into it (dir -1), inside its chunk's meshes */
  function rise(rec, dir, done, from = null) {
    const t0 = performance.now(), T = 1300, drop = from ?? rec.H + 14;
    rec.anim = true;
    const at = (dy) => {
      E.BSTATE.set(rec.idx, { dy });
      rec.node.position.y = dy;
      rec.node.updateMatrix();
      rec.node.updateMatrixWorld(true);
    };
    at(dir > 0 ? -drop : 0);
    animations.push(() => {
      if (rec.idx == null) return true;
      const k = Math.min(1, (performance.now() - t0) / T);
      const e = dir > 0 ? 1 - (1 - k) ** 3 : k * k;
      at(dir > 0 ? -drop * (1 - e) : -drop * e);
      if (k < 1) return false;
      if (dir > 0) at(0);
      rec.anim = false;
      done?.();
      return true;
    });
  }

  // ── the view: own paintings near, far ones painted a few a frame, chunks lost in fog skipped ──
  const impQueue = [];
  const skins = new Set();
  const frustum = new THREE.Frustum(), _pm = new THREE.Matrix4();
  let lastSort = -1e9, lastEye = null, lastFov = 0, lastT = 0, fading = 0, fadingNow = 0;
  const stats = { near: 0, skins: 0, chunksDrawn: 0, impLeft: 0 };
  function view(tStart) {
    if (!cam) return;
    frameNo++;
    // the mist is the horizon's colour (the scene's fog), a touch paler; it drifts with time
    if (sceneRef?.fog) E.MIST.uFogTint.value.copy(sceneRef.fog.color).lerp(HAZE, 0.15 * (1 - E.LIGHTS.night));
    MIST_TIME.value = performance.now() / 1000;
    placeHorizon();
    cam.updateMatrixWorld();
    _pm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    frustum.setFromProjectionMatrix(_pm);
    const pxAt1 = viewH / (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2)); // screen px a metre, 1 m away
    const cp = cam.position;
    const fogFar = sceneRef?.fog?.far ?? Infinity;
    stats.chunksDrawn = 0;
    for (const ch of chunks.values()) {
      if (!ch.group || !ch.rect) continue;
      const d = distTo(ch.rect, ch.rect.y0, ch.rect.y1, cp);
      ch.group.visible = d < fogFar + 40;
      ch.near = pxAt1 / Math.max(1, d) > MINOR_PX;
      ch.inked = pxAt1 / Math.max(1, d) > INK_PX;
      // far off (a few pixels a metre), the chunk's coarse copy: boxes for structures, plain walls, no ink
      const isFar = pxAt1 / Math.max(1, d) < FAR_PX && !focusChunk(ch);
      if (isFar !== ch.isFar) {
        ch.isFar = isFar;
        const u = ch.group.userData;
        if (u.far) (u.far.visible = isFar), (u.painted.visible = !isFar), (u.ink.visible = !isFar);
        u.walls.visible = !isFar;
        u.wallsFar.visible = isFar;
      }
      if (ch.group.visible) stats.chunksDrawn++;
    }
    // which buildings get their own painting
    const want = [];
    let groupShown = true;
    for (let p = group; p && groupShown; p = p.parent) groupShown = p.visible;
    // A building open in Explore or History (never in the Story, whose shots put the lens against a
    // building on purpose): its neighbours, and whatever stands between the lens and its facade, go a
    // little see-through. Only a building the near plane cuts through (a flat close-up's clip) goes whole:
    // it would show the inside of its ink hull, a black block in front of the facade.
    const tabName = document.body?.dataset?.tab;
    const focus = tabName === "explore" || tabName === "history" ? focusOf() : null;
    const cutting = !!focus && cam.near > 1.5;
    _fwd.set(0, 0, -1).transformDirection(cam.matrixWorld);
    sliceNear = cam.near;
    sliceHeroes(cutting);
    const kf = 1 - Math.exp(-Math.min(0.1, (tStart - (lastT || tStart)) / 1000) * 6);
    fading = fadingNow;
    fadingNow = 0;
    lastT = tStart;
    if (focus) wedge(focus);
    else W_.on = false;
    // (a quarter of the buildings measure their distance each frame, unless the view jumped: a cut)
    const jumped = !lastEye || lastEye.distanceToSquared(cp) > 400 || lastFov !== cam.fov;
    (lastEye ??= new THREE.Vector3()).copy(cp);
    lastFov = cam.fov;
    const phase = frameNo & 3;
    for (let i = 0; i < out.length; i++) {
      const rec = out[i];
      if (rec.idx == null) continue;
      const shown = groupShown && rec.node.visible && !(cutting && rec !== focus.rec && sliced(rec.rect, rec.top ?? rec.H));
      rec.shown = shown;
      // see-through by the open building: only what stands between it and the lens (eased in and out).
      // Buildings beside it on screen stay solid: fading them looked wrong (the user).
      const fadeTo = focus && rec !== focus.rec && shown && inWedge(rec.rect) ? 1 : 0;
      if (fadeTo || rec.fadeV) {
        rec.fadeV = THREE.MathUtils.lerp(rec.fadeV ?? 0, fadeTo, kf);
        if (!fadeTo && rec.fadeV < 0.01) rec.fadeV = 0;
        if (Math.abs(rec.fadeV - fadeTo) > 0.01) fadingNow++;
        E.BSTATE.fade(rec.idx, rec.fadeV);
      }
      rec.hover = rec.proxy.material !== sensorMat;
      rec.opened = (rec.want ?? 0) > 0 || (rec.cut ?? 0) > 0.002;
      const hot = rec.hover || rec.opened;
      if (jumped || hot || (i & 3) === phase || rec.pxm == null) {
        const d = distTo(rec.rect, 0, rec.H, cp);
        rec.pxm = pxAt1 / Math.max(1, d);
        rec.inView = rec.pxm > NEAR_PX && frustum.intersectsBox(rec.box);
      }
      // (a see-through neighbour keeps its far painting: the fade lives in the chunk's shader)
      if (shown && !rec.fadeV && (hot || rec.inView)) want.push(rec);
    }
    want.sort((a, b) => (b.hover || b.opened) - (a.hover || a.opened) || b.pxm - a.pxm);
    const near = new Set();
    for (const rec of want) {
      if (near.size >= NEAR_MAX && !(rec.hover || rec.opened)) break;
      near.add(rec);
      // hovered and opened ones now; the rest within the frame's budget
      if (!rec.skin && (rec.hover || rec.opened || performance.now() - tStart < BUDGET)) makeSkin(rec);
    }
    stats.near = near.size;
    for (const rec of out) {
      if (rec.idx == null) continue;
      const own = near.has(rec) && rec.skin;
      if (rec.skin) {
        rec.skin.plane.visible = !!own;
        if (own) rec.skin.seen = frameNo;
        rec.skin.mat.emissive.copy(rec.hover ? E.HOVER_LIFT : _black);
      }
      if (rec.opened && !rec.clip) makeClip(rec);
      else if (!rec.opened && rec.clip) dropClip(rec);
      if (!rec.skin && !rec.clip && !rec.hover && rec.shown) {
        E.BSTATE.look(rec.idx, 0, 0);
        continue;
      }
      const hide = (rec.shown ? 0 : 1) | (own ? 2 : 0) | (rec.clip?.group ? 4 : 0);
      E.BSTATE.look(rec.idx, hide, rec.hover ? 1 : 0);
    }
    // own paintings kept: the least recently seen go
    if (skins.size > NEAR_KEEP) {
      const old = [...skins].filter((r) => !near.has(r)).sort((a, b) => a.skin.seen - b.skin.seen);
      for (const r of old.slice(0, skins.size - NEAR_KEEP)) dropSkin(r);
    }
    stats.skins = skins.size;
    // far fronts: the nearest unpainted first
    if (impQueue.length) {
      if (frameNo - lastSort > 20) {
        lastSort = frameNo;
        impQueue.sort((a, b) => (b.pxm ?? 0) - (a.pxm ?? 0));
      }
      while (impQueue.length && performance.now() - tStart < BUDGET + 3) {
        const rec = impQueue.shift();
        if (rec.gone || rec.idx == null || !rec.impQueued) continue;
        paintImp(rec);
      }
    }
    stats.impLeft = impQueue.length;
    // chunk atlases with new paintings: two uploads a frame at most
    let up = 0;
    for (const ch of chunks.values()) {
      if (!ch.texDirty || !ch.group || up >= 2) continue;
      ch.texDirty = false;
      ch.group.userData.map.needsUpdate = true;
      ch.group.userData.mask.needsUpdate = true;
      up++;
    }
  }
  tickers.push(view);

  /** a chunk holding an open, hovered or skinned building keeps its full look */
  function focusChunk(ch) {
    for (const bk of ch.blocks) for (const r of bk.members.values()) if (r.opened || r.hover) return true;
    return false;
  }
  /** the open building the camera is on: a generated one opened, else a Blender one with its cutaway open */
  function focusOf() {
    for (const rec of out) if (rec.opened && rec.idx != null) return { rec, rect: rec.rect, frame: rec.frame };
    for (const h of heroes) {
      if (!h.box || !h.frame || !((h.cut ?? 0) > 0.01 || (h.want ?? 0) > 0)) continue;
      return { rec: null, hero: h, rect: { x0: h.box.min.x, x1: h.box.max.x, z0: h.box.min.z, z1: h.box.max.z }, frame: h.frame };
    }
    return null;
  }
  /** the wedge on the ground from the lens to the open facade's two ends: what stands in it is in the way */
  const W_ = { ax: 0, az: 0, bx: 0, bz: 0, cx: 0, cz: 0, on: false };
  function wedge(focus) {
    const f = focus.frame;
    const a = f.toWorld(f.uMin, 0, 0), b = f.toWorld(f.uMax, 0, 0);
    Object.assign(W_, { ax: a.x, az: a.z, bx: b.x, bz: b.z, cx: cam.position.x, cz: cam.position.z, on: true });
  }
  const side = (px, pz, qx, qz, x, z) => (qx - px) * (z - pz) - (qz - pz) * (x - px);
  /**
   * Whether a footprint stands between the lens and the open facade: some sample point lies inside the
   * camera–facade triangle by at least WEDGE_IN metres from every edge. The margin keeps out the
   * neighbours beside the open building, whose corners touch the facade's ends.
   */
  const WEDGE_IN = 1.2;
  function inWedge(r) {
    if (!W_.on) return false;
    const { ax, az, bx, bz, cx, cz } = W_;
    // signed distance of (x, z) from each edge, positive on the triangle's inside
    const edge = (px, pz, qx, qz, ox, oz) => {
      const len = Math.hypot(qx - px, qz - pz) || 1, s = Math.sign(side(px, pz, qx, qz, ox, oz)) || 1;
      return (x, z) => (s * side(px, pz, qx, qz, x, z)) / len;
    };
    const e1 = edge(cx, cz, ax, az, bx, bz), e2 = edge(ax, az, bx, bz, cx, cz), e3 = edge(bx, bz, cx, cz, ax, az);
    for (const x of [r.x0, r.x1, (r.x0 + r.x1) / 2]) for (const z of [r.z0, r.z1, (r.z0 + r.z1) / 2]) {
      if (e1(x, z) > WEDGE_IN && e2(x, z) > WEDGE_IN && e3(x, z) > WEDGE_IN) return true;
    }
    return false;
  }
  /** whether the near plane cuts through a footprint rect (y 0..top): its depths straddle it */
  let sliceNear = 0;
  function sliced(r, top) {
    const cp = cam.position;
    let lo = Infinity, hi = -Infinity;
    for (const x of [r.x0, r.x1]) for (const z of [r.z0, r.z1]) for (const y of [0, top]) {
      const dd = (x - cp.x) * _fwd.x + (y - cp.y) * _fwd.y + (z - cp.z) * _fwd.z;
      if (dd < lo) lo = dd;
      if (dd > hi) hi = dd;
    }
    return lo < sliceNear + 0.5 && hi > sliceNear - 0.5;
  }
  /** the Blender buildings the near plane cuts: every mesh of theirs hidden until it does not */
  function sliceHeroes(cutting) {
    for (const h of heroes) {
      if (!h.box) continue;
      const r = { x0: h.box.min.x, x1: h.box.max.x, z0: h.box.min.z, z1: h.box.max.z };
      const cut = cutting && sliced(r, h.box.max.y + 6);
      if (cut === !!h.sliceHidden) continue;
      // (by layers, not `visible`: the director and History show and hide buildings by that)
      if (cut) {
        const hidden = new Set();
        const take = (o) => o.isMesh && hidden.add(o);
        if (h.path) root.traverse((o) => o.userData.building === h.path && take(o));
        h.node?.traverse(take);
        for (const o of hidden) {
          o.userData.sliceMask = o.layers.mask;
          o.layers.mask = 0;
        }
        h.sliceHidden = [...hidden];
      } else {
        for (const o of h.sliceHidden) {
          o.layers.mask = o.userData.sliceMask ?? 1;
          delete o.userData.sliceMask;
        }
        h.sliceHidden = null;
      }
    }
  }

  const api = {
    group,
    get buildings() {
      return out;
    },
    plan,
    /** the street network in use (CONTRACTS 2e: city.streets) */
    streets: net,
    /** build (or build again) a folder's building on its plot; plots 1-8 are the Blender buildings' */
    place(folder, plot = folder.plot, { animate = true, now = false } = {}) {
      const path = folder.path;
      plot = plot ?? byPath.get(path)?.plot ?? freePlot();
      if (plot <= 8) return null;
      const old = byPath.get(path);
      if (old && old.plot !== plot) api.remove(path, { animate: false });
      const pos = plotPosition(plot);
      let bk = blocks.get(pos.block.key);
      if (!bk) {
        bk = { block: pos.block, members: new Map(), chunk: null };
        blocks.set(pos.block.key, bk);
        chunkFor(bk);
        net.addBlock({ key: pos.block.key, rect: pos.block.rect, streets: blockStreets(pos.block), bare: !!pos.block.bare });
        markStreets(now);
        markMist(now);
      }
      const rec = compose(folder, plot, { animate: animate && !now });
      if (!rec) return null;
      taken.add(plot);
      byPath.set(path, rec);
      if (!inOut.has(rec)) inOut.add(rec), out.push(rec);
      bk.members.set(path, rec);
      group.add(rec.node);
      rec.node.updateMatrixWorld(true);
      plan.buildings[path] = { x: (rec.rect.x0 + rec.rect.x1) / 2, z: (rec.rect.z0 + rec.rect.z1) / 2, width: rec.W, depth: rec.depth, height: rec.H, faces: rec.faces, block: bk.block.key, quarter: "grid", rect: { ...rec.rect }, plot };
      markMist(); // (its lot was misted scenery)
      if (!rec.settled) {
        markChunk(bk.chunk, true);
        rise(rec, 1, () => (rec.settled = true));
      } else markChunk(bk.chunk, now);
      publishPlan();
      return rec;
    },
    /** take a folder's building down: it sinks; its block's ground goes with its last building */
    remove(path, { animate = true } = {}) {
      const rec = byPath.get(path);
      if (!rec) return false;
      byPath.delete(path);
      taken.delete(rec.plot);
      nextPlot = Math.min(nextPlot, rec.plot);
      out.splice(out.indexOf(rec), 1);
      inOut.delete(rec);
      delete plan.buildings[path];
      const bk = blocks.get(rec.block);
      rec.impQueued = false;
      const gone = () => {
        rec.gone = true;
        dropSkin(rec);
        dropClip(rec);
        group.remove(rec.node);
        disposeTree(rec.node);
        if (bk) {
          bk.members.delete(path);
          markChunk(bk.chunk, !animate);
          if (!bk.members.size) {
            blocks.delete(rec.block);
            bk.chunk?.blocks.delete(bk);
            net.removeBlock(rec.block);
            markStreets(!animate);
            markMist(!animate);
          }
        }
        freeIdxOf(rec);
        markMist(!animate); // (its lot becomes misted scenery)
      };
      if (animate) rise(rec, -1, gone);
      else gone();
      publishPlan();
      return true;
    },
    /** the blocks with buildings in them: [{ key, rect, members: [paths] }] */
    blocksInUse() {
      return [...blocks.values()].map((b) => ({ key: b.block.key, rect: { ...b.block.rect }, members: [...b.members.keys()] }));
    },
    /** a building's rooms changed (a rule filed or dropped): it grows or settles a storey in place */
    setRooms(path, { rules = 0, files = null } = {}) {
      const rec = byPath.get(path);
      if (!rec) return null;
      rec.ruleCount = rules;
      const f = Array.isArray(files) ? { ...rec.folder, files, fileCount: files.length } : rec.folder;
      const fc = Number.isFinite(+f.fileCount) ? +f.fileCount : (f.files ?? []).length;
      const rooms = roomsOf({ rules, files: fc });
      if (rooms === rec.rooms) return rec;
      const before = rec.H;
      const next = api.place({ ...f, notes: rec.notes }, rec.plot, { animate: false, now: true });
      // the new storey grows out of the old roof
      if (next && next.H > before) rise(next, 1, null, next.H - before);
      return next;
    },
    /** the rest of the city in mist again (after city.js changes which Blender buildings are unused) */
    mist() {
      markMist(true);
    },
    /** settle everything now (tests, screenshots): animations, chunks, streets; `paint` the far fronts too */
    flush({ paint = false } = {}) {
      for (const a of animations.splice(0)) while (!a()) {}
      while (jobs.length) jobs.shift()();
      if (paint) while (impQueue.length) {
        const rec = impQueue.shift();
        if (!rec.gone && rec.idx != null && rec.impQueued) paintImp(rec);
      }
      for (const ch of chunks.values()) {
        if (!ch.texDirty || !ch.group) continue;
        ch.texDirty = false;
        ch.group.userData.map.needsUpdate = true;
        ch.group.userData.mask.needsUpdate = true;
      }
      E.BSTATE.flush();
    },
    /** whether the district is still changing (features/frame-budget.js keeps full rate meanwhile) */
    busy() {
      return animations.length > 0 || jobs.length > 0 || impQueue.length > 0 || fading > 0;
    },
    /** what the view is doing: own paintings, chunks drawn, fronts left to paint, chunk build times */
    stats() {
      return { ...stats, buildings: out.length, blocks: blocks.size, chunks: chunks.size, chunkMs: [...chunks.values()].map((c) => Math.round(c.ms ?? 0)), atlas: [...chunks.values()].map((c) => c.size?.join("x")) };
    },
  };

  // place the folders: their own plots first, then the rest on the free plots in order of weight
  const sorted = [...folders].sort((a, b) => (a.plot ?? 1e9) - (b.plot ?? 1e9) || (b.weight ?? 0) - (a.weight ?? 0) || (b.lines ?? 0) - (a.lines ?? 0) || (a.path < b.path ? -1 : 1));
  for (const f of sorted) if (f.plot > 8) taken.add(f.plot);
  for (const f of sorted) api.place(f, f.plot > 8 ? f.plot : freePlot(), { animate: false });
  const tPlace = performance.now();
  // the chunks by the main street now, the rest a few milliseconds a frame (nearest first)
  jobs.length = 0;
  const order = [...chunks.values()].sort((a, b) => Math.min(...[...a.blocks].map((bk) => bk.block.index)) - Math.min(...[...b.blocks].map((bk) => bk.block.index)));
  for (const ch of order) ch.dirty = true;
  for (const [i, ch] of order.entries()) {
    if (i < 2) rebuildChunk(ch);
    else jobs.push(() => ch.dirty && rebuildChunk(ch));
  }
  const tChunks = performance.now();
  building = false;
  markStreets(true);
  const tStreets = performance.now();
  markMist(true);
  const t1 = performance.now();
  console.info(`[paint] district: ${out.length} folders on ${blocks.size} blocks in ${chunks.size} chunks: ${Math.round(t1 - t0)} ms (place ${Math.round(tPlace - t0)}, near chunks ${Math.round(tChunks - tPlace)}, streets ${Math.round(tStreets - tChunks)}, mist ${Math.round(t1 - tStreets)}; ${Math.round(t0)} → ${Math.round(t1)})`);
  return api;
}

const _black = new THREE.Color(0, 0, 0);
/** drop the CPU copies of attributes nothing reads after upload (raycasts read position, uv, normal, index) */
function dropAfterUpload(geo) {
  for (const k of ["color", "aTile", "aB", "aSlot"]) {
    const a = geo.attributes[k];
    if (a && !a.onUploadSet) {
      a.onUploadSet = true;
      a.onUpload(function () {
        this.array = null;
      });
    }
  }
}
const _fwd = new THREE.Vector3();
/** the mist is the fog's colour, paler and greyer: a haze the buildings sink into */
const HAZE = new THREE.Color("#a99bb4");
