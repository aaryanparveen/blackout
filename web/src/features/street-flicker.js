import * as THREE from "three";

/*
 * Flicker and the blackout's wave on the city's own lights (a helper module, no `create`).
 *
 * city.js and the exterior painter set every light afresh each frame (window colours, the painted
 * materials' levels, the jack-o'-lanterns); this runs after them (a feature's update) and only scales
 * what they set for this frame, so nothing accumulates and nothing shared changes:
 *   - a Blender building's lit windows: a third of its window meshes (in about half the buildings) get
 *     their own clone of its window material, which sputters now and then
 *   - a painted building's own facade materials: in some buildings the windows (uLife) sputter, in
 *     others the electric signs (uAlive) buzz; a material two buildings share is never touched
 *   - a third of the jack-o'-lanterns gutter
 * and, through a compaction, the wave: each building's windows go out when the wave reaches it (held
 * lit until then, though the power is already down) and come back when the restoring wave does.
 *
 *   sputter(t, seed, o)       0..1, deterministic: mostly 1, with irregular bursts of fast flicker
 *   const f = new Flicker(city); f.rebuild()       (again when buildings come or go)
 *   f.apply(time, { reduced, wave: (b) → null | { hold, level } })
 */

const DARK_WINDOW = new THREE.Color(0.024, 0.019, 0.037); // city.js: a window with its light off

const fract = (x) => x - Math.floor(x);
const h1 = (n) => fract(Math.sin(n * 127.1 + 311.7) * 43758.5453);
export const hashStr = (s) => {
  let h = 2166136261;
  for (const ch of String(s)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return (h >>> 0) / 4294967296;
};

/**
 * Irregular sputter: time is cut into windows (`rate` per second); `duty` of them hold a burst of
 * fast flicker for part of the window, down toward `low`. The same (t, seed) always gives the same value.
 */
export function sputter(t, seed, { rate = 0.32, duty = 0.32, low = 0.06, speed = 16, span: most = 0.75 } = {}) {
  const w = t * rate + seed * 17.31;
  const i = Math.floor(w), f = w - i;
  if (h1(i + seed * 101.7) > duty) return 1;
  const span = most * (0.27 + 0.73 * h1(i * 7.3 + 3.1 + seed));
  const start = (1 - span) * h1(i * 3.7 + seed * 9.1);
  if (f < start || f > start + span) return 1;
  const k = Math.floor(t * (speed + 10 * h1(i + 9.2 + seed)));
  const v = h1(k * 13.1 + seed * 7.7);
  return v < 0.5 ? low + 0.3 * v : 0.85 + 0.15 * v;
}

/** the wave's own sputter as a light dies (a → 0) or catches (0 → 1), over `len` seconds before `t = 0` */
export function waveLevel(tau, kind, reduced, seed = 0, len = 0.45) {
  if (kind === "out") {
    if (tau < -len) return 1;
    if (tau >= 0) return 0;
    const x = (tau + len) / len; // 0 → 1
    if (reduced) return 1 - x;
    return h1(Math.floor(tau * 22) * 3.3 + seed * 17) < 0.25 + 0.65 * x ? 0.08 : 1 - 0.3 * x;
  }
  if (tau < -len) return 0;
  if (tau >= 0) return tau < 0.3 && !reduced ? 1 + 0.25 * (1 - tau / 0.3) : 1;
  const x = (tau + len) / len;
  if (reduced) return x;
  return h1(Math.floor(tau * 20) * 5.1 + seed * 13) < 0.3 + 0.6 * x ? 1 : 0.06;
}

export class Flicker {
  constructor(city) {
    this.city = city;
    this.heroes = []; // { b, clones: [{ mesh, mat }], whole, seed }
    this.painted = []; // { b, mats: [m], windows, signs, seed }
    this.pumpkins = [];
    this.snap = new Map(); // building → its window light before the power went
  }

  rebuild() {
    const city = this.city;
    // materials by how many buildings use them: only a building's own are ever scaled
    const users = new Map();
    for (const b of city.list ?? []) for (const m of new Set(b.mats ?? [])) users.set(m, (users.get(m) ?? 0) + 1);
    const known = new Set(this.heroes.map((h) => h.b));
    for (const b of city.list ?? []) {
      if (b.kind !== "hero" || !b.windows || known.has(b)) continue;
      const seed = hashStr(b.path);
      const meshes = [];
      b.node?.traverse((o) => o.isMesh && o.material === b.windows && meshes.push(o));
      const rec = { b, clones: [], whole: false, seed };
      if (meshes.length >= 2 && seed < 0.6) {
        meshes.forEach((mesh, i) => {
          if (hashStr(`${b.path}#${i}`) > 0.34) return;
          const mat = b.windows.clone();
          mat.name = `${b.windows.name || "WindowLit"}:flicker`;
          mesh.material = mat;
          rec.clones.push({ mesh, mat, seed: hashStr(`${b.path}@${i}`) });
        });
      } else if (seed < 0.3) rec.whole = true;
      this.heroes.push(rec);
    }
    this.heroes = this.heroes.filter((h) => city.list.includes(h.b));
    this.painted = [];
    for (const b of city.list ?? []) {
      const mats = [...new Set(b.mats ?? [])].filter((m) => m?.userData?.u?.uLife && users.get(m) === 1);
      if (!mats.length) continue;
      const seed = hashStr(`${b.path}~paint`);
      this.painted.push({ b, mats, windows: seed < 0.2, signs: seed > 0.55 && seed < 0.68, seed });
    }
    this.pumpkins = (city.pumpkins ?? []).filter((p) => p.seed % 3 === 0);
  }

  /**
   * After the city has set its lights for this frame.
   *   wave(b) → null, or { hold: the building's own light level to show (0..1) } while the wave
   *   passes; `snap` is taken from the frames before a blackout
   */
  apply(time, { reduced = false, wave = null, out = false } = {}) {
    const flick = (seed, o) => (reduced ? 1 : sputter(time, seed, o));
    // ── Blender buildings ──
    for (const h of this.heroes) {
      const b = h.b, w = b.windows;
      // what the windows looked like with the power on: the wave holds them there until it arrives
      if (!out && !wave?.(b)) (this.snap.get(b) ?? this.snap.set(b, new THREE.Color()).get(b)).copy(w.color);
      const wv = wave?.(b);
      if (wv) {
        const lit = wv.from === "snap" ? this.snap.get(b) ?? w.color : w.color;
        w.color.copy(DARK_WINDOW).lerp(lit, wv.level);
      }
      if (h.whole) w.color.multiplyScalar(flick(h.seed, { rate: 0.09, duty: 0.3, low: 0.35, span: 0.3 }));
      for (const c of h.clones) {
        c.mat.color.copy(w.color).multiplyScalar(flick(c.seed, { rate: 0.12, duty: 0.35, low: 0.2, span: 0.35 }));
        c.mat.clippingPlanes = w.clippingPlanes;
        c.mat.clipIntersection = w.clipIntersection;
        c.mat.visible = w.visible;
      }
    }
    // ── painted facades ──
    for (const p of this.painted) {
      const wv = wave?.(p.b);
      for (const m of p.mats) {
        const u = m.userData.u;
        if (!out && !wv) m.userData.snapLife = u.uLife.value;
        if (wv) u.uLife.value = (wv.from === "snap" ? m.userData.snapLife ?? 1 : u.uLife.value) * wv.level;
        if (p.windows) u.uLife.value *= flick(p.seed, { rate: 0.09, duty: 0.32, low: 0.25, span: 0.3 });
        if (p.signs) u.uAlive.value *= flick(p.seed + 0.5, { rate: 0.16, duty: 0.3, low: 0.15, speed: 24, span: 0.25 });
      }
    }
    // ── jack-o'-lanterns: a candle gutters ──
    if (!reduced) for (const p of this.pumpkins) p.glow.color.multiplyScalar(sputter(time, p.seed * 0.37 + 0.11, { rate: 0.25, duty: 0.35, low: 0.35, speed: 11 }));
  }
}
