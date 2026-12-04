import * as THREE from "three";
import { mergeGeometries, mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { ramp, INK } from "./materials.js";
import { cableInto } from "./links.js";
import * as E from "./exterior-paint.js";

/*
 * The street network round the district's blocks, matching the Blender main street: asphalt with its
 * lane paint and crosswalks, raised pavements in the Blender paving pattern with their curbs, the
 * lots inside the blocks, utility poles with sagging wires, and the street furniture: manholes,
 * vending machines, bins, bikes, cones and the odd pumpkin. Street lamps belong to streetlife.js.
 *
 * It grows block by block: addBlock() when a block's first building is placed, removeBlock() when
 * its last goes. A street is drawn while either block beside it is in use.
 *
 * Draws, whatever the number of blocks: the ground (pavements, curbs, lots, asphalt and paint in one
 * mesh), and one instanced mesh (plus its ink) per kind of street furniture; the wires, a mesh per
 * WIRE_CELL metres, two thin strands a span, drawn only within WIRE_FAR of the camera (the street it is on).
 *
 * `segments` is the network for others (CONTRACTS 2e, city.streets): [{ a: [x, z], b: [x, z], width,
 * sidewalk }], one per street in use, centre line a → b.
 */

export const PAVE_Y = 0.4; // the Blender pavements' top
const ROAD_Y = 0.035;
const PAINT_Y = 0.055;

const col = (hex) => new THREE.Color(hex);
const K = {
  curb: col("#6f6b7b"), curbTop: col("#8d899a"), ink: INK.clone(), lot: col("#3b3340"), lotEdge: col("#4a4250"),
  asphalt: col("#3e3a48"), paint: col("#e8e5ec"), paintWarm: col("#f0c060"), grate: col("#2a2230"),
};

/** The Blender paving's colours, read back from its material (materials.js toon brick). */
function pavingColours(root) {
  let m = null;
  root.traverse((o) => {
    if (!m && o.isMesh && o.material?.name === "PavingTile") m = o.material;
  });
  const fallback = { c1: col("#858192"), c2: col("#7a7688"), mortar: col("#4b4656") };
  if (!m?.onBeforeCompile) return fallback;
  const sh = { uniforms: {}, vertexShader: "#include <common>\n#include <begin_vertex>", fragmentShader: "#include <common>\n#include <color_fragment>" };
  try {
    m.onBeforeCompile(sh);
  } catch {
    return fallback;
  }
  const u = sh.uniforms;
  return u.uC1 ? { c1: u.uC1.value.clone(), c2: u.uC2.value.clone(), mortar: u.uMortar.value.clone() } : fallback;
}

/** vertex colours, and where `aPave` is 1 the paving pattern in world space (as the Blender street) */
function groundMaterial(pave) {
  const m = new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: ramp, vertexColors: true });
  m.name = "StreetGround";
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uC1: { value: pave.c1 }, uC2: { value: pave.c2 }, uMortar: { value: pave.mortar } });
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float aPave;\nvarying float vPave;\nvarying vec3 vWorldPos;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvPave = aPave;\nvWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vPave;\nvarying vec3 vWorldPos;\nuniform vec3 uC1; uniform vec3 uC2; uniform vec3 uMortar;")
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        if (vPave > 0.5) {
          vec2 cell = vWorldPos.xz / 1.6; vec2 id = floor(cell); vec2 f = abs(fract(cell) - 0.5);
          float pick = fract(sin(dot(id, vec2(12.9898, 78.233))) * 43758.5453);
          diffuseColor.rgb = mix(mix(uC1, uC2, step(0.5, pick)), uMortar, step(0.455, max(f.x, f.y)));
        }`
      );
  };
  m.customProgramCacheKey = () => "street-ground";
  return m;
}

/** Flat-shaded geometry with colours: quads and boxes, and whether each vertex is paving. */
class Ground {
  constructor() {
    this.slabs = []; // [x0, z0, x1, z1, top] of every slab: where the pavement is, and how high
    this.P = [];
    this.N = [];
    this.C = [];
    this.V = [];
    this.I = [];
  }
  quad(a, b, c, d, n, color, pave = 0) {
    const base = this.P.length / 3;
    for (const p of [a, b, c, d]) {
      this.P.push(p[0], p[1], p[2]);
      this.N.push(n[0], n[1], n[2]);
      this.C.push(color.r, color.g, color.b);
      this.V.push(pave);
    }
    this.I.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  /** a level rect at height y, facing up */
  top(x0, z0, x1, z1, y, color, pave = 0) {
    this.quad([x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], [0, 1, 0], color, pave);
  }
  /** a slab x0..x1 × z0..z1 from y0 to y1: its top, and the sides listed in `sides` ("+x" …) */
  slab(x0, z0, x1, z1, y0, y1, topColor, sideColor, pave, sides = ["+x", "-x", "+z", "-z"]) {
    this.slabs.push([Math.min(x0, x1), Math.min(z0, z1), Math.max(x0, x1), Math.max(z0, z1), y1]);
    this.top(x0, z0, x1, z1, y1, topColor, pave);
    for (const s of sides) {
      if (s === "+z") this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], sideColor);
      if (s === "-z") this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], sideColor);
      if (s === "+x") this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], sideColor);
      if (s === "-x") this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], sideColor);
    }
  }
  append(o) {
    for (const r of o.slabs) this.slabs.push(r);
    const base = this.P.length / 3;
    this.P.push(...o.P);
    this.N.push(...o.N);
    this.C.push(...o.C);
    this.V.push(...o.V);
    for (const i of o.I) this.I.push(i + base);
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.P, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.N, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.C, 3));
    g.setAttribute("aPave", new THREE.Float32BufferAttribute(this.V, 1));
    g.setIndex(this.P.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(this.I, 1) : new THREE.Uint16BufferAttribute(this.I, 1));
    g.computeBoundingSphere();
    return g;
  }
}

// ───────────── street furniture: small merged models with vertex colours, instanced ─────────────
function colored(g, color) {
  const n = g.attributes.position.count;
  const c = new Float32Array(n * 3);
  const cc = col(color);
  for (let i = 0; i < n; i++) cc.toArray(c, i * 3);
  g.setAttribute("color", new THREE.BufferAttribute(c, 3));
  g.deleteAttribute("uv");
  return g.index ? g.toNonIndexed() : g;
}
const box = (w, h, d, x, y, z, c) => colored(new THREE.BoxGeometry(w, h, d).translate(x, y, z), c);
const cyl = (r0, r1, h, x, y, z, c, seg = 8) => colored(new THREE.CylinderGeometry(r0, r1, h, seg).translate(x, y, z), c);
const merge = (parts) => mergeGeometries(parts);

/** an inverted hull: the model pushed out along its smoothed normals */
function hullOf(g, w) {
  const p = g.clone();
  p.deleteAttribute("color");
  p.deleteAttribute("normal");
  const m = mergeVertices(p, 1e-3);
  m.computeVertexNormals();
  const pos = m.attributes.position, nrm = m.attributes.normal;
  for (let i = 0; i < pos.count; i++) pos.setXYZ(i, pos.getX(i) + nrm.getX(i) * w, pos.getY(i) + nrm.getY(i) * w, pos.getZ(i) + nrm.getZ(i) * w);
  return m;
}

const P_ = E.PUMPKIN, MET = "#3a3644", DARK = "#27242e", CONC = "#7a7487";
const MODELS = {
  // a concrete utility pole: crossarms, insulators, a transformer now and then (the arm runs along x)
  pole: () => merge([
    cyl(0.16, 0.22, 9.6, 0, 4.8, 0, CONC, 8),
    box(2.6, 0.16, 0.16, 0, 8.7, 0, DARK), box(1.9, 0.14, 0.14, 0, 7.9, 0, DARK),
    ...[-1.1, -0.45, 0.45, 1.1].map((x) => cyl(0.06, 0.07, 0.22, x, 8.89, 0, "#a7c4c4", 6)),
    box(0.5, 0.18, 0.5, 0, 0.09, 0, DARK), box(0.34, 0.5, 0.06, 0, 2.6, 0.2, "#5a2d7c"),
    box(0.8, 0.14, 0.12, 0, 6.6, 0, "#8b5a3a"),
  ]),
  transformer: () => merge([cyl(0.36, 0.36, 1.1, 0, 0, 0, "#5b6170", 10), cyl(0.38, 0.38, 0.1, 0, 0.58, 0, DARK, 10)]),
  vending: () => merge([
    box(1.05, 1.85, 0.75, 0, 0.925, 0, E.BLOOD), box(1.1, 0.12, 0.8, 0, 1.9, 0, DARK),
    box(0.3, 0.42, 0.05, 0.32, 0.8, 0.39, DARK), box(0.8, 0.16, 0.05, -0.05, 0.25, 0.39, DARK),
  ]),
  vendingGlow: () => merge([box(0.62, 0.78, 0.04, -0.15, 1.35, 0.4, "#ffffff")]),
  bin: () => merge([cyl(0.28, 0.24, 0.8, 0, 0.4, 0, "#3f8f8f", 10), cyl(0.31, 0.31, 0.08, 0, 0.82, 0, DARK, 10)]),
  bike: () => {
    const wheel = (x) => colored(new THREE.TorusGeometry(0.33, 0.035, 5, 14).translate(x, 0.34, 0), DARK);
    const bar = (x0, y0, x1, y1, c = E.TEAL) => {
      const len = Math.hypot(x1 - x0, y1 - y0);
      const g = new THREE.CylinderGeometry(0.025, 0.025, len, 5);
      g.rotateZ(-Math.atan2(x1 - x0, y1 - y0));
      g.translate((x0 + x1) / 2, (y0 + y1) / 2, 0);
      return colored(g, c);
    };
    return merge([wheel(-0.52), wheel(0.52), bar(-0.52, 0.34, -0.05, 0.36), bar(-0.05, 0.36, 0.42, 0.78), bar(-0.52, 0.34, -0.12, 0.78), bar(-0.12, 0.78, 0.42, 0.78), bar(0.52, 0.34, 0.42, 0.95, DARK), bar(-0.05, 0.36, -0.15, 0.88), box(0.24, 0.05, 0.1, -0.15, 0.9, 0, DARK), box(0.06, 0.04, 0.46, 0.42, 0.96, 0, DARK)]);
  },
  cone: () => merge([box(0.46, 0.05, 0.46, 0, 0.025, 0, P_), cyl(0.03, 0.17, 0.62, 0, 0.36, 0, P_, 10), cyl(0.095, 0.125, 0.12, 0, 0.37, 0, "#f3e7d3", 10)]),
  pumpkin: () => {
    const g = new THREE.SphereGeometry(0.42, 12, 8);
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const a = Math.atan2(z, x);
      const k = 1 + 0.07 * Math.cos(a * 6);
      pos.setXYZ(i, x * k * 1.15, y * 0.78 + 0.33, z * k * 1.15);
    }
    g.computeVertexNormals();
    return merge([colored(g, P_), cyl(0.035, 0.05, 0.18, 0, 0.7, 0, "#4a6b3a", 6)]);
  },
  pumpkinFace: () => {
    // two triangle eyes and a jagged grin, on the pumpkin's face (+z)
    const s = new THREE.Shape();
    const tri = (x, y, w, h) => {
      const t = new THREE.Shape();
      t.moveTo(x - w / 2, y);
      t.lineTo(x + w / 2, y);
      t.lineTo(x, y + h);
      t.closePath();
      return t;
    };
    const grin = new THREE.Shape();
    grin.moveTo(-0.2, 0.22);
    [[-0.12, 0.18], [-0.08, 0.24], [-0.02, 0.17], [0.04, 0.24], [0.1, 0.17], [0.2, 0.22], [0.12, 0.12], [-0.12, 0.12]].forEach(([x, y]) => grin.lineTo(x, y));
    grin.closePath();
    const g = new THREE.ShapeGeometry([tri(-0.13, 0.36, 0.12, 0.1), tri(0.13, 0.36, 0.12, 0.1), grin, s].filter((x) => x.curves.length));
    g.translate(0, 0, 0.49);
    return colored(g, "#ffb347");
  },
  manhole: () => merge([cyl(0.62, 0.62, 0.03, 0, 0.015, 0, DARK, 16), cyl(0.5, 0.5, 0.035, 0, 0.02, 0, "#4b4656", 16)]),
};

/**
 * Street furniture, instanced: one InstancedMesh per kind (and its ink) per FURN_CELL metres of the
 * city, each drawn only while the camera is within its kind's reach (a bike is not worth a pixel a
 * few blocks off; a pole stands out much farther). Thousands of blocks stay a handful of draws.
 */
const FURN_CELL = 420;
// metres from its cell a kind is still worth drawing: about six pixels across at the city's usual lens
const REACH = { pole: 380, transformer: 200, vending: 170, vendingGlow: 170, pumpkin: 150, pumpkinFace: 150, bin: 120, bike: 130, cone: 95, manhole: 90 };
class Furniture {
  constructor(group, mats) {
    Object.assign(this, { group, mats, kinds: new Map(), meshes: [] });
  }
  kind(name) {
    let k = this.kinds.get(name);
    if (!k) {
      const geo = MODELS[name]();
      const glow = name === "vendingGlow" || name === "pumpkinFace";
      k = { name, geo, hull: glow || name === "manhole" ? null : hullOf(geo, name === "pole" ? 0.05 : 0.035), glow };
      this.kinds.set(name, k);
    }
    return k;
  }
  /** set every kind's instances from the blocks' lists */
  rebuild(lists) {
    for (const m of this.meshes) {
      this.group.remove(m);
      m.dispose();
    }
    this.meshes.length = 0;
    const _v = new THREE.Vector3();
    for (const [name, mats] of Object.entries(lists)) {
      if (!mats.length) continue;
      const k = this.kind(name);
      const cells = new Map();
      for (const m of mats) {
        _v.setFromMatrixPosition(m);
        const key = `${Math.floor(_v.x / FURN_CELL)},${Math.floor(_v.z / FURN_CELL)}`;
        let c = cells.get(key);
        if (!c) cells.set(key, (c = { list: [], box: new THREE.Box3() }));
        c.list.push(m);
        c.box.expandByPoint(_v);
      }
      const reach = REACH[name] ?? 300;
      for (const [key, c] of cells) {
        const n = c.list.length;
        const made = [];
        const body = new THREE.InstancedMesh(k.geo, k.glow ? this.mats.glow(name) : this.mats.body, n);
        body.name = `street:${name}:${key}`;
        body.castShadow = !k.glow && name !== "manhole";
        body.receiveShadow = !k.glow;
        made.push(body);
        if (k.hull) {
          const ink = new THREE.InstancedMesh(k.hull, this.mats.ink, n);
          ink.name = `street:${name}:ink:${key}`;
          made.push(ink);
        }
        for (const m of made) {
          // an ink hull is worth drawing only half as far as its body
          const far = m === made[1] ? reach * 0.5 : reach;
          for (let i = 0; i < n; i++) m.setMatrixAt(i, c.list[i]);
          m.instanceMatrix.needsUpdate = true;
          m.computeBoundingSphere();
          // out of reach: no instances drawn (and no draw call)
          m.onBeforeRender = (renderer, scene, camera) => (m.count = c.box.distanceToPoint(camera.position) < far ? n : 0);
          this.group.add(m);
          this.meshes.push(m);
        }
      }
    }
  }
}

const SIDEWALK = 2.2; // a block's pavement ring: the 1 m verge plus 1.2 m into the street
const WIRE_CELL = 120; // metres of street a wire mesh covers, each way
const WIRE_FAR = 70; // metres past which a cell's wires are not drawn: only the street the camera is on
const CURB = 0.18;

/** Where two axis-aligned rects overlap, or null. */
const overlap = (a, b) => {
  const r = { x0: Math.max(a.x0, b.x0), x1: Math.min(a.x1, b.x1), z0: Math.max(a.z0, b.z0), z1: Math.min(a.z1, b.z1) };
  return r.x0 < r.x1 && r.z0 < r.z1 ? r : null;
};
const grow = (r, d) => ({ x0: r.x0 - d, x1: r.x1 + d, z0: r.z0 - d, z1: r.z1 + d });

/**
 * @param root     the city root (to read the Blender paving)
 * @param keepOut  rects already paved by the Blender street (no pavement, paint or furniture there)
 */
export function createStreets({ root, keepOut = [], sidewalk = SIDEWALK } = {}) {
  const group = new THREE.Group();
  group.name = "streets";
  const pave = pavingColours(root);
  const groundMat = groundMaterial(pave);
  const paintMat = new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: ramp, vertexColors: true });
  paintMat.name = "StreetPaint";
  const wireMat = new THREE.MeshBasicMaterial({ color: col("#25222b") });
  wireMat.name = "StreetWire";
  const body = new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: ramp, vertexColors: true });
  body.name = "StreetFurniture";
  const ink = new THREE.MeshBasicMaterial({ color: INK, side: THREE.BackSide });
  ink.name = "StreetInk";
  const glows = {};
  const glow = (name) => {
    if (glows[name]) return glows[name];
    // vending machines go out with the power; the pumpkins' candles burn on
    const m = new THREE.MeshBasicMaterial({ vertexColors: true, color: name === "pumpkinFace" ? col("#ff8a2a") : col("#fff0c8") });
    m.name = `StreetGlow:${name}`;
    if (name === "vendingGlow") m.onBeforeRender = () => m.color.setScalar(0.25 + 0.75 * E.LIGHTS.power);
    return (glows[name] = m);
  };
  const furniture = new Furniture(group, { body, ink, glow });
  let groundMesh = null, paintMesh = null, wireMeshes_ = [];
  let slabGrid = new Map();
  const SLAB_CELL = 16;

  const blocks = new Map(); // key → { rect, streets: [street keys], ground, paint, wires, items }
  const streets = new Map(); // key → { rect, axis, width, users: Set(block keys) }
  const blocked = (r) => keepOut.some((k) => overlap(r, k));
  const segments = [];

  /** the street rects in use, as centre lines */
  function publish() {
    segments.length = 0;
    for (const s of streets.values()) {
      if (!s.users.size) continue;
      const r = s.rect;
      const along = s.axis === "x";
      const a = along ? [r.x0, (r.z0 + r.z1) / 2] : [(r.x0 + r.x1) / 2, r.z1];
      const b = along ? [r.x1, (r.z0 + r.z1) / 2] : [(r.x0 + r.x1) / 2, r.z0];
      segments.push({ a, b, width: along ? r.z1 - r.z0 : r.x1 - r.x0, sidewalk, name: s.name ?? s.key });
    }
  }

  /** a street's asphalt, centre dashes and crosswalks, with the streets that cross it in use */
  function streetPieces(s) {
    const g = new Ground(), paint = new Ground();
    const r = s.rect;
    g.top(r.x0, r.z0, r.x1, r.z1, ROAD_Y, K.asphalt);
    const along = s.axis === "x";
    const lo = along ? r.x0 : r.z0, hi = along ? r.x1 : r.z1;
    const mid = along ? (r.z0 + r.z1) / 2 : (r.x0 + r.x1) / 2;
    const width = along ? r.z1 - r.z0 : r.x1 - r.x0;
    const road = width - 2 * (sidewalk - 1); // between the curbs
    // where other streets in use cross it: no dashes there, a crosswalk either side
    const cross = [];
    for (const t of streets.values()) {
      if (t === s || !t.users.size || t.axis === s.axis) continue;
      const o = overlap(r, t.rect);
      if (o) cross.push(along ? [o.x0, o.x1] : [o.z0, o.z1]);
    }
    cross.sort((a, b) => a[0] - b[0]);
    const clear = (t) => !cross.some(([a, b]) => t > a - 1.2 && t < b + 1.2);
    const at = (t, w, y = PAINT_Y) => (along ? [t, y, mid + w] : [mid + w, y, t]);
    const dash = (t0, t1, w0, w1, c) => {
      const [a, b, cc, d] = [at(t0, w0), at(t1, w0), at(t1, w1), at(t0, w1)];
      if (along) paint.quad(a, d, cc, b, [0, 1, 0], c);
      else paint.quad(a, b, cc, d, [0, 1, 0], c);
    };
    for (let t = lo + 1.5; t + 2.2 < hi - 1; t += 5) if (clear(t) && clear(t + 2.2) && !blocked(along ? { x0: t, x1: t + 2.2, z0: mid - 0.2, z1: mid + 0.2 } : { x0: mid - 0.2, x1: mid + 0.2, z0: t, z1: t + 2.2 })) dash(t, t + 2.2, -0.08, 0.08, K.paint);
    for (const [a, b] of cross) {
      for (const [t0, dir] of [[a - 1.1, -1], [b + 1.1, 1]]) {
        if (t0 < lo || t0 > hi) continue;
        const zr = along ? { x0: Math.min(t0, t0 + dir * 3), x1: Math.max(t0, t0 + dir * 3), z0: mid - road / 2, z1: mid + road / 2 } : { x0: mid - road / 2, x1: mid + road / 2, z0: Math.min(t0, t0 + dir * 3), z1: Math.max(t0, t0 + dir * 3) };
        if (blocked(zr)) continue;
        // zebra stripes across the road, a stop line behind them
        for (let w = -road / 2 + 0.35; w < road / 2 - 0.3; w += 0.9) dash(Math.min(t0, t0 + dir * 2.6), Math.max(t0, t0 + dir * 2.6), w, w + 0.5, K.paint);
        const sl = t0 + dir * 3.1;
        dash(Math.min(sl, sl + dir * 0.3), Math.max(sl, sl + dir * 0.3), 0, dir > 0 ? road / 2 - 0.2 : -(road / 2 - 0.2), K.paint);
      }
    }
    return { g, paint };
  }

  /** a block's pavement ring, curbs and lot; its furniture, poles and wires */
  function blockPieces(bk) {
    const g = new Ground();
    const r = bk.rect, o = grow(r, sidewalk);
    const rr = E.rng(E.hashStr(bk.key));
    // the lot inside (where no Blender pavement already is), then the four pavement strips
    if (!blocked(r)) g.slab(r.x0, r.z0, r.x1, r.z1, 0, PAVE_Y, K.lot, K.curb, 0, []);
    const strips = [
      [o.x0, o.z0, o.x1, r.z0, "-z"], [o.x0, r.z1, o.x1, o.z1, "+z"],
      [o.x0, r.z0, r.x0, r.z1, "-x"], [r.x1, r.z0, o.x1, r.z1, "+x"],
    ];
    for (const [x0, z0, x1, z1, side] of strips) {
      const sr = { x0, z0, x1, z1 };
      if (blocked(sr)) continue;
      g.slab(x0, z0, x1, z1, 0, PAVE_Y, K.curb, K.curb, 1, [side]);
      // the curb's lighter top and its ink, along the road edge
      const e = side === "-z" ? [x0, z0, x1, z0 + CURB] : side === "+z" ? [x0, z1 - CURB, x1, z1] : side === "-x" ? [x0, z0, x0 + CURB, z1] : [x1 - CURB, z0, x1, z1];
      g.top(e[0], e[1], e[2], e[3], PAVE_Y + 0.004, K.curbTop);
      const k = side === "-z" ? [x0, z0 - 0.02, x1, z0 + 0.05] : side === "+z" ? [x0, z1 - 0.05, x1, z1 + 0.02] : side === "-x" ? [x0 - 0.02, z0, x0 + 0.05, z1] : [x1 - 0.05, z0, x1 + 0.02, z1];
      g.top(k[0], k[1], k[2], k[3], PAVE_Y + 0.008, K.ink);
    }
    // furniture along the strips, and poles at the curb with wires between them
    const items = {};
    const put = (name, x, y, z, ry = 0, s = 1) => (items[name] ??= []).push(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ry), new THREE.Vector3(s, s, s)));
    const wires = [];
    const occupied = (x, z) => (bk.avoid ?? []).some((a) => x > a.x0 - 0.4 && x < a.x1 + 0.4 && z > a.z0 - 0.4 && z < a.z1 + 0.4);
    for (const [x0, z0, x1, z1, side] of strips) {
      if (bk.bare || blocked({ x0, z0, x1, z1 })) continue;
      const along = side.endsWith("z");
      const len = along ? x1 - x0 : z1 - z0;
      const curbW = side === "-z" ? z0 + 0.45 : side === "+z" ? z1 - 0.45 : side === "-x" ? x0 + 0.45 : x1 - 0.45;
      const wallW = side === "-z" ? r.z0 - 0.55 : side === "+z" ? r.z1 + 0.55 : side === "-x" ? r.x0 - 0.55 : r.x1 + 0.55;
      const out = side === "-z" ? Math.PI : side === "+z" ? 0 : side === "-x" ? -Math.PI / 2 : Math.PI / 2; // facing the road
      const P = (t, w) => (along ? [x0 + t, w] : [w, z0 + t]);
      // poles every ~24 m on the +z and +x strips, their wires strung along the street
      if (side === "+z" || side === "-x") {
        const n = Math.max(1, Math.floor((len - 4) / 24));
        const step = (len - 4) / n;
        let prev = null;
        for (let i = 0; i <= n; i++) {
          const [px, pz] = P(2 + i * step, curbW);
          if (keepOut.some((k) => px > k.x0 - 1 && px < k.x1 + 1 && pz > k.z0 - 1 && pz < k.z1 + 1)) {
            prev = null;
            continue;
          }
          // the crossarm stands across the street; the strands run along it
          put("pole", px, PAVE_Y, pz, along ? Math.PI / 2 : 0);
          if (rr.chance(0.25)) put("transformer", px + (along ? 0 : 0.42), PAVE_Y + 6.1, pz + (along ? 0.42 : 0), 0);
          if (prev) {
            const across = along ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
            // two strands a span (the Blender street keeps its own full set)
            for (const [off, sag, h] of [[-1.1, 0.9, 8.99], [0.8, 1.3, 8.1]]) {
              const a = new THREE.Vector3(prev[0], PAVE_Y + h, prev[1]).addScaledVector(across, off);
              const b = new THREE.Vector3(px, PAVE_Y + h, pz).addScaledVector(across, off);
              wires.push([a, b, sag + step * 0.02]);
            }
          }
          prev = [px, pz];
        }
      }
      // street furniture by the walls: vending machines in pairs, bins, bikes; cones, pumpkins
      for (let t = rr.range(3, 9); t < len - 3; t += rr.range(7, 15)) {
        const [x, z] = P(t, wallW);
        if (occupied(x, z) || keepOut.some((k) => x > k.x0 && x < k.x1 && z > k.z0 && z < k.z1)) continue;
        const k = rr();
        if (k < 0.22) {
          put("vending", x, PAVE_Y, z, out);
          put("vendingGlow", x, PAVE_Y, z, out);
          if (rr.chance(0.5)) {
            const [x2, z2] = P(t + 1.15, wallW);
            put("vending", x2, PAVE_Y, z2, out);
            put("vendingGlow", x2, PAVE_Y, z2, out);
          }
        } else if (k < 0.45) put("bin", x, PAVE_Y, z, rr.range(0, 6));
        else if (k < 0.65) {
          for (let i = 0; i < rr.int(1, 3); i++) {
            const [bx, bz] = P(t + i * 0.7, wallW + (side === "-z" || side === "-x" ? 0.2 : -0.2));
            put("bike", bx, PAVE_Y, bz, (along ? Math.PI / 2 : 0) + rr.range(-0.15, 0.15));
          }
        } else if (k < 0.8) {
          put("pumpkin", x, PAVE_Y, z, out + rr.range(-0.5, 0.5), rr.range(0.8, 1.3));
          put("pumpkinFace", x, PAVE_Y, z, out + 0, 1);
        } else {
          for (let i = 0, n = rr.int(1, 4); i < n; i++) {
            const [qx, qz] = P(t + i * 0.9, curbW);
            put("cone", qx, PAVE_Y, qz, rr.range(0, 1));
          }
        }
      }
      // a manhole on the road beside this strip
      if (len > 14 && rr.chance(0.7)) {
        const off = side === "-z" ? -sidewalk - 1.6 : side === "+z" ? sidewalk + 1.6 : side === "-x" ? -sidewalk - 1.6 : sidewalk + 1.6;
        const t = rr.range(len * 0.25, len * 0.75);
        const [mx, mz] = along ? [x0 + t, (side === "-z" ? r.z0 : r.z1) + off] : [(side === "-x" ? r.x0 : r.x1) + off, z0 + t];
        if (!keepOut.some((k) => mx > k.x0 && mx < k.x1 && mz > k.z0 && mz < k.z1)) put("manhole", mx, ROAD_Y + 0.01, mz);
      }
    }
    return { g, items, wires };
  }

  /** the wires, a mesh per cell of the city, each drawn only while the camera is near it */
  function wireMeshes(list) {
    const cells = new Map();
    for (const [a, b, sag] of list) {
      const key = `${Math.floor((a.x + b.x) / 2 / WIRE_CELL)},${Math.floor((a.z + b.z) / 2 / WIRE_CELL)}`;
      let c = cells.get(key);
      if (!c) cells.set(key, (c = { P: [], I: [], box: new THREE.Box3() }));
      cableInto(c.P, c.I, a, b, sag, { seg: 10, radius: 0.02, radial: 3 });
      c.box.expandByPoint(a).expandByPoint(b);
    }
    const out = [];
    for (const [key, c] of cells) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(c.P, 3));
      g.setIndex(c.P.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(c.I, 1) : new THREE.Uint16BufferAttribute(c.I, 1));
      g.computeBoundingSphere();
      const m = new THREE.Mesh(g, wireMat);
      m.name = `streets:wires:${key}`;
      const n = c.I.length;
      m.onBeforeRender = (renderer, scene, camera) => g.setDrawRange(0, c.box.distanceToPoint(camera.position) < WIRE_FAR ? n : 0);
      out.push(m);
    }
    return out;
  }

  function rebuild() {
    const g = new Ground(), paint = new Ground();
    for (const s of streets.values()) {
      if (!s.users.size) continue;
      const p = streetPieces(s);
      g.append(p.g);
      paint.append(p.paint);
    }
    const lists = {};
    const wires = [];
    for (const bk of blocks.values()) {
      bk.pieces ??= blockPieces(bk);
      g.append(bk.pieces.g);
      for (const [k, v] of Object.entries(bk.pieces.items)) (lists[k] ??= []).push(...v);
      wires.push(...bk.pieces.wires);
    }
    for (const k of Object.keys(MODELS)) lists[k] ??= [];
    const swap = (old, geo, mat, name, shadow) => {
      if (old) {
        group.remove(old);
        old.geometry.dispose();
      }
      if (!geo) return null;
      const m = new THREE.Mesh(geo, mat);
      m.name = name;
      m.receiveShadow = true;
      m.castShadow = shadow;
      group.add(m);
      return m;
    };
    groundMesh = swap(groundMesh, g.P.length ? g.build() : null, groundMat, "streets:ground", false);
    // where the pavement is, for groundAt(): every slab in the cells of a 16 m grid it covers
    slabGrid = new Map();
    for (const r of g.slabs) {
      for (let i = Math.floor(r[0] / SLAB_CELL); i <= Math.floor(r[2] / SLAB_CELL); i++)
        for (let j = Math.floor(r[1] / SLAB_CELL); j <= Math.floor(r[3] / SLAB_CELL); j++) {
          const k = `${i},${j}`;
          (slabGrid.get(k) ?? slabGrid.set(k, []).get(k)).push(r);
        }
    }
    paintMesh = swap(paintMesh, paint.P.length ? paint.build() : null, paintMat, "streets:paint", false);
    for (const m of wireMeshes_) {
      group.remove(m);
      m.geometry.dispose();
    }
    wireMeshes_ = wireMeshes(wires);
    for (const m of wireMeshes_) group.add(m);
    furniture.rebuild(lists);
    publish();
  }

  /** a street (rect, axis "x" or "z") that a block fronts; shared by the blocks either side */
  function street(key, rect, axis, name) {
    let s = streets.get(key);
    if (!s) streets.set(key, (s = { key, rect, axis, name, users: new Set() }));
    return s;
  }

  return {
    group,
    segments,
    /**
     * Put a block's ground down: { key, rect, streets: [{ key, rect, axis, name }], avoid: [rects] }.
     * `avoid`: footprints the furniture keeps off. Call rebuild() after a batch of changes.
     */
    addBlock(b) {
      if (blocks.has(b.key)) return;
      blocks.set(b.key, { ...b });
      for (const s of b.streets ?? []) street(s.key, s.rect, s.axis, s.name).users.add(b.key);
    },
    removeBlock(key) {
      const b = blocks.get(key);
      if (!b) return;
      blocks.delete(key);
      for (const s of b.streets ?? []) streets.get(s.key)?.users.delete(key);
    },
    hasBlock: (key) => blocks.has(key),
    /**
     * How high the ground these streets put down is at (x, z): the top of the highest pavement or
     * lot slab there, else null (the road, or ground the streets don't cover); undefined before the first
     * rebuild. For street lamps.
     */
    groundAt(x, z) {
      if (!slabGrid.size) return undefined; // nothing paved yet: unknown, not road
      let y = null;
      for (const r of slabGrid.get(`${Math.floor(x / SLAB_CELL)},${Math.floor(z / SLAB_CELL)}`) ?? []) {
        if (x >= r[0] && x <= r[2] && z >= r[1] && z <= r[3] && (y === null || r[4] > y)) y = r[4];
      }
      return y;
    },
    blockKeys: () => [...blocks.keys()],
    rebuild,
  };
}

/** For the Blender street's own paving: the three slabs measured from the model (y 0.4). */
export const BLENDER_PAVING = [
  { x0: -5.5, x1: 130, z0: 8.5, z1: 60 },
  { x0: -130, x1: -9.5, z0: -60, z1: -1.4 },
  { x0: -2.9, x1: 131.9, z0: -68.3, z1: -9.7 },
];
