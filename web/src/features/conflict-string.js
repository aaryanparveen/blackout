import * as THREE from "three";
import { ramp } from "../materials.js";
import { catenary } from "../links.js";
import * as E from "../exterior-paint.js";

/*
 * U7 red string: two rules that contradict each other are tied together, as on a detective's board.
 * A sagging red thread runs between the two rules' buildings, pinned under each roofline on the
 * side facing the other, with a paper tag hanging at its lowest point: the two ids and why they
 * conflict. Two rules in one building get a short loop across its own facade.
 *
 * Reads `ledger.conflicts = [{ a: "R2", b: "R7", why }]` (the backend's conflict detection). The
 * views' ledger does not carry the field yet, so it is read from data/ledger.json itself when the
 * ledger the views got has none. Absent or empty: nothing is drawn. Explore only (the Story draws
 * one only if its state carries `conflicts`).
 */

const RED = new THREE.Color(E.BLOOD);
const THREAD = new THREE.Color(1.15, 0.1, 0.07); // a touch over 1: it catches the bloom like a lit wire

function paintTag(a, b, why) {
  const W = 1.9, H = why ? 1.05 : 0.62;
  const p = E.canvasPainter(W, H, { k: 200 });
  p.rr(0.04, 0.04, W - 0.04, H - 0.04, 0.08, E.mix(E.PAPER, E.CANDLE, 0.12), 1.3);
  p.ell(0.2, H / 2, 0.06, 0.06, E.DEEP, 0.8); // the eyelet the thread goes through
  p.text(`${a} × ${b}`, W / 2 + 0.08, H - 0.3, 0.32, { color: E.BLOOD, maxW: W - 0.5 });
  if (why) {
    const words = String(why).split(/\s+/);
    const lines = [];
    let cur = "";
    for (const w of words) {
      const next = cur ? `${cur} ${w}` : w;
      if (cur && E.measure(next, 0.12, "body") > W - 0.55) (lines.push(cur), (cur = w));
      else cur = next;
    }
    if (cur) lines.push(cur);
    if (lines.length > 2) (lines.length = 2), (lines[1] = `${lines[1].replace(/\s*\S*$/, "")}…`);
    lines.forEach((l, i) => p.text(l, W / 2 + 0.08, H - 0.62 - i * 0.16, 0.12, { font: "body", color: E.INK, maxW: W - 0.5 }));
  }
  return { canvas: p.canvas, W, H };
}

export function create(ctx) {
  const { scene, city, camera, base } = ctx;
  const strings = new Map(); // `${a}|${b}` → string
  let live = null, raw = null, fonts = false;
  E.fontsReady().then(() => {
    fonts = true;
    for (const s of strings.values()) s.repaint();
  });

  async function readRaw() {
    try {
      const r = await fetch(`${base}data/ledger.json`, { cache: "no-cache" });
      const j = r.ok ? await r.json() : null;
      raw = Array.isArray(j?.conflicts) ? j.conflicts : null;
    } catch {
      raw = null;
    }
  }

  /** A pin under the roofline of `b`, on its facade, at the end nearest `toward`. */
  function pin(b, toward, along = null) {
    const f = b.grid?.face ?? b.frame;
    const span = f.uMax - f.uMin;
    const u = along ?? THREE.MathUtils.clamp(toward.clone().sub(f.origin).dot(f.right), f.uMin + span * 0.12, f.uMax - span * 0.12);
    const v = Math.max(3, (b.box?.max.y ?? f.height) * 0.78);
    // on the wall itself, not the bounding box
    const meshes = [];
    scene.traverse((o) => o.isMesh && o.userData.building === b.path && o.userData.conflict == null && meshes.push(o));
    const ray = new THREE.Raycaster(f.toWorld(u, v, -10), f.out.clone().negate(), 0, 18);
    const hit = ray.intersectObjects(meshes, false)[0];
    const w = hit ? Math.min(hit.distance - 10, 6) : 0;
    return f.toWorld(u, v, w - 0.12);
  }

  function make(key, A, B, ra, rb, why) {
    const ca = A.box.getCenter(new THREE.Vector3()), cb = B.box.getCenter(new THREE.Vector3());
    let pa, pb;
    if (A === B) {
      const f = A.grid?.face ?? A.frame;
      const span = f.uMax - f.uMin;
      pa = pin(A, ca, f.uMin + span * 0.3);
      pb = pin(A, ca, f.uMin + span * 0.7);
    } else {
      pa = pin(A, cb);
      pb = pin(B, ca);
    }
    const dist = pa.distanceTo(pb);
    const curve = catenary(pa, pb, 0.8 + dist * 0.12, 64);
    const group = new THREE.Group();
    group.name = `Conflict:${key}`;
    // the thread is lit red, not shaded: a thin shaded tube is all ink outline from across the street
    const threadMat = new THREE.MeshBasicMaterial({ color: THREAD.clone() });
    const tube = new THREE.TubeGeometry(curve, 96, THREE.MathUtils.clamp(dist * 0.005, 0.14, 0.3), 6);
    const thread = new THREE.Mesh(tube, threadMat);
    group.add(thread);
    const pinMat = new THREE.MeshToonMaterial({ color: RED.clone(), gradientMap: ramp, emissive: RED.clone().multiplyScalar(0.35) });
    for (const p of [pa, pb]) {
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.4, 14, 10), pinMat);
      head.position.copy(p);
      group.add(head);
    }
    // the tag, hung from the thread's lowest point on a short loop of the same thread
    let low = curve.getPointAt(0.5);
    for (let i = 0; i <= 40; i++) {
      const q = curve.getPointAt(i / 40);
      if (q.y < low.y) low = q;
    }
    const tagMat = new THREE.MeshToonMaterial({ gradientMap: ramp, alphaTest: 0.5, side: THREE.DoubleSide, emissive: new THREE.Color(0.2, 0.17, 0.15) });
    const tag = new THREE.Group();
    tag.position.copy(low);
    const drop = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.7, 5), threadMat);
    drop.position.y = -0.35;
    tag.add(drop);
    const card = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), tagMat);
    tag.add(card);
    group.add(tag);
    group.traverse((o) => (o.userData.conflict = key));
    scene.add(group);

    const s = {
      key, group, thread, tube, tag, card, tagMat, t: 0, leaving: false,
      ids: [ra, rb], why,
      repaint() {
        const art = paintTag(ra, rb, s.why);
        tagMat.map?.dispose();
        tagMat.map = E.texture(art.canvas);
        tagMat.emissiveMap = tagMat.map;
        tagMat.needsUpdate = true;
        card.scale.set(art.W * 1.3, art.H * 1.3, 1);
        card.position.y = -0.7 - (art.H * 1.3) / 2;
      },
      dispose() {
        scene.remove(group);
        group.traverse((o) => {
          if (o.isMesh) {
            o.geometry.dispose();
            if (o.material !== threadMat && o.material !== pinMat) o.material.dispose?.();
          }
        });
        threadMat.dispose();
        pinMat.dispose();
        tagMat.map?.dispose();
      },
    };
    if (fonts) s.repaint();
    return s;
  }

  function conflicts(state) {
    if (ctx.tab === "story") return Array.isArray(state?.conflicts) ? state.conflicts : [];
    if (ctx.tab !== "explore") return [];
    return (Array.isArray(live?.conflicts) ? live.conflicts : raw) ?? [];
  }

  const rulesNow = (state) => (ctx.tab === "story" ? city.storyLedger?.rules ?? [] : live?.rules ?? []);
  const yAxis = new THREE.Vector3(0, 1, 0);

  return {
    onLedger(l) {
      live = l;
      if (!Array.isArray(l?.conflicts)) readRaw();
    },
    update(state, dt) {
      const want = new Map();
      const rules = rulesNow(state);
      for (const c of conflicts(state)) {
        if (!c || c.a == null || c.b == null) continue;
        const ra = rules.find((r) => String(r.id) === String(c.a)), rb = rules.find((r) => String(r.id) === String(c.b));
        if (!ra || !rb) continue;
        const A = city.buildings.get(ra.folder) ?? city.folderOf?.(ra.folder), B = city.buildings.get(rb.folder) ?? city.folderOf?.(rb.folder);
        if (!A?.box || !B?.box) continue;
        const [x, y] = [String(c.a), String(c.b)].sort();
        want.set(`${x}|${y}`, { A, B, a: String(c.a), b: String(c.b), why: c.why ? String(c.why) : "" });
      }
      for (const [key, w] of want) {
        let s = strings.get(key);
        if (!s) strings.set(key, (s = make(key, w.A, w.B, w.a, w.b, w.why)));
        else if (s.why !== w.why) (s.why = w.why), fonts && s.repaint();
        s.leaving = false;
      }
      for (const [key, s] of strings) {
        if (!want.has(key)) s.leaving = true;
        s.t = THREE.MathUtils.clamp(s.t + (s.leaving ? -dt / 0.6 : dt / 1.1), 0, 1);
        // the thread runs out from the first pin to the second, then the tag drops in
        const k = 1 - Math.pow(1 - s.t, 3);
        s.tube.setDrawRange(0, Math.ceil((s.tube.index.count * k) / 6) * 6);
        const tk = THREE.MathUtils.clamp((s.t - 0.7) / 0.3, 0, 1);
        s.tag.visible = tk > 0.01;
        s.tag.scale.setScalar(Math.max(0.001, tk));
        // the tag turns to the camera about its thread, swaying a little
        const dx = camera.position.x - s.tag.position.x, dz = camera.position.z - s.tag.position.z;
        s.tag.quaternion.setFromAxisAngle(yAxis, Math.atan2(dx, dz) + Math.sin(performance.now() / 900 + key.length) * 0.08);
        if (s.leaving && s.t <= 0) {
          s.dispose();
          strings.delete(key);
        }
      }
    },
  };
}
