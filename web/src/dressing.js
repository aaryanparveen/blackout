import * as THREE from "three";
import * as E from "./exterior-paint.js";
import { LIB_ROLES, facadeText } from "./layout.js";
import { partsMesh, heroRoofParts, roofHeight, atF } from "./rooftops.js";

/*
 * Painted facades over the 8 Blender buildings, in the kit of exterior-paint.js: the same
 * hand as the rooms. Each building's main face says what it is (LIB_ROLES, by slot: the
 * environment is fixed), lettered from the folder's note (building.notes: sign, tagline, signs;
 * layout.js facadeText gives the defaults); its windows, doors and proportions come from the
 * Blender model, read off its window and door meshes.
 *
 * A face is one plane 0.3 m in front of the wall, with one painted material that goes into b.mats,
 * so the cutaway clips it with the building. The folder's files own the first windows on the main
 * face (the helpers' own shops): they light while the file is in the agent's context. A few other
 * windows are lit for life; all of them go out with the power, and redden at night.
 *
 * Each is composed of more than its model: parts stand in front of it and on its roof (rooftops.js
 * partsKit): the civic hall's portico, lantern tower and stepped wings; the station's platform
 * canopies, rose gable and a train-shed vault per line; the arcade's row of little shop houses;
 * the closed shop's shutter boxes and boards; the kiosk. Their materials join b.mats too.
 *
 * Every building publishes `b.grid` (CONTRACTS 2c), read off its main face's windows, and
 * `b.repaintFacade()`, which paints its faces and name board again from `b.notes`.
 */

export { LIB_ROLES };
const WALL_MAT = /^Wall/;
/** px per metre on each main face: rich where the camera comes close, coarse where it never does */
const DETAIL = { root: 28, core: 28, defaults: 28, adapters: 24, cancel: 18, helpers: 18, platform: 16, env: 9 };
const OUT = { "+x": [1, 0, 0], "-x": [-1, 0, 0], "+z": [0, 0, 1], "-z": [0, 0, -1] };
const GROUND_OF = { gateway: "portico", civic: "portico", station: "platform", shops: "shopfront", registry: "lobby", closed: "shopfront", wings: "lobby", kiosk: "shopfront" };

/** Connected pieces of a mesh as world boxes. */
function pieces(mesh) {
  const g = mesh.geometry, pos = g.attributes.position, idx = g.index;
  const n = pos.count, par = new Int32Array(n).map((_, i) => i);
  const find = (a) => {
    while (par[a] !== a) a = par[a] = par[par[a]];
    return a;
  };
  const join = (a, b) => {
    a = find(a);
    b = find(b);
    if (a !== b) par[a] = b;
  };
  if (idx) for (let i = 0; i < idx.count; i += 3) join(idx.getX(i), idx.getX(i + 1)), join(idx.getX(i), idx.getX(i + 2));
  const seen = new Map();
  for (let i = 0; i < n; i++) {
    const k = `${pos.getX(i).toFixed(3)},${pos.getY(i).toFixed(3)},${pos.getZ(i).toFixed(3)}`;
    if (seen.has(k)) join(i, seen.get(k));
    else seen.set(k, i);
  }
  mesh.updateWorldMatrix(true, false);
  const boxes = new Map(), v = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    const root = find(i);
    v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
    if (!boxes.has(root)) boxes.set(root, new THREE.Box3());
    boxes.get(root).expandByPoint(v);
  }
  return [...boxes.values()];
}

function sideOf(box, wall) {
  const s = box.getSize(new THREE.Vector3());
  const c = box.getCenter(new THREE.Vector3());
  if (s.x < s.z) return Math.abs(c.x - wall.max.x) < Math.abs(c.x - wall.min.x) ? "+x" : "-x";
  return Math.abs(c.z - wall.max.z) < Math.abs(c.z - wall.min.z) ? "+z" : "-z";
}

/** a painted material's canvases go once on the GPU; `paint()` gives the art again after a lost context */
function letGo(mat, paint) {
  E.freeOnUpload([mat.map, mat.userData.u.uPMask.value], { repaint: () => ((a) => [a.canvas, a.mask])(paint()) });
}

/** the folder's name board, standing on the parapet: its own small painting */
function paintBoard(key, line, sub, accent) {
  const size = 1.5;
  const lines = [line];
  const bw = Math.max(E.measure(lines[0], size) + 2.4, E.measure(sub, 0.42, "body") + 1.6, 7);
  const bh = 2.5, legs = 1.2;
  const p = E.canvasPainter(bw, bh + legs + 0.6, { k: 40 });
  for (const u of [0.7, bw - 0.7]) {
    p.rect(u - 0.09, 0, u + 0.09, legs, E.DEEP, 0.8);
    p.line([[u - 0.6, 0], [u + 0.06, legs]], 2);
  }
  E.signboard(p, 0, legs, bw, bh, lines, { sub, bulbs: true, accent });
  E.crow(p, bw - 1.1, legs + bh, 0.75, -1);
  return { canvas: p.canvas, mask: p.mask, rects: [], files: [], W: bw, H: bh + legs + 0.6 };
}
function nameBoard(key, line, sub, accent, lit) {
  const art = paintBoard(key, line, sub, accent);
  const mat = E.facadeMaterial(art, { level: lit, alphaTest: 0.5, name: `Sign:${key}` });
  const geo = new THREE.PlaneGeometry(art.W, art.H);
  const mesh = new THREE.Mesh(geo, mat);
  // its back: the same cut-out, in shadow, so the lettering never reads mirrored
  const back = new THREE.Mesh(geo, new THREE.MeshToonMaterial({ map: mat.map, color: 0x1c1220, alphaTest: 0.5, gradientMap: mat.gradientMap }));
  back.rotation.y = Math.PI;
  back.position.z = -0.02;
  back.castShadow = true;
  mesh.add(back);
  mesh.userData.size = [art.W, art.H];
  return mesh;
}

/** the note over the analyzer's default, field by field */
function textOf(b, base) {
  const n = b.notes ?? {};
  const pick = (k) => (n[k] != null && n[k] !== "" ? String(n[k]) : base[k]);
  const signs = Array.isArray(n.signs) && n.signs.length ? n.signs.map(String) : base.signs;
  const role = n.role && E.STYLE[n.role] ? n.role : base.role;
  return { sign: pick("sign"), tagline: pick("tagline"), signs, role };
}

/** cluster values within `tol`: sorted centres */
function clusters(vals, tol) {
  const s = [...vals].sort((a, b) => a - b);
  const out = [];
  for (const v of s) {
    const last = out[out.length - 1];
    if (last && v - last.max <= tol) (last.max = v), last.vals.push(v);
    else out.push({ min: v, max: v, vals: [v] });
  }
  return out.map((c) => ({ ...c, mid: c.vals.reduce((a, b) => a + b, 0) / c.vals.length }));
}

/**
 * The main face's grid (CONTRACTS 2c): floors from the rows of windows, bays from their columns
 * (merged to rooms about 4.5-7 m wide), in the frame's u.
 */
function gridOf(b, wins, groundH, wallTop, uOf, role) {
  const upper = wins.filter((w) => w.y >= groundH - 0.8);
  const rows = clusters(upper.map((w) => w.y), 0.5).map((c) => {
    const ws = upper.filter((w) => Math.abs(w.y - c.mid) <= 0.6);
    return { y0: Math.min(...ws.map((w) => w.y)), y1: Math.max(...ws.map((w) => w.y + w.h)) };
  });
  // floor levels: the street floor, then one per row of windows (its sill less a little), the roofline;
  // every storey at least 2.8 m, all under the wall top
  const levels = [0.15];
  const top = wallTop - 0.3;
  let ground = Math.max(2.8, Math.min(groundH, rows.length ? rows[0].y0 - 0.4 : groundH));
  for (const [i, r] of rows.entries()) {
    const prev = i ? rows[i - 1].y1 : 0.15;
    const lv = i === 0 ? ground : Math.max(levels[levels.length - 1] + 2.8, r.y0 - Math.min(1.0, (r.y0 - prev) / 2));
    if (lv + 2.8 > top) break;
    levels.push(lv);
  }
  if (levels.length === 1) levels.push(Math.min(ground, top - 2.8));
  ground = levels[1];
  const lastRow = rows[levels.length - 2];
  levels.push(Math.max(levels[levels.length - 1] + 2.8, Math.min(top, lastRow ? lastRow.y1 + 0.9 : top)));
  if (levels[levels.length - 1] > top + 0.01) levels.pop();
  // bays: the windows' columns, their boundaries halfway between, merged up to a room's width
  const cols = clusters(wins.map((w) => uOf(w.x + w.w / 2)), 0.6).map((c) => c.mid);
  const bays = [];
  if (cols.length) {
    const half = cols.length > 1 ? Math.min(...cols.slice(1).map((c, i) => c - cols[i])) / 2 : 2.4;
    const edges = [cols[0] - half, ...cols.slice(1).map((c, i) => (c + cols[i]) / 2), cols[cols.length - 1] + half];
    let a = edges[0];
    for (let i = 1; i < edges.length; i++) {
      if (edges[i] - a >= 4.4 || i === edges.length - 1) {
        if (i === edges.length - 1 && edges[i] - a < 3 && bays.length) bays[bays.length - 1][1] = edges[i];
        else bays.push([a, edges[i]]);
        a = edges[i];
      }
    }
  }
  return { face: b.frame, floors: levels.length - 1, floorH: levels, bays, ground: { kind: GROUND_OF[role] ?? "lobby", h: ground } };
}

/**
 * Painted planes over the 8 Blender buildings and their composed parts. Wall planes and parts go
 * into b.mats, so the cutaway clips them with the facade; the name boards stand on the parapet and
 * stay when a building opens. Call before city.js assigns the clipping planes.
 *   heroes  [{ style, path, folder: { label, files }, node, frame, windows, mats, plate, lit, notes? }]
 *   repo    the repo's short name, lettered on the gateway's board
 */
export async function dressBuildings(heroes, { repo = "repo" } = {}) {
  await E.fontsReady();
  const t0 = performance.now();
  const group = new THREE.Group();
  group.name = "dressing";
  for (const b of heroes) {
    const key = b.style;
    const meta = LIB_ROLES[key];
    // a slot with no folder mapped to it stands empty (city.js hides it)
    if (!meta || !b.path) continue;
    const folder = b.folder;
    const base = facadeText(b.path, meta.role, { slot: key, repo, files: folder.files ?? [] });
    // the main wall box, the windows and doors
    let wallBox = null, parapetTop = 0;
    const wins = [], doors = [];
    b.node.traverse((o) => {
      if (!o.isMesh) return;
      const n = o.material.name;
      if (WALL_MAT.test(n)) {
        for (const bx of pieces(o)) {
          parapetTop = Math.max(parapetTop, bx.max.y);
          if (!wallBox || bx.getSize(new THREE.Vector3()).lengthSq() > wallBox.getSize(new THREE.Vector3()).lengthSq()) wallBox = bx;
        }
      } else if (n === "WindowDark" || n === "WindowLit" || o.material === b.windows) {
        for (const bx of pieces(o)) wins.push({ box: bx });
      } else if (n === "Door") for (const bx of pieces(o)) doors.push(bx);
    });
    if (!wallBox) continue;
    const lit = () => b.lit;
    const wallTop = parapetTop;
    const sides = new Set([b.frame.side]);
    for (const w of wins) sides.add(sideOf(w.box, wallBox));
    // every other side long enough to be seen gets a painted face too, with windows of its own in a
    // regular grid (the model has none there), so no back or side of a building shows the bare model
    const bare = new Set();
    for (const sd of ["+x", "-x", "+z", "-z"]) {
      const l = sd.endsWith("x") ? wallBox.max.z - wallBox.min.z : wallBox.max.x - wallBox.min.x;
      if (!sides.has(sd) && l >= 8) {
        sides.add(sd);
        bare.add(sd);
      }
    }
    const files = folder.files.map(([nm]) => `${b.path}/${nm}`);
    const faces = [];
    let mainFace = null;
    for (const side of sides) {
      if (!side) continue;
      const n = new THREE.Vector3(...OUT[side]);
      const right = new THREE.Vector3(n.z, 0, -n.x);
      const len = side.endsWith("x") ? wallBox.max.z - wallBox.min.z : wallBox.max.x - wallBox.min.x;
      const c = wallBox.getCenter(new THREE.Vector3());
      const faceD = side === "+x" ? wallBox.max.x : side === "-x" ? wallBox.min.x : side === "+z" ? wallBox.max.z : wallBox.min.z;
      const origin = new THREE.Vector3(side.endsWith("x") ? faceD : c.x, 0, side.endsWith("z") ? faceD : c.z);
      const u0 = -len / 2;
      const bottom = wallBox.min.y;
      const H = wallTop - bottom;
      const toRect = (bx) => {
        const a = bx.min.clone().sub(origin).dot(right), bb = bx.max.clone().sub(origin).dot(right);
        return { x: Math.min(a, bb) - u0, y: bx.min.y - bottom, w: Math.abs(bb - a), h: bx.max.y - bx.min.y };
      };
      const near = (bx) => {
        const d = (side.endsWith("x") ? (bx.min.x + bx.max.x) / 2 : (bx.min.z + bx.max.z) / 2) - faceD;
        const thin = side.endsWith("x") ? bx.max.x - bx.min.x : bx.max.z - bx.min.z;
        return Math.abs(d * (side.startsWith("+") ? 1 : -1)) < 0.5 && thin < 0.5;
      };
      // a bare side: windows above the ground floor, 3.6 m a storey, about 3.4 m apart, inset from the ends
      const grid = () => {
        const out = [], n = Math.max(1, Math.floor((len - 3.2) / 3.4)), gap = (len - 3.2) / n;
        for (let y = 4.4; y + 1.7 < H - 1.0; y += 3.6) for (let i = 0; i < n; i++) out.push({ x: 1.6 + gap * (i + 0.5) - 0.65, y, w: 1.3, h: 1.7 });
        return out;
      };
      const fw = bare.has(side) ? grid() : wins.filter((w) => near(w.box)).map((w) => toRect(w.box));
      const fd = doors.filter(near).map(toRect);
      const main = side === b.frame.side;
      // detail where it is seen: the main faces richer, the long ones and the sides coarser
      const k = main ? Math.min(DETAIL[key] ?? 20, 3000 / len) : Math.min(10, 1200 / len);
      const paint = () => {
        const t = textOf(b, base);
        const f = {
          W: len, H, wins: fw.map((w) => ({ ...w })), doors: fd.map((d) => ({ ...d })), groundH: 3.6, label: folder.label, sub: t.tagline, main,
          seed: E.hashStr(key + side), files: main ? files : [], signs: t.role === "shops" && !main ? [] : t.signs,
        };
        if (t.role === "gateway") f.gate = (fw.find((w) => w.w > 4)?.x ?? len * 0.4) + 2.5;
        return E.paintFacade(t.role, f, { k });
      };
      const art = paint();
      const mat = E.facadeMaterial(art, { level: lit, alive: () => b.life ?? 1, name: `Facade:${key}${side}` });
      letGo(mat, paint);
      b.mats.push(mat);
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(len, H), mat);
      plane.name = `facade:${key}${side}`;
      plane.userData.building = b.path;
      plane.userData.bare = bare.has(side); // a side the model left bare, painted with a window grid
      plane.position.copy(origin).addScaledVector(n, 0.3).setY(bottom + H / 2);
      plane.rotation.y = Math.atan2(n.x, n.z);
      plane.receiveShadow = true;
      group.add(plane);
      const face = { side, plane, mat, paint, origin, right, n, len, u0, H, bottom, fw, fd, toRect };
      faces.push(face);
      if (main) mainFace = face;
    }
    if (!mainFace) continue;

    // the name board on the parapet, beside the Blender name plate, nearest the plaza
    const { origin, right, n, len, u0, toRect } = mainFace;
    const t0_ = textOf(b, base);
    const sign = nameBoard(key, t0_.sign, t0_.tagline, E.STYLE[meta.role].accent, lit);
    sign.userData.paint = () => {
      const t = textOf(b, base);
      return paintBoard(key, t.sign, t.tagline, E.STYLE[t.role]?.accent ?? E.PUMPKIN);
    };
    letGo(sign.material, sign.userData.paint);
    const placeSign = () => {
      const [bw, bh] = sign.userData.size;
      const plaza = new THREE.Vector3(0, 0, 30).sub(origin).dot(right);
      let bu = THREE.MathUtils.clamp(plaza, -len / 2 + bw / 2 + 0.5, len / 2 - bw / 2 - 0.5);
      if (b.plate) {
        const pr = toRect(new THREE.Box3().setFromObject(b.plate));
        const pc = pr.x + u0 + pr.w / 2;
        if (Math.abs(pc - bu) < (pr.w + bw) / 2 + 0.4) {
          const leftRoom = pc - pr.w / 2 - 0.6 - bw / 2, rightRoom = pc + pr.w / 2 + 0.6 + bw / 2;
          bu = rightRoom + bw / 2 < len / 2 ? rightRoom : leftRoom - bw / 2 > -len / 2 ? leftRoom : bu;
        }
      }
      sign.position.copy(origin).addScaledVector(right, bu).addScaledVector(n, 0.32).setY(wallTop + bh / 2 - 0.05);
      sign.rotation.y = mainFace.plane.rotation.y;
      sign.updateMatrixWorld(true);
    };
    // the painted faces, stood 0.3 m off the walls: what the street sees (street lamps' brackets go on them)
    b.facePlanes = faces.map((f) => f.plane);
    placeSign();
    sign.name = `sign:${key}`;
    sign.castShadow = true;
    sign.traverse((o) => (o.userData.building = b.path));
    group.add(sign);
    b.sign = sign;

    // the grid of the main face, in the building's frame (u along frame.right from frame.origin)
    const shift = origin.clone().sub(b.frame.origin).dot(b.frame.right);
    const uOf = (x) => x + u0 + shift;
    b.grid = gridOf(b, mainFace.fw, 3.6, wallTop - mainFace.bottom, uOf, meta.role);

    // ── composed parts: in front of the face and on the roof ──
    const F = { o: origin.clone().addScaledVector(n, 0.3).setY(0), r: right.clone(), f: n.clone() };
    const parts = partsMesh(key, { level: lit, alive: () => b.life ?? 1 });
    const P = parts.parts;
    const roofY = (a, c) => {
      const p = atF(F, a, 0, c);
      return roofHeight(b.node, p.x, p.z, b.box.max.y);
    };
    const r = E.rng(E.hashStr(key + "parts"));
    if (meta.role === "civic") {
      // one portico per group of doors: doors close together share one, wider portico. A portico per door
      // overlapped its neighbour (two pediments, interleaved columns, z-fighting faces).
      const spans = mainFace.fd
        .map((d) => { const c = d.x + u0 + d.w / 2, w = Math.max(d.w + 3.4, 7.5); return [c - w / 2, c + w / 2]; })
        .sort((a, c) => a[0] - c[0]);
      const groups = [];
      for (const s of spans) {
        const g = groups.at(-1);
        if (g && s[0] < g[1] + 0.6) g[1] = Math.max(g[1], s[1]);
        else groups.push([...s]);
      }
      for (const [a, c] of groups) {
        const w = c - a;
        P.portico(F, (a + c) / 2, { w, d: 3.2, colH: 4.6, cols: w > 11 ? 6 : 4 });
      }
    } else if (meta.role === "station") {
      // platform canopies along the street floor, clear of the arched entrances
      const spans = mainFace.fd.map((d) => [d.x + u0 + d.w / 2 - Math.max(d.w + 1.2, 3.2) / 2 - 0.9, d.x + u0 + d.w / 2 + Math.max(d.w + 1.2, 3.2) / 2 + 0.9]).sort((a, c) => a[0] - c[0]);
      let a = -len / 2 + 0.6;
      for (const [s0, s1] of [...spans, [len / 2 - 0.6, len / 2]]) {
        if (s0 - a > 4) P.canopy(F, a, s0, 3.3, { d: 2.6 });
        a = Math.max(a, s1);
      }
    } else if (meta.role === "closed") {
      const k = Math.max(1, Math.round(len / 5));
      for (let i = 0; i < k; i++) P.shutterBox(F, -len / 2 + (i * len) / k + 0.35, -len / 2 + ((i + 1) * len) / k - 0.35, 3.6 - 0.8);
      for (const w of mainFace.fw) if (w.y > 2.8 && r.chance(0.28)) P.boards(F, u0, w.x, w.y, w.w, w.h, r);
    } else if (meta.role === "kiosk") {
      P.kiosk(F, 0, { w: 4.6 });
    }
    // on the roof (rooftops.js keeps the files clear of these spots)
    const hp = heroRoofParts(key, b.frame, b.box);
    const lines = t0_.signs?.length && meta.role === "station" ? t0_.signs : [];
    for (const q of hp.parts) {
      const a = q.a - shift;
      const y = roofY(a, q.c);
      if (q.kind === "lanternTower") P.lanternTower(F, a, q.c, y, { w: q.w, h: q.h });
      else if (q.kind === "steps") {
        P.wing(F, a, q.c, y, q.w, 3.2, q.d, { id: "civicwing", wall: E.mix(E.WALLS[0], E.PAPER, 0.42), tex: "stone", trim: E.PAPER, roof: E.COPPER, accent: E.CANDLE, door: E.WOOD });
        P.wing(F, a, q.c, y + 3.45, q.w * 0.66, 2.8, q.d * 0.66, { id: "civicwing", wall: E.mix(E.WALLS[0], E.PAPER, 0.42), tex: "stone", trim: E.PAPER, roof: E.COPPER, accent: E.CANDLE, door: E.WOOD });
      } else if (q.kind === "roseGable") P.roseGable(F, a, q.c - q.d / 2, y, { w: q.w, h: 3.8, d: q.d });
      else if (q.kind === "vault") {
        const ls = E.stationLines({ signs: lines });
        P.vault(F, a, q.c0, q.c1, y, { w: q.w, col: ls[q.line % ls.length][1] });
      }
      else if (q.kind === "storefront") P.storefront(F, a, q.c, y, q.w, q.h, q.d, q.v);
    }
    const pm = parts.finish();
    if (pm) {
      pm.group.traverse((o) => (o.userData.building = b.path));
      group.add(pm.group);
      b.mats.push(...pm.mats);
      b.parts = pm.group;
    }

    b.repaintFacade = () => {
      for (const fc of faces) {
        const art = fc.paint();
        if (E.repaint(fc.mat, art)) letGo(fc.mat, fc.paint);
        else {
          const nm = E.facadeMaterial(art, { level: lit, alive: () => b.life ?? 1, name: fc.mat.name });
          nm.clippingPlanes = fc.mat.clippingPlanes;
          nm.clipIntersection = fc.mat.clipIntersection;
          b.mats[b.mats.indexOf(fc.mat)] = nm;
          fc.plane.material = nm;
          E.dropPainted(fc.mat);
          fc.mat = nm;
          letGo(nm, fc.paint);
        }
      }
      const t = textOf(b, base);
      const art = paintBoard(key, t.sign, t.tagline, E.STYLE[t.role]?.accent ?? E.PUMPKIN);
      E.repaint(sign.material, art);
      letGo(sign.material, sign.userData.paint);
      sign.children[0].material.map = sign.material.map;
      if (Math.abs(art.W - sign.userData.size[0]) > 1e-3 || Math.abs(art.H - sign.userData.size[1]) > 1e-3) {
        sign.geometry.dispose();
        sign.geometry = new THREE.PlaneGeometry(art.W, art.H);
        sign.children[0].geometry = sign.geometry;
        sign.userData.size = [art.W, art.H];
        placeSign();
      }
      return b;
    };
  }
  console.info(`[paint] lib facades: ${Math.round(performance.now() - t0)} ms (${Math.round(t0)} → ${Math.round(performance.now())})`);
  return group;
}

/** Called every frame from applyCityState: power 1 → 0 at the blackout, night 0 → 1. */
export function updateFacades(power, night) {
  E.setLights(power, night);
}

export { layoutWindows } from "./exterior-paint.js";
