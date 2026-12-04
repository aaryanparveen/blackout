import * as THREE from "three";
import { makeKiroGhostGeometry } from "../ghost.js";
import { INK } from "../materials.js";
import { PIN } from "../foreground.js";
import { SHARED, haloGeometry, haloMaterial, poolMaterial, poolQuad, poolGeometry } from "./street-glow.js";

/*
 * The Kiro ghosts of the street (a helper module, no `create`; features/streetlife.js drives it).
 * Soft white sheets with a scalloped hem and two oval eyes, toon-shaded and inked, with a faint glow of
 * Kiro's purple, a halo and a little purple light on the ground beneath them. All of them are one set
 * of instanced meshes, so twenty cost what one does.
 *
 * What they do (brainstorm C5: traffic is the agent's reading):
 *   drift    along the pavements, bobbing, near wherever the camera is looking
 *   peek     out of an alley beside a building, look up and down the street, and duck back
 *   gather   a few hover before each building whose files are in the agent's context
 *   carry    when a file enters the context, a ghost carries a glowing page to its building and slips
 *            in through the wall (the side wall while the building is cut open)
 *   scatter  at a compaction they flee from the compacted building and fade; they come back on restore
 * They keep out of the slab before any opened cutaway, away from the Story's two pinned poles (in the
 * world and on the screen), and out of the title shot (streetlife.js hides them there).
 *
 *   const ghosts = new Ghosts(city)    ghosts.group → the scene
 *   ghosts.setNetwork(net)             lanes, footprints and alley spots (street-net.js readNetwork)
 *   ghosts.update(dt, time, env)       env: { count, focus, hideAll, out, context: Map(path → files),
 *                                             open: [building], poles: [{ x, z, r }], camera, pins, reduced }
 *   ghosts.carry(building)             a page for this building
 *   ghosts.scatter([x, z]) / ghosts.comeBack()
 */

export const MAX_GHOSTS = 26;
const KIRO = new THREE.Color("#9b66ff"); // Kiro's purple, as light
const SHEET = new THREE.Color(0.93, 0.91, 0.97);
const PAPER = new THREE.Color(1.4, 1.16, 0.8);

const ghostRamp = (() => {
  const t = new THREE.DataTexture(new Uint8Array([150, 212, 255]), 3, 1, THREE.RedFormat);
  t.minFilter = t.magFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
})();

const U = { uWiggle: { value: 1 }, uHemY: { value: 0.36 }, uPad: { value: 0.9 } };
// the sheet's own toon bands: it shades itself from the sun's direction, in colours that stay below
// bloom's threshold, so no light in the city (the dusk sun, the red moon) and no distance blows it
// out to white
const TOON = {
  uKey: { value: new THREE.Vector3(-0.36, 0.54, 0.76).normalize() },
  uLit: { value: new THREE.Color(0.93, 0.91, 0.97) },
  uMid: { value: new THREE.Color(0.8, 0.77, 0.9) },
  uDark: { value: new THREE.Color(0.6, 0.55, 0.79) },
  uRim: { value: new THREE.Color(0.7, 0.56, 0.98) },
  uTint: { value: new THREE.Color(1, 1, 1) },
};
const NIGHT_TINT = new THREE.Color(0.86, 0.84, 0.97);

/**
 * The sheet's hem ripples, the whole ghost fades, and it folds away before the near plane cuts it.
 * `selfToon`: its colour is its own three toon bands and a purple rim, not the scene's lights.
 */
function sheet(m, key, { selfToon = false } = {}) {
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uNear: SHARED.uNear, uTime: SHARED.uTime, uWiggle: U.uWiggle, uHemY: U.uHemY, uPad: U.uPad });
    if (selfToon) Object.assign(sh.uniforms, TOON);
    sh.vertexShader = sh.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform float uNear, uTime, uWiggle, uHemY, uPad;
        attribute float aPhase;
        attribute float aFade;
        varying float vFade;`
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        vFade = aFade;
        {
          float hem = clamp((uHemY - transformed.y) / uHemY, 0.0, 1.0) * uWiggle;
          float ang = atan(transformed.z, transformed.x);
          transformed.y += sin(ang * 5.0 + uTime * 3.1 + aPhase) * 0.045 * hem;
          transformed.xz *= 1.0 + sin(ang * 3.0 - uTime * 2.3 + aPhase * 1.7) * 0.05 * hem;
        }`
      )
      .replace(
        "#include <project_vertex>",
        `#include <project_vertex>
        {
          vec4 fo = modelViewMatrix * instanceMatrix * vec4(0.0, 0.7, 0.0, 1.0);
          if (aFade < 0.01 || -fo.z < uNear + uPad) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        }`
      );
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vFade;")
      .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.a *= vFade;");
    if (selfToon) {
      sh.fragmentShader = sh.fragmentShader
        .replace("#include <common>", "#include <common>\nuniform vec3 uKey, uLit, uMid, uDark, uRim, uTint;")
        .replace(
          "#include <opaque_fragment>",
          `{
            vec3 key = normalize((viewMatrix * vec4(uKey, 0.0)).xyz);
            float nl = dot(normal, key);
            vec3 c = nl > 0.28 ? uLit : nl > -0.3 ? uMid : uDark;
            // a thin rim of Kiro's purple where the sheet turns away
            float rim = 1.0 - abs(dot(normal, normalize(vViewPosition)));
            c = mix(c, uRim, step(0.8, rim) * 0.55);
            outgoingLight = c * uTint;
          }
          #include <opaque_fragment>`
        );
    }
  };
  m.customProgramCacheKey = () => `streetlife-ghost-${key}`;
  return m;
}

// a small seeded random, so a session's ghosts are the same every run
function rng(seed) {
  let a = seed >>> 0;
  const r = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  r.range = (a, b) => a + (b - a) * r();
  return r;
}

const smooth = (t) => t * t * (3 - 2 * t);
const clamp = THREE.MathUtils.clamp;
const angLerp = (a, b, k) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * k;

/** where the cutaway of an opened building spans along its face (u), with a margin */
function cutSpan(b) {
  const f = b.frame, it = b.interior;
  const u0 = it ? it.uStart : f.uMin, u1 = it ? it.uStart + it.width : f.uMax;
  return [u0 - 1.2, u1 + 1.2];
}
/** a point in a building's facade frame: u along it, w into it (negative: in front) */
function toFrame(f, x, z) {
  const px = x - f.origin.x, pz = z - f.origin.z;
  return { u: px * f.right.x + pz * f.right.z, w: -(px * f.out.x + pz * f.out.z) };
}

export class Ghosts {
  constructor(city, { reduced = false } = {}) {
    this.city = city;
    this.reduced = reduced;
    this.r = rng(20261031);
    this.group = new THREE.Group();
    this.group.name = "streetlife:ghosts";
    const G = makeKiroGhostGeometry();
    this.height = G.height;
    U.uHemY.value = G.hemY;
    const n = MAX_GHOSTS;
    const attr = (size, fill = 0) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(n * size).fill(fill), size);
      a.setUsage(THREE.DynamicDrawUsage);
      return a;
    };
    this.aPhase = new THREE.InstancedBufferAttribute(Float32Array.from({ length: n }, (_, i) => i * 2.399), 1);
    this.aFade = attr(1);
    this.aGlow = attr(1);
    this.aGround = attr(1);
    this.aPaper = attr(1);
    const withAttrs = (g, a) => {
      for (const [k, v] of Object.entries(a)) g.setAttribute(k, v);
      return g;
    };
    const sheetAttrs = { aPhase: this.aPhase, aFade: this.aFade };
    const mk = (geo, mat, name, order = 0) => {
      const m = new THREE.InstancedMesh(geo, mat, n);
      m.name = `streetlife:ghost:${name}`;
      m.frustumCulled = false;
      m.renderOrder = order;
      m.count = n;
      this.group.add(m);
      return m;
    };
    // transparent: they fade, and the shadow pass leaves them out (they move every frame)
    this.body = mk(withAttrs(G.body, sheetAttrs), sheet(new THREE.MeshToonMaterial({ color: SHEET, gradientMap: ghostRamp, side: THREE.DoubleSide, transparent: true }), "body", { selfToon: true }), "body", 3);
    if (city.sun) TOON.uKey.value.copy(city.sun.position).normalize();
    this.hull = mk(withAttrs(G.hull, sheetAttrs), sheet(new THREE.MeshBasicMaterial({ color: INK, side: THREE.BackSide, transparent: true }), "ink"), "ink", 2);
    this.eyes = mk(withAttrs(G.eyes, sheetAttrs), sheet(new THREE.MeshBasicMaterial({ color: INK, transparent: true }), "eyes"), "eyes", 4);
    this.body.material.name = "KiroGhost";
    this.halo = mk(withAttrs(haloGeometry(), { aLevel: this.aGlow }), haloMaterial({ local: new THREE.Vector3(0, 0.72, 0), size: 1.0, color: KIRO, strength: 0.2, pull: 0, pad: 0.9, name: "KiroGhostHalo" }), "halo", 6);
    const disc = { pos: [], off: [], idx: [] };
    poolQuad(disc, -1, 1, -1, 1, 0, 0, 0);
    this.ground = mk(withAttrs(poolGeometry(disc), { aLevel: this.aGround }), poolMaterial({ color: KIRO, strength: 0.3, radius: 1, name: "KiroGhostGlow" }), "ground", 1);
    // the page a ghost carries: lit, so bloom takes it
    const page = new THREE.BoxGeometry(0.3, 0.38, 0.016);
    this.paper = mk(page, new THREE.MeshBasicMaterial({ color: PAPER }), "page", 5);
    this.paperHalo = mk(withAttrs(haloGeometry(), { aLevel: this.aPaper }), haloMaterial({ size: 0.6, color: PAPER.clone().multiplyScalar(0.75), strength: 0.6, pull: 0.25, pad: 0.6, name: "KiroPageHalo" }), "pageHalo", 7);

    this.list = Array.from({ length: n }, (_, i) => ({
      i, mode: "away", timer: 0.2 + i * 0.12, fade: 0, want: 0, x: 0, y: 0.4, z: 0, gy: 0.4, yaw: 0, lean: 0,
      s: 0.95 + 0.3 * this.r(), phase: i * 2.399, ox: 0, oz: 0, lane: -1, t: 0, dir: 1, speed: 1, paper: 0, squeeze: 1,
    }));
    this.lanes = [];
    this.spots = [];
    this.vis = 1;
    this.m4 = new THREE.Matrix4();
    this.q = new THREE.Quaternion();
    this.e = new THREE.Euler(0, 0, 0, "YXZ");
    this.v = new THREE.Vector3();
    this.sc = new THREE.Vector3();
    this.zero = new THREE.Matrix4().makeScale(0, 0, 0);
  }

  /** the street network: lanes to drift along, alleys to peek from */
  setNetwork(net) {
    this.net = net;
    this.lanes = net.lanes.map((l) => {
      const len = Math.hypot(l.b[0] - l.a[0], l.b[1] - l.a[1]);
      return { ...l, len, dx: (l.b[0] - l.a[0]) / len, dz: (l.b[1] - l.a[1]) / len };
    }).filter((l) => l.len >= 6);
    // alleys: just beside a building's front corners, a step back from the street
    const free = (p) => !net.footprints.at(p.x, p.z, 0.45);
    this.spots = [];
    for (const b of this.city.list ?? []) {
      const f = b.frame;
      if (!f) continue;
      for (const s of [-1, 1]) {
        const u = s > 0 ? f.uMax + 0.8 : f.uMin - 0.8;
        const hide = f.toWorld(u, 0, 1.3), edge = f.toWorld(u, 0, -0.35);
        if (!free(hide) || !free(edge) || !free(f.toWorld(u, 0, 0.5))) continue;
        const y = net.isRoad(edge.x, edge.z) ? 0.03 : 0.4;
        this.spots.push({ b, hx: hide.x, hz: hide.z, ex: edge.x, ez: edge.z, y, yaw: Math.atan2(f.out.x, f.out.z), busy: null });
      }
    }
    // the lanes are new: whoever drifts takes the nearest one from where it floats now
    for (const g of this.list) if (g.mode === "drift") this.toLane(g);
  }

  /** a lane, likelier the nearer it is to where the camera looks */
  pickLane(focus) {
    if (!this.lanes.length) return -1;
    let total = 0;
    const w = this.lanes.map((l) => {
      const mx = (l.a[0] + l.b[0]) / 2, mz = (l.a[1] + l.b[1]) / 2;
      const d = focus ? Math.max(0, Math.hypot(mx - focus.x, mz - focus.z) - l.len / 2) : 0;
      const v = Math.min(l.len, 40) / (1 + (d / 45) ** 2);
      total += v;
      return v;
    });
    let k = this.r() * total;
    for (let i = 0; i < w.length; i++) if ((k -= w[i]) <= 0) return i;
    return w.length - 1;
  }

  spawn(g, focus) {
    const li = this.pickLane(focus);
    if (li < 0) return;
    const l = this.lanes[li];
    Object.assign(g, { mode: "drift", lane: li, t: this.r.range(1, l.len - 1), dir: this.r() < 0.5 ? 1 : -1, speed: this.r.range(0.7, 1.35), want: 1, timer: this.r.range(7, 16), gy: l.y });
    g.x = l.a[0] + l.dx * g.t;
    g.z = l.a[1] + l.dz * g.t;
    g.yaw = Math.atan2(l.dx * g.dir, l.dz * g.dir);
    g.ox = g.oz = 0;
    g.squeeze = 1;
    g.paper = 0;
  }

  /** fade out and wait `wait` seconds (Infinity: until comeBack) */
  leave(g, wait) {
    g.mode = "leaving";
    g.want = 0;
    g.timer = wait;
    if (g.spot) g.spot.busy = null;
    g.spot = null;
    g.gather = null;
  }

  /** a ghost carries a page to building `b` and slips in */
  carry(b) {
    if (!b?.frame || this.out) return;
    const live = this.list.slice(0, this.count ?? MAX_GHOSTS);
    if (live.filter((g) => g.mode === "carry" || g.mode === "slip").length >= 5) return;
    const f = b.frame;
    // the way in: the front door; while the building is cut open, its side wall (its cutaway stays clear)
    const open = b.cut > 0.01;
    let door, into;
    const foot = this.net?.footprints;
    const freeAt = (p) => !foot?.at(p.x, p.z, 0.3);
    if (open) {
      const w = Math.min(2.6, f.depth * 0.35);
      const R = f.toWorld(f.uMax + 0.35, 0, w), L = f.toWorld(f.uMin - 0.35, 0, w);
      const pick = freeAt(R) ? [R, -1] : freeAt(L) ? [L, 1] : null;
      if (pick) {
        door = pick[0];
        into = f.right.clone().multiplyScalar(pick[1]);
      } else {
        const [a, c] = cutSpan(b);
        door = f.toWorld(a - 0.2 > f.uMin + 0.5 ? a - 0.2 : c + 0.2, 0, -0.15);
        into = f.out.clone().negate();
      }
    } else {
      door = f.toWorld((f.uMin + f.uMax) / 2, 0, -0.15);
      into = f.out.clone().negate();
    }
    const gy = this.net?.isRoad(door.x - into.x, door.z - into.z) ? 0.03 : 0.4;
    // the nearest ghost that is about; one far away is replaced by one that appears up the street
    let best = null, bd = Infinity;
    for (const g of live) {
      if (!["drift", "peek", "gather"].includes(g.mode) || g.fade < 0.5) continue;
      const d = Math.hypot(g.x - door.x, g.z - door.z);
      if (d < bd) (best = g), (bd = d);
    }
    if (!best || bd > 55) {
      best = live.find((g) => g.mode === "away" || g.mode === "leaving") ?? best;
      if (!best) return;
      const side = this.r() < 0.5 ? -1 : 1;
      const out = f.out, right = f.right;
      best.x = door.x + out.x * 7 + right.x * side * 11;
      best.z = door.z + out.z * 7 + right.z * side * 11;
      best.gy = gy;
      best.fade = 0;
    }
    if (best.spot) best.spot.busy = null;
    best.spot = null;
    best.gather = null;
    const d = Math.hypot(best.x - door.x, best.z - door.z);
    Object.assign(best, {
      mode: "carry", want: 1, paper: 0, squeeze: 1,
      from: [best.x, best.gy, best.z], to: [door.x, gy, door.z], into, k: 0, dur: clamp(d / 4.2, 1.1, 4), building: b,
    });
  }

  /** a compaction: everyone flees the compacted building */
  scatter(origin) {
    this.out = true;
    for (const g of this.list) {
      if (g.mode === "away" || g.fade < 0.02) {
        g.mode = "away";
        g.timer = Infinity;
        continue;
      }
      let dx = g.x - origin[0], dz = g.z - origin[1];
      const d = Math.hypot(dx, dz) || 1;
      dx /= d;
      dz /= d;
      if (g.spot) g.spot.busy = null;
      Object.assign(g, { mode: "scatter", vx: dx * this.r.range(5, 8.5), vz: dz * this.r.range(5, 8.5), vy: this.r.range(0.8, 1.8), timer: this.r.range(1.1, 1.7), want: 0, paper: 0, spot: null, gather: null });
      g.yaw = Math.atan2(dx, dz);
    }
  }

  /** the lights are back: the ghosts drift back in, one by one */
  comeBack() {
    this.out = false;
    for (const g of this.list) if (g.mode === "away" || g.mode === "scatter") g.timer = this.r.range(0.4, 3.2);
  }

  update(dt, time, env) {
    const n = (this.count = clamp(Math.round(env.count ?? 12), 0, MAX_GHOSTS));
    const reduced = env.reduced;
    U.uWiggle.value = reduced ? 0 : 1;
    U.uPad.value = this.pad ?? 0.9;
    this.vis = THREE.MathUtils.lerp(this.vis, env.hideAll ? 0 : 1, 1 - Math.exp(-dt * (env.hideAll ? 14 : 3)));
    if (env.hideAll && this.vis < 0.01) this.vis = 0;
    // who gathers where: a few before each building in the context, at most half of everyone
    this.gatherTimer = (this.gatherTimer ?? 0) - dt;
    if (this.gatherTimer <= 0) {
      this.gatherTimer = 1.2;
      this.assignGatherers(env, n);
    }
    for (const g of this.list) {
      if (g.i >= n && g.mode !== "away") this.leave(g, Infinity);
      this.step(g, dt, time, env);
    }
    this.compose(time, { ...env, dt });
  }

  assignGatherers(env, n) {
    const ctx = env.context ?? new Map();
    const want = [];
    for (const [path, files] of ctx) {
      const b = this.city.buildings?.get?.(path);
      if (b?.frame) want.push({ b, k: Math.min(3, files + 1) });
    }
    want.sort((a, b) => b.k - a.k);
    const cap = Math.floor(n * 0.5);
    let used = 0;
    const have = new Map();
    for (const g of this.list) {
      if (g.mode !== "gather") continue;
      const w = want.find((x) => x.b === g.gather.b);
      const c = have.get(g.gather.b) ?? 0;
      if (!w || c >= w.k || used >= cap) {
        g.mode = "drift";
        g.gather = null;
        this.toLane(g);
        continue;
      }
      have.set(g.gather.b, c + 1);
      used++;
    }
    for (const w of want) {
      for (let c = have.get(w.b) ?? 0; c < w.k && used < cap; c++) {
        const p = w.b.frame.toWorld((w.b.frame.uMin + w.b.frame.uMax) / 2, 0, -2);
        let best = null, bd = Infinity;
        for (const g of this.list.slice(0, n)) {
          if (!(g.mode === "drift" || g.mode === "peek" || g.mode === "away") || (g.mode === "away" && (g.timer === Infinity || this.out))) continue;
          const d = g.mode === "away" ? 500 : Math.hypot(g.x - p.x, g.z - p.z);
          if (d < bd) (best = g), (bd = d);
        }
        if (!best) break;
        if (best.spot) best.spot.busy = null;
        best.spot = null;
        best.gather = { b: w.b, slot: c };
        if (best.mode === "away" || bd > 70) {
          // too far to walk: it appears there
          best.x = p.x;
          best.z = p.z;
          best.fade = 0;
        }
        best.mode = "gather";
        best.want = 1;
        used++;
      }
    }
  }

  /** back onto the nearest lane (after gathering or peeking) */
  toLane(g) {
    let best = -1, bd = Infinity, bt = 0;
    this.lanes.forEach((l, i) => {
      const px = g.x - l.a[0], pz = g.z - l.a[1];
      const t = clamp(px * l.dx + pz * l.dz, 0, l.len);
      const d = Math.hypot(l.a[0] + l.dx * t - g.x, l.a[1] + l.dz * t - g.z);
      if (d < bd) (bd = d), (best = i), (bt = t);
    });
    if (best < 0 || bd > 25) return this.leave(g, this.r.range(1, 3));
    Object.assign(g, { lane: best, t: bt, dir: this.r() < 0.5 ? 1 : -1, timer: this.r.range(6, 14), gy: this.lanes[best].y });
  }

  /** a gatherer's place before its building: across the front, or beside the cutaway while it is open */
  slotOf(g, time) {
    const { b, slot } = g.gather;
    const f = b.frame;
    let u, w;
    if (b.cut > 0.01) {
      const [a, c] = cutSpan(b);
      const right = slot % 2 === 0;
      u = right ? c + 1.2 + 1.2 * Math.floor(slot / 2) : a - 1.2 - 1.2 * Math.floor(slot / 2);
      w = -1.1;
    } else {
      const mid = (f.uMin + f.uMax) / 2;
      u = mid + [0, -1.8, 1.8][slot % 3];
      w = -(2.1 + (slot % 2) * 0.5);
    }
    const p = f.toWorld(u, 0, w);
    const wob = this.reduced ? 0 : 0.35;
    p.x += Math.cos(time * 0.45 + g.phase) * wob;
    p.z += Math.sin(time * 0.37 + g.phase * 1.3) * wob;
    return p;
  }

  step(g, dt, time, env) {
    const r = this.r;
    const k = (rate) => 1 - Math.exp(-dt * rate);
    switch (g.mode) {
      case "away": {
        g.want = 0;
        g.timer -= dt;
        if (g.timer <= 0 && !this.out && g.i < this.count) this.spawn(g, env.focus);
        break;
      }
      case "leaving": {
        if (g.fade < 0.02) {
          g.mode = "away";
          g.fade = 0;
        }
        break;
      }
      case "drift": {
        const l = this.lanes[g.lane];
        if (!l) {
          this.leave(g, 0.5);
          break;
        }
        const spd = g.speed * (this.reduced ? 0.5 : 1);
        g.t += g.dir * spd * dt;
        // a lane runs out: turn onto one that meets it, or turn back
        if (g.t < 0 || g.t > l.len) {
          const ex = l.a[0] + l.dx * clamp(g.t, 0, l.len), ez = l.a[1] + l.dz * clamp(g.t, 0, l.len);
          const next = [];
          this.lanes.forEach((o, i) => {
            if (i === g.lane) return;
            if (Math.hypot(o.a[0] - ex, o.a[1] - ez) < 6) next.push([i, 0, 1]);
            if (Math.hypot(o.b[0] - ex, o.b[1] - ez) < 6) next.push([i, o.len, -1]);
          });
          if (next.length && r() < 0.75) {
            const [i, t, dir] = next[Math.floor(r() * next.length)];
            Object.assign(g, { lane: i, t, dir, gy: this.lanes[i].y });
          } else {
            g.t = clamp(g.t, 0, l.len);
            g.dir *= -1;
          }
        }
        const L = this.lanes[g.lane];
        const tx = L.a[0] + L.dx * g.t, tz = L.a[1] + L.dz * g.t;
        g.x += (tx - g.x) * k(6);
        g.z += (tz - g.z) * k(6);
        g.gy = L.y;
        g.yaw = angLerp(g.yaw, Math.atan2(L.dx * g.dir, L.dz * g.dir), k(4));
        g.lean = THREE.MathUtils.lerp(g.lean, 0.06 * spd, k(3));
        // turn back from an opened cutaway's front
        for (const b of env.open) {
          const p = toFrame(b.frame, g.x + L.dx * g.dir * 1.5, g.z + L.dz * g.dir * 1.5);
          const [a, c] = cutSpan(b);
          if (p.w > -7 && p.w < 1 && p.u > a && p.u < c) {
            const here = toFrame(b.frame, g.x, g.z);
            if (!(here.w > -7 && here.w < 1 && here.u > a && here.u < c)) g.dir *= -1;
          }
        }
        g.timer -= dt;
        if (g.timer <= 0) {
          g.timer = r.range(8, 16);
          const far = env.focus && Math.hypot(g.x - env.focus.x, g.z - env.focus.z) > 140;
          const spot = !far && r() < 0.35 ? this.spots.find((s) => !s.busy && Math.hypot(s.ex - g.x, s.ez - g.z) < 30 && !(s.b.cut > 0.01)) : null;
          if (spot) {
            spot.busy = g;
            Object.assign(g, { mode: "peek", spot, k: 0, cycles: r.range(1.5, 3.2), want: 0 });
          } else if (far || r() < 0.15) this.leave(g, r.range(0.5, 2.5));
        }
        break;
      }
      case "peek": {
        // in the alley, out to the corner, a look up and down the street, back in
        const s = g.spot;
        g.k += dt / (this.reduced ? 9 : 6);
        const c = g.k % 1;
        const out = c < 0.25 ? 0 : c < 0.38 ? smooth((c - 0.25) / 0.13) : c < 0.72 ? 1 : c < 0.84 ? 1 - smooth((c - 0.72) / 0.12) : 0;
        g.x = THREE.MathUtils.lerp(s.hx, s.ex, out);
        g.z = THREE.MathUtils.lerp(s.hz, s.ez, out);
        g.gy = s.y;
        g.want = g.k < 0.08 ? 0 : 1; // it appears in the alley, out of sight
        const look = c > 0.42 && c < 0.7 ? Math.sin((c - 0.42) / 0.28 * Math.PI * 2) * 0.7 : 0;
        g.yaw = angLerp(g.yaw, s.yaw + look, k(5));
        g.lean = THREE.MathUtils.lerp(g.lean, out * 0.1, k(4));
        if (g.k > g.cycles || s.b.cut > 0.01) {
          s.busy = null;
          g.spot = null;
          this.leave(g, r.range(0.6, 2.4));
        }
        break;
      }
      case "gather": {
        if (!g.gather?.b?.frame || !this.city.buildings?.get?.(g.gather.b.path)) {
          g.mode = "drift";
          this.toLane(g);
          break;
        }
        const p = this.slotOf(g, time);
        const dx = p.x - g.x, dz = p.z - g.z, d = Math.hypot(dx, dz);
        const step = Math.min(d, (d > 1 ? 3.2 : 1.2) * dt * (this.reduced ? 0.5 : 1) + d * k(1.5));
        if (d > 1e-4) {
          g.x += (dx / d) * step;
          g.z += (dz / d) * step;
        }
        g.gy = this.net?.isRoad(g.x, g.z) ? 0.03 : 0.4;
        // facing the street, or the way it floats while it travels
        const f = g.gather.b.frame;
        const face = d > 1.5 ? Math.atan2(dx, dz) : Math.atan2(f.out.x, f.out.z) + Math.sin(time * 0.6 + g.phase) * 0.35;
        g.yaw = angLerp(g.yaw, face, k(3));
        g.lean = THREE.MathUtils.lerp(g.lean, d > 1.5 ? 0.12 : 0, k(3));
        g.want = 1;
        break;
      }
      case "carry": {
        g.k = Math.min(1, g.k + dt / (g.dur * (this.reduced ? 1.3 : 1)));
        const e = smooth(g.k);
        const [x0, y0, z0] = g.from, [x1, y1, z1] = g.to;
        const px = THREE.MathUtils.lerp(x0, x1, e), pz = THREE.MathUtils.lerp(z0, z1, e);
        g.yaw = angLerp(g.yaw, Math.atan2(x1 - g.x, z1 - g.z), k(6));
        g.x = px;
        g.z = pz;
        g.gy = THREE.MathUtils.lerp(y0, y1, e);
        g.arc = Math.sin(Math.PI * e) * 1.1;
        g.lean = THREE.MathUtils.lerp(g.lean, 0.18, k(4));
        g.paper = Math.min(1, g.paper + dt * 3);
        g.want = 1;
        if (g.k >= 1) Object.assign(g, { mode: "slip", k: 0, arc: 0, yaw: Math.atan2(g.into.x, g.into.z) });
        break;
      }
      case "slip": {
        // through the wall: it narrows and fades as it goes in
        g.k = Math.min(1, g.k + dt / 0.85);
        const e = smooth(g.k);
        g.x = g.to[0] + g.into.x * e * 0.9;
        g.z = g.to[2] + g.into.z * e * 0.9;
        g.squeeze = 1 - 0.55 * e;
        g.want = 0;
        g.fade = Math.min(g.fade, 1 - e);
        g.paper = 1 - e;
        if (g.k >= 1) {
          g.squeeze = 1;
          g.paper = 0;
          g.mode = "away";
          g.fade = 0;
          g.timer = r.range(1.5, 4);
        }
        break;
      }
      case "scatter": {
        g.x += g.vx * dt;
        g.z += g.vz * dt;
        g.gy += g.vy * dt;
        g.lean = THREE.MathUtils.lerp(g.lean, 0.3, k(4));
        g.timer -= dt;
        g.want = 0;
        if (g.timer <= 0 || g.fade < 0.02) {
          g.mode = "away";
          g.fade = 0;
          g.timer = this.out ? Infinity : r.range(0.5, 2.5);
        }
        break;
      }
    }
    // fades: in slowly, out a little quicker
    const fr = g.mode === "scatter" ? 1.6 : g.want > g.fade ? 1.6 : 2.6;
    g.fade = THREE.MathUtils.lerp(g.fade, g.want, k(fr));
    if (g.want === 0 && g.fade < 0.01) g.fade = 0;

    // keep clear: the opened cutaways, the pinned poles (in the world, and on the screen)
    let ox = 0, oz = 0;
    if (g.mode !== "slip" && g.mode !== "scatter") {
      for (const b of env.open) {
        const p = toFrame(b.frame, g.x, g.z);
        const [a, c] = cutSpan(b);
        if (p.w > -7 && p.w < 1 && p.u > a && p.u < c) {
          const du = p.u - a < c - p.u ? a - p.u : c - p.u;
          ox += b.frame.right.x * du;
          oz += b.frame.right.z * du;
        }
      }
      for (const pole of env.poles) {
        const dx = g.x + ox - pole.x, dz = g.z + oz - pole.z, d = Math.hypot(dx, dz);
        if (d < pole.r) {
          const push = (pole.r - d) / Math.max(d, 1e-3);
          ox += dx * push;
          oz += dz * push;
        }
      }
      if (env.pins && env.camera) this.clearOfPins(g, env.camera, (sx, sz) => ((ox += sx), (oz += sz)), ox, oz);
    }
    g.ox = THREE.MathUtils.lerp(g.ox, ox, k(5));
    g.oz = THREE.MathUtils.lerp(g.oz, oz, k(5));
  }

  /** on screen, never in the strips where the Story's two poles stand */
  clearOfPins(g, cam, add, ox, oz) {
    const v = this.v.set(g.x + ox, g.gy + 0.9, g.z + oz).project(cam);
    if (v.z > 1 || v.z < -1) return;
    const u = (v.x + 1) / 2;
    for (const pin of [PIN.left, PIN.right]) {
      const d = u - pin, gap = 0.06;
      if (Math.abs(d) >= gap) continue;
      // metres per unit of u at the ghost's depth
      const depth = this.v.set(g.x + ox, g.gy + 0.9, g.z + oz).sub(cam.position).dot(cam.getWorldDirection(this.sc));
      const perU = 2 * depth * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2) * cam.aspect;
      const shift = (Math.sign(d || 1) * gap - d) * perU;
      const e = cam.matrixWorld.elements; // camera right, level
      const rx = e[0], rz = e[2], rl = Math.hypot(rx, rz) || 1;
      add((rx / rl) * shift, (rz / rl) * shift);
    }
  }

  compose(time, env) {
    const F = this.aFade.array, Gl = this.aGlow.array, Gr = this.aGround.array, Pp = this.aPaper.array;
    const bob = this.reduced ? 0 : 1;
    const cam = env.camera, dir = cam ? cam.getWorldDirection(new THREE.Vector3()) : null;
    const fold = cam ? cam.near + (this.pad ?? 0.9) : -Infinity;
    const k = cam ? 1.4 * cam.projectionMatrix.elements[5] * (env.halfH ?? 360) : 0; // a ghost's height on screen × depth
    let shown = 0;
    for (const g of this.list) {
      let a = g.fade * this.vis;
      const depth = dir ? (g.x + g.ox - cam.position.x) * dir.x + (g.gy + 0.7 - cam.position.y) * dir.y + (g.z + g.oz - cam.position.z) * dir.z : Infinity;
      // folded away by the near plane (the shader does the sheet): its glow goes too
      if (depth < fold) a = 0;
      // out of range: under ~10 px tall it is not drawn at all; its glow only once it is ~25 px
      const px = dir && depth > 0.1 ? (k * g.s) / depth : Infinity;
      if (px < 10) a = 0;
      const glow = smooth(clamp((px - 24) / 16, 0, 1));
      // in the Story, none fills the foreground of a composed shot: close to the lens they fade
      if (env.pins && cam) {
        const d = Math.hypot(g.x + g.ox - cam.position.x, g.gy + 0.7 - cam.position.y, g.z + g.oz - cam.position.z);
        a *= smooth(clamp((d - 9) / 6, 0, 1));
      }
      // and none stands between the lens and an opened cutaway: it fades until the view clears
      const blocked = a > 0.005 && env.blocks?.(g.x + g.ox, g.z + g.oz, g.gy, g.gy + 1.7 * g.s, 0.6 * g.s);
      g.clear = THREE.MathUtils.lerp(g.clear ?? 1, blocked ? 0 : 1, 1 - Math.exp(-(env.dt ?? 1 / 30) * 10));
      a *= g.clear;
      F[g.i] = a;
      if (a < 0.005) {
        for (const m of [this.body, this.hull, this.eyes, this.halo, this.ground, this.paper, this.paperHalo]) m.setMatrixAt(g.i, this.zero);
        Gl[g.i] = Gr[g.i] = Pp[g.i] = 0;
        continue;
      }
      const hover = 0.32 + (g.arc ?? 0) + bob * 0.15 * Math.sin(time * 1.7 + g.phase);
      const x = g.x + g.ox, z = g.z + g.oz, y = g.gy + hover;
      this.e.set(g.lean, g.yaw, bob * 0.05 * Math.sin(time * 1.1 + g.phase * 0.7));
      this.q.setFromEuler(this.e);
      this.m4.compose(this.v.set(x, y, z), this.q, this.sc.set(g.s * g.squeeze, g.s, g.s));
      for (const m of [this.body, this.hull, this.eyes, this.halo]) m.setMatrixAt(g.i, this.m4);
      Gl[g.i] = a * glow * (env.night ? 1.3 : 1);
      shown++;
      // its glow on the ground below, smaller the higher it floats
      const lift = Math.max(0, y - g.gy);
      this.m4.compose(this.v.set(x, g.gy + 0.025, z), this.q.identity(), this.sc.setScalar(g.s * (1.05 - 0.15 * Math.min(1, lift / 2))));
      this.ground.setMatrixAt(g.i, this.m4);
      Gr[g.i] = a * glow * clamp(1.2 - lift * 0.35, 0.2, 1);
      // the page, held out in front at chest height
      const pa = (g.paper ?? 0) * this.vis;
      if (pa > 0.01) {
        this.e.set(g.lean - 0.35, g.yaw, 0.12 * Math.sin(time * 2.3 + g.phase));
        this.q.setFromEuler(this.e);
        const fx = Math.sin(g.yaw), fz = Math.cos(g.yaw);
        this.m4.compose(this.v.set(x + fx * 0.55 * g.s, y + 0.5 * g.s, z + fz * 0.55 * g.s), this.q, this.sc.setScalar(g.s * pa));
        this.paper.setMatrixAt(g.i, this.m4);
        this.paperHalo.setMatrixAt(g.i, this.m4);
        Pp[g.i] = pa;
      } else {
        this.paper.setMatrixAt(g.i, this.zero);
        this.paperHalo.setMatrixAt(g.i, this.zero);
        Pp[g.i] = 0;
      }
    }
    for (const m of [this.body, this.hull, this.eyes, this.halo, this.ground, this.paper, this.paperHalo]) m.instanceMatrix.needsUpdate = true;
    for (const a of [this.aFade, this.aGlow, this.aGround, this.aPaper]) a.needsUpdate = true;
    this.group.visible = shown > 0; // none in range: no draw calls at all
    // under the red moon the sheet cools toward lavender
    TOON.uTint.value.setRGB(1, 1, 1).lerp(NIGHT_TINT, env.nightLevel ?? (env.night ? 1 : 0));
  }
}
