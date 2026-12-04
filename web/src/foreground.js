import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { toon, flat, inked } from "./materials.js";
import { haloGeometry, haloMaterial } from "./features/street-glow.js";

/*
 * The cast: a few foreground props that compose one fixed, flat picture in every shot, as in
 * the reference clip. A utility pole stands at the left of frame and a sign pole at the right;
 * they are the proscenium and sit at the same screen x in every shot. With them travel the
 * agent's car and a black railing.
 *
 * Every shot gets its own physical arrangement of the cast, solved in 3D from that shot's
 * camera: on the ground and in true perspective in the wide shots (the car far down the road in
 * the one-point view, close at the kerb from above), and on one plane just in front of the
 * facade in the flat elevations, so the telephoto frame reads as a single drawing.
 *
 * An arrangement is kept in screen terms: for each prop, where its reference point falls in the
 * frame (sx, sy in NDC), at what view depth (z), and how it turns relative to the lens. During a
 * cut the director blends the old arrangement into the new one in those terms and re-solves the
 * world positions from the moving camera every frame, so the two poles never leave their screen
 * x while the props slide to their new places in the same few frames as the camera.
 */

const D2R = THREE.MathUtils.DEG2RAD;

/** The fixed composition (u: 0 = left edge, 1 = right edge; v: 0 = top, 1 = bottom). */
export const PIN = { left: 0.205, right: 0.765, row: 0.5 };
const ndcX = (u) => u * 2 - 1;
const ndcY = (v) => 1 - v * 2;

const SIGN = "Props_SignPurple.001";
const SIGNS = [SIGN, "Props_SignPurple.004"]; // the board we clone, and its twin at the crossing
const POLE_H = 17; // the utility pole
const SIGN_POLE_H = 11.5;

/** A camera snapshot: its basis, lens, and helpers between screen and world. */
export class View {
  constructor(cam) {
    cam.updateMatrixWorld(true);
    const e = cam.matrixWorld.elements;
    this.C = new THREE.Vector3(e[12], e[13], e[14]);
    this.r = new THREE.Vector3(e[0], e[1], e[2]).normalize();
    this.u = new THREE.Vector3(e[4], e[5], e[6]).normalize();
    this.b = new THREE.Vector3(e[8], e[9], e[10]).normalize();
    this.tv = Math.tan((cam.fov * D2R) / 2);
    this.th = this.tv * cam.aspect;
    this.yaw = Math.atan2(-this.b.x, this.b.z);
    // the camera's footprint on the ground: forward and right, level
    this.fwd = new THREE.Vector3(-this.b.x, 0, -this.b.z).normalize();
    this.right = new THREE.Vector3(-this.fwd.z, 0, this.fwd.x);
  }
  world(sx, sy, z, out = new THREE.Vector3()) {
    return out.copy(this.C).addScaledVector(this.r, sx * z * this.th).addScaledVector(this.u, sy * z * this.tv).addScaledVector(this.b, -z);
  }
  screen(p) {
    const v = p.clone().sub(this.C);
    const z = Math.max(1e-3, -v.dot(this.b));
    return { sx: v.dot(this.r) / (z * this.th), sy: v.dot(this.u) / (z * this.tv), z };
  }
  /** The point at world height y on the ray through screen x `sx`, at view depth z. */
  atHeight(sx, z, y) {
    const xl = sx * z * this.th;
    const yl = (y - this.C.y - this.r.y * xl + this.b.y * z) / this.u.y;
    return this.world(sx, yl / (z * this.tv), z);
  }
  /** A point on the level ground frame of the camera: x to the right, z ahead of its foot. */
  foot(x, z, y = 0) {
    return new THREE.Vector3(this.C.x, y, this.C.z).addScaledVector(this.right, x).addScaledVector(this.fwd, z);
  }
}

// ───────────── the props ─────────────

/** A material from one named Blender object, so nothing inherits a building's cutaway planes. */
function materialOf(byName, objName, matName, fallback) {
  let found = null;
  byName.get(objName)?.traverse((o) => {
    if (!found && o.isMesh && o.material?.name === matName) found = o.material;
  });
  if (!found) return toon(new THREE.Color(fallback));
  if (found.clippingPlanes?.length) {
    found = found.clone();
    found.clippingPlanes = null;
  }
  return found;
}

function piece(group, geo, mat, x, y, z, ink = 0.045) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  if (ink) inked(m, ink);
  group.add(m);
  return m;
}

// the poles' lamps: the street lamps (features/street-lamps.js) are painted to match this light
const LAMP_ON = new THREE.Color(1.0, 0.78, 0.45).multiplyScalar(1.4);
const LAMP_NIGHT = new THREE.Color(1.0, 0.52, 0.3).multiplyScalar(1.45);
const LAMP_OFF = new THREE.Color(0.16, 0.1, 0.12);

/**
 * A lamp's halo: a camera-facing disc of light sized in the world (street-glow.js), so it scales with
 * the pole in every shot's arrangement and reads the same through a 3° and a 78° lens. Both poles'
 * halos share one material and one level (Cast.setLight).
 */
function lampHalo(M, at, size) {
  M.haloLevel ??= new THREE.InstancedBufferAttribute(new Float32Array([1]), 1);
  M.haloMat ??= haloMaterial({ size: 1, color: LAMP_ON, strength: 0.42, pull: 0, pad: -0.3, name: "PoleLampHalo" });
  const geo = haloGeometry();
  geo.setAttribute("aLevel", M.haloLevel);
  const halo = new THREE.InstancedMesh(geo, M.haloMat, 1);
  halo.name = "PoleLampHalo";
  halo.setMatrixAt(0, new THREE.Matrix4().makeScale(size, size, size));
  halo.position.copy(at);
  halo.frustumCulled = false;
  halo.renderOrder = 2;
  return halo;
}

/** The left vertical: a concrete utility pole with crossarms, a transformer and a street lamp. */
function utilityPole(M) {
  const g = new THREE.Group();
  piece(g, new THREE.CylinderGeometry(0.17, 0.24, POLE_H, 14), M.concrete, 0, POLE_H / 2, 0, 0.05);
  piece(g, new THREE.CylinderGeometry(0.26, 0.27, 2.4, 14), M.dark, 0, 1.2, 0, 0.04);
  piece(g, new THREE.CylinderGeometry(0.225, 0.225, 0.32, 14), M.rust, 0, 6.4, 0, 0.03);
  piece(g, new THREE.CylinderGeometry(0.205, 0.205, 0.22, 14), M.rust, 0, 9.6, 0, 0.03);
  // crossarms and their insulators
  piece(g, new THREE.BoxGeometry(3.0, 0.17, 0.17), M.metal, 0, POLE_H - 1.2, 0, 0.04);
  piece(g, new THREE.BoxGeometry(2.3, 0.15, 0.15), M.metal, 0, POLE_H - 2.4, 0, 0.04);
  for (const [x, y] of [[-1.3, POLE_H - 1.0], [-0.55, POLE_H - 1.0], [0.55, POLE_H - 1.0], [1.3, POLE_H - 1.0], [-0.95, POLE_H - 2.2], [0.95, POLE_H - 2.2]]) {
    piece(g, new THREE.CylinderGeometry(0.06, 0.08, 0.26, 8), M.metal, x, y + 0.05, 0, 0.025);
  }
  // pole-top transformer, on the right of the shaft
  piece(g, new THREE.CylinderGeometry(0.42, 0.42, 1.35, 14), M.dark, 0.66, POLE_H - 4.6, 0, 0.04);
  piece(g, new THREE.BoxGeometry(0.5, 0.12, 0.12), M.metal, 0.33, POLE_H - 4.1, 0, 0.03);
  // street lamp on an arm to the left (the clip's lamp at the top-left of frame). Its light is a
  // deep glass bowl under the hood, lit on every side, and a world-sized halo: a thin slab facing
  // down read only from below, and went out at eye level and in every flat elevation
  piece(g, new THREE.BoxGeometry(2.6, 0.11, 0.11), M.metal, -1.3, POLE_H - 3.4, 0, 0.03);
  piece(g, new THREE.BoxGeometry(1.25, 0.3, 0.52), M.metal, -2.75, POLE_H - 3.48, 0, 0.04);
  piece(g, new THREE.BoxGeometry(1.02, 0.24, 0.42), M.lamp, -2.75, POLE_H - 3.74, 0, 0);
  g.add(lampHalo(M, new THREE.Vector3(-2.75, POLE_H - 3.76, 0), 1.3));
  // a dark notice box strapped to the shaft
  piece(g, new THREE.BoxGeometry(0.46, 1.5, 0.12), M.signDark, 0, 8.0, 0.27, 0.035);
  return g;
}

/** The right vertical: a thin metal pole with a green band, the purple signs mounted on its right. */
function signPole(M, board) {
  const g = new THREE.Group();
  piece(g, new THREE.CylinderGeometry(0.15, 0.17, SIGN_POLE_H, 12), M.metal, 0, SIGN_POLE_H / 2, 0, 0.04);
  piece(g, new THREE.CylinderGeometry(0.185, 0.185, 2.6, 12), M.green, 0, 2.0, 0, 0.035);
  piece(g, new THREE.CylinderGeometry(0.2, 0.15, 0.3, 12), M.metal, 0, SIGN_POLE_H, 0, 0.03);
  // a lamp head at the top, as on the clip's right pole: a lantern, lit like the left pole's lamp
  piece(g, new THREE.BoxGeometry(0.9, 0.1, 0.1), M.metal, 0.45, SIGN_POLE_H - 0.5, 0, 0.03);
  piece(g, new THREE.BoxGeometry(0.52, 0.1, 0.52), M.signDark, 0.85, SIGN_POLE_H - 0.5, 0, 0.03);
  piece(g, new THREE.BoxGeometry(0.38, 0.44, 0.38), M.lamp, 0.85, SIGN_POLE_H - 0.77, 0, 0);
  piece(g, new THREE.BoxGeometry(0.46, 0.09, 0.46), M.signDark, 0.85, SIGN_POLE_H - 1.03, 0, 0.03);
  g.add(lampHalo(M, new THREE.Vector3(0.85, SIGN_POLE_H - 0.77, 0), 0.85));
  // the signs ride on a bracket whose height is part of each shot's arrangement
  const mount = new THREE.Group();
  piece(mount, new THREE.BoxGeometry(0.7, 0.09, 0.09), M.metal, 0.35, 0.85, 0.02, 0.025);
  piece(mount, new THREE.BoxGeometry(0.7, 0.09, 0.09), M.metal, 0.35, -0.85, 0.02, 0.025);
  board.position.x += 0.6 + board.userData.halfW;
  board.position.y -= board.userData.height / 2;
  board.position.z += 0.06;
  mount.add(board);
  g.add(mount);
  g.userData.mount = mount;
  return g;
}

/** Normalise a cloned Blender prop: identity turn, bottom-centre at the origin, `height` metres tall. */
function normalised(orig, height = 1) {
  const pivot = new THREE.Group();
  const inner = orig.clone();
  inner.position.set(0, 0, 0);
  inner.quaternion.identity();
  pivot.add(inner);
  pivot.updateMatrixWorld(true);
  let box = new THREE.Box3().setFromObject(inner);
  inner.scale.multiplyScalar(height / (box.max.y - box.min.y));
  pivot.updateMatrixWorld(true);
  box = new THREE.Box3().setFromObject(inner);
  const c = box.getCenter(new THREE.Vector3());
  inner.position.set(-c.x, -box.min.y, -c.z);
  pivot.userData.halfW = (box.max.x - box.min.x) / 2;
  pivot.userData.height = height;
  return pivot;
}

/** A black railing of vertical bars, 6 m long, its origin at the bottom of its left end. */
function railing(mat) {
  const L = 6, H = 1.45, parts = [];
  for (let x = 0.06; x < L; x += 0.17) parts.push(new THREE.BoxGeometry(0.045, H, 0.045).translate(x, H / 2, 0));
  for (const y of [0.12, H - 0.06]) parts.push(new THREE.BoxGeometry(L, 0.07, 0.07).translate(L / 2, y, 0));
  for (let x = 0; x <= L; x += 2) parts.push(new THREE.BoxGeometry(0.1, H + 0.1, 0.1).translate(x, (H + 0.1) / 2, 0));
  const g = new THREE.Group();
  g.add(new THREE.Mesh(mergeGeometries(parts), mat));
  return g;
}

// ───────────── the rig ─────────────

const lerp = THREE.MathUtils.lerp;
const logLerp = (a, b, t) => Math.exp(lerp(Math.log(a), Math.log(b), t));
const angLerp = (a, b, t) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;

/** Blend two arrangements: screen position linearly, depth and size geometrically. Anyone
 * missing from `a` (the cast was parked) slides in from the nearer edge of frame. */
export function blendCast(a, b, t) {
  const out = {};
  for (const id in b) {
    const q = b[id];
    const p = a[id] ?? { ...q, sx: q.sx < 0 ? -1.9 : 1.9 };
    out[id] = {
      sx: lerp(p.sx, q.sx, t),
      sy: lerp(p.sy, q.sy, t),
      z: logLerp(p.z, q.z, t),
      h: lerp(p.h, q.h, t),
      yaw: angLerp(p.yaw, q.yaw, t),
      s: logLerp(p.s, q.s, t),
      sign: lerp(p.sign ?? 0, q.sign ?? 0, t),
      show: t >= 1 ? q.show : p.show || q.show,
    };
  }
  return out;
}

export class Cast {
  constructor(city) {
    const by = city.byName;
    const M = {
      concrete: materialOf(by, "Pole_Foreground_PoleConcrete", "PoleConcrete", 0x8a8296),
      dark: materialOf(by, "Pole_Foreground_PoleDark", "PoleDark", 0x2a2233),
      rust: materialOf(by, "Pole_Foreground_Rust", "Rust", 0x7a3a20),
      metal: materialOf(by, "Pole_Foreground_Metal", "Metal", 0x5b5566),
      signDark: materialOf(by, "Pole_Foreground_SignDark", "SignDark", 0x1c1424),
      rail: materialOf(by, "Sidewalk_Details_Railing", "Railing", 0x120c18),
      green: toon(new THREE.Color(0x1f6b52)),
      lamp: flat(new THREE.Color(1.0, 0.78, 0.45).multiplyScalar(1.4)),
    };
    this.ground = ["Road_Asphalt", "Road_RoadPaint", "Sidewalk_Curb", "Sidewalk_Details_Curb", "Pole_Foreground_Curb"].map((n) => by.get(n)).filter(Boolean);
    this.ray = new THREE.Raycaster();
    this.members = [];
    this.recs = {};

    const root = city.root;
    const add = (id, node, extra = {}) => {
      if (node.parent !== root) root.add(node);
      const m = { id, node, ...extra };
      this.members.push(m);
      return m;
    };

    // the proscenium
    const signSrc = by.get(SIGN);
    const board = signSrc ? normalised(signSrc, 2.3) : new THREE.Group();
    board.userData.halfW ??= 0.6;
    board.userData.height ??= 2.3;
    this.poleL = add("poleL", utilityPole(M), { H: POLE_H });
    this.poleR = add("poleR", signPole(M, board), { H: SIGN_POLE_H });
    this.car = add("car", city.car);
    this.rail = add("rail", railing(M.rail));

    // the street's originals leave the stage: nothing appears twice
    for (const n of SIGNS) {
      const o = by.get(n);
      if (o) o.visible = false;
    }
    for (const m of this.members) m.node.traverse((o) => (o.frustumCulled = false));
    this.light = { mat: M.lamp, haloMat: M.haloMat, level: M.haloLevel, value: 1 };
  }

  /**
   * The poles' lamps: `level` 0 (out) .. 1 (lit), tinted toward red under the night's moon. The street
   * life (features/streetlife.js) puts them out with the rest of the street at a compaction.
   */
  setLight(level = 1, night = 0) {
    const L = this.light;
    if (!L) return;
    const on = L.haloMat?.uniforms.uColor.value;
    if (on) on.copy(LAMP_ON).lerp(LAMP_NIGHT, night);
    L.mat.color.copy(LAMP_OFF).lerp(on ?? LAMP_ON, THREE.MathUtils.clamp(level, 0, 1.3));
    if (L.level && Math.abs(L.level.array[0] - level) > 1e-3) {
      L.level.array[0] = level;
      L.level.needsUpdate = true;
    }
    L.value = level;
  }

  /** Height of the street surface under a point (road 0, pavements a kerb higher). */
  groundAt(x, z) {
    this.ray.set(new THREE.Vector3(x, 80, z), new THREE.Vector3(0, -1, 0));
    const hit = this.ray.intersectObjects(this.ground, true)[0];
    return hit ? hit.point.y : 0;
  }

  /**
   * The cast's arrangement for a shot, seen from the shot's key camera.
   * @param shot   the shot; `shot.cast` authors the arrangement (see main.js), flat shots lay out on their own
   * @param view   a View of the key camera
   * @param dist   the key camera's distance to the shot's target
   */
  arrange(shot, view, dist) {
    const spec = shot.cast ?? {};
    const prev = this.recs;
    const out = spec.flat || (!spec.poles && shot.fov < 12) ? this.flatLayout(spec, view, dist) : this.groundLayout(spec, view);
    // anyone left out slides off the nearer edge of frame, travelling in depth with the rest of
    // the cast (so it never holds the near plane back)
    const z = out.poleL?.z ?? dist * 0.5;
    for (const m of this.members) {
      if (out[m.id]) continue;
      const p = prev[m.id] ?? { sx: -1, sy: -0.8, z, h: 0, yaw: 0, s: 1, sign: 0 };
      out[m.id] = { ...p, z, sx: p.sx < 0 ? Math.min(p.sx, -1.9) : Math.max(p.sx, 1.9), show: false };
    }
    return out;
  }

  /** A record for a prop standing at world point `base`, its reference `h` above it. */
  rec(view, base, { h = 0, yaw = 0, s = 1, sign = 0 } = {}) {
    const ref = base.clone();
    ref.y += h;
    const { sx, sy, z } = view.screen(ref);
    return { sx, sy, z, h, yaw: yaw * D2R, s, sign, show: true };
  }

  /** A pinned vertical: crosses screen (u, PIN.row) at view depth z, standing on `floor`. */
  pole(view, u, z, floor, { s = 1, signV = null, H }) {
    const ref = view.world(ndcX(u), ndcY(PIN.row), z);
    const base = floor ?? this.groundAt(ref.x, ref.z);
    let sign = 0;
    if (signV != null) {
      const p = view.world(ndcX(u), ndcY(signV), z);
      sign = THREE.MathUtils.clamp(p.y - base, 2.2 * s, (H - 1.6) * s);
    }
    return { sx: ndcX(u), sy: ndcY(PIN.row), z, h: ref.y - base, yaw: 0, s, sign, show: true };
  }

  /**
   * Flat elevations: the whole cast on one plane `gap` metres in front of the subject, so the
   * telephoto frame reads as a single drawing.
   */
  flatLayout(spec, view, dist) {
    const gap = spec.gap ?? 1.5;
    const z = dist - gap;
    const Hc = 2 * z * view.tv; // frame height on the cast's plane
    const Wc = Hc * (view.th / view.tv);
    const mid = view.world(0, 0, z);
    const g = spec.floor ?? this.groundAt(mid.x, mid.z);
    // stand on the street when it is in frame, otherwise on the frame's bottom edge
    const gy = view.screen(view.atHeight(0, z, g)).sy;
    const inFrame = gy > -0.97;
    const floor = inFrame ? g : view.world(0, ndcY(spec.floorV ?? 0.93), z).y;
    const below = view.world(0, -1, z).y - 0.6; // where an out-of-frame foot can go
    const out = {};

    // the verticals: their lamp heads just inside the top of frame, as in the clip, and at
    // least ~2% of the frame wide; a foot that is out of frame can go wherever that needs
    const ps = THREE.MathUtils.clamp((0.022 * Wc) / 0.45, 0.5, 2.6);
    const fit = (v, reach) => {
      const y = view.world(0, ndcY(v), z).y;
      if (inFrame) return { base: g, s: Math.max(0.45, (y - g) / reach) };
      const s = Math.max(ps, (y - below) / reach);
      return { base: y - reach * s, s };
    };
    const L = fit(0.075, POLE_H - 3.5);
    const R = fit(0.115, SIGN_POLE_H - 0.75);
    out.poleL = this.pole(view, PIN.left, z - 0.1, L.base, { s: L.s, H: POLE_H });
    out.poleR = this.pole(view, PIN.right, z - 0.05, R.base, { s: R.s, signV: spec.signV ?? 0.37, H: SIGN_POLE_H });

    // the car at the bottom-left corner, in profile; too small to read, it drives off
    const cs = THREE.MathUtils.clamp((0.15 * Hc) / 1.7, 0.4, 1.35);
    if (cs > 0.62 && spec.car !== false) {
      const base = view.atHeight(ndcX(spec.carU ?? 0.07), z + 1.05 * cs, floor);
      out.car = this.rec(view, base, { s: cs, yaw: 90 });
    }
    const rs = THREE.MathUtils.clamp((0.12 * Hc) / 1.45, 0.4, 2.4);
    out.rail = this.rec(view, view.atHeight(ndcX(PIN.right + 0.03), z - 0.2, floor), { s: rs });
    return out;
  }

  /**
   * Wide shots: the cast stands on the street, placed in the camera's level ground frame
   * (x to the right, z ahead of the camera's foot), so it sits in true perspective.
   */
  groundLayout(spec, view) {
    const out = {};
    const [zl, zr] = spec.poles ?? [8, 7];
    out.poleL = this.pole(view, PIN.left, zl, null, { s: spec.poleScale ?? 1, H: POLE_H });
    out.poleR = this.pole(view, PIN.right, zr, null, { s: spec.poleScale ?? 1, signV: spec.signV ?? 0.37, H: SIGN_POLE_H });
    const onGround = ([x, z]) => {
      const p = view.foot(x, z);
      p.y = this.groundAt(p.x, p.z);
      return p;
    };
    if (spec.car) out.car = this.rec(view, onGround(spec.car), { yaw: spec.car[2] ?? 0, s: spec.car[3] ?? 1 });
    // the railing: authored, or by default along the bottom-right corner, just right of the sign pole
    if (Array.isArray(spec.rail)) out.rail = this.rec(view, onGround(spec.rail), { yaw: spec.rail[2] ?? 0, s: spec.rail[3] ?? 1 });
    else if (spec.rail !== false) out.rail = this.rec(view, this.groundUnder(view, PIN.right + 0.02, spec.railV ?? 0.95));
    return out;
  }

  /** Where the ray through screen (u, v) meets the street, kept between 2.5 and 12 m away. */
  groundUnder(view, u, v) {
    const dir = view.world(ndcX(u), ndcY(v), 1).sub(view.C); // one metre of view depth
    let g = 0, t = 4.5;
    for (let i = 0; i < 3; i++) {
      t = dir.y < -1e-3 ? THREE.MathUtils.clamp((g - view.C.y) / dir.y, 2.5, 12) : 4.5;
      const p = view.C.clone().addScaledVector(dir, t);
      g = this.groundAt(p.x, p.z);
    }
    return view.atHeight(ndcX(u), t, g);
  }

  /** Off stage, for Explore: nobody is drawn until a story shot arranges the cast again. */
  park() {
    for (const m of this.members) m.node.visible = false;
    this.parked = true;
  }

  /** Where everyone is now, in the terms of `view` (the start of a cut). Empty while parked. */
  capture(view) {
    const out = {};
    if (this.parked) return out;
    const ref = new THREE.Vector3();
    for (const m of this.members) {
      const r = this.recs[m.id];
      if (!r) continue;
      ref.copy(m.node.position);
      ref.y += r.h;
      const { sx, sy, z } = view.screen(ref);
      out[m.id] = { ...r, sx, sy, z, yaw: m.node.rotation.y + view.yaw, s: m.node.scale.x };
    }
    return out;
  }

  /** Put everyone where `recs` says, as seen from `view`. */
  place(view, recs) {
    this.parked = false;
    const ref = new THREE.Vector3();
    for (const m of this.members) {
      const r = recs[m.id];
      if (!r) continue;
      view.world(r.sx, r.sy, r.z, ref);
      m.node.position.set(ref.x, ref.y - r.h, ref.z);
      m.node.rotation.set(0, r.yaw - view.yaw, 0);
      m.node.scale.setScalar(r.s);
      m.node.visible = r.show;
      const mount = m.node.userData.mount;
      if (mount) mount.position.y = r.sign / r.s;
    }
    this.recs = recs;
  }
}
