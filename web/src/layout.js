/*
 * Where things stand, pure and deterministic (no three.js): the Blender buildings' footprints, the
 * painted text each facade defaults to, and the plots: a fixed, infinite sequence of lots growing
 * outward from the main street, block by block (CONTRACTS 2e). Everything about a codebase comes from
 * its data (city.json, notes.json); nothing here names one.
 */

/** the Blender buildings' footprints, by slot style, measured from the running scene (city.buildings[k].box) */
export const LIB_BOXES = {
  root: { min: { x: 6.27, z: -30.33 }, max: { x: 27.63, z: -17.86 }, faces: "+z", height: 12.2 },
  core: { min: { x: -62.33, z: -46.33 }, max: { x: -7.6, z: -19.64 }, faces: "+z", height: 17.7 },
  defaults: { min: { x: -2.01, z: -46.33 }, max: { x: 15.03, z: -33.52 }, faces: "+z", height: 14.7 },
  adapters: { min: { x: 26.97, z: -40.33 }, max: { x: 135.63, z: -15.44 }, faces: "+z", height: 16.2 },
  cancel: { min: { x: -130.33, z: -46.33 }, max: { x: -61.67, z: -7.64 }, faces: "+z", height: 15.2 },
  platform: { min: { x: -2.34, z: -199.29 }, max: { x: 17.58, z: -48.63 }, faces: "-x", height: 23.2 },
  helpers: { min: { x: -26.07, z: -198.56 }, max: { x: -9.2, z: -47.9 }, faces: "+x", height: 23.2 },
  env: { min: { x: -25.23, z: -215.79 }, max: { x: 125.43, z: -199.11 }, faces: "+z", height: 23.2 },
};

const FACES = { "+z": 0, "+x": Math.PI / 2, "-z": Math.PI, "-x": -Math.PI / 2 };
const R = (xa, za, xb, zb) => ({ x0: Math.min(xa, xb), x1: Math.max(xa, xb), z0: Math.min(za, zb), z1: Math.max(za, zb) });
const hit = (a, b, gap = 0) => a.x0 < b.x1 + gap && a.x1 > b.x0 - gap && a.z0 < b.z1 + gap && a.z1 > b.z0 - gap;
const boxRect = (b) => R(b.min.x, b.min.z, b.max.x, b.max.z);
const grow = (r, d) => ({ x0: r.x0 - d, x1: r.x1 + d, z0: r.z0 - d, z1: r.z1 + d });

/** Seeded, so the lots are the same on every load. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hashStr = (s) => [...s].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261);

// ───────────── the painted text on each facade: today's strings, the default for notes.json ─────────────
/*
 * Every string painted on a facade comes from the folder's note (notes.json, CONTRACTS 2b):
 *   sign     the name on the building's board (default: the folder path; the gateway: the repo name)
 *   tagline  what it is, under the name and on its main sign (station strip, civic frieze, the closed
 *            shop's board, the lab's fascia, ...)
 *   signs    short secondary signs, per role:
 *              station   its lines: platform signs, departures board, track bays ("http", "xhr", "fetch")
 *              shops     the shop names along the arcade (default: the folder's file names)
 *              closed    words on the shutter cards and flyers (short ones), and the faded advert
 *                        painted on the brick (long ones, 12+ characters: first line, second line)
 *              wings     the two wing names
 *              registry  the notice board's title, the ticket machine's sign
 *              gateway   the plaque on the gate
 *              cafe      the vertical sign
 *              archive   the door plate
 *   role     the painting role (exterior-paint.js STYLE keys)
 * facadeText() gives the analyzer's defaults; a note overrides any field it sets.
 */
/** the Blender buildings, by slot style: the design each is painted as (the environment is fixed) */
export const LIB_ROLES = {
  root: { role: "gateway" }, core: { role: "civic" }, adapters: { role: "station" }, helpers: { role: "shops" },
  defaults: { role: "registry" }, cancel: { role: "closed" }, platform: { role: "wings" }, env: { role: "kiosk" },
};
const ROLE_TAGLINE = {
  gateway: "THE GATEWAY", civic: "CIVIC HALL", station: "STATION", shops: "ARCADE", registry: "REGISTRY OFFICE", closed: "SORRY, WE'RE CLOSED",
  wings: "WINGS", kiosk: "KIOSK", lab: "TEST LAB", clinic: "TEST CLINIC", factory: "SMOKE WORKS", cafe: "NET CAFÉ · OPEN ALL NIGHT", apartment: "HEIGHTS",
  library: "LIBRARY", archive: "ARCHIVE", showroom: "SHOWROOM", toyshop: "TOYS", printshop: "PRINT SHOP",
};
const stem = (name) => String(name).split("/").pop().replace(/\.[a-z0-9]+$/i, "");

/**
 * The analyzer's default text for a facade: { sign, tagline, signs, role }.
 *   path   the folder; role its painting role; o: { slot (a LIB_ROLES key, for the Blender buildings), repo, files }
 */
export function facadeText(path, role, { slot = null, repo = "repo", files = [] } = {}) {
  const base = String(path ?? "").split("/").pop().toUpperCase();
  let tagline = slot ? `${base} ${ROLE_TAGLINE[role] ?? ""}`.trim() : ROLE_TAGLINE[role] ?? base;
  let sign = path;
  if (role === "gateway" && slot) {
    sign = repo;
    tagline = `${path}/  ·  THE GATEWAY`;
  }
  const top = files.slice(0, 3).map(([n]) => stem(n));
  const signs = {
    station: top.length ? top : ["north", "south", "east"],
    shops: files.map(([n]) => stem(n)),
    closed: ["CLOSED", "CANCELLED", "SORRY", "VOID", `${base} & CO.`, "NO REFUNDS  ·  NO RETURNS"],
    wings: [`${base} EAST`, `${base} WEST`],
    registry: ["FORMS", "TAKE A NUMBER"],
    gateway: [repo],
    cafe: ["OPEN"],
    archive: [`{ ${base} }`],
  }[role] ?? [];
  return { sign, tagline, signs, role };
}

// ───────────── plots: where the n-th mapped folder stands (CONTRACTS 2e) ─────────────
/*
 * A fixed, infinite, deterministic sequence of plots growing outward from the main street, block by
 * block. It depends only on the fixed environment (the Blender buildings), never on what is mapped.
 *   plots 1-8   the hand-modelled Blender buildings ("building 1" … "building 8")
 *   plots 9-12  the gate lots either side of the plaza's mouth (GATES), front-left then front-right
 *   plots 13+   lots in a grid of blocks either side of the main street: a block is BW × BD, the
 *               streets between blocks ST wide; blocks are taken ring by ring outward, nearest the
 *               main street first; a block has a front row of lots facing +z (toward the plaza and
 *               the camera) and a back row facing -z, each split into 2-4 lots.
 */
export const GRID = { BW: 52, BD: 46, ST: 11, x0: 26, xW: -34, z1: -51, lotGap: 3 };
const PX = GRID.BW + GRID.ST, PZ = GRID.BD + GRID.ST;
/** the main street's centre line (the axis the city grows from) */
const SPINE = { x: -5.8, z0: -199, z1: -46 };
/** where no block may stand: the Blender buildings and the street and plaza the cameras look along */
const KEEP_OUT = [
  ...Object.values(LIB_BOXES).map((b) => grow(boxRect(b), 4)),
  { x0: -64, x1: 64, z0: -48, z1: 400 }, // the plaza, the street in front of the lib, the cameras' axis
  { x0: -9, x1: 64, z0: 6, z1: 64 }, // the Blender plaza's paving
];

/** a block of the grid: column i (>= 0 east of the main street, < 0 west), row j (>= 0 behind the lib) */
export function blockRect(i, j) {
  const x0 = i >= 0 ? GRID.x0 + i * PX : GRID.xW - GRID.BW + (i + 1) * PX;
  const z1 = GRID.z1 - j * PZ;
  return { x0, x1: x0 + GRID.BW, z0: z1 - GRID.BD, z1 };
}
/** whether a block may stand at rect r (clear of the Blender buildings and the cameras' street) */
export const validBlock = (r) => !KEEP_OUT.some((k) => hit(r, k));
const spineDist = (r) => {
  const cx = (r.x0 + r.x1) / 2, cz = (r.z0 + r.z1) / 2;
  const dz = cz > SPINE.z1 ? cz - SPINE.z1 : cz < SPINE.z0 ? SPINE.z0 - cz : 0;
  return Math.hypot(cx - SPINE.x, dz);
};

const blockSeq = [];
let ring = -1;
/** the k-th block (0-based) in the sequence: { key, i, j, rect, index, ring } */
export function blockAt(k) {
  while (blockSeq.length <= k && ring < 400) {
    ring++;
    // ring r: the cells whose Chebyshev distance from the two middle blocks of the spine is r
    const cells = [];
    for (let i = -ring - 1; i <= ring; i++) {
      for (let j = 1 - ring; j <= 1 + ring; j++) {
        const di = i >= 0 ? i : -i - 1;
        if (Math.max(di, Math.abs(j - 1)) !== ring) continue;
        const rect = blockRect(i, j);
        if (validBlock(rect)) cells.push({ i, j, rect, d: spineDist(rect) });
      }
    }
    cells.sort((a, b) => a.d - b.d || a.j - b.j || a.i - b.i);
    for (const c of cells) blockSeq.push({ key: `${c.i},${c.j}`, i: c.i, j: c.j, rect: c.rect, index: blockSeq.length, ring });
  }
  return blockSeq[k];
}

/** a block's lots: its front row (facing +z), then its back row (facing -z), nearest the spine first */
export function blockLots(block) {
  const r = block.rect;
  if (block.gate) {
    // a gate: two lots along the plaza's side, facing into it, low (the opening shots look over them)
    const h = (r.z1 - r.z0) / 2;
    return [0, 1].map((k) => ({ rect: { x0: r.x0, x1: r.x1, z0: r.z0 + k * h, z1: r.z0 + (k + 1) * h }, faces: block.faces, width: h, depth: r.x1 - r.x0, index: k, maxFloors: 4 }));
  }
  const rnd = rng(hashStr(`lots:${block.key}`));
  const splits = [[26, 26], [17, 18, 17], [13, 13, 13, 13], [20, 32], [32, 20], [24, 14, 14]];
  const east = (r.x0 + r.x1) / 2 > SPINE.x;
  const lots = [];
  for (const faces of ["+z", "-z"]) {
    const widths = splits[Math.floor(rnd() * splits.length)];
    let x = east ? r.x0 : r.x1;
    for (const w of widths) {
      const x0 = east ? x : x - w, x1 = east ? x + w : x;
      x = east ? x1 : x0;
      const z0 = faces === "+z" ? r.z1 - GRID.BD / 2 : r.z0, z1 = faces === "+z" ? r.z1 : r.z0 + GRID.BD / 2;
      lots.push({ rect: { x0, x1, z0, z1 }, faces, width: w, depth: GRID.BD / 2 });
    }
  }
  return lots.map((l, i) => ({ ...l, index: i }));
}

/*
 * The plaza's mouth (the old opening composition): plots 9-12 stand either side of it, in the
 * foreground of the opening and Story shots, front-left first, then front-right; only then does the
 * sequence go out into the grid. Their own blocks: no new streets (the plaza and the Blender paving
 * are their streets), no street furniture.
 */
export const GATES = [
  { key: "gate:w", i: -100, j: -100, index: -2, ring: -1, gate: true, bare: true, faces: "+x", rect: { x0: -46, x1: -22, z0: 20, z1: 54 } },
  { key: "gate:e", i: -99, j: -100, index: -1, ring: -1, gate: true, bare: true, faces: "-x", rect: { x0: 32, x1: 56, z0: 14, z1: 52 } },
];
const lotCache = [];
/**
 * Where plot n stands. n <= 8: { n, hero: "building n" }. Otherwise { n, block, lot: { rect, faces,
 * width, depth, index }, x, z, faces, yaw }: lot.rect is the whole lot; the building stands in it,
 * fronting its street (faces).
 */
const plotCache = new Map();
export function plotPosition(n) {
  n = Math.max(1, Math.floor(n));
  if (n <= 8) return { n, hero: `building ${n}` };
  const hit = plotCache.get(n);
  if (hit) return hit;
  const p = plotAt(n);
  if (p.lot) plotCache.set(n, p);
  return p;
}
const gateLots = new Map();
function plotAt(n) {
  let k = n - 9;
  for (const block of GATES) {
    const lots = gateLots.get(block.key) ?? gateLots.set(block.key, blockLots(block)).get(block.key);
    if (k < lots.length) {
      const lot = lots[k];
      return { n, block, lot, x: (lot.rect.x0 + lot.rect.x1) / 2, z: (lot.rect.z0 + lot.rect.z1) / 2, faces: lot.faces, yaw: FACES[lot.faces] };
    }
    k -= lots.length;
  }
  for (let b = 0; ; b++) {
    const block = blockAt(b);
    if (!block) return { n };
    const lots = (lotCache[b] ??= blockLots(block));
    if (k < lots.length) {
      const lot = lots[k];
      const x = (lot.rect.x0 + lot.rect.x1) / 2, z = (lot.rect.z0 + lot.rect.z1) / 2;
      return { n, block, lot, x, z, faces: lot.faces, yaw: FACES[lot.faces] };
    }
    k -= lots.length;
  }
}

/**
 * The streets round a block: [{ key, rect, axis, name }]. Streets between neighbouring blocks share a
 * key; each runs through the crossings at its ends.
 */
export function blockStreets(block) {
  if (block.gate) return [];
  const r = block.rect, S = GRID.ST;
  const k = (v) => Math.round(v * 10) / 10;
  return [
    { key: `h:${k(r.z1)}:${block.i}`, rect: { x0: r.x0 - S, x1: r.x1 + S, z0: r.z1, z1: r.z1 + S }, axis: "x", name: `street ${block.key} north` },
    { key: `h:${k(r.z0 - S)}:${block.i}`, rect: { x0: r.x0 - S, x1: r.x1 + S, z0: r.z0 - S, z1: r.z0 }, axis: "x", name: `street ${block.key} south` },
    { key: `v:${k(r.x0 - S)}:${block.j}`, rect: { x0: r.x0 - S, x1: r.x0, z0: r.z0 - S, z1: r.z1 + S }, axis: "z", name: `street ${block.key} west` },
    { key: `v:${k(r.x1)}:${block.j}`, rect: { x0: r.x1, x1: r.x1 + S, z0: r.z0 - S, z1: r.z1 + S }, axis: "z", name: `street ${block.key} east` },
  ];
}

/**
 * How tall a generated building is (CONTRACTS 2f): one lobby, a room per rule, a workroom per 8
 * files; its bays from its width (2-6); as many floors as its rooms need.
 */
export function roomsOf({ rules = 0, files = 0 } = {}) {
  return 1 + Math.max(0, rules | 0) + workrooms(files);
}

/**
 * Workrooms for a folder's files: one per 8 files up to 64, then growing with the log of the rest, so a
 * folded folder of thousands of files is a landmark tower, not a 2 km needle (n8n's nodes: 7,992 files →
 * 50 workrooms, about 18 floors on its plot, where one per 8 gave 999 rooms and 1,905 m).
 */
export function workrooms(files = 0) {
  const n = Math.max(0, files | 0);
  if (n <= 64) return Math.max(1, Math.ceil(n / 8));
  return 8 + Math.ceil(6 * Math.log2(n / 64));
}
export function floorsFor(rooms, bays) {
  return 1 + Math.ceil(Math.max(0, rooms - 1) / Math.max(1, bays));
}

/**
 * The rest of the city (CONTRACTS 2g): grid blocks around the ones in use, so the city reads whole to
 * the horizon. Every valid block within `rings` of a used one (and of the main street, so a small
 * repo still stands in a town), that is not itself used. [{ key, i, j, rect }], nearest first.
 */
export function fillerBlocks(used, { rings = 3, minI = -5, maxI = 4, minJ = 0, maxJ = 5 } = {}) {
  const taken = new Set(used.map((b) => `${b.i},${b.j}`));
  let i0 = minI, i1 = maxI, j0 = minJ, j1 = maxJ;
  for (const b of used) {
    i0 = Math.min(i0, b.i - rings);
    i1 = Math.max(i1, b.i + rings);
    j0 = Math.min(j0, b.j - rings);
    j1 = Math.max(j1, b.j + rings);
  }
  const out = [];
  for (let i = i0; i <= i1; i++) {
    for (let j = Math.max(-2, j0); j <= j1; j++) {
      const key = `${i},${j}`;
      if (taken.has(key)) continue;
      const rect = blockRect(i, j);
      if (!validBlock(rect)) continue;
      out.push({ key, i, j, rect, d: spineDist(rect) });
    }
  }
  return out.sort((a, b) => a.d - b.d);
}
