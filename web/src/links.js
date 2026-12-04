import * as THREE from "three";
import { INK } from "./materials.js";

/*
 * Import wires: one sagging cable per strand between two rooftop poles. Busier routes get
 * more strands (3+ imports: one, 6+: two, 15+: three). When the agent follows an import,
 * current runs along the cable as moving dashes of light.
 *
 * Scale (CONTRACTS 2e: a monorepo maps tens of thousands of routes). A hard cap: only the MAX_DRAWN
 * heaviest routes are strung, all of them in one merged mesh, built once (a small repo, under the
 * cap, gets every route). Any other route is strung only while it carries current (the open
 * building's own, LIVE_MAX at most), its cable and glow built the first time it lights.
 *
 * A building open (state.open): the camera is close in front of its cutaway, so every other wire goes,
 * its own stay, thin, and no cable is drawn between the camera and its facade (nor within a few
 * metres of the lens in any view): a cable's fragments nearer than the cut are dropped.
 *
 *   buildLinks(links, roofs) → { group, items }   updateLinks(links, state, dt)
 *   items: [{ id, a, b, n, on, current: [{ glow, mat, tex, curve }] }]: a strand's glow and mat are
 *   stand-ins until it first lights (glow.geometry.parameters.path is its curve either way)
 */

const MAX_DRAWN = 40; // routes strung as cables, the heaviest; the rest only while they carry current
const LIVE_MAX = 10; // routes that carry current at once (the open building's heaviest)
const LENS = 4; // metres before the lens no cable is drawn

/**
 * Drop a cable's fragments nearer the camera than `cut.value` (view depth, metres). Shared by the
 * merged cables, the lit routes' own cables and their glow.
 */
function cutAware(m, cut) {
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uCut = cut;
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", `#include <common>
varying float vCutDepth;`)
      .replace("#include <project_vertex>", `#include <project_vertex>
vCutDepth = -mvPosition.z;`);
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", `#include <common>
varying float vCutDepth;
uniform float uCut;`)
      .replace("#include <clipping_planes_fragment>", `#include <clipping_planes_fragment>
if (vCutDepth < uCut) discard;`);
  };
  m.customProgramCacheKey = () => "link-cut";
  return m;
}

const dashTexture = (() => {
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 4;
  const g = c.getContext("2d");
  const grad = g.createLinearGradient(0, 0, 64, 0);
  grad.addColorStop(0, "rgba(255,255,255,0)");
  grad.addColorStop(0.55, "rgba(255,255,255,0)");
  grad.addColorStop(0.82, "rgba(255,255,255,1)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 4);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  return t;
})();

/** a sagging cable from a to b: `sag` metres at the middle (the street's wires use it too) */
export function catenary(a, b, sag, n = 48) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const p = new THREE.Vector3().lerpVectors(a, b, t);
    p.y -= sag * 4 * t * (1 - t);
    pts.push(p);
  }
  return new THREE.CatmullRomCurve3(pts);
}

const _t = new THREE.Vector3(), _s = new THREE.Vector3(), _u = new THREE.Vector3(), _q = new THREE.Vector3(), _q2 = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
/**
 * A sagging cable from a to b as a thin tube, written straight into P (positions) and I (indices):
 * `seg` pieces, `radial` sides. Much cheaper than a TubeGeometry, for thousands of wires.
 */
export function cableInto(P, I, a, b, sag, { seg = 12, radius = 0.07, radial = 3 } = {}) {
  const base = P.length / 3;
  const at = (t, out) => out.lerpVectors(a, b, t).setY(THREE.MathUtils.lerp(a.y, b.y, t) - sag * 4 * t * (1 - t));
  for (let i = 0; i <= seg; i++) {
    const t = i / seg;
    at(t, _q);
    at(Math.min(1, t + 0.01), _q2);
    _t.subVectors(_q2, _q);
    if (t >= 1) at(t - 0.01, _q2), _t.subVectors(_q, _q2);
    _t.normalize();
    _s.crossVectors(_t, UP);
    if (_s.lengthSq() < 1e-8) _s.set(1, 0, 0);
    _s.normalize();
    _u.crossVectors(_s, _t).normalize();
    for (let k = 0; k < radial; k++) {
      const th = (k / radial) * Math.PI * 2;
      const c = Math.cos(th) * radius, s = Math.sin(th) * radius;
      P.push(_q.x + _s.x * c + _u.x * s, _q.y + _s.y * c + _u.y * s, _q.z + _s.z * c + _u.z * s);
    }
  }
  for (let i = 0; i < seg; i++) {
    for (let k = 0; k < radial; k++) {
      const a0 = base + i * radial + k, a1 = base + i * radial + ((k + 1) % radial);
      const b0 = a0 + radial, b1 = a1 + radial;
      I.push(a0, b0, a1, a1, b0, b1);
    }
  }
}

/** a route's strands: where they hang (their ends and sag) */
function strandsOf(ra, rb, n) {
  const strands = n >= 15 ? 3 : n >= 6 ? 2 : 1;
  const dist = ra.anchor.distanceTo(rb.anchor);
  const sag = 1.2 + dist * 0.07;
  const sideA = new THREE.Vector3(Math.cos(ra.armYaw), 0, -Math.sin(ra.armYaw));
  const sideB = new THREE.Vector3(Math.cos(rb.armYaw), 0, -Math.sin(rb.armYaw));
  const out = [];
  for (let k = 0; k < strands; k++) {
    const off = (k - (strands - 1) / 2) * 0.55;
    out.push({ a: ra.anchor.clone().addScaledVector(sideA, off), b: rb.anchor.clone().addScaledVector(sideB, off), sag: sag + k * 0.25, dist });
  }
  return out;
}

/**
 * @param links  [[folderA, folderB, imports]] (city.json `links`, folder paths)
 * @param roofs  folder path → { anchor, armYaw } (a Map or a plain object): the poles
 * Each item's id is `${a}-${b}`; state.links lists the ids that carry current.
 */
export function buildLinks(links, roofs) {
  const group = new THREE.Group();
  group.name = "links";
  // the view: whether a building is open (its facade's frame, from its roof) and the cut it makes
  const view = { focus: false, faces: [], cut: { value: LENS } };
  const inkMat = cutAware(new THREE.MeshBasicMaterial({ color: INK }), view.cut);
  inkMat.name = "LinkInk";
  /** the cut for this camera: a few metres off the lens; past the open building's facade when one is */
  let cutAt = -1;
  const setCut = (renderer, camera) => {
    const f = renderer.info.render.frame;
    if (f === cutAt) return;
    cutAt = f;
    let cut = LENS;
    if (view.faces.length) {
      const fwd = _q.set(0, 0, -1).transformDirection(camera.matrixWorld);
      for (const face of view.faces) {
        const d = _q2.copy(face.origin).sub(camera.position).dot(fwd);
        if (d > 0) cut = Math.max(cut, d + 0.3); // nothing on the camera's side of the facade
      }
    }
    view.cut.value = cut;
  };
  const items = [];
  const byId = new Map();
  const roof = (k) => (roofs instanceof Map ? roofs.get(k) : roofs[k]);
  const sorted = [...links].sort((x, y) => (y[2] ?? 0) - (x[2] ?? 0));
  const P = [], I = [];
  const all = { P, I, items: [] };
  for (const [a, b, n] of sorted) {
    const ra = roof(a), rb = roof(b);
    if (!ra?.anchor || !rb?.anchor) continue;
    const strands = strandsOf(ra, rb, n);
    const item = { id: `${a}-${b}`, a, b, n, current: [], on: 0, strands, cell: null, range: null, hidden: false };
    // a strand's current: stand-ins until it first lights (pulses.js reads the curve; history.js its material)
    for (const s of strands) item.current.push(strand(item, s));
    items.push(item);
    byId.set(item.id, item);
    if (!byId.has(`${b}-${a}`)) byId.set(`${b}-${a}`, item);
    if (items.length > MAX_DRAWN) continue;
    const j0 = I.length;
    for (const s of strands) cableInto(P, I, s.a, s.b, s.sag, { seg: THREE.MathUtils.clamp(Math.round(s.dist / 7), 5, 16), radius: 0.055 });
    item.cell = all;
    item.range = [j0, I.length];
    all.items.push(item);
  }
  // the strung routes, one mesh, built once; a building open: only its own routes (lit, on their own meshes)
  if (I.length) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
    g.setIndex(P.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(I, 1) : new THREE.Uint16BufferAttribute(I, 1));
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, inkMat);
    m.name = "links:main";
    const n = I.length;
    m.onBeforeRender = (renderer, scene, camera) => {
      setCut(renderer, camera);
      g.setDrawRange(0, view.focus ? 0 : n);
    };
    all.mesh = m;
    all.index = g.index;
    group.add(m);
  }
  const cells = new Map([["main", all]]);

  function strand(item, s) {
    const st = { s, curve: null, _glow: null, _mat: null, _tex: null, ink: null, standIn: { visible: true } };
    const curve = () => (st.curve ??= catenary(s.a, s.b, s.sag));
    return Object.defineProperties(st, {
      // the real glow once lit; until then something that answers what others read of it
      glow: { get: () => st._glow ?? { geometry: { parameters: { get path() { return curve(); } } } } },
      mat: { get: () => st._mat ?? st.standIn },
      tex: { get: () => st._tex },
      build: {
        value() {
          if (st._glow) return;
          const c = curve();
          const tex = dashTexture.clone();
          tex.repeat.x = Math.max(1, s.dist / 7);
          tex.offset.x = Math.random();
          const mat = cutAware(new THREE.MeshBasicMaterial({
            color: new THREE.Color(1.25, 0.5, 0.14), map: tex, transparent: true, opacity: 0,
            blending: THREE.AdditiveBlending, depthWrite: false,
          }), view.cut);
          mat.visible = st.standIn.visible;
          // its own cable, then its glow, side by side in the group (history.js hides the pair); thin
          const ink = new THREE.Mesh(new THREE.TubeGeometry(c, 48, 0.035, 5), inkMat);
          const glow = new THREE.Mesh(new THREE.TubeGeometry(c, 48, 0.055, 6), mat);
          ink.onBeforeRender = glow.onBeforeRender = setCut;
          glow.visible = ink.visible = false;
          group.add(ink, glow);
          Object.assign(st, { _glow: glow, _mat: mat, _tex: tex, ink });
        },
      },
    });
  }

  return { group, items, byId, cells, active: new Set(), view, roof };
}

/** hide (or show again) one route's cable in its cell's merged mesh */
function setHidden(item, hidden) {
  if (item.hidden === hidden || !item.cell?.index) return;
  item.hidden = hidden;
  const idx = item.cell.index, [i0, i1] = item.range;
  item.saved ??= Array.from(idx.array.subarray(i0, i1));
  for (let i = i0; i < i1; i++) idx.array[i] = hidden ? idx.array[i0] : item.saved[i - i0];
  idx.addUpdateRange(i0, i1 - i0);
  idx.needsUpdate = true;
}

export function updateLinks(links, state, dt) {
  // a building open: its facade (from its roof's frame) sets the cut, the other wires go
  if (links.view) {
    const faces = links.view.faces;
    faces.length = 0;
    for (const p in state.open ?? {}) {
      if (!state.open[p]) continue;
      const face = links.roof?.(p)?.face;
      if (face) faces.push(face);
    }
    links.view.focus = faces.length > 0 || Object.keys(state.open ?? {}).some((p) => state.open[p]);
  }
  let want = new Set();
  for (const id of state.links ?? []) {
    const it = links.byId?.get(id);
    if (it) want.add(it);
  }
  if (want.size > LIVE_MAX) want = new Set([...want].sort((x, y) => y.n - x.n).slice(0, LIVE_MAX));
  const active = links.active ?? (links.active = new Set());
  for (const it of want) active.add(it);
  const k = 1 - Math.exp(-dt * 4);
  for (const l of active) {
    const on = want.has(l) ? 1 : 0;
    l.on = THREE.MathUtils.lerp(l.on, on, k);
    if (on) for (const c of l.current) c.build?.();
    for (const c of l.current) {
      if (!c._glow) continue;
      c._glow.visible = l.on > 0.01;
      c._mat.opacity = l.on;
      c._tex.offset.x -= dt * 0.9;
    }
    // while lit, a route's own cable stands in for its merged one
    for (const c of l.current) if (c.ink) c.ink.visible = l.on > 0.01;
    setHidden(l, l.on > 0.01 && !!l.current[0]?.ink);
    if (!on && l.on < 0.002) {
      l.on = 0;
      for (const c of l.current) {
        if (c._glow) c._glow.visible = false;
        if (c.ink) c.ink.visible = false;
      }
      setHidden(l, false);
      active.delete(l);
    }
  }
}
