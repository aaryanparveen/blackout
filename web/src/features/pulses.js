import * as THREE from "three";

/*
 * K5 hook pulses: every time a hook changes the ledger, a bead of light runs along the import wires
 * (city.links) to the building it touched, and flashes on arrival. A building no wire reaches gets
 * its pulse up from the street instead, from the pavement in front of its facade to its roof.
 *
 *   a rule filed (Prompt Submit)        amber, the colour of a lit rule
 *   a file in context (Post Tool Use)   Kiro's violet
 *   a compaction checked                pale, to every building whose rules it checked
 *   a rule restored (Post Compaction)   the restored green
 *   a rule broken (Agent Stop)          red
 *
 * Explore only, from the live ledger: the first ledger is the starting point, and a ledger that
 * changes while another view is up becomes the new starting point silently. At most a dozen pulses
 * per change, staggered, so a burst still reads as one wave.
 */

// a touch over 1 so the bloom catches them, not so far over that they burn out to white
const COLORS = {
  filed: new THREE.Color(1.45, 0.78, 0.16),
  touched: new THREE.Color(0.78, 0.52, 1.5),
  checked: new THREE.Color(1.15, 1.05, 1.4),
  restored: new THREE.Color(0.3, 1.4, 0.98),
  broken: new THREE.Color(1.65, 0.14, 0.1),
};
const MAX_PER_CHANGE = 12;
const TRAIL = 7; // beads behind the head
const POOL = 24; // pulses in flight at once

/** What the pulses compare between two ledgers. */
function snapshot(l, city) {
  const rules = new Map();
  for (const r of l?.rules ?? []) rules.set(String(r.id), { state: r.state, folder: r.folder });
  const files = new Set(l?.context ?? []);
  return { rules, files, compactions: l?.compactions?.length ?? 0, violations: l?.violations?.length ?? 0, city };
}

/** The hook events between two snapshots: [{ kind, path }], one per building and kind. */
function changes(prev, next, l, city) {
  const out = [];
  const seen = new Set();
  const add = (kind, folder) => {
    const b = folder && (city.buildings.get(folder) ?? city.folderOf?.(folder));
    if (!b?.path || seen.has(`${kind}:${b.path}`)) return;
    seen.add(`${kind}:${b.path}`);
    out.push({ kind, path: b.path });
  };
  for (const [id, r] of next.rules) {
    const was = prev.rules.get(id);
    if (!was) add("filed", r.folder);
    else if (was.state !== r.state) {
      if (r.state === "restored") add("restored", r.folder);
      else if (r.state === "broken") add("broken", r.folder);
      else if (r.state === "lost" || r.state === "weak") add("checked", r.folder);
      else add("filed", r.folder);
    }
  }
  for (const c of (l?.compactions ?? []).slice(prev.compactions)) {
    for (const id of [...(c.lost ?? []), ...(c.weak ?? []), ...(c.kept ?? [])]) add("checked", next.rules.get(String(id))?.folder);
    for (const id of c.restored ?? []) add("restored", next.rules.get(String(id))?.folder);
  }
  for (const v of (l?.violations ?? []).slice(prev.violations)) add("broken", next.rules.get(String(v.rule))?.folder);
  for (const f of next.files) if (!prev.files.has(f)) add("touched", city.folderOfFile?.(city.fileKey?.(f) ?? f)?.path);
  // the loud ones first: a broken rule, then restores, then the rest in the order they came
  const rank = { broken: 0, restored: 1, checked: 2, filed: 3, touched: 4 };
  return out.sort((a, b) => rank[a.kind] - rank[b.kind]).slice(0, MAX_PER_CHANGE);
}

export function create(ctx) {
  const { scene, camera, city } = ctx;
  if (!city?.links?.items) return null;

  // every bead of every pulse: one instanced mesh, coloured per bead (bright enough to bloom)
  const beads = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshBasicMaterial({ color: 0xffffff }), POOL * (TRAIL + 1));
  beads.name = "Feature_Pulses";
  beads.frustumCulled = false;
  beads.count = 0;
  beads.setColorAt(0, new THREE.Color());
  scene.add(beads);
  // the flash on arrival: a ring that opens and fades, facing the camera
  const rings = Array.from({ length: 8 }, () => {
    const m = new THREE.Mesh(new THREE.RingGeometry(0.72, 1, 40), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    m.visible = false;
    m.userData.t = 1;
    m.frustumCulled = false;
    scene.add(m);
    return m;
  });

  const flying = [];
  let prev = null, last = null;

  /** The wire into a building: the one from where the last pulse landed if there is one, else the busiest. */
  function route(path) {
    const wires = city.links.items.filter((w) => (w.a === path || w.b === path) && w.current?.[0]?.glow?.geometry?.parameters?.path);
    if (wires.length) {
      const w = wires.find((x) => x.a === last || x.b === last) ?? wires.sort((x, y) => y.n - x.n)[0];
      const curve = w.current[0].glow.geometry.parameters.path;
      const rev = w.a === path; // the curve runs a → b; the pulse ends at `path`
      return { at: (t) => curve.getPointAt(rev ? 1 - t : t), len: curve.getLength() };
    }
    // no wire: up from the street, from the pavement in front of the facade to the roofline
    const b = city.buildings.get(path);
    const f = b?.grid?.face ?? b?.frame;
    if (!f) return null;
    const u = (f.uMin + f.uMax) / 2;
    const top = Math.max(4, b.box?.max.y ?? f.height ?? 10);
    const curve = new THREE.CatmullRomCurve3([f.toWorld(u, 0.5, -3.2), f.toWorld(u, top * 0.45, -2.6), f.toWorld(u, top + 1.2, -0.6)]);
    return { at: (t) => curve.getPointAt(t), len: curve.getLength() };
  }

  function launch(ev, delay) {
    const r = route(ev.path);
    if (!r) return;
    last = ev.path;
    if (flying.length >= POOL) flying.shift();
    flying.push({ ...r, color: COLORS[ev.kind], t: -delay / Math.max(0.9, Math.min(2.2, r.len / 45)), dur: Math.max(0.9, Math.min(2.2, r.len / 45)) });
  }

  function flash(p, color, size) {
    const m = rings.find((x) => x.userData.t >= 1) ?? rings[0];
    m.position.copy(p);
    m.material.color.copy(color).multiplyScalar(0.8);
    m.userData = { t: 0, size };
    m.visible = true;
  }

  const ease = (x) => (x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
  const sizeAt = (pos) => THREE.MathUtils.clamp(pos.distanceTo(camera.position) * 0.0075, 0.18, 3.2);

  return {
    onLedger(l) {
      const next = snapshot(l, city);
      const events = prev && ctx.tab === "explore" ? changes(prev, next, l, city) : [];
      prev = next;
      events.forEach((ev, i) => launch(ev, i * 0.14));
    },
    onTab(name) {
      if (name !== "explore") {
        flying.length = 0;
        beads.count = 0;
        for (const r of rings) (r.visible = false), (r.userData.t = 1);
      }
    },
    update(state, dt) {
      let n = 0;
      for (let i = flying.length - 1; i >= 0; i--) {
        const f = flying[i];
        f.t += dt / f.dur;
        if (f.t < 0) continue;
        if (f.t >= 1) {
          const end = f.at(1);
          flash(end, f.color, sizeAt(end) * 4);
          flying.splice(i, 1);
          continue;
        }
        const head = ease(f.t);
        for (let k = 0; k <= TRAIL; k++) {
          const tt = head - k * 0.016;
          if (tt < 0) break;
          p.copy(f.at(tt));
          const r = sizeAt(p) * (1 - k / (TRAIL + 1.5));
          m4.compose(p, q, s.setScalar(r));
          beads.setMatrixAt(n, m4);
          beads.setColorAt(n, f.color);
          n++;
        }
      }
      beads.count = n;
      beads.instanceMatrix.needsUpdate = true;
      if (beads.instanceColor) beads.instanceColor.needsUpdate = true;
      for (const r of rings) {
        if (r.userData.t >= 1) continue;
        r.userData.t = Math.min(1, r.userData.t + dt / 0.7);
        const t = r.userData.t;
        r.visible = t < 1;
        r.scale.setScalar(r.userData.size * (0.25 + 0.75 * (1 - Math.pow(1 - t, 3))));
        r.material.opacity = 1 - t;
        r.quaternion.copy(camera.quaternion);
      }
    },
  };
}
