import * as THREE from "three";
import { ramp } from "../materials.js";
import * as E from "../exterior-paint.js";

/*
 * C3 wanted poster: while a rule stands broken, a painted WANTED poster is pasted on the facade of
 * the building the rule governs, a few centimetres off the wall: the rule's id and words, the change
 * that broke it, and when. It slaps on when the rule breaks and peels away once the rule is no
 * longer broken (restated, restored).
 *
 * Where: on the wall itself (found by casting at the facade, so it sits flat on brick and not in
 * the air in front of a bounding box), at street level, beside the rooms the cutaway opens where
 * the facade leaves room; otherwise it is clipped with the facade, so an open building shows its
 * rooms, never a poster floating over them. A second broken rule in one building gets the next spot.
 *
 * Explore: the live ledger (rules in state "broken", the latest violation of each for the offence).
 * Story: the script's rule states; the offence line comes from state.violations when the script
 * carries it. History: none.
 */

const PAPER_OLD = E.mix(E.PAPER, E.CANDLE, 0.18);

/** Words into lines no wider than `w` metres at `size`. */
function wrap(text, w, size, font = "body", max = 3) {
  const words = String(text ?? "").split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = "";
  for (const word of words) {
    const next = cur ? `${cur} ${word}` : word;
    if (cur && E.measure(next, size, font) > w) {
      lines.push(cur);
      cur = word;
    } else cur = next;
  }
  if (cur) lines.push(cur);
  if (lines.length > max) {
    lines.length = max;
    lines[max - 1] = lines[max - 1].replace(/\s*\S*$/, "") + "…";
  }
  return lines;
}

const timeOf = (at) => {
  const d = new Date(at ?? "");
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
};

/** The poster is painted at this size (metres) and scaled to the facade: its proportions are fixed. */
const PW = 2.2, PH = 3.3;

/** Paint one poster: { canvas }. */
function paintPoster({ id, text, note, at }, seed) {
  const W = PW, H = PH;
  const p = E.canvasPainter(W, H, { k: 230 });
  const r = E.rng(seed);
  // the bill: torn edges, glued slightly crooked
  const edge = [];
  const jag = (x0, y0, x1, y1, n) => {
    for (let i = 0; i < n; i++) {
      const t = i / n;
      const nx = -(y1 - y0), ny = x1 - x0, l = Math.hypot(nx, ny);
      const d = (r() - 0.5) * 0.05;
      edge.push([x0 + (x1 - x0) * t + (nx / l) * d, y0 + (y1 - y0) * t + (ny / l) * d]);
    }
  };
  const m = 0.04;
  jag(m, m, W - m, m, 14);
  jag(W - m, m, W - m, H - m, 18);
  jag(W - m, H - m, m, H - m, 14);
  jag(m, H - m, m, m, 18);
  p.poly(edge, PAPER_OLD, 1.4);
  p.clip((c) => {
    c.moveTo(edge[0][0], edge[0][1]);
    for (const e of edge) c.lineTo(e[0], e[1]);
    c.closePath();
  });
  // age: stains and a darker foot where the rain ran down
  p.wash(0, 0, W, H * 0.35, 0.16, "up");
  for (let i = 0; i < 5; i++) p.ell(r.range(0.2, W - 0.2), r.range(0.2, H - 0.2), r.range(0.08, 0.22), r.range(0.05, 0.16), E.rgba(E.WOOD, 0.09), 0);
  p.grain(r, 0, 0, W, H);
  p.unclip();

  const ink = E.INK, red = E.BLOOD;
  let y = H - 0.12;
  // WANTED, across the top, with a rule under it
  p.text("WANTED", W / 2, y - 0.23, 0.42, { color: ink, maxW: W - 0.3 });
  y -= 0.5;
  p.line([[0.22, y], [W - 0.22, y]], 2.2);
  y -= 0.07;
  // the portrait: the broken rule's ghost, in a frame
  const fw = W * 0.46, fh = H * 0.21, fx = (W - fw) / 2, fy = y - fh;
  p.rect(fx, fy, fx + fw, fy + fh, E.DEEP, 1.2);
  p.wash(fx, fy, fx + fw, fy + fh * 0.6, 0.3, "up");
  const gw = fw * 0.46, gh = fh * 0.78, gx = W / 2 - gw / 2, gy = fy + fh * 0.04;
  p.path((c) => {
    c.moveTo(gx, gy + gh * 0.1);
    c.lineTo(gx, gy + gh - gw / 2);
    c.arc(gx + gw / 2, gy + gh - gw / 2, gw / 2, Math.PI, 0, true);
    c.lineTo(gx + gw, gy + gh * 0.1);
    const n = 4, step = gw / n;
    for (let i = 0; i < n; i++) {
      const x0 = gx + gw - i * step;
      c.quadraticCurveTo(x0 - step * 0.25, gy - gh * 0.05, x0 - step * 0.5, gy + gh * 0.08);
      c.quadraticCurveTo(x0 - step * 0.75, gy + gh * 0.2, x0 - step, gy + gh * 0.1);
    }
    c.closePath();
  }, E.PAPER, 1);
  p.ell(W / 2 - gw * 0.17, gy + gh * 0.66, gw * 0.08, gh * 0.09, ink, 0);
  p.ell(W / 2 + gw * 0.17, gy + gh * 0.66, gw * 0.08, gh * 0.09, ink, 0);
  p.ell(W / 2, gy + gh * 0.42, gw * 0.09, gh * 0.11, ink, 0);
  y = fy - 0.06;
  // the rule: its id in red, its words
  p.text(String(id), W / 2, y - 0.21, 0.38, { color: red, maxW: W - 0.4 });
  y -= 0.46;
  const ts = 0.13;
  for (const line of wrap(`“${text}”`, W - 0.36, ts, "body", 3)) {
    p.text(line, W / 2, y - ts * 0.55, ts, { font: "body", color: ink, maxW: W - 0.3 });
    y -= ts * 1.25;
  }
  // the offence
  y -= 0.06;
  p.line([[W * 0.3, y], [W * 0.7, y]], 1.2, ink, 0.6);
  y -= 0.08;
  if (note) {
    p.text("FOR", W / 2, y - 0.08, 0.11, { color: ink });
    y -= 0.2;
    const ns = 0.135;
    for (const line of wrap(note, W - 0.36, ns, "body", 2)) {
      p.text(line, W / 2, y - ns * 0.55, ns, { font: "body", color: red, maxW: W - 0.3 });
      y -= ns * 1.25;
    }
  } else {
    p.text("BROKEN", W / 2, y - 0.12, 0.16, { color: red });
    y -= 0.26;
  }
  const t = timeOf(at);
  if (t) p.text(`last seen ${t}`, W / 2, Math.max(0.16, y - 0.12), 0.1, { font: "body", color: E.mix(ink, PAPER_OLD, 0.35) });
  // two strips of tape across the top corners
  for (const sx of [1, -1]) {
    const cx = sx > 0 ? 0.22 : W - 0.22, cy = H - 0.12;
    p.c.save();
    p.c.translate(cx, cy);
    p.c.rotate(sx * 0.6);
    p.rect(-0.2, -0.055, 0.2, 0.055, E.rgba(E.mix(E.PAPER, E.CANDLE, 0.4), 0.82), 0.6);
    p.c.restore();
  }
  return p;
}

/** The meshes of a building's walls (not its rooms or its roof's files). */
function wallMeshes(scene, b) {
  const out = [];
  const skip = new Set();
  b.interior?.group?.traverse((o) => skip.add(o));
  b.roof?.group?.traverse?.((o) => skip.add(o));
  scene.traverse((o) => {
    if (o.isMesh && o.userData.building === b.path && !skip.has(o) && !o.userData.wanted) out.push(o);
  });
  return out;
}

/**
 * Where on the facade a W × H poster can lie flat on the wall: { u, v, w } in the facade frame
 * (w: metres into the frame, the wall's face), or null. `taken` are u's already used.
 */
function findSpot(scene, b, W, H, taken, root, { besideOnly = false } = {}) {
  const f = b.grid?.face ?? b.frame;
  if (!f) return null;
  const meshes = wallMeshes(scene, b);
  if (!meshes.length) return null;
  const ray = new THREE.Raycaster();
  const dir = f.out.clone().negate();
  const depthAt = (u, v) => {
    ray.set(f.toWorld(u, v, -8), dir);
    ray.far = 14;
    const hit = ray.intersectObjects(meshes, false).find((h) => !h.face || h.face.normal.clone().transformDirection(h.object.matrixWorld).dot(f.out) > 0.6);
    return hit ? hit.distance - 8 : null;
  };
  // the rooms the cutaway opens: stand beside them if there is room
  let r0 = Infinity, r1 = -Infinity;
  const it = b.interior;
  if (it) (r0 = it.uStart - 0.35), (r1 = it.uStart + it.width + 0.35);
  else if (b.grid?.bays?.length) (r0 = b.grid.bays[0][0] - 0.6), (r1 = b.grid.bays.at(-1)[1] + 0.6);
  const v = Math.max(H / 2 + 0.75, 2.2);
  const mid = (f.uMin + f.uMax) / 2;
  const cands = [];
  for (let u = f.uMin + W / 2 + 0.35; u <= f.uMax - W / 2 - 0.35; u += 0.4) {
    if (taken.some((t) => Math.abs(t - u) < W + 0.35)) continue;
    const beside = u + W / 2 < r0 || u - W / 2 > r1;
    if (besideOnly && !beside) continue;
    cands.push({ u, score: (beside ? 100 : 0) - Math.abs(u - mid) * 0.5 });
  }
  cands.sort((a, b) => b.score - a.score);
  // nothing standing in front of it (a tree, a lamp, a fence): seen from across the pavement
  const props = [];
  root?.traverse((o) => o.isMesh && o.visible && o.userData.building !== b.path && props.push(o));
  const clear = (u, w) => {
    const to = f.toWorld(u, v, w);
    const from = f.toWorld(u, v + 0.4, -12);
    const d = to.distanceTo(from);
    ray.set(from, to.sub(from).normalize());
    ray.far = d - 0.3;
    return !ray.intersectObjects(props, false).length;
  };
  let fallback = null, tested = 0;
  for (const c of cands.slice(0, 40)) {
    const ds = [];
    for (const du of [-0.42, 0, 0.42]) for (const dv of [-0.42, 0.42]) ds.push(depthAt(c.u + du * W, v + dv * H));
    if (ds.some((d) => d == null)) continue;
    const lo = Math.min(...ds), hi = Math.max(...ds);
    if (hi - lo > 0.3 || lo > 5) continue;
    const spot = { u: c.u, v, w: lo, beside: c.score >= 50 };
    fallback ??= spot;
    if (tested++ > 12 || clear(c.u, lo)) return tested > 13 ? fallback : spot;
  }
  return fallback;
}

export function create(ctx) {
  const { scene, city } = ctx;
  const posters = new Map(); // `${building}|${rule}` → poster
  let live = null;
  let fonts = false;
  E.fontsReady().then(() => {
    fonts = true;
    for (const p of posters.values()) repaint(p);
  });

  function repaint(p) {
    const art = paintPoster(p.info, E.hashStr(p.key));
    p.mat.map?.dispose();
    p.mat.map = E.texture(art.canvas);
    p.mat.emissiveMap = p.mat.map;
    p.mat.needsUpdate = true;
  }

  function make(b, info) {
    const f = b.grid?.face ?? b.frame;
    const span = f.uMax - f.uMin;
    let W = THREE.MathUtils.clamp(span * 0.11, 1.7, 2.5), H = (W * PH) / PW;
    const taken = [...posters.values()].filter((p) => p.path === b.path && !p.leaving).map((p) => p.u);
    let spot = findSpot(scene, b, W, H, taken, city.root);
    // no room beside the cutaway at full size: a smaller bill there beats one the cutaway hides
    if (spot && !spot.beside) {
      for (const w of [W * 0.8, W * 0.65, 1.25]) {
        const s2 = findSpot(scene, b, w, (w * PH) / PW, taken, city.root, { besideOnly: true });
        if (s2) {
          (spot = s2), (W = w), (H = (w * PH) / PW);
          break;
        }
      }
    }
    spot ??= { u: f.uMin + Math.min(span / 2, W / 2 + 0.6), v: Math.max(H / 2 + 0.75, 2.2), w: 0, beside: false };
    const mat = new THREE.MeshToonMaterial({ gradientMap: ramp, alphaTest: 0.5, emissive: new THREE.Color(0.2, 0.17, 0.15) });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(W, H), mat);
    mesh.position.y = -H / 2; // hung from its top edge
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.userData.building = b.path; // part of the building: picking it opens the building
    mesh.userData.wanted = true;
    const hinge = new THREE.Group();
    hinge.name = `Wanted:${info.id}`;
    hinge.add(mesh);
    const pos = f.toWorld(spot.u, spot.v + H / 2, spot.w - 0.06);
    hinge.matrixAutoUpdate = true;
    hinge.position.copy(pos);
    hinge.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(f.right, f.up, f.out));
    const tilt = ((E.hashStr(info.id) % 100) / 100 - 0.5) * 0.09;
    hinge.rotateZ(tilt);
    scene.add(hinge);
    const p = { key: `${b.path}|${info.id}`, path: b.path, b, info, W, H, u: spot.u, mat, mesh, hinge, t: 0, leaving: false };
    if (fonts) repaint(p);
    return p;
  }

  /** The broken rules to show: [{ path, id, text, note, at }]. */
  function wanted(state) {
    const out = [];
    if (ctx.tab === "explore" && live) {
      for (const r of live.rules ?? []) {
        if (r.state !== "broken") continue;
        const v = [...(live.violations ?? [])].reverse().find((x) => String(x.rule) === String(r.id));
        out.push({ folder: r.folder, id: String(r.id), text: r.text, note: v?.note ?? null, at: v?.at ?? null });
      }
    } else if (ctx.tab === "story" && state?.rules) {
      for (const [id, s] of Object.entries(state.rules)) {
        if (s !== "broken") continue;
        const r = city.storyLedger?.rules?.find((x) => String(x.id) === id);
        if (!r) continue;
        const v = Array.isArray(state.violations) ? [...state.violations].reverse().find((x) => String(x.rule) === id) : null;
        out.push({ folder: r.folder, id, text: r.text, note: v?.note ?? null, at: v?.at ?? null });
      }
    }
    return out;
  }

  return {
    onLedger(l) {
      live = l;
    },
    update(state, dt) {
      const want = new Map();
      for (const w of wanted(state)) {
        const b = city.buildings.get(w.folder) ?? city.folderOf?.(w.folder);
        if (b?.path) want.set(`${b.path}|${w.id}`, { b, info: w });
      }
      for (const [key, w] of want) {
        let p = posters.get(key);
        if (p && (p.info.note !== w.info.note || p.info.text !== w.info.text)) {
          p.info = w.info;
          if (fonts) repaint(p);
        }
        if (!p) posters.set(key, (p = make(w.b, w.info)));
        p.leaving = false;
      }
      for (const [key, p] of posters) {
        if (!want.has(key)) p.leaving = true;
        // pasted on: it swings down from its top edge with a slap; peeled off: it lifts and falls away
        p.t = THREE.MathUtils.clamp(p.t + (p.leaving ? -dt / 0.55 : dt / 0.5), 0, 1);
        const t = p.t;
        if (!p.leaving) {
          const k = 1 - Math.pow(1 - t, 3);
          p.mesh.rotation.x = -1.2 * (1 - k) + 0.12 * Math.sin(k * Math.PI) * (1 - k);
          p.hinge.scale.setScalar(1 + 0.12 * (1 - k));
        } else {
          p.mesh.rotation.x = -1.35 * (1 - t);
          p.mesh.position.y = -p.H / 2 - (1 - t) * 1.4;
          p.hinge.scale.setScalar(Math.max(0.001, t));
        }
        // a poster in front of the rooms goes with the facade when the building opens
        const planes = p.b.clipPlanes;
        if (planes && p.mat.clippingPlanes !== planes) {
          p.mat.clippingPlanes = planes;
          p.mat.clipIntersection = true;
          p.mat.needsUpdate = true;
        }
        if (p.leaving && t <= 0) {
          p.hinge.visible = p.mesh.visible = false;
          scene.remove(p.hinge);
          p.mesh.geometry.dispose();
          p.mat.map?.dispose();
          p.mat.dispose();
          posters.delete(key);
        }
      }
    },
  };
}
