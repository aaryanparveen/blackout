import * as THREE from "three";

/*
 * C4 weather: context pressure. As the context window fills toward the compaction threshold (the
 * street clock's midnight, feature-clock.js), the fog closes in, and in the last stretch a fine
 * drizzle starts: thin painted streaks falling through the shot. It clears after a restore.
 *
 *   pressure  0 below ~45% of the threshold, 1 at midnight: scene.userData.fogPressure (main.js
 *             pulls the fog in with it)
 *   drizzle   from ~70% of the context window; held off while the compaction runs (state.blackout)
 *   clearing  a restore (a rule put back) clears the sky until the meter climbs past where it stood
 *
 * Reads state.meter (0..100, as the clock does). In Explore that is the live ledger's `meter`; the
 * ledger the views get does not carry it yet, so this reads it from data/ledger.json itself when the
 * state has none. The Story's meter drives it in the Story; History has no meter: clear.
 */

const DRIZZLE_FROM = 66, DRIZZLE_FULL = 82; // % of the context window
const N = 1000; // streaks at full drizzle (a telephoto sees all of them at once: keep it fine)

/** A fixed scatter of streaks: x, y, z in 0..1 and a speed jitter, the same drizzle every time. */
const SEEDS = (() => {
  const out = new Float32Array(N * 4);
  let s = 0x9e3779b9;
  const rnd = () => ((s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) | 0) >>> 0) / 4294967296;
  for (let i = 0; i < N * 4; i++) out[i] = rnd();
  return out;
})();

/** The drizzle: one-pixel streaks, bright at the drop and fading up its tail, moved on the CPU. */
function drizzleMesh() {
  const geo = new THREE.BufferGeometry();
  const pos = new THREE.BufferAttribute(new Float32Array(N * 6), 3).setUsage(THREE.DynamicDrawUsage);
  // a pale lavender, the night's paper white seen through the dusk; the tail fades out
  const c = new THREE.Color("#d9cfee");
  const col = new Float32Array(N * 8);
  for (let i = 0; i < N; i++) col.set([c.r, c.g, c.b, 1, c.r, c.g, c.b, 0], i * 8);
  geo.setAttribute("position", pos);
  geo.setAttribute("color", new THREE.BufferAttribute(col, 4));
  geo.setDrawRange(0, 0);
  const mat = new THREE.LineBasicMaterial({
    name: "Drizzle", vertexColors: true, transparent: true, opacity: 0, depthWrite: false,
    // leave the scene's alpha alone: render.js reads alpha < 1 as glow, and drizzle is not glow
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    blendEquationAlpha: THREE.AddEquation, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
  });
  const mesh = new THREE.LineSegments(geo, mat);
  mesh.name = "Feature_Drizzle";
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  mesh.visible = false;
  return mesh;
}

const WIND = new THREE.Vector3(0.16, -1, 0.06).normalize();

/** Move every streak: world-anchored columns wrapped in a box round the shot, falling. */
function fall(mesh, n, { center, size, height, len, speed, time }) {
  const p = mesh.geometry.attributes.position.array;
  for (let i = 0; i < n; i++) {
    const sx = SEEDS[i * 4], sy = SEEDS[i * 4 + 1], sz = SEEDS[i * 4 + 2], sw = SEEDS[i * 4 + 3];
    const wrap = (v) => v - Math.floor(v);
    const x = center.x + (wrap((sx * size - center.x) / size) - 0.5) * size;
    const z = center.z + (wrap((sz * size - center.z) / size) - 0.5) * size;
    const y = wrap(sy - (time * speed * (0.8 + 0.4 * sw)) / height) * height;
    const l = len * (0.7 + 0.6 * sw);
    const o = i * 6;
    p[o] = x; p[o + 1] = y; p[o + 2] = z;
    p[o + 3] = x - WIND.x * l; p[o + 4] = y - WIND.y * l; p[o + 5] = z - WIND.z * l;
  }
  mesh.geometry.attributes.position.needsUpdate = true;
  mesh.geometry.setDrawRange(0, n * 2);
}

/** Rules put back so far: a rise means a restore just happened. */
function restores(rules) {
  let n = 0;
  if (Array.isArray(rules)) for (const r of rules) n += (r.history ?? []).filter((h) => h.state === "restored").length || (r.state === "restored" ? 1 : 0);
  else if (rules) for (const k in rules) if (rules[k] === "restored") n++;
  return n;
}

export function create(ctx) {
  const { scene, director, base } = ctx;
  const threshold = ctx.city?.clock?.threshold ?? 85;
  const rain = drizzleMesh();
  scene.add(rain);
  const st = { p: 0, d: 0, rawMeter: null, liveRestores: null, storyRestores: null, clearAt: null };
  let fetching = false;

  /** data/ledger.json's own meter (the views' ledger drops fields it does not know yet). */
  async function readMeter() {
    if (fetching) return;
    fetching = true;
    try {
      const r = await fetch(`${base}data/ledger.json`, { cache: "no-cache" });
      const j = r.ok ? await r.json() : null;
      st.rawMeter = Number.isFinite(+j?.meter) ? +j.meter : null;
    } catch {
      st.rawMeter = null;
    } finally {
      fetching = false;
    }
  }

  /** A restore clears the weather until the context climbs past where it stood. */
  function restored(meter) {
    st.clearAt = Number.isFinite(meter) ? meter : 0;
  }

  return {
    onLedger(l) {
      if (Number.isFinite(l?.meter)) st.rawMeter = l.meter;
      else readMeter();
      const n = restores(l?.rules);
      if (st.liveRestores != null && n > st.liveRestores && ctx.tab === "explore") restored(Number.isFinite(l?.meter) ? l.meter : st.rawMeter);
      st.liveRestores = n;
    },
    onTab(name) {
      // a new view starts from its own sky
      st.clearAt = null;
      if (name !== "story") st.storyRestores = null;
    },
    update(state, dt, time) {
      let meter = null;
      if (ctx.tab === "story") {
        meter = Number.isFinite(state?.meter) ? state.meter : null;
        const n = restores(state?.rules);
        if (st.storyRestores != null && n > st.storyRestores) restored(meter);
        // a seek back to before the restore: the sky is the script's again
        if (st.storyRestores != null && n < st.storyRestores) st.clearAt = null;
        st.storyRestores = n;
      } else if (ctx.tab === "explore") {
        meter = Number.isFinite(state?.meter) ? state.meter : st.rawMeter;
      }
      if (st.clearAt != null && (meter == null || meter > st.clearAt + 3)) st.clearAt = null;
      const clear = st.clearAt != null;

      // pressure: the share of the way to midnight, from about half way
      const r = meter == null ? 0 : meter / threshold;
      const p = clear ? 0 : THREE.MathUtils.smoothstep(r, 0.45, 0.98);
      st.p += (p - st.p) * (1 - Math.exp(-dt * (p > st.p ? 0.9 : 1.6)));
      scene.userData.fogPressure = st.p;

      const d = clear || state?.blackout || meter == null ? 0 : THREE.MathUtils.smoothstep(meter, DRIZZLE_FROM, DRIZZLE_FULL);
      st.d += (d - st.d) * (1 - Math.exp(-dt * (d > st.d ? 0.7 : 2.2)));
      rain.visible = st.d > 0.01;
      if (!rain.visible) return;

      // the box of drizzle follows the shot: as wide as the frame, from the ground to above its top
      const v = director.s;
      const frameH = Math.max(4, v.frameH);
      fall(rain, Math.round(N * (0.25 + 0.75 * st.d)), {
        center: v.target,
        size: THREE.MathUtils.clamp(frameH * 2.2, 10, 420),
        height: Math.max(12, v.target.y + frameH * 0.9),
        len: frameH * 0.024,
        speed: frameH * 0.55,
        time,
      });
      rain.material.opacity = 0.38 * Math.min(1, st.d * 1.4);
    },
  };
}
