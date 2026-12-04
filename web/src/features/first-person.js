/*
 * First person (Explore): walk the city at eye height.
 *
 *   Enter   F, or the Walk chip in the band's actions. The camera glides down onto the street where it
 *           was looking, 1.7 m up, facing the same way. When the straight way down is blocked, or the
 *           shot is a flat elevation, it takes the director's own flight over the roofs instead.
 *   Look    the mouse, with pointer lock. Where the browser refuses the lock: drag to look.
 *   Walk    W A S D or the arrow keys. Shift runs; Space or Q hops; the wheel changes the lens.
 *   Open    click, or E: the building under the crosshair opens as a click in Explore opens it (the
 *           band reads it, its cutaway peels away), and the camera stays on foot.
 *   Leave   Esc or F: the camera flies back to where it was.
 *
 * The camera is driven through the director's own state (director.s, then director.apply()) with its
 * orbit off and no move running, so everything that reads the director (fog, shadows, lamps, weather)
 * keeps working. director.shot becomes a fresh "walk" shot every few metres or every quarter turn, so
 * the shadows refit as you go. A flight started by anyone else (the band's Overview, the map, the
 * search) ends the walk where it stands, and that flight carries on.
 *
 * What you bump into:
 *   - building boxes (city.buildings), the unused Blender slots and the fogged filler blocks: you slide
 *     along their walls. An open building lets you up to its rooms, and a step into the ground floor.
 *   - the city's bounds, and the edge of the modelled ground.
 *   - everything else that stands between knee and head height (poles, lamps, planters, railings,
 *     barriers, pumpkins, the street clock), rasterised from the scene's own triangles into a 20 cm
 *     grid, lazily, around where you walk. Instanced street furniture and lamps are read from their
 *     instance buffers as they come near.
 * The ground's height comes from the street's own upward faces (pavement 0.4 m, road 0).
 *
 * No floating labels: the city's signs are the labels. A small crosshair dot sits on the picture; the
 * band folds down to its strip while you walk (ctx.band.collapse) and a quiet line there names the keys.
 */
import "./first-person.css";
import { forward, ease } from "../director.js";

const EYE = 1.7; // eye height over the ground, metres
const R = 0.3; // body radius
const WALK = 4.2, RUN = 9; // m/s: the city is drawn large, a stroll at human pace feels slow
const LOOK = 16; // distance to the director's target: sizes the fog and the shadow slice
const FOV = 58, FOV_MIN = 26, FOV_MAX = 80;
const NEAR = 0.08;
const HOP = 3.0; // m/s up: a hop of about half a metre
const GRAVITY = 9.8;
const GLIDE = 1.25; // seconds, down to the street
const FLY = 1.3; // seconds, a flight over the roofs (ui/camera.js uses the same)
const STANDOFF = 9; // in front of a facade the camera looked at: across the pavement, in the street
const REACH = 150; // metres: farther than this the crosshair opens nothing
const SENS_LOCK = 0.11, SENS_DRAG = 0.2; // degrees per pixel
const PITCH_MAX = 72;

// occupancy grid (things in the way) and the bins
const CELL = 0.2, CHUNK = 32; // a chunk is 32 × 32 cells, 6.4 m
const BIN = 8; // colliders and ground triangles, metres
const SRC_BIN = 16; // static mesh sources
const BAND_LO = 0.5, BAND_HI = 2.3; // world heights: anything here stands in the way (curbs do not)
const GROUND_MAX = 0.7; // an upward face higher than this is something to bump into, not to stand on
const BUDGET = 30000; // triangles rasterised per frame, away from the player
const NOPE = /ghost|halo|glow|pool|mist|^sky|^bats?$|beam|shaft|rain|snow|lightning/i;

const D2R = Math.PI / 180;
const key = (i, j) => (i + 32768) * 65536 + (j + 32768);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const lerpAngle = (a, b, t) => a + (((((b - a) % 360) + 540) % 360) - 180) * t;
const logLerp = (a, b, t) => Math.exp(lerp(Math.log(a), Math.log(b), t));
const fovLerp = (a, b, t) => (2 * Math.atan(logLerp(Math.tan((a * D2R) / 2), Math.tan((b * D2R) / 2), t))) / D2R;
const damp = (a, b, rate, dt) => lerp(a, b, 1 - Math.exp(-rate * dt));
const typing = (e) => {
  const t = e.target;
  return !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName ?? ""));
};

const FEET = '<svg viewBox="0 0 16 16" aria-hidden="true"><ellipse cx="5" cy="6.2" rx="1.9" ry="3" fill="currentColor"/><ellipse cx="5" cy="11.6" rx="1.4" ry="1.25" fill="currentColor"/><ellipse cx="11" cy="3.9" rx="1.9" ry="3" fill="currentColor"/><ellipse cx="11" cy="9.3" rx="1.4" ry="1.25" fill="currentColor"/></svg>';

export function create(ctx) {
  const { THREE, scene, camera, canvas, director, city, world } = ctx;
  if (!THREE || !director?.apply || !city?.buildings || !canvas || !world) return null;

  // ───────────── state ─────────────
  let mode = "off"; // off | in (on the way down) | walk | out (gliding back)
  let saved = null; // { shot, orbit, collapsed }: where the camera was, to fly back to
  let glide = null; // { t, dur, P0, P1, yaw0, yaw1, pitch0, pitch1, fov0, fov1, d0, d1, n0, n1 }
  let myMove = null; // the director's flight we started (the way down over the roofs)
  const pos = new THREE.Vector3(); // feet: x, z, and the ground's height in y
  let yaw = 0, pitch = 0, yawGoal = 0, pitchGoal = 0, fov = FOV, fovGoal = FOV;
  let vx = 0, vz = 0, eyeY = EYE, hop = 0, hopV = 0, hopReq = false;
  let stride = 0, bobAmp = 0;
  let aim = null, aimT = 0, lastSel = null;
  let fit = null; // where the shadows were last fitted: { x, z, yaw, pitch }
  let harvestT = 0, rebuildT = 0, builtSize = -1;
  const keys = new Set();

  // pointer
  let locked = false, lockRefused = false, releasing = false, blurAt = -1e9, swallowEsc = 0;
  let press = null; // { moved, t }

  // ───────────── DOM: the chip, the crosshair, the keys line ─────────────
  const chip = document.createElement("button");
  chip.type = "button";
  chip.className = "chip fp-walk";
  chip.title = "Walk the street in first person (F)";
  chip.innerHTML = `${FEET}<span>Walk</span><kbd class="fp-key">F</kbd>`;
  chip.addEventListener("click", () => enter());

  const info = document.getElementById("info");
  const mountChip = () => {
    if (ctx.tab !== "explore" || mode !== "off" || !info) return chip.remove();
    const lead = info.querySelector(":scope > .info > .info__lead");
    if (!lead) return chip.remove();
    let row = lead.querySelector(".actions");
    if (!row) {
      // the idle lead has no actions row: give it one, before the folder picker
      const goto = lead.querySelector(".goto");
      if (!goto) return chip.remove();
      row = document.createElement("div");
      row.className = "actions fp-actions";
      lead.insertBefore(row, goto);
    }
    if (chip.parentElement !== row) row.append(chip);
    // a building's read has two actions already: the chip goes only if the row keeps to one line
    // (after the other observers have added theirs; F still works either way)
    if (!row.classList.contains("fp-actions")) {
      queueMicrotask(() => {
        const first = row.firstElementChild;
        if (chip.parentElement === row && first && first !== chip && chip.offsetTop > first.offsetTop + 4) chip.remove();
      });
    }
  };
  if (info) new MutationObserver(mountChip).observe(info, { childList: true });

  const cross = document.createElement("div");
  cross.className = "fp-cross";
  cross.setAttribute("aria-hidden", "true");
  (canvas.parentElement ?? document.body).append(cross);

  const hint = document.createElement("p");
  hint.className = "fp-hint";
  hint.setAttribute("aria-live", "polite");
  document.getElementById("band")?.append(hint);
  const kbd = (k) => `<kbd>${k}</kbd>`;
  const sayKeys = () => {
    const look = locked ? "" : `<span>Drag to look</span>`;
    hint.innerHTML = `${look}<span>${kbd("W")}${kbd("A")}${kbd("S")}${kbd("D")} walk</span><span>${kbd("Shift")} run</span><span>${kbd("Space")} hop</span><span>Click or ${kbd("E")} opens</span><span>${kbd("Esc")} leaves</span>`;
  };

  // ───────────── the world: colliders, ground, things in the way ─────────────
  let cols = [], colGrid = new Map();
  let statics = [], srcGrid = new Map(), insts = [];
  let gTri = [], gBins = new Map(), gBig = [], gAny = false, groundSig = "";
  const occ = new Map();
  const doneInst = new Set();
  let bounds = null;

  function binRange(x0, z0, x1, z1, size, fn) {
    if (!Number.isFinite(x0 + z0 + x1 + z1)) return;
    // never bin past the walkable region (a broken vertex must not make a billion bins)
    if (bounds) {
      x0 = Math.max(x0, bounds.x0 - 50);
      z0 = Math.max(z0, bounds.z0 - 50);
      x1 = Math.min(x1, bounds.x1 + 50);
      z1 = Math.min(z1, bounds.z1 + 50);
      if (x0 > x1 || z0 > z1) return;
    }
    for (let i = Math.floor(x0 / size); i <= Math.floor(x1 / size); i++) for (let j = Math.floor(z0 / size); j <= Math.floor(z1 / size); j++) fn(key(i, j));
  }
  const push = (map, k, v) => {
    const a = map.get(k);
    if (a) a.push(v);
    else map.set(k, [v]);
  };

  function buildBounds() {
    const b = director.bounds;
    bounds = b ? { x0: b.min.x - 20, z0: b.min.z - 20, x1: b.max.x + 20, z1: b.max.z + 20 } : { x0: -400, z0: -400, x1: 400, z1: 400 };
  }

  /**
   * Buildings, unused slots and filler blocks: boxes to slide along. A building's box grows to take in
   * whatever of it stands out at body height (a painted facade's pilasters, steps, a porch): building.box
   * is the Blender model's, measured before the facade was dressed.
   */
  function buildColliders() {
    cols = [];
    colGrid = new Map();
    const seen = new Set();
    const grown = new Map();
    const mb = new THREE.Box3();
    world.refresh?.();
    for (const m of world.meshes ?? []) {
      const p = m.userData.building;
      let shown = true;
      for (let o = m; o && shown; o = o.parent) shown = o.visible;
      if (!shown || !m.geometry) continue;
      mb.setFromObject(m);
      if (!Number.isFinite(mb.min.x + mb.max.x + mb.min.z + mb.max.z) || mb.max.y < BAND_LO || mb.min.y > BAND_HI) continue;
      if (mb.max.x - mb.min.x > 300 || mb.max.z - mb.min.z > 300) continue;
      const g = grown.get(p);
      if (g) g.union(mb);
      else grown.set(p, mb.clone());
    }
    for (const b of city.buildings.values()) {
      if (!b?.box || seen.has(b) || b.box.isEmpty()) continue;
      seen.add(b);
      const g = grown.get(b.path);
      // the model's box, grown by at most a few metres (a stray far mesh must not swallow the street)
      const box = b.box.clone();
      if (g) {
        box.min.x = Math.max(Math.min(box.min.x, g.min.x), box.min.x - 4);
        box.min.z = Math.max(Math.min(box.min.z, g.min.z), box.min.z - 4);
        box.max.x = Math.min(Math.max(box.max.x, g.max.x), box.max.x + 4);
        box.max.z = Math.min(Math.max(box.max.z, g.max.z), box.max.z + 4);
      }
      cols.push({ box, b });
    }
    for (const u of city.unusedSlots ?? []) if (u.box && !u.box.isEmpty()) cols.push({ box: u.box, b: null });
    for (const f of city.plan?.fillers ?? []) {
      const r = f.rect;
      if (!r) continue;
      cols.push({ box: { min: { x: Math.min(r.x0, r.x1), y: 0, z: Math.min(r.z0, r.z1) }, max: { x: Math.max(r.x0, r.x1), y: 40, z: Math.max(r.z0, r.z1) } }, b: null });
    }
    cols.forEach((c, i) => binRange(c.box.min.x - 1, c.box.min.z - 1, c.box.max.x + 1, c.box.max.z + 1, BIN, (k) => push(colGrid, k, i)));
    builtSize = city.buildings.size;
  }

  /** A point inside a collider's footprint (a triangle there belongs to a building: the box has it). */
  function inCollider(x, z) {
    const list = colGrid.get(key(Math.floor(x / BIN), Math.floor(z / BIN)));
    if (!list) return false;
    for (const i of list) {
      const { min, max } = cols[i].box;
      if (x >= min.x - 0.05 && x <= max.x + 0.05 && z >= min.z - 0.05 && z <= max.z + 0.05) return true;
    }
    return false;
  }

  /** Every mesh that might stand in the way or be stood on; nothing is rasterised yet. */
  function gatherSources() {
    statics = [];
    srcGrid = new Map();
    insts = [];
    occ.clear();
    doneInst.clear();
    scene.updateMatrixWorld();
    const skip = new Set([city.sky, city.bats, city.ghost, city.kiro, ...(Array.isArray(city.forgotten) ? city.forgotten : [])].filter((o) => o?.isObject3D));
    for (const m of ctx.cast?.members ?? []) if (m.node) skip.add(m.node);
    const box = new THREE.Box3();
    const ground = [];
    const visit = (o) => {
      if (!o.visible || skip.has(o) || NOPE.test(o.name ?? "")) return;
      if (o.isMesh && !o.isBatchedMesh) consider(o);
      for (const c of o.children) visit(c);
    };
    const consider = (o) => {
      const tag = o.userData?.building;
      if ((tag && city.buildings.has(tag)) || o.userData?.unused) return; // a building: its box
      const g = o.geometry;
      if (!g?.attributes?.position) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      if (mats.every((m) => !m || m.visible === false || m.transparent || m.depthWrite === false || m.blending === THREE.AdditiveBlending || NOPE.test(m.name ?? ""))) return;
      if (o.isInstancedMesh) return insts.push(o);
      if (!g.boundingBox) g.computeBoundingBox();
      box.copy(g.boundingBox).applyMatrix4(o.matrixWorld);
      if (!Number.isFinite(box.min.y + box.max.y)) return;
      const sx = box.max.x - box.min.x, sz = box.max.z - box.min.z;
      if (box.max.y <= 1.0 && box.min.y > -2 && (sx > 2 || sz > 2)) ground.push(o);
      if (box.max.y >= BAND_LO && box.min.y <= BAND_HI) {
        const s = { o, done: false, x0: box.min.x, z0: box.min.z, x1: box.max.x, z1: box.max.z };
        statics.push(s);
        binRange(s.x0, s.z0, s.x1, s.z1, SRC_BIN, (k) => push(srcGrid, k, s));
      }
    };
    visit(scene);
    // the street's surface is the same from one walk to the next unless the city grew: keep it
    const sig = ground.map((o) => `${o.uuid}:${o.geometry.uuid}:${o.geometry.attributes.position.version}:${o.matrixWorld.elements.join(",")}`).join("|");
    if (sig !== groundSig) {
      groundSig = sig;
      gTri = [];
      gBins = new Map();
      gBig = [];
      for (const o of ground) addGround(o);
    }
    gAny = gTri.length > 0;
  }

  // a scratch buffer for a mesh's vertices in world space
  let W = new Float32Array(3 * 4096);
  function worldVerts(geo, m4) {
    const p = geo.attributes.position, n = p.count;
    if (W.length < n * 3) W = new Float32Array(n * 3 * 2);
    const e = m4.elements;
    for (let v = 0; v < n; v++) {
      const x = p.getX(v), y = p.getY(v), z = p.getZ(v);
      W[v * 3] = e[0] * x + e[4] * y + e[8] * z + e[12];
      W[v * 3 + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
      W[v * 3 + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
    }
    return n;
  }
  function eachTri(geo, fn) {
    const idx = geo.index, n = idx ? idx.count : geo.attributes.position.count;
    const start = geo.drawRange?.start ?? 0, end = Math.min(n, start + (geo.drawRange?.count ?? Infinity));
    for (let t = start; t + 2 < end; t += 3) {
      const a = idx ? idx.getX(t) : t, b = idx ? idx.getX(t + 1) : t + 1, c = idx ? idx.getX(t + 2) : t + 2;
      fn(a * 3, b * 3, c * 3);
    }
    return (end - start) / 3;
  }

  /** The upward faces of a low, wide mesh: the street's surface, binned for the height query. */
  function addGround(o) {
    const g = o.geometry;
    worldVerts(g, o.matrixWorld);
    eachTri(g, (a, b, c) => {
      const ay = W[a + 1], by = W[b + 1], cy = W[c + 1];
      if (Math.min(ay, by, cy) < -0.2 || Math.max(ay, by, cy) > GROUND_MAX) return;
      const e1x = W[b] - W[a], e1y = by - ay, e1z = W[b + 2] - W[a + 2];
      const e2x = W[c] - W[a], e2y = cy - ay, e2z = W[c + 2] - W[a + 2];
      const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
      const len = Math.hypot(nx, ny, nz);
      if (!(len > 1e-9) || Math.abs(ny) / len < 0.5) return;
      const i = gTri.length / 9;
      gTri.push(W[a], ay, W[a + 2], W[b], by, W[b + 2], W[c], cy, W[c + 2]);
      const x0 = Math.min(W[a], W[b], W[c]), x1 = Math.max(W[a], W[b], W[c]);
      const z0 = Math.min(W[a + 2], W[b + 2], W[c + 2]), z1 = Math.max(W[a + 2], W[b + 2], W[c + 2]);
      if (x1 - x0 > 64 || z1 - z0 > 64) gBig.push(i);
      else binRange(x0, z0, x1, z1, BIN, (k) => push(gBins, k, i));
    });
  }

  /** The ground's height at (x, z): the highest upward face there, or null off the modelled ground. */
  function groundAt(x, z) {
    if (!gAny) return 0;
    let best = -Infinity;
    const test = (i) => {
      const o = i * 9, T = gTri;
      const ax = T[o], az = T[o + 2], bx = T[o + 3], bz = T[o + 5], cx = T[o + 6], cz = T[o + 8];
      const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(d) < 1e-12) return;
      const l1 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d;
      const l2 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d;
      const l3 = 1 - l1 - l2;
      if (l1 < -1e-4 || l2 < -1e-4 || l3 < -1e-4) return;
      const y = l1 * T[o + 1] + l2 * T[o + 4] + l3 * T[o + 7];
      if (y > best) best = y;
    };
    for (const i of gBins.get(key(Math.floor(x / BIN), Math.floor(z / BIN))) ?? []) test(i);
    for (const i of gBig) test(i);
    return best === -Infinity ? null : best;
  }

  // ── the occupancy grid ──
  function mark(ix, iz) {
    const ci = Math.floor(ix / CHUNK), cj = Math.floor(iz / CHUNK);
    const k = key(ci, cj);
    let a = occ.get(k);
    if (!a) occ.set(k, (a = new Uint8Array(CHUNK * CHUNK)));
    a[(iz - cj * CHUNK) * CHUNK + (ix - ci * CHUNK)] = 1;
  }
  function marked(ix, iz) {
    const ci = Math.floor(ix / CHUNK), cj = Math.floor(iz / CHUNK);
    const a = occ.get(key(ci, cj));
    return !!a && a[(iz - cj * CHUNK) * CHUNK + (ix - ci * CHUNK)] === 1;
  }

  // a triangle clipped to the band of heights, then its footprint marked
  const AX = new Float64Array(8), AY = new Float64Array(8), AZ = new Float64Array(8);
  const BX = new Float64Array(8), BY = new Float64Array(8), BZ = new Float64Array(8);
  function clip(ix, iy, iz, n, Y, above, ox, oy, oz) {
    let m = 0;
    for (let k = 0; k < n; k++) {
      const j = (k + 1) % n;
      const da = above ? iy[k] - Y : Y - iy[k], db = above ? iy[j] - Y : Y - iy[j];
      if (da >= 0) (ox[m] = ix[k]), (oy[m] = iy[k]), (oz[m] = iz[k]), m++;
      if (da >= 0 !== db >= 0) {
        const t = da / (da - db);
        ox[m] = ix[k] + (ix[j] - ix[k]) * t;
        oy[m] = Y;
        oz[m] = iz[k] + (iz[j] - iz[k]) * t;
        m++;
      }
    }
    return m;
  }
  function rasterTri(a, b, c) {
    const ay = W[a + 1], by = W[b + 1], cy = W[c + 1];
    const lo = Math.min(ay, by, cy), hi = Math.max(ay, by, cy);
    if (hi < BAND_LO || lo > BAND_HI) return;
    AX[0] = W[a], AY[0] = ay, AZ[0] = W[a + 2];
    AX[1] = W[b], AY[1] = by, AZ[1] = W[b + 2];
    AX[2] = W[c], AY[2] = cy, AZ[2] = W[c + 2];
    let n = 3, X = AX, Z = AZ;
    if (lo < BAND_LO) {
      n = clip(AX, AY, AZ, n, BAND_LO, true, BX, BY, BZ);
      if (hi > BAND_HI) n = clip(BX, BY, BZ, n, BAND_HI, false, AX, AY, AZ);
      else (X = BX), (Z = BZ);
    } else if (hi > BAND_HI) {
      n = clip(AX, AY, AZ, n, BAND_HI, false, BX, BY, BZ);
      (X = BX), (Z = BZ);
    }
    if (n < 1) return;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, mx = 0, mz = 0;
    for (let k = 0; k < n; k++) {
      x0 = Math.min(x0, X[k]), x1 = Math.max(x1, X[k]), z0 = Math.min(z0, Z[k]), z1 = Math.max(z1, Z[k]);
      mx += X[k], mz += Z[k];
    }
    if (!(x1 - x0 < 80 && z1 - z0 < 80)) return; // NaN, or a broken vertex
    if (inCollider(mx / n, mz / n)) return; // a building's wall: its box stands for it
    let area = 0;
    for (let k = 0; k < n; k++) {
      const j = (k + 1) % n;
      area += X[k] * Z[j] - X[j] * Z[k];
    }
    const solid = Math.abs(area) > 1e-4, sgn = Math.sign(area);
    const pad = CELL * 0.55;
    const i0 = Math.floor((x0 - pad) / CELL), i1 = Math.floor((x1 + pad) / CELL);
    const j0 = Math.floor((z0 - pad) / CELL), j1 = Math.floor((z1 + pad) / CELL);
    for (let i = i0; i <= i1; i++) {
      const px = (i + 0.5) * CELL;
      for (let j = j0; j <= j1; j++) {
        const pz = (j + 0.5) * CELL;
        let hit = solid;
        if (solid) {
          for (let k = 0; k < n && hit; k++) {
            const q = (k + 1) % n;
            if (((X[q] - X[k]) * (pz - Z[k]) - (Z[q] - Z[k]) * (px - X[k])) * sgn < 0) hit = false;
          }
        }
        if (!hit) {
          for (let k = 0; k < n && !hit; k++) {
            const q = (k + 1) % n;
            const ex = X[q] - X[k], ez = Z[q] - Z[k], l2 = ex * ex + ez * ez;
            const t = l2 > 0 ? clamp(((px - X[k]) * ex + (pz - Z[k]) * ez) / l2, 0, 1) : 0;
            const dx = X[k] + ex * t - px, dz = Z[k] + ez * t - pz;
            if (dx * dx + dz * dz <= pad * pad) hit = true;
          }
        }
        if (hit) mark(i, j);
      }
    }
  }
  function rasterise(geo, m4) {
    worldVerts(geo, m4);
    return eachTri(geo, rasterTri);
  }

  /** Rasterise the static sources near (x, z); `budget` triangles at most (Infinity: all). */
  function ensureNear(x, z, rad, budget = Infinity) {
    let spent = 0;
    for (let i = Math.floor((x - rad) / SRC_BIN); i <= Math.floor((x + rad) / SRC_BIN); i++) {
      for (let j = Math.floor((z - rad) / SRC_BIN); j <= Math.floor((z + rad) / SRC_BIN); j++) {
        for (const s of srcGrid.get(key(i, j)) ?? []) {
          if (s.done) continue;
          if (spent > budget) return spent;
          s.done = true;
          if (s.o.geometry) spent += rasterise(s.o.geometry, s.o.matrixWorld);
        }
      }
    }
    return spent;
  }

  /** Instanced furniture and lamps near (x, z), read from their instance buffers (lamps are packed
   * only while in view, so this runs again as you go). */
  const m4 = new THREE.Matrix4();
  function harvest(x, z, rad) {
    for (const o of insts) {
      if (!o.parent || !o.visible) continue;
      const arr = o.instanceMatrix?.array, e = o.matrixWorld.elements;
      if (!arr) continue;
      for (let i = 0; i < o.count; i++) {
        const lx = arr[i * 16 + 12], ly = arr[i * 16 + 13], lz = arr[i * 16 + 14];
        const wx = e[0] * lx + e[4] * ly + e[8] * lz + e[12], wz = e[2] * lx + e[6] * ly + e[10] * lz + e[14];
        if (Math.abs(wx - x) > rad || Math.abs(wz - z) > rad) continue;
        const k = `${o.id}:${Math.round(wx * 4)}:${Math.round(wz * 4)}`;
        if (doneInst.has(k)) continue;
        doneInst.add(k);
        m4.fromArray(arr, i * 16);
        if (Math.abs(m4.determinant()) < 1e-6) continue; // a hidden instance, scaled to nothing
        rasterise(o.geometry, m4.premultiply(o.matrixWorld));
      }
    }
  }

  // ── an open building: up to its rooms, and a step into the ground floor ──
  function openInfo(b) {
    const it = b?.interior;
    if (!it || !(b.cut > 0.6)) return null;
    const face = b.layout?.face ?? b.grid?.face ?? b.frame;
    if (!face?.right || !face?.out) return null;
    if (b.fpOpen?.it === it && b.fpOpen.face === face) return b.fpOpen;
    const pockets = it.rooms.filter((r) => r.floor === 0 && r.hw > R + 0.05).map((r) => ({ u0: r.cx - r.hw + R, u1: r.cx + r.hw - R, y: r.y0, w: Math.min(r.D * 0.45, 2.2) - R }));
    return (b.fpOpen = { it, face, uA: it.uStart - 0.25 + R, uB: it.uStart + it.width + 0.25 - R, pockets });
  }
  /** Where an open building lets you stand (its floor height), or null. */
  function openSpot(b, x, z) {
    const o = openInfo(b);
    if (!o) return null;
    const f = o.face, dx = x - f.origin.x, dz = z - f.origin.z;
    const u = dx * f.right.x + dz * f.right.z, w = -(dx * f.out.x + dz * f.out.z);
    if (w <= 0.02) return u >= o.uA && u <= o.uB ? { floor: null } : null;
    for (const p of o.pockets) if (u >= p.u0 && u <= p.u1 && w <= p.w) return { floor: p.y };
    return null;
  }

  /**
   * Is the body free at (x, z)? `info` gets the floor of an open building's room, if inside one.
   * `shut`: every building counts as closed (where to stand on arriving: out in the street).
   */
  function free(x, z, info = null, shut = false) {
    if (x < bounds.x0 || x > bounds.x1 || z < bounds.z0 || z > bounds.z1) return false;
    const foot = groundAt(x, z);
    if (foot == null) return false; // the edge of the world
    let floor = null;
    for (let i = Math.floor((x - R) / BIN); i <= Math.floor((x + R) / BIN); i++) {
      for (let j = Math.floor((z - R) / BIN); j <= Math.floor((z + R) / BIN); j++) {
        for (const ci of colGrid.get(key(i, j)) ?? []) {
          const c = cols[ci], { min, max } = c.box;
          if (max.y < foot + 0.45 || min.y > foot + 2) continue;
          const dx = x - clamp(x, min.x, max.x), dz = z - clamp(z, min.z, max.z);
          if (dx * dx + dz * dz >= R * R) continue;
          const spot = c.b && !shut ? openSpot(c.b, x, z) : null;
          if (!spot) return false;
          if (spot.floor != null) floor = spot.floor;
        }
      }
    }
    const r2 = (R + CELL * 0.5) ** 2;
    for (let i = Math.floor((x - R) / CELL); i <= Math.floor((x + R) / CELL); i++) {
      const dx = (i + 0.5) * CELL - x;
      for (let j = Math.floor((z - R) / CELL); j <= Math.floor((z + R) / CELL); j++) {
        const dz = (j + 0.5) * CELL - z;
        if (dx * dx + dz * dz <= r2 && marked(i, j)) return false;
      }
    }
    if (info) info.floor = floor ?? foot;
    return true;
  }

  function prepare() {
    buildBounds();
    buildColliders();
    gatherSources();
  }

  /**
   * A straight glide from P0 to P1 passes through no building (the open one P0 stands in, if any,
   * is left out: the way out of its room is through its cutaway).
   */
  function clearPath(P0, P1) {
    const n = Math.ceil(P0.distanceTo(P1));
    const inside = ({ min, max }) => P0.x > min.x && P0.x < max.x && P0.z > min.z && P0.z < max.z;
    for (let s = 0; s <= n; s++) {
      const t = s / Math.max(1, n);
      const x = lerp(P0.x, P1.x, t), y = lerp(P0.y, P1.y, t), z = lerp(P0.z, P1.z, t);
      for (const ci of colGrid.get(key(Math.floor(x / BIN), Math.floor(z / BIN))) ?? []) {
        const { box, b } = cols[ci], { min, max } = box;
        if (x > min.x - 0.4 && x < max.x + 0.4 && z > min.z - 0.4 && z < max.z + 0.4 && y < max.y + 0.6 && y > min.y - 0.5 && !(b && inside(box))) return false;
      }
    }
    return true;
  }

  /** Where to stand: on the street where the camera looks, facing the same way. */
  function startPose() {
    const s = director.s;
    const f = forward(s.yaw, 0);
    let x = clamp(s.target.x, bounds.x0 + 1, bounds.x1 - 1), z = clamp(s.target.z, bounds.z0 + 1, bounds.z1 - 1);
    const ok = (px, pz) => (ensureNear(px, pz, 2), free(px, pz, null, true));
    const blocked = !ok(x, z);
    let found = !blocked;
    // back toward the camera until there is room to stand
    for (let i = 0; i < 400 && !found; i++) {
      x -= f.x * 0.5;
      z -= f.z * 0.5;
      found = ok(x, z);
    }
    if (!found) {
      // round about the target instead
      const tx = s.target.x, tz = s.target.z;
      for (let r = 1; r <= 40 && !found; r += 1) {
        for (let a = 0; a < 16 && !found; a++) {
          x = tx + Math.cos((a / 16) * Math.PI * 2) * r;
          z = tz + Math.sin((a / 16) * Math.PI * 2) * r;
          found = ok(x, z);
        }
      }
    }
    if (!found) return null;
    // looking at a facade: stand back across the pavement, so the building is in view. As far back
    // as STANDOFF allows, past a planter or a pole if need be, with nothing standing right before the eye
    if (blocked) {
      const clear = (px, pz, d) => {
        for (let a = 0.5; a <= Math.min(2.5, d); a += 0.5) if (!ok(px + f.x * a, pz + f.z * a)) return false;
        return true;
      };
      let pick = null, any = null;
      for (let d = STANDOFF; d > 0 && !pick; d -= 0.5) {
        const px = x - f.x * d, pz = z - f.z * d;
        if (!ok(px, pz)) continue;
        any ??= [px, pz];
        if (clear(px, pz, d)) pick = [px, pz];
      }
      if (pick ?? any) [x, z] = pick ?? any;
    }
    // a target up a facade (a building's elevation): look up toward it a little; on the street: level
    const eye = (groundAt(x, z) ?? 0) + EYE;
    const up = s.target.y - eye, across = Math.hypot(s.target.x - x, s.target.z - z);
    const pitch = s.target.y > 2.5 && across > 1 ? clamp((0.5 * Math.atan2(up, across)) / D2R, -6, 12) : -2;
    return { x, z, yaw: s.yaw, pitch };
  }

  // ───────────── the camera, through the director ─────────────
  const _t = new THREE.Vector3();
  function setView(eyePos, yawDeg, pitchDeg, fovDeg, dist, near) {
    const s = director.s;
    s.target.copy(eyePos).addScaledVector(forward(yawDeg, pitchDeg), dist);
    s.yaw = yawDeg;
    s.pitch = pitchDeg;
    s.fov = fovDeg;
    s.frameH = 2 * dist * Math.tan((fovDeg * D2R) / 2);
    s.clip = Infinity;
    s.near = near;
    director.hold = null; // no push: the lens holds still
    director.apply();
    city.sky?.position.copy(camera.position);
  }

  /** A fresh shot every few metres or every quarter turn: the shadows refit to where you are. */
  function refit(force = false) {
    const p = camera.position;
    if (!force && fit && Math.hypot(p.x - fit.x, p.z - fit.z) < 5 && Math.abs(lerpAngle(fit.yaw, yaw, 1) - fit.yaw) < 25 && Math.abs(pitch - fit.pitch) < 20) return;
    fit = { x: p.x, z: p.z, yaw, pitch };
    const s = director.s;
    director.shot = { id: "walk", name: "walk", explore: true, target: s.target.toArray(), yaw: s.yaw, pitch: s.pitch, fov: s.fov, frameH: s.frameH, push: 0 };
  }

  /** The director's state as a shot, to fly back to. */
  function shotNow() {
    const s = director.s, sh = director.shot;
    return { id: sh?.id ?? "explore", name: sh?.name, explore: true, approach: sh?.approach, target: s.target.toArray(), yaw: s.yaw, pitch: s.pitch, frameH: s.frameH, fov: s.fov, clip: s.clip, push: 0 };
  }
  const camOf = (sh) => {
    const d = sh.frameH / (2 * Math.tan((sh.fov * D2R) / 2));
    return { P: new THREE.Vector3().fromArray(sh.target).addScaledVector(forward(sh.yaw, sh.pitch), -d), d, near: Number.isFinite(sh.clip) ? Math.max(0.5, d - sh.clip) : Math.max(0.25, d * 0.02) };
  };

  // ───────────── enter, leave ─────────────
  function enter() {
    if (mode !== "off" || ctx.tab !== "explore") return false;
    // a flight under way: the walk starts from where it was going
    const going = director.move ? director.shot : null;
    saved = { shot: going?.target ? { ...going, push: 0 } : shotNow(), orbit: true, collapsed: !!ctx.band?.collapsed };
    if (director.move) {
      director.move.resolve?.();
      director.endMove();
    }
    director.disableOrbit?.();
    ctx.cast?.park?.();
    prepare();
    const start = startPose();
    if (!start) {
      console.warn("[first-person] no room to stand where the camera looks");
      if (saved.orbit) director.enableOrbit?.(new THREE.Vector3().fromArray(saved.shot.target));
      saved = null;
      return false;
    }
    const foot = groundAt(start.x, start.z) ?? 0;
    pos.set(start.x, foot, start.z);
    yaw = yawGoal = start.yaw;
    pitch = pitchGoal = start.pitch;
    fov = fovGoal = FOV;
    vx = vz = hop = hopV = 0;
    eyeY = foot + EYE;
    stride = bobAmp = 0;
    keys.clear();
    aim = null;
    fit = null;

    // the page: the walk's own chrome on, the band folded, the pointer locked, no stale hover
    mode = "in";
    document.activeElement?.blur?.();
    chip.remove();
    canvas.dispatchEvent(new PointerEvent("pointerleave"));
    if (typeof ctx.band?.collapse === "function") ctx.band.collapse(true, { remember: false });
    lock();

    // the way down: a glide along the line of sight, or the director's flight over the roofs
    const P1 = new THREE.Vector3(start.x, eyeY, start.z);
    const P0 = camera.position.clone();
    if (camera.fov >= 15 && clearPath(P0, P1)) {
      const d0 = director.distance();
      glide = { t: 0, dur: GLIDE * (ctx.reduced ? 1.3 : 1), P0, P1, yaw0: director.s.yaw, yaw1: yaw, pitch0: director.s.pitch, pitch1: pitch, fov0: camera.fov, fov1: fov, d0, d1: LOOK, n0: camera.near, n1: NEAR, end: land };
      myMove = null;
    } else {
      const f = forward(yaw, pitch);
      const shot = { id: "walk", name: "walk", explore: true, push: 0, target: P1.clone().addScaledVector(f, LOOK).toArray(), yaw, pitch, fov, frameH: 2 * LOOK * Math.tan((fov * D2R) / 2) };
      director.flyTo(shot, { duration: FLY });
      myMove = director.move;
    }
    refit(true);
    return true;
  }

  function land() {
    mode = "walk";
    glide = null;
    myMove = null;
    document.body.dataset.walk = "on";
    sayKeys();
    setView(new THREE.Vector3(pos.x, eyeY, pos.z), yaw, pitch, fov, LOOK, NEAR);
    refit(true);
  }

  /** Leave the walk. `fly`: back to where the camera was; otherwise the camera stays for whoever took it. */
  function exit({ fly = true } = {}) {
    if (mode === "off") return;
    if (mode === "out") {
      // on the way back already; with fly off (a tab change, someone else's flight) the camera stays
      if (!fly) (glide = null), (mode = "off");
      return;
    }
    if (myMove && director.move === myMove) {
      director.move.resolve?.();
      director.endMove();
    }
    myMove = null;
    glide = null;
    keys.clear();
    press = null;
    unlock();
    delete document.body.dataset.walk;
    cross.removeAttribute("data-aim");
    canvas.style.cursor = "";
    if (aim) world.highlight(null, ctx.selected);
    aim = null;
    if (typeof ctx.band?.collapse === "function" && saved) ctx.band.collapse(saved.collapsed, { remember: false });
    const back = saved;
    saved = null;
    mode = "off";
    mountChip();
    if (!fly || !back || ctx.tab !== "explore") return;
    const sh = back.shot;
    const to = camOf(sh);
    if (sh.fov >= 15 && clearPath(camera.position, to.P)) {
      // straight back up the way we came
      mode = "out";
      glide = { t: 0, dur: GLIDE * (ctx.reduced ? 1.3 : 1), P0: camera.position.clone(), P1: to.P, yaw0: yaw, yaw1: sh.yaw, pitch0: pitch, pitch1: sh.pitch, fov0: camera.fov, fov1: sh.fov, d0: LOOK, d1: to.d, n0: camera.near, n1: to.near, end: () => settle(back) };
    } else {
      director.flyTo(sh, { duration: FLY });
      if (back.orbit) director.enableOrbit?.(new THREE.Vector3().fromArray(sh.target));
    }
  }

  /** Back where we were: the director's own state again, and its orbit. */
  function settle(back) {
    const sh = back.shot, s = director.s;
    s.target.fromArray(sh.target);
    Object.assign(s, { yaw: sh.yaw, pitch: sh.pitch, frameH: sh.frameH, fov: sh.fov, clip: sh.clip ?? Infinity });
    s.near = camOf(sh).near;
    director.shot = sh;
    director.startHold?.();
    director.apply();
    glide = null;
    mode = "off";
    if (back.orbit) director.enableOrbit?.(s.target.clone());
  }

  function glideStep(dt) {
    const g = glide;
    g.t = Math.min(1, g.t + dt / g.dur);
    const e = ease.smooth(g.t);
    const P = new THREE.Vector3().lerpVectors(g.P0, g.P1, e);
    setView(P, lerpAngle(g.yaw0, g.yaw1, e), lerp(g.pitch0, g.pitch1, e), fovLerp(g.fov0, g.fov1, e), lerp(g.d0, g.d1, e), logLerp(g.n0, g.n1, e));
    if (mode === "in") ensureNear(g.P1.x, g.P1.z, 24, BUDGET);
    if (g.t >= 1) g.end();
    else if (performance.now() - (g.fitAt ?? 0) > 250) (g.fitAt = performance.now()), refit(true);
  }

  // ───────────── pointer lock ─────────────
  function lock() {
    if (lockRefused || !canvas.requestPointerLock) return;
    try {
      const r = canvas.requestPointerLock();
      r?.catch?.(() => {
        lockRefused = true;
        sayKeys();
      });
    } catch {
      lockRefused = true;
    }
  }
  function unlock() {
    if (document.pointerLockElement !== canvas) return;
    releasing = true;
    document.exitPointerLock?.();
  }
  document.addEventListener("pointerlockchange", () => {
    const was = locked;
    locked = document.pointerLockElement === canvas;
    if (mode === "walk" || mode === "in") sayKeys();
    if (!was || locked) return;
    if (releasing) return void (releasing = false);
    if (mode !== "walk" && mode !== "in") return;
    // the browser let go: Esc (leave), or the window lost focus (stay, and drag to look until a click)
    if (!document.hasFocus() || performance.now() - blurAt < 300) return;
    swallowEsc = performance.now() + 600;
    exit();
  });
  document.addEventListener("pointerlockerror", () => {
    lockRefused = true;
    if (mode !== "off") sayKeys();
  });
  addEventListener("blur", () => {
    blurAt = performance.now();
    keys.clear();
  });

  // ───────────── input ─────────────
  const WALK_KEYS = new Set(["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "ShiftLeft", "ShiftRight", "Space", "KeyQ", "KeyE"]);
  addEventListener("keydown", (e) => {
    if (typing(e)) return;
    const mods = e.ctrlKey || e.metaKey || e.altKey;
    if (mode === "off" || mode === "out") {
      if (e.key === "Escape" && performance.now() < swallowEsc) {
        // the Esc that let go of the pointer lock already left the walk; it is not also main.js's Overview
        e.stopImmediatePropagation();
        e.preventDefault();
        return;
      }
      if (mode === "off" && e.code === "KeyF" && !e.repeat && !mods && ctx.tab === "explore") {
        e.stopImmediatePropagation();
        e.preventDefault();
        enter();
      }
      return;
    }
    if (mods) return;
    if (e.key === "Escape" || e.code === "KeyF") {
      e.stopImmediatePropagation();
      e.preventDefault();
      if (!e.repeat) exit();
      return;
    }
    if (!WALK_KEYS.has(e.code)) return; // B (the band), / (search) and the rest go on as usual
    e.stopImmediatePropagation();
    e.preventDefault();
    keys.add(e.code);
    if (e.repeat) return;
    if (e.code === "Space" || e.code === "KeyQ") hopReq = true;
    if (e.code === "KeyE" && mode === "walk") openAim();
  }, { capture: true });
  addEventListener("keyup", (e) => {
    keys.delete(e.code);
  }, { capture: true });
  addEventListener("focusin", (e) => typing(e) && keys.clear());

  // the canvas is ours while walking: no orbit, no hover, no building click, no room zoom
  const onPointer = (e) => {
    if (mode === "off" || mode === "out" || e.target !== canvas || passing) return;
    e.stopImmediatePropagation();
    if (e.cancelable && e.type !== "pointermove") e.preventDefault();
    if (mode !== "walk") return;
    if (e.type === "pointerdown") {
      press = { moved: 0, button: e.button };
      if (!locked) {
        canvas.setPointerCapture?.(e.pointerId);
        canvas.style.cursor = "grabbing";
      }
    } else if (e.type === "pointermove") {
      const dx = e.movementX ?? 0, dy = e.movementY ?? 0;
      if (locked) look(dx * SENS_LOCK, dy * SENS_LOCK);
      else if (press && e.buttons) {
        // drag to look: grab the city, as the orbit does
        look(-dx * SENS_DRAG, -dy * SENS_DRAG);
      }
      if (press) press.moved += Math.hypot(dx, dy);
    } else if (e.type === "pointerup" || e.type === "pointercancel") {
      const p = press;
      press = null;
      if (canvas.hasPointerCapture?.(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
      if (!locked) canvas.style.cursor = "grab";
      if (e.type === "pointercancel" || !p || p.button !== 0 || p.moved > 6) return;
      // a click: back into the lock if the window took it away, else open what the crosshair is on
      if (!locked && !lockRefused) return lock();
      openAim();
    } else if (e.type === "wheel") {
      fovGoal = clamp(fovGoal * Math.exp(clamp(e.deltaY, -120, 120) * 0.0012), FOV_MIN, FOV_MAX);
    }
  };
  for (const t of ["pointerdown", "pointermove", "pointerup", "pointercancel", "click", "dblclick", "auxclick", "contextmenu", "wheel"]) {
    addEventListener(t, onPointer, { capture: true, passive: false });
  }
  function look(dYaw, dPitch) {
    yawGoal += dYaw;
    pitchGoal = clamp(pitchGoal - dPitch, -PITCH_MAX, PITCH_MAX);
  }

  // ───────────── the crosshair: what it is on, and opening it ─────────────
  const ray = new THREE.Raycaster();
  const centre = new THREE.Vector2(0, 0);
  const CLOCK = "clock"; // the street clock: the crosshair on it, a click opens its read as in Explore
  const shownChain = (o) => {
    for (let x = o; x; x = x.parent) if (!x.visible) return false;
    return true;
  };
  // the props near by, which stand in front of what is behind them (refreshed every few metres)
  let occList = [], occAt = null;
  function occluders() {
    if (occAt && Math.hypot(pos.x - occAt.x, pos.z - occAt.z) < 8) return occList;
    occAt = { x: pos.x, z: pos.z };
    const r = 48;
    occList = statics.filter((s) => s.x1 > pos.x - r && s.x0 < pos.x + r && s.z1 > pos.z - r && s.z0 < pos.z + r).map((s) => s.o);
    return occList;
  }
  /** What the crosshair is on: a building's path, CLOCK, or null (sky, street, a prop, too far). */
  function pickAim() {
    ray.setFromCamera(centre, camera);
    ray.near = 0;
    ray.far = REACH;
    let dOcc = Infinity;
    for (const h of ray.intersectObjects(occluders(), false)) {
      if (!shownChain(h.object)) continue;
      dOcc = h.distance;
      break;
    }
    const dClock = city.clock?.group && shownChain(city.clock.group) ? city.clock.hit?.(ray) ?? null : null;
    const p = world.pick(centre, camera);
    let dB = Infinity;
    if (p) {
      const box = world.get(p)?.box;
      dB = !box || box.containsPoint(camera.position) ? 0 : ray.ray.intersectBox(box, _t)?.distanceTo(camera.position) ?? 0;
    }
    if (dClock != null && dClock < REACH && dClock < dB && dClock < dOcc + 0.5) return CLOCK;
    if (!p || dB > REACH || dOcc < dB - 0.3) return null;
    return p;
  }
  function showAim() {
    world.highlight(aim === CLOCK ? null : aim, ctx.selected);
    if (aim && aim !== ctx.selected) cross.dataset.aim = "open";
    else cross.removeAttribute("data-aim");
  }
  function openAim() {
    const p = pickAim();
    if (p === CLOCK) return clickClock();
    if (!p || p === ctx.selected) return;
    ctx.focus(p); // main.js: selected, its cutaway, the band, the map
    // ...and its flight to the building's elevation, which we do not take: we stay on foot
    if (director.move) {
      director.move.resolve?.();
      director.endMove();
    }
    director.disableOrbit?.();
    setView(camera.position.clone(), yaw, pitch, fov, LOOK, NEAR);
    refit(true);
    aim = p;
    showAim();
  }
  /**
   * The clock under the crosshair: the click goes to features/clock-click.js as a click at the
   * picture's centre. It flies to the clock and reads it in the band, which ends the walk there.
   */
  let passing = false;
  function clickClock() {
    const r = canvas.getBoundingClientRect();
    const o = { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0, buttons: 1, pointerId: 1, pointerType: "mouse", isPrimary: true, bubbles: true, cancelable: true };
    passing = true;
    try {
      canvas.dispatchEvent(new PointerEvent("pointerdown", o));
      canvas.dispatchEvent(new PointerEvent("pointerup", { ...o, buttons: 0 }));
    } finally {
      passing = false;
    }
  }

  // ───────────── a step on foot ─────────────
  const spot = { floor: 0 };
  function walk(dt) {
    // rebuild the boxes as the city grows or shrinks
    if ((rebuildT += dt) > 3) {
      rebuildT = 0;
      if (city.buildings.size !== builtSize) buildColliders();
    }
    // things in the way, around here: the static ones lazily, the instanced ones as they are packed
    ensureNear(pos.x, pos.z, 2.5);
    ensureNear(pos.x, pos.z, 26, BUDGET);
    if ((harvestT += dt) > 0.15) {
      harvestT = 0;
      harvest(pos.x, pos.z, 6);
    }

    // look: smoothed a little, never snappy
    const k = 1 - Math.exp(-22 * dt);
    yaw += (yawGoal - yaw) * k;
    pitch += (pitchGoal - pitch) * k;
    if (Math.abs(yaw) > 3600) {
      const wrap = Math.round(yaw / 360) * 360;
      yaw -= wrap;
      yawGoal -= wrap;
    }
    fov = damp(fov, fovGoal, 8, dt);

    // move: eased in and out, then slid along whatever is in the way
    const ahead = (keys.has("KeyW") || keys.has("ArrowUp") ? 1 : 0) - (keys.has("KeyS") || keys.has("ArrowDown") ? 1 : 0);
    const side = (keys.has("KeyD") || keys.has("ArrowRight") ? 1 : 0) - (keys.has("KeyA") || keys.has("ArrowLeft") ? 1 : 0);
    const run = keys.has("ShiftLeft") || keys.has("ShiftRight");
    const f = forward(yaw, 0);
    let wx = f.x * ahead - f.z * side, wz = f.z * ahead + f.x * side;
    const wl = Math.hypot(wx, wz);
    const speed = run ? RUN : WALK;
    if (wl > 0) (wx = (wx / wl) * speed), (wz = (wz / wl) * speed);
    const rate = wl > 0 ? 9 : 7;
    vx = damp(vx, wx, rate, dt);
    vz = damp(vz, wz, rate, dt);
    if (Math.hypot(vx, vz) < 0.02 && !wl) vx = vz = 0;

    if (!free(pos.x, pos.z)) unstick(dt);
    const dist = Math.hypot(vx, vz) * dt;
    const steps = Math.max(1, Math.ceil(dist / 0.1));
    const sx = (vx * dt) / steps, sz = (vz * dt) / steps;
    let moved = 0;
    for (let s = 0; s < steps; s++) {
      if (free(pos.x + sx, pos.z + sz)) (pos.x += sx), (pos.z += sz), (moved += Math.hypot(sx, sz));
      else if (sx && free(pos.x + sx, pos.z)) (pos.x += sx), (moved += Math.abs(sx)), (vz *= 0.5);
      else if (sz && free(pos.x, pos.z + sz)) (pos.z += sz), (moved += Math.abs(sz)), (vx *= 0.5);
      else {
        vx *= 0.2;
        vz *= 0.2;
        break;
      }
    }

    // the ground under the feet (a step up the curb, or into an open building's room), the hop, the bob
    free(pos.x, pos.z, spot);
    const foot = spot.floor ?? groundAt(pos.x, pos.z) ?? pos.y;
    pos.y = foot;
    eyeY = damp(eyeY, foot + EYE, 14, dt);
    if (hopReq && hop === 0) hopV = HOP;
    hopReq = false;
    if (hop > 0 || hopV > 0) {
      hop += hopV * dt;
      hopV -= GRAVITY * dt;
      if (hop <= 0) hop = hopV = 0;
    }
    let bob = 0;
    if (!ctx.reduced) {
      stride += moved / (run ? 2.2 : 1.6); // a step every 0.8 m walking, 1.1 m running
      bobAmp = damp(bobAmp, moved > 0.001 && hop === 0 ? 1 : 0, 6, dt);
      bob = Math.sin(stride * Math.PI * 2) * 0.022 * bobAmp;
    }
    setView(_t.set(pos.x, eyeY + hop + bob, pos.z), yaw, pitch, fov, LOOK, NEAR);
    refit();

    // the crosshair, ten times a second
    if ((aimT += dt) > 0.1 || ctx.selected !== lastSel) {
      aimT = 0;
      const p = pickAim();
      if (p !== aim || ctx.selected !== lastSel) {
        aim = p;
        lastSel = ctx.selected;
        showAim();
      }
    }
  }

  /** Something closed in around us (an open building shut): ease out to the nearest free spot. */
  function unstick(dt) {
    for (let r = 0.1; r <= 6; r += 0.1) {
      for (let a = 0; a < 16; a++) {
        const x = pos.x + Math.cos((a / 16) * Math.PI * 2) * r, z = pos.z + Math.sin((a / 16) * Math.PI * 2) * r;
        if (!free(x, z)) continue;
        const step = Math.min(1, (5 * dt) / r);
        pos.x = lerp(pos.x, x, r < 0.3 ? 1 : step);
        pos.z = lerp(pos.z, z, r < 0.3 ? 1 : step);
        return;
      }
    }
  }

  // ───────────── the hooks ─────────────
  function update(state, dt) {
    ctx.loop?.busy?.("walk", mode !== "off"); // the frame loop keeps its full rate while walking (CONTRACTS 2i)
    if (mode === "off") return;
    if (ctx.tab !== "explore") return exit({ fly: false });
    // someone else took the camera (the band's Overview, the map, the search): let them have it
    if (director.orbit || (director.move && director.move !== myMove)) return exit({ fly: false });
    if (glide) return glideStep(dt);
    if (mode === "in") {
      if (myMove && director.move === myMove) return void ensureNear(pos.x, pos.z, 24, BUDGET);
      return land(); // the flight over the roofs has landed
    }
    if (mode === "walk") walk(dt);
  }

  return {
    update,
    onTab(name) {
      if (mode !== "off" && name !== "explore") exit({ fly: false });
      if (name === "explore") mountChip();
    },
    /** For the console and tests: enter(), exit(), state() */
    walk: {
      enter,
      exit,
      state: () => ({ mode, locked, lockRefused, x: +pos.x.toFixed(2), z: +pos.z.toFixed(2), ground: +pos.y.toFixed(2), eye: +camera.position.y.toFixed(2), yaw: +yaw.toFixed(1), pitch: +pitch.toFixed(1), fov: +fov.toFixed(1), aim, near: camera.near, cells: occ.size, statics: statics.length, done: statics.filter((s) => s.done).length, insts: insts.length, groundTris: gTri.length / 9 }),
      look: (dy, dp) => look(dy, dp),
      /** stand somewhere (if there is room): x, z, and optionally the yaw and pitch to face */
      place(x, z, yawDeg = yaw, pitchDeg = pitch) {
        if (mode !== "walk") return false;
        ensureNear(x, z, 4);
        harvest(x, z, 6);
        if (!free(x, z)) return false;
        pos.x = x;
        pos.z = z;
        yaw = yawGoal = yawDeg;
        pitch = pitchGoal = pitchDeg;
        vx = vz = 0;
        free(x, z, spot);
        eyeY = (spot.floor ?? groundAt(x, z) ?? 0) + EYE;
        return true;
      },
      free: (x, z) => free(x, z),
      open: () => openAim(),
    },
  };
}
