import * as THREE from "three";
import * as Streets from "../streets.js"; // a namespace import: a name it drops is undefined here, never a load error

/*
 * The street network as the street life reads it (features/streetlife.js): where lamps may stand and
 * where ghosts may drift. A helper module (no `create`), so main.js loads it and skips it.
 *
 *   readNetwork(city) → {
 *     lamps:  [{ x, z, y, ax, az, kind: "post" | "wall", line }]   a lamp's foot, the unit direction its
 *             arm reaches (toward the road), how it is mounted, and the index of its street line
 *     lines:  [{ a: [x, z], b: [x, z] }]                           the streets, for the blackout's wave
 *     lanes:  [{ a: [x, z], b: [x, z], y }]                        pavement lines the ghosts drift along
 *     sig                                                          changes when the network does
 *   }
 *
 * Sources, all optional:
 *   city.streets.segments (CONTRACTS 2e, published by streets.js through the district):
 *     [{ a: [x, z], b: [x, z], width, sidewalk }], centre lines; the curb is (sidewalk - 1) inside the
 *     street's edge, as streets.js paves it
 *   the Blender main street: its pavement slabs (streets.js BLENDER_PAVING, else measured from the model),
 *     a lamp on every slab edge that fronts the road; and where a Blender building stands on the road
 *     with no pavement before it (the long canyon up the main street), lamps on brackets on its wall.
 * Lamps keep off the road, out of buildings, clear of the crossings, the utility poles, the props,
 * each other, and `keepOut` ([{ x, z, r }]: the ground just before each Story camera, so no lamp stands
 * in a shot's foreground).
 */

const SPACING = 14; // metres between lamps along one side (sides alternate: a lamp every 7 m along a street)
const WALL_SPACING = 16;
const POST_IN = 0.55; // a post stands this far back from the curb
const PAVE_Y = Streets.PAVE_Y ?? 0.4;
const ROAD_Y = 0.03;
const ASPHALT = { x0: -158, x1: 158, z0: -276, z1: 73 }; // the Blender road plane (Road_Asphalt)
const FALLBACK_PAVING = [
  { x0: -5.5, x1: 130, z0: 8.5, z1: 60 },
  { x0: -130, x1: -9.5, z0: -60, z1: -1.4 },
  { x0: -2.9, x1: 131.9, z0: -68.3, z1: -9.7 },
];

const inRect = (r, x, z, pad = 0) => x > r.x0 - pad && x < r.x1 + pad && z > r.z0 - pad && z < r.z1 + pad;
/** a grid cell's key, as a number (string keys cost more than the tests they guard) */
const key = (i, j) => (i + 32768) * 65536 + (j + 32768);

/** Building footprints in a coarse grid, for "is this point inside a building". */
class Footprints {
  constructor(boxes, cell = 16) {
    this.cell = cell;
    this.map = new Map();
    for (const b of boxes) {
      const r = { x0: b.min.x, x1: b.max.x, z0: b.min.z, z1: b.max.z, hero: b.hero };
      for (let i = Math.floor(r.x0 / cell); i <= Math.floor(r.x1 / cell); i++)
        for (let j = Math.floor(r.z0 / cell); j <= Math.floor(r.z1 / cell); j++) {
          const k = key(i, j);
          (this.map.get(k) ?? this.map.set(k, []).get(k)).push(r);
        }
    }
  }
  at(x, z, pad = 0) {
    const list = this.map.get(key(Math.floor(x / this.cell), Math.floor(z / this.cell)));
    if (!list) return null;
    for (const r of list) if (inRect(r, x, z, pad)) return r;
    return null;
  }
}

/** Where tall things already stand on the street (poles, props), as [x, z] points. */
function obstacles(city) {
  const pts = [];
  const scene = city.root.parent ?? city.root;
  const v = new THREE.Vector3(), m = new THREE.Matrix4();
  scene.traverse((o) => {
    if (o.isInstancedMesh && /^street:(pole|vending|bin|bike|transformer)$/.test(o.name)) {
      for (let i = 0; i < o.count; i++) {
        o.getMatrixAt(i, m);
        v.setFromMatrixPosition(m).applyMatrix4(o.matrixWorld);
        pts.push([v.x, v.z]);
      }
    }
  });
  // the Blender junction's row of poles: one mesh with several shafts; their feet are its low vertices
  for (const name of ["Poles_Row_PoleConcrete", "Poles_Row_PoleDark", "Pole_Foreground_PoleConcrete"]) {
    const o = city.byName?.get(name);
    if (!o?.isMesh) continue;
    o.updateWorldMatrix(true, false);
    const pos = o.geometry.attributes.position;
    const seen = new Set();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
      if (v.y > 2.5) continue;
      const k = `${Math.round(v.x)},${Math.round(v.z)}`;
      if (seen.has(k)) continue;
      seen.add(k);
      pts.push([v.x, v.z]);
    }
  }
  for (const a of city.actors ?? []) pts.push([a.world.x, a.world.z]);
  if (city.clock?.group) pts.push([city.clock.group.position.x, city.clock.group.position.z]);
  return pts;
}

/** A coarse point set with a "anything within r" query. */
class Points {
  constructor(cell = 8) {
    this.cell = cell;
    this.map = new Map();
  }
  add(x, z, data = true) {
    const k = key(Math.floor(x / this.cell), Math.floor(z / this.cell));
    (this.map.get(k) ?? this.map.set(k, []).get(k)).push([x, z, data]);
  }
  near(x, z, r) {
    const c = this.cell, n = Math.ceil(r / c);
    const i0 = Math.floor(x / c), j0 = Math.floor(z / c);
    for (let i = i0 - n; i <= i0 + n; i++)
      for (let j = j0 - n; j <= j0 + n; j++) {
        const list = this.map.get(key(i, j));
        if (list) for (const p of list) if ((p[0] - x) ** 2 + (p[1] - z) ** 2 < r * r) return p;
      }
    return null;
  }
}

/** The street segments the district publishes, if any. */
export function segmentsOf(city) {
  const s = city.streets?.segments ?? city.districtApi?.streets?.segments ?? null;
  return Array.isArray(s) ? s.filter((x) => Array.isArray(x?.a) && Array.isArray(x?.b)) : [];
}

/** A cheap fingerprint of what the lamps depend on: the segments and the buildings. */
export function networkSig(city) {
  let h = 0;
  for (const s of segmentsOf(city)) h = (h * 31 + s.a[0] * 3 + s.a[1] * 5 + s.b[0] * 7 + s.b[1] * 11 + (s.width ?? 0) * 13) % 1e9;
  for (const b of city.list ?? []) if (b.box) h = (h * 31 + b.box.min.x * 3 + b.box.max.z * 7) % 1e9;
  return `${segmentsOf(city).length}:${city.list?.length ?? 0}:${Math.round(h)}`;
}

export function readNetwork(city, { keepOut = [] } = {}) {
  const paving = Streets.BLENDER_PAVING ?? FALLBACK_PAVING;
  const boxes = (city.list ?? []).filter((b) => b.box && !b.box.isEmpty()).map((b) => Object.assign(b.box.clone(), { hero: b.kind === "hero" }));
  const foot = new Footprints(boxes);
  const blocked = new Points(8);
  for (const [x, z] of obstacles(city)) blocked.add(x, z);
  const taken = new Points(8);
  const lamps = [], lines = [], lanes = [];
  /** ghost lanes: the stretches of a line a -> b clear of buildings, at least 6 m long */
  const pushLanes = (a, b, y, bounded = true) => {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 6) return;
    const dx = (b[0] - a[0]) / len, dz = (b[1] - a[1]) / len;
    const at = (t) => [a[0] + dx * t, a[1] + dz * t];
    let start = null;
    for (let t = 0; t <= len; t += 1) {
      const [x, z] = at(t);
      const ok = (!bounded || inRect(ASPHALT, x, z)) && !foot.at(x, z, 0.8);
      if (ok && start === null) start = t;
      if (start !== null && (!ok || t + 1 > len)) {
        const end = ok ? t : t - 1;
        if (end - start >= 6) lanes.push({ a: at(start), b: at(end), y });
        start = null;
      }
    }
  };
  const onSlab = (x, z, pad = 0) => paving.some((r) => inRect(r, x, z, pad));
  const onAsphalt = (x, z) => inRect(ASPHALT, x, z);
  const isRoad = (x, z) => onAsphalt(x, z) && !onSlab(x, z) && !foot.at(x, z, 0.2);

  /** Lamps along a run of good spots [{ x, z, ... }] one metre apart, every `step`, from `phase`. */
  const place = (spots, step, phase, kind, line, ax, az, y) => {
    // split the spots into unbroken runs, then walk each
    let run = [];
    const flush = () => {
      if (run.length >= 3) {
        const n = run.length;
        const first = Math.min(n - 1, Math.max(1, Math.round(((phase % step) + step) % step)));
        for (let i = first; i < n - 1; i += step) {
          const p = run[Math.round(i)];
          if (taken.near(p.x, p.z, 7) || blocked.near(p.x, p.z, 2.2) || keepOut.some((k) => (p.x - k.x) ** 2 + (p.z - k.z) ** 2 < k.r * k.r)) continue;
          taken.add(p.x, p.z);
          lamps.push({ x: p.x, z: p.z, y, ax, az, kind, line });
        }
      }
      run = [];
    };
    for (const p of spots) {
      if (!p) flush();
      else run.push(p);
    }
    flush();
  };

  // ── the Blender main street: every pavement slab edge that fronts the road ──
  for (const r of paving) {
    const edges = [
      { a: [r.x0, r.z0], b: [r.x1, r.z0], out: [0, -1] },
      { a: [r.x0, r.z1], b: [r.x1, r.z1], out: [0, 1] },
      { a: [r.x0, r.z0], b: [r.x0, r.z1], out: [-1, 0] },
      { a: [r.x1, r.z0], b: [r.x1, r.z1], out: [1, 0] },
    ];
    for (const e of edges) {
      const len = Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1]);
      const dx = (e.b[0] - e.a[0]) / len, dz = (e.b[1] - e.a[1]) / len;
      const [ox, oz] = e.out;
      const spots = [];
      for (let t = 1.5; t < len - 1.5; t += 1) {
        const ex = e.a[0] + dx * t, ez = e.a[1] + dz * t;
        const x = ex - ox * POST_IN, z = ez - oz * POST_IN;
        const ok = isRoad(ex + ox * 2, ez + oz * 2) && isRoad(ex + ox * 4.5, ez + oz * 4.5) && !foot.at(x, z, 0.6);
        spots.push(ok ? { x, z } : null);
      }
      if (!spots.some(Boolean)) continue;
      const line = lines.push({ a: e.a, b: e.b }) - 1;
      // the far side of a street starts half a step later, so the two sides alternate
      place(spots, SPACING, ox + oz > 0 ? SPACING / 2 : 0, "post", line, ox, oz, PAVE_Y);
      pushLanes([e.a[0] - ox * 1.5, e.a[1] - oz * 1.5], [e.b[0] - ox * 1.5, e.b[1] - oz * 1.5], PAVE_Y);
    }
  }

  // ── a Blender building straight on the road (no pavement before it): lamps on its wall ──
  // Its bounding box runs out past the wall wherever something sticks out (a sign, a cornice, a porch),
  // so each lamp is moved onto the wall itself: a ray at the bracket's height, in from just outside the
  // box, to the first surface of the building or its painted face. A spot with no wall gets no lamp.
  const wallRay = new THREE.Raycaster(), wallFrom = new THREE.Vector3(), wallDir = new THREE.Vector3();
  const BRACKET_Y = 4.5; // the bracket's plate (street-lamps.js)
  const onWall = (b, p, ox, oz) => {
    if (!b.node) return p;
    // the wall the street sees: the building's painted face where it has one (dressing.js stands it
    // 0.3 m off the model), else the model itself
    const targets = [b.node, ...(b.facePlanes ?? [])];
    for (const t of b.facePlanes ?? []) t.updateMatrixWorld(true);
    wallRay.set(wallFrom.set(p.x + ox * 0.6, ROAD_Y + BRACKET_Y, p.z + oz * 0.6), wallDir.set(-ox, 0, -oz));
    wallRay.far = 5;
    const hit = wallRay.intersectObjects(targets, true).find((h) => h.distance > 0.02 && h.object.visible !== false);
    return hit ? { x: hit.point.x + ox * 0.04, z: hit.point.z + oz * 0.04 } : null;
  };
  for (const b of city.list ?? []) {
    if (b.kind !== "hero" || !b.box || !b.path) continue;
    b.node?.updateMatrixWorld?.(true);
    const { min, max } = b.box;
    const faces = [
      { a: [min.x, max.z], b: [max.x, max.z], out: [0, 1] },
      { a: [min.x, min.z], b: [max.x, min.z], out: [0, -1] },
      { a: [max.x, min.z], b: [max.x, max.z], out: [1, 0] },
      { a: [min.x, min.z], b: [min.x, max.z], out: [-1, 0] },
    ];
    for (const f of faces) {
      const len = Math.hypot(f.b[0] - f.a[0], f.b[1] - f.a[1]);
      const dx = (f.b[0] - f.a[0]) / len, dz = (f.b[1] - f.a[1]) / len;
      const [ox, oz] = f.out;
      const spots = [];
      for (let t = 2; t < len - 2; t += 1) {
        const x = f.a[0] + dx * t + ox * 0.08, z = f.a[1] + dz * t + oz * 0.08;
        // the road right at the wall, and across it more road or a far wall, never a pavement
        const ok = isRoad(x + ox * 0.6, z + oz * 0.6) && isRoad(x + ox * 2.5, z + oz * 2.5) && !onSlab(x + ox * 0.6, z + oz * 0.6, 1.5);
        spots.push(ok ? { x, z } : null);
      }
      if (!spots.some(Boolean)) continue;
      // each spot onto the wall itself (a run breaks where there is no wall close behind the box)
      for (let i = 0; i < spots.length; i++) if (spots[i]) spots[i] = onWall(b, spots[i], ox, oz);
      if (!spots.some(Boolean)) continue;
      const line = lines.push({ a: [f.a[0] + ox * 3, f.a[1] + oz * 3], b: [f.b[0] + ox * 3, f.b[1] + oz * 3] }) - 1;
      place(spots, WALL_SPACING, ox + oz > 0 ? WALL_SPACING / 2 : 3, "wall", line, ox, oz, ROAD_Y);
      pushLanes([f.a[0] + ox * 1.2, f.a[1] + oz * 1.2], [f.b[0] + ox * 1.2, f.b[1] + oz * 1.2], ROAD_Y);
    }
  }

  // ── the district's streets ──
  const segs = segmentsOf(city).map((s) => {
    const len = Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]);
    const dx = (s.b[0] - s.a[0]) / Math.max(len, 1e-6), dz = (s.b[1] - s.a[1]) / Math.max(len, 1e-6);
    const width = +s.width || 7, side = Number.isFinite(+s.sidewalk) ? +s.sidewalk : 2.2;
    return { a: s.a, b: s.b, len, dx, dz, nx: -dz, nz: dx, half: width / 2, curb: Math.max(1.2, width / 2 - Math.max(0, side - 1)), side };
  });
  // the streets by the ground they cover, for the crossing test
  const SC = 40, segGrid = new Map();
  for (const o of segs) {
    const r = o.curb + 2.6;
    const xs = [o.a[0], o.b[0]], zs = [o.a[1], o.b[1]];
    for (let i = Math.floor((Math.min(...xs) - r) / SC); i <= Math.floor((Math.max(...xs) + r) / SC); i++)
      for (let j = Math.floor((Math.min(...zs) - r) / SC); j <= Math.floor((Math.max(...zs) + r) / SC); j++) {
        const k = key(i, j);
        (segGrid.get(k) ?? segGrid.set(k, []).get(k)).push(o);
      }
  }
  /** inside another street's road, or too close to it for a pool of light */
  const NONE = [];
  const inCrossing = (seg, x, z) => (segGrid.get(key(Math.floor(x / SC), Math.floor(z / SC))) ?? NONE).some((o) => {
    if (o === seg || o.len < 1) return false;
    const px = x - o.a[0], pz = z - o.a[1];
    const t = px * o.dx + pz * o.dz, w = Math.abs(px * o.nx + pz * o.nz);
    return t > -1 && t < o.len + 1 && w < o.curb + 2.6;
  });
  for (const seg of segs) {
    if (seg.len < 6) continue;
    const line = lines.push({ a: seg.a, b: seg.b }) - 1;
    for (const s of [1, -1]) {
      const off = seg.curb + POST_IN;
      const spots = [];
      for (let t = 1; t < seg.len - 1; t += 1) {
        const x = seg.a[0] + seg.dx * t + seg.nx * s * off, z = seg.a[1] + seg.dz * t + seg.nz * s * off;
        const ok = !onSlab(x, z, 1) && !inCrossing(seg, x, z) && !foot.at(x, z, 0.5);
        spots.push(ok ? { x, z } : null);
      }
      place(spots, SPACING, s > 0 ? 0 : SPACING / 2, "post", line, -seg.nx * s, -seg.nz * s, PAVE_Y);
      const lo = seg.curb + Math.min(1.3, Math.max(0.8, seg.side - 0.9));
      pushLanes([seg.a[0] + seg.nx * s * lo, seg.a[1] + seg.nz * s * lo], [seg.b[0] + seg.nx * s * lo, seg.b[1] + seg.nz * s * lo], PAVE_Y, false);
    }
  }
  // ── every post stands on the ground actually under it ──
  // Posts were placed at the pavements' height, but not every spot has pavement under it: where a
  // block's strip gives way to the road the lamp hung in the air; on the Blender street's raised curb it
  // sank into it. Each post's foot goes onto the ground there: the Blender pavement (a ray down onto its
  // few meshes), else the district's slabs (streets.js groundAt), and a post with only road under it is
  // dropped (a lamp standing in the road reads as a mistake, not a lamp).
  const blenderGround = [];
  (city.root ?? city.scene ?? null)?.traverse?.((o) => {
    if (o.isMesh && /^(Road_|Sidewalk_Curb|Sidewalk_Details_Curb)/.test(o.name)) blenderGround.push(o);
  });
  const downRay = new THREE.Raycaster(), downFrom = new THREE.Vector3(), DOWN = new THREE.Vector3(0, -1, 0);
  const streetsApi = city.districtApi?.streets ?? null;
  const groundOf = (x, z) => {
    if (blenderGround.length && onSlab(x, z, 0.3)) {
      downRay.set(downFrom.set(x, 3, z), DOWN);
      downRay.far = 4;
      const hit = downRay.intersectObjects(blenderGround, false)[0];
      if (hit) return hit.point.y;
    }
    const y = streetsApi?.groundAt?.(x, z);
    if (y === undefined) return PAVE_Y; // the district hasn't paved yet (or there is none): as before
    return Number.isFinite(y) ? y : onSlab(x, z) ? PAVE_Y : null;
  };
  for (let i = lamps.length - 1; i >= 0; i--) {
    const l = lamps[i];
    if (l.kind !== "post") continue;
    const y = groundOf(l.x, l.z);
    if (y === null || y < 0.2) lamps.splice(i, 1);
    else l.y = y;
  }

  return { lamps, lines, lanes, sig: networkSig(city), footprints: foot, isRoad };
}
