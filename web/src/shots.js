import * as THREE from "three";
import { elevation, eye } from "./director.js";
import { RULES } from "./codebase.js";
import { useLegacyKeys } from "./demo-script.js";
import { clockShots } from "./feature-clock.js";

/*
 * The shots. Story shots change the viewpoint hard from one to the next: flat
 * telephoto elevations against a worm's-eye, a high angle on the crosswalk, an eye-level
 * one-point down the street and a three-quarter across the junction. Each wide shot authors
 * where the foreground cast stands (foreground.js): `poles` is the view depth of the two pinned
 * verticals, `car` is [x, z, yaw, scale] on the ground, x to the right of the camera and z ahead
 * of it, in metres, yaw 0 facing the lens; the railing finds the bottom-right corner on its own.
 * Flat shots lay the cast out on one plane just in front of their subject.
 *
 * Explore uses `buildingShot(building)` (a flat elevation of any building's cutaway) and
 * `overviewShot()` (a calm high three-quarter over the whole city).
 *
 * Shots are updated in place on resize (the framings follow the frame's shape), so the director
 * and the demo can hold on to them. Building keys are folder paths (CONTRACTS.md); the old short
 * ids (`facade:core`) stay as aliases of the new ones (`facade:lib/core`).
 */

/** Old short building keys → folder paths. */
export const PATHS = {
  root: "lib", core: "lib/core", defaults: "lib/defaults", adapters: "lib/adapters",
  cancel: "lib/cancel", platform: "lib/platform", helpers: "lib/helpers", env: "lib/env",
};
const SHORT = Object.fromEntries(Object.entries(PATHS).map(([k, v]) => [v, k]));

/** A building by folder path or old key, whether `city.buildings` is a Map by path or an object by key. */
export function getBuilding(city, key) {
  const B = city.buildings;
  const path = PATHS[key] ?? key, short = SHORT[key] ?? key;
  return B.get ? B.get(path) ?? B.get(short) : B[short] ?? B[path];
}
const everyBuilding = (city) =>
  city.buildings.get ? [...city.buildings.values()] : [...Object.values(city.buildings), ...(Array.isArray(city.district) ? city.district : [])];
const pathOf = (b) => b.path ?? PATHS[b.key] ?? b.key ?? b.name;

export const shots = {};
let ctx = null; // the city and director of the last build, for buildingShot / overviewShot

/** Build (or, on resize, update in place) every story shot. Returns the shared `shots` object. */
export function buildShots(city, director) {
  ctx = { city, director };
  useLegacyKeys(!city.buildings.get); // until city.js keys buildings by path, mirror the old keys
  director.bounds = cityBounds(city);
  director.occluders = () => occluders(city);
  const aspect = Math.max(director.camera.aspect, 1.2);
  const def = (id, s) => Object.assign((shots[id] ??= {}), s, { id });
  const alias = (old, id) => (shots[old] = shots[id]);

  // the anamorphic key view: from here alone the KIRO letters (kiro.js) lock into one word.
  // The opening is a slow lens change on this one framing; the cast stands on the target
  // plane, which a pure lens change leaves where it is, so it holds still through the reveal
  def("title", { name: "title", target: [-1, 6, 4], yaw: -18, pitch: -12, frameH: 30, fov: 5, clip: 170, collapse: false, push: 0, cast: { flat: true, gap: 0 } });
  // the first frame: a wide lens (short focal length) on the same framing, so the lens change to
  // the 5-degree title is a big, slow swing of perspective
  def("title-open", { name: "title", target: [-1, 6, 4], yaw: -18, pitch: -12, frameH: 30, fov: 62, push: 0, cast: { flat: true, gap: 0 } });
  // the prologue (features/story-film.js): low and still in the middle of the main street, looking
  // down it past the clock to lib/defaults, letterboxed, while the lines that set the scene come up
  // the prologue's look at the city: every building in frame, from the south-east, fitted between
  // the film's letterbox bars (features/story-film.js), drifting in slowly
  {
    // the city proper: the main buildings and every district near them (far ones stand in fog anyway)
    const hero = heroBox(city), hc = hero.getCenter(new THREE.Vector3());
    const box = hero.clone(), q = new THREE.Vector3();
    for (const b of everyBuilding(city)) {
      if (!b.box || b.box.isEmpty()) continue;
      b.box.getCenter(q);
      if ((b.kind ?? "hero") === "hero" || Math.hypot(q.x - hc.x, q.z - hc.z) < 95) box.union(b.box);
    }
    const c = box.getCenter(new THREE.Vector3());
    c.y = box.min.y + (box.max.y - box.min.y) * 0.25;
    const yaw = -30, pitch = -17, fov = 30, tv = Math.tan((fov * Math.PI) / 360), ar = director.camera.aspect;
    const y = (yaw * Math.PI) / 180, p = (pitch * Math.PI) / 180;
    const f = new THREE.Vector3(Math.sin(y) * Math.cos(p), Math.sin(p), -Math.cos(y) * Math.cos(p));
    const r = new THREE.Vector3().crossVectors(f, new THREE.Vector3(0, 1, 0)).normalize();
    const u = new THREE.Vector3().crossVectors(r, f);
    // the nearest distance at which every corner sits inside the picture between the bars
    let d = 10;
    for (let i = 0; i < 8; i++) {
      const v = new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(c);
      const zc = v.dot(f);
      d = Math.max(d, Math.abs(v.dot(u)) / (0.72 * tv) - zc, Math.abs(v.dot(r)) / (0.97 * tv * ar) - zc);
    }
    def("skyline", { name: "skyline", target: c.toArray(), yaw, pitch, fov, frameH: 2 * d * tv, push: 0.04, glide: 2.8, cast: { poles: [44, 42], car: false, rail: false } });
    // the same camera, tilted up at the sky, where the city's graph is drawn first: a node above each
    // building, laid out as the city is but stood up to face the lens (features/story-film.js)
    const P = c.clone().addScaledVector(f, -d), up = 15, yu = (up * Math.PI) / 180;
    const f2 = new THREE.Vector3(Math.sin(y) * Math.cos(yu), Math.sin(yu), -Math.cos(y) * Math.cos(yu));
    const r2 = new THREE.Vector3().crossVectors(f2, new THREE.Vector3(0, 1, 0)).normalize();
    const u2 = new THREE.Vector3().crossVectors(r2, f2);
    const G = P.clone().addScaledVector(f2, d);
    def("skygraph", { name: "the graph in the sky", target: G.toArray(), yaw, pitch: up, fov, frameH: 2 * d * tv, push: 0.03, glide: 3.0, cast: { poles: [44, 42], car: false, rail: false } });
    shots.skygraph.sky = {
      center: c.clone(), G, right: r2, up: u2,
      // the city's own ground axes as seen from this camera: across, and away
      across: new THREE.Vector3(r2.x, 0, r2.z).normalize(),
      away: new THREE.Vector3(f.x, 0, f.z).normalize(),
      // half the frame's height at the graph, and its shape: the graph is fitted to it (story-film.js)
      halfH: d * tv,
      aspect: ar,
    };
  }
  def("prologue", eye([0, 1.6, 22], 0, 7, 34, { name: "prologue", dist: 70, push: 0.05, glide: 2.4, cast: { poles: [11, 10], car: false } }));
  // high angle on the crosswalk, from under the wires, the street running away behind it
  def("crane", eye([-0.5, 8.4, 16], -2, -24, 50, { name: "crane", dist: 16, cast: { poles: [11, 10], car: [-5.5, 11, 80] } }));
  // worm's-eye up the poles into the wires
  def("worm", eye([1.5, 0.75, 16.5], -6, 26, 78, { name: "worm", dist: 12, cast: { poles: [6.5, 5.6], car: [-3.6, 6, 30, 0.85], signV: 0.46 } }));
  // the reverse: steep, from the far side of the junction, back down onto the crossing
  def("overhead", eye([-1, 8.6, -12], 180, -40, 50, { name: "overhead", dist: 14, cast: { poles: [11, 10], car: [-4, 11, 100] } }));
  // eye-level one-point down the street, the car far off down the road
  def("street", eye([-2.4, 1.75, 8], 0, 1.5, 58, { name: "street", dist: 40, cast: { poles: [6.2, 5.4], car: [-0.6, 30, 0] } }));
  // three-quarter across the crossing: the stripes run away on the diagonal
  def("diag", eye([10, 4.5, 6], -55, -12, 48, { name: "three-quarter", dist: 20, cast: { poles: [9, 8], car: [-3, 16, -70] } }));
  // the moon key view: a long lens down the street stacks the moon behind the far roofs
  def("moon", { name: "moon", target: [0, 36, -205], yaw: 0, pitch: 4, frameH: 46, fov: 6, clip: 330, push: 0, cast: { flat: true, gap: 300, car: false } });

  // how much pavement each elevation keeps in front of its facade: lib's neighbour, adapters,
  // stands 2.5 m proud of it, and lib's back wall is 3.2 m in front of defaults
  const CLIP = { lib: 2.2, "lib/core": 3.2, "lib/adapters": 3.2, "lib/defaults": 2.6 };
  for (const path of Object.keys(CLIP)) {
    const b = getBuilding(city, path), it = b?.interior;
    if (!it) continue;
    // from just below the pavement to just above the roof (never below ground), and wide
    // enough that the rooms sit between the two pinned verticals. The near plane keeps only a
    // pavement's depth in front of the facade, so neighbours stay out of the elevation.
    let frameH = Math.max(it.top * 1.16 + 1.2, it.width / (0.5 * aspect));
    let u = it.uStart + it.width / 2, v = frameH / 2 - 0.35;
    // a long building framed whole would make its rooms too small to read: frame the rooms the
    // Story files its rules in instead, at least three rooms wide, and the floors they are on
    const ids = RULES.filter((r) => (PATHS[r.folder] ?? r.folder) === path).map((r) => r.id);
    const rooms = it.rooms.filter((x) => ids.includes(x.rule?.id));
    if (frameH > 24 && rooms.length) {
      const a = Math.min(...rooms.map((x) => x.cx - x.hw)), z = Math.max(...rooms.map((x) => x.cx + x.hw));
      const span = Math.max(z - a, 3 * (2 * rooms[0].hw + 0.3));
      const lo = Math.max(0, Math.min(...rooms.map((x) => x.y0)) - 1.2), hi = Math.max(...rooms.map((x) => x.y0 + x.H)) + 1.2;
      frameH = Math.max(hi - lo, span / (0.56 * aspect));
      u = (a + z) / 2;
      v = Math.max((lo + hi) / 2, frameH / 2 - 0.35);
    }
    def(`facade:${path}`, elevation(b.frame, { name: `${path} elevation`, u, v, frameH, clip: CLIP[path] }));
    alias(`facade:${SHORT[path]}`, `facade:${path}`);
  }
  // inside a room: close on the rule's notice, near enough to read it word for word. The notice fills
  // about two thirds of the picture's height between the film's bars, centred between the cast's two
  // poles, so neither they nor the narration in a corner (features/story-film.js) hide it. Where the room has
  // not been painted yet (room.notice comes with the paint), a typical notice: 3 m by 1.6 m, mid-wall.
  for (const r of RULES) {
    const b = getBuilding(city, r.folder), room = b?.interior?.rooms.find((x) => x.rule?.id === r.id);
    if (!room) continue;
    const n = room.notice;
    const w = n ? n.x1 - n.x0 : 3.0, h = n ? n.y1 - n.y0 : 1.6;
    const cy = n && Number.isFinite(room.y0) ? room.y0 + (n.y0 + n.y1) / 2 : room.cy;
    const frameH = Math.max(h / 0.5, (w * 2.05) / aspect, 3.0);
    const u = room.cx + 0.02 * frameH * aspect; // the notice between the cast's two poles (20% and 77% across)
    const clip = Math.min(3, CLIP[PATHS[r.folder] ?? r.folder] ?? 3);
    def(`room:${r.id}`, elevation(b.frame, { name: `${r.id}`, u, v: cy, frameH, clip }));
    // the same, lower: the wall where the notice hung and the floor it fell to (a lost rule)
    def(`room-floor:${r.id}`, elevation(b.frame, { name: `${r.id}, fallen`, u, v: cy - 0.32 * frameH, frameH, clip }));
  }
  for (const path of ["lib/adapters", "lib/helpers"]) {
    const b = getBuilding(city, path);
    const towers = b?.roof?.towers ? [...b.roof.towers.values()] : [];
    const box = new THREE.Box3();
    for (const t of towers) if (t.mesh.userData.h > 2 || t.mesh.userData.fresh) box.expandByObject(t.mesh);
    if (box.isEmpty()) continue;
    const c = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const along = Math.abs(b.frame.right.x) > 0.5 ? size.x : size.z;
    def(`roof:${path}`, {
      name: `${path} roofline`,
      target: [c.x, box.min.y + size.y * 0.42, c.z],
      yaw: b.frame.yaw,
      pitch: 4,
      frameH: Math.min(Math.max(size.y * 1.5, along / 2.2), 30),
      fov: 4,
      clip: 8,
      cast: { flat: true, gap: 4, car: false },
    });
    alias(`roof:${SHORT[path]}`, `roof:${path}`);
  }
  // helpers: keep the new file (retry.js) in frame
  const fresh = getBuilding(city, "lib/helpers")?.roof?.towers?.get("retry.js")?.mesh;
  if (fresh && shots["roof:lib/helpers"]) Object.assign(shots["roof:lib/helpers"], { target: [fresh.position.x, fresh.position.y + 1, fresh.position.z], frameH: 16 });
  // the midnight clock (feature-clock.js): the flat elevation of the dial and its plate, the
  // one-point down the street with the clock in the foreground, and the worm's-eye up the post
  if (city.clock) for (const [id, s] of Object.entries(clockShots(city.clock, aspect))) def(id, s);
  // the prologue's clock: face on, from nine metres down the pavement, through a lens narrow enough
  // that a ghost right at it can fill the frame (features/story-film.js)
  if (shots.clock) {
    const ck = shots.clock, dist = 9, fov = 30;
    // aimed a metre above the face, so the clock sits under the line of text in the middle of the frame
    const target = [ck.target[0], ck.target[1] + 1.0, ck.target[2]];
    def("clock-close", { name: "clock, close", target, yaw: ck.yaw, pitch: 3, fov, frameH: 2 * dist * Math.tan((fov * Math.PI) / 360), push: 0.04, glide: 0, cast: { poles: [6, 5.5], car: false } });
  }
  return shots;
}

// ───────────── explore ─────────────

/** The ground box the explore camera may roam: every building, plus a margin. */
function cityBounds(city) {
  const box = new THREE.Box3();
  for (const b of everyBuilding(city)) if (b.box) box.union(b.box);
  if (box.isEmpty()) box.set(new THREE.Vector3(-250, 0, -320), new THREE.Vector3(250, 40, 150));
  return box.expandByVector(new THREE.Vector3(20, 0, 20));
}

/**
 * Every building as a box and its meshes (tagged `userData.building = path`), so the director can
 * hide a building its near plane would slice through mid-move instead of showing its inside.
 */
function occluders(city) {
  const scene = city.root.parent ?? city.root;
  const by = new Map();
  scene.traverse((o) => {
    const p = o.isMesh && o.userData.building;
    if (p) (by.get(p) ?? by.set(p, []).get(p)).push(o);
  });
  return everyBuilding(city).filter((b) => b.box).map((b) => ({ box: b.box, meshes: by.get(pathOf(b)) ?? [] }));
}

/** The hand-modelled buildings: what the overview frames. */
function heroBox(city) {
  const box = new THREE.Box3();
  for (const b of city.buildings.get ? city.buildings.values() : Object.values(city.buildings)) {
    if (b.box && (b.kind ?? "hero") === "hero") box.union(b.box);
  }
  return box.isEmpty() ? new THREE.Box3(new THREE.Vector3(-130, 0, -215), new THREE.Vector3(135, 23, 60)) : box;
}

/**
 * Explore's first view: the busiest street of the city, close enough that its signs read (the
 * Overview button and Esc still frame the whole city, overviewShot). Every mapped building scores
 * for being there, a hand-modelled one more, an audited one more, and most for its rules and files
 * in context. A street front is the facades that face the same way along one line; along each, a
 * window as wide as a readable frame slides to where the score is highest, and the best of those
 * wins, which in practice is the main street of hero buildings. It is seen as the Story's title
 * sees it: a long lens from high across the street, turned a little up it, so the signs face the
 * camera and the street reads as one flat drawing.
 */
export function firstViewShot() {
  const { city, director } = ctx;
  const aspect = Math.max(director.camera.aspect, 0.6);
  const MAX_H = 44; // the widest frame whose signs still read (~10 px a metre at 720p)
  const span = 0.9 * MAX_H * aspect; // how much street that frame holds
  const score = (b) =>
    1 + ((b.kind ?? "hero") === "hero" ? 1 : 0) + (b.notes?.audit || b.folder?.notes?.audit ? 1 : 0) +
    1.5 * Math.min(4, b.rules?.length ?? 0) + Math.min(3, b.ctx?.length ?? 0);
  // each facade on its street front: which way it faces, how deep its line is, where it runs along
  const fronts = everyBuilding(city).filter((b) => b.frame && b.box && !b.box.isEmpty()).map((b) => {
    const f = b.frame, it = b.interior;
    const ua = it ? it.uStart : f.uMin, ub = it ? it.uStart + it.width : f.uMax;
    const pa = f.toWorld(ua, 0, 0), pb = f.toWorld(ub, 0, 0);
    const D2R = Math.PI / 180, rx = Math.cos(f.yaw * D2R), rz = Math.sin(f.yaw * D2R);
    const t0 = pa.x * rx + pa.z * rz, t1 = pb.x * rx + pb.z * rz;
    return { yaw: f.yaw, line: -(pa.x * rz) + pa.z * rx, ta: Math.min(t0, t1), tb: Math.max(t0, t1), s: score(b) };
  });
  if (!fronts.length) return overviewShot();
  let best = null;
  for (const anchor of fronts) {
    const street = fronts.filter((q) => q.yaw === anchor.yaw && Math.abs(q.line - anchor.line) <= 16);
    for (const start of [anchor.ta, anchor.tb - span, (anchor.ta + anchor.tb - span) / 2]) {
      const inside = street.filter((q) => (q.ta + q.tb) / 2 >= start && (q.ta + q.tb) / 2 <= start + span);
      const s = inside.reduce((sum, q) => sum + q.s, 0);
      if (!best || s > best.s) best = { s, inside, start, yaw: anchor.yaw };
    }
  }
  const { inside, start, yaw: face } = best;
  // the stretch actually built in the window, and the depth of its facade line (score-weighted)
  const t0 = Math.max(start, Math.min(...inside.map((q) => q.ta))), t1 = Math.min(start + span, Math.max(...inside.map((q) => q.tb)));
  const W = inside.reduce((sum, q) => sum + q.s, 0);
  const line = inside.reduce((sum, q) => sum + q.line * q.s, 0) / W;
  const D2R = Math.PI / 180, rx = Math.cos(face * D2R), rz = Math.sin(face * D2R);
  const tm = (t0 + t1) / 2;
  // back from (t, line) to the ground plane: t along (rx, rz), line along (-rz, rx)
  const cx = tm * rx - line * rz, cz = tm * rz + line * rx;
  const frameH = THREE.MathUtils.clamp((1.08 * (t1 - t0)) / aspect, 24, MAX_H);
  return Object.assign((shots.first ??= {}), {
    id: "first",
    name: "the busiest street",
    target: [cx, 6, cz],
    yaw: face - 18,
    pitch: -16,
    fov: 16,
    frameH,
    push: 0,
    explore: true,
  });
}

/** A calm, high three-quarter view of the whole city, for Explore. */
export function overviewShot() {
  const { city, director } = ctx;
  const box = heroBox(city);
  const c = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const aspect = Math.max(director.camera.aspect, 0.6);
  // seen from the south-east, looking up the street at about 38 degrees
  const reach = Math.hypot(size.x, size.z);
  return Object.assign((shots.overview ??= {}), {
    id: "overview",
    name: "overview",
    target: [c.x, 0, c.z + size.z * 0.08],
    yaw: -32,
    pitch: -38,
    fov: 34,
    frameH: Math.max(reach * 0.5, (reach * 0.78) / aspect),
    push: 0,
    explore: true,
  });
}

/**
 * A flat, front-on elevation of any building's cutaway, hero or district. The near plane keeps
 * only the pavement in front of the facade: it stops short of whatever stands in front of the rooms.
 */
export function buildingShot(building) {
  const { city, director } = ctx;
  building.ensureInterior?.();
  const f = building.frame, it = building.interior;
  const aspect = Math.max(director.camera.aspect, 0.6);
  const u0 = it ? it.uStart : f.uMin, u1 = it ? it.uStart + it.width : f.uMax;
  // the facade's roofline: an unused building's cutaway may hold only its ground floor
  const top = Math.max(it ? it.top : f.height, building.grid?.floorH?.at(-1) ?? 0);
  const width = u1 - u0;
  // the whole building: its rooms fill about 70% of the width, it stands on the bottom of the frame
  const tall = top * 1.18 + 1.2; // street to roof, with a little of each
  let frameH = THREE.MathUtils.clamp(Math.max(tall, width / (0.7 * aspect)), 6, 90);
  let u = (u0 + u1) / 2;
  let v = frameH / 2 - 0.35;
  // A long building framed whole sits in the bottom of the picture under a sky of nothing. Frame
  // the cutaway's occupied floors instead, so they fill most of the picture with a little street
  // below and facade above (the whole height, roof and all, when they reach that high), and slide
  // along the facade to the rooms that matter: its rules, else the rooms in use (files, the lobby),
  // up to three rooms side by side.
  if (it && frameH > tall * 1.25) {
    const live = it.rooms.filter((r) => r.kind === "rule" || r.kind === "file" || r.kind === "lobby");
    const rules = it.rooms.filter((r) => r.kind === "rule");
    const near = rules.length ? rules : live;
    const roomW = 2 * (it.rooms[0]?.hw ?? 2.5) + 0.3;
    let a = u0, z = u1;
    if (near.length) {
      const first = near.reduce((m, r) => (r.cx < m.cx ? r : m));
      const group = near.filter((r) => r.cx - first.cx < 2.5 * roomW);
      a = Math.min(...group.map((r) => r.cx - r.hw));
      z = Math.max(...group.map((r) => r.cx + r.hw));
    }
    const floors = live.length ? live : it.rooms;
    const lo = Math.min(...floors.map((r) => r.y0)), hi = Math.max(...floors.map((r) => r.y0 + r.H));
    const fill = (hi - lo + 1.6) / 0.75; // the occupied floors take three quarters of the height
    frameH = THREE.MathUtils.clamp(Math.max(fill, (z - a) / (0.9 * aspect), (3 * roomW) / (0.95 * aspect)), 6, tall);
    u = (a + z) / 2;
    v = frameH >= tall - 1e-3 ? frameH / 2 - 0.35 : Math.max(-0.35, lo - 1) + frameH / 2;
    // never past the ends of the building
    const half = (frameH * aspect) / 2;
    u = width > 2 * half ? THREE.MathUtils.clamp(u, u0 + half * 0.9, u1 - half * 0.9) : (u0 + u1) / 2;
  }
  const seen0 = Math.max(u0, u - (frameH * aspect) / 2), seen1 = Math.min(u1, u + (frameH * aspect) / 2);
  // the open ground before the facade: a pavement's depth is kept in the shot itself, the
  // whole street up to the next building in front on the way in (director.flyTo)
  const gap = clearance(city, building, seen0, seen1);
  const clip = THREE.MathUtils.clamp(gap - 0.35, 1.2, 3.6);
  const path = pathOf(building);
  const shot = Object.assign((shots[`building:${path}`] ??= {}), elevation(f, {
    name: `${path}`,
    u,
    v,
    frameH,
    clip,
  }));
  shot.id = `building:${path}`;
  shot.approach = THREE.MathUtils.clamp(gap - 0.5, clip, 40);
  shot.push = 0;
  shot.explore = true;
  return shot;
}

/** How far the open ground in front of a facade's rooms reaches before a neighbour stands in it (≤ 60 m). */
function clearance(city, building, u0, u1) {
  const f = building.frame;
  let gap = 60;
  const p = new THREE.Vector3();
  for (const o of everyBuilding(city)) {
    if (!o.box || o === building || o.box === building.box) continue;
    let ua = Infinity, ub = -Infinity, wa = Infinity, wb = -Infinity;
    for (const x of [o.box.min.x, o.box.max.x]) for (const z of [o.box.min.z, o.box.max.z]) {
      p.set(x, 0, z).sub(f.origin);
      const u = p.dot(f.right), w = -p.dot(f.out);
      ua = Math.min(ua, u); ub = Math.max(ub, u); wa = Math.min(wa, w); wb = Math.max(wb, w);
    }
    // only what stands wholly in front of the rooms matters; a neighbour beside them is fine
    if (ub < u0 || ua > u1 || wb >= 0) continue;
    gap = Math.min(gap, -wb);
  }
  return gap;
}
