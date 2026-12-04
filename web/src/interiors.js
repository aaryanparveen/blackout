import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { INK } from "./materials.js";
import * as P from "./room-paint.js";

/*
 * A cutaway of one building, built behind the facade it opens on: a grid of rooms seen in
 * cross-section, like an anime background of a dollhouse.
 *
 * The shell is real (ink-black slabs and partitions with depth); everything inside is painted.
 * Each room is one mesh (back wall, side walls, floor, ceiling) with one painted canvas and one
 * material, whose shader lights the painting: a warm pool under the lamp, a moonlit tint when
 * dark, the window lit by the sky, the monitor and the candles by themselves.
 *
 *  - rule rooms: the rule is a paper notice pinned to a board. Forgotten, it un-pins and falls to
 *    the floor; weakened, a corner tears away and a red pencil strikes through the words the
 *    paraphrase dropped (rule.dropped, from the checker's weakKeep; the key terms it found missing,
 *    rule.keyDropped, twice); restored, it flies back and pins itself again; broken, the room goes
 *    red and the notice is stamped. Its paper carries what it came through (rule.tape: a strip of
 *    tape per compaction it survived; rule.stamps: a RESTORED stamp per restore). At risk in the
 *    forecast, a bottom corner lifts off the wall and flutters, more as the midnight clock nears.
 *  - stone: a rule Kiro reloads (rule.stone: promoted to steering, or from steering or a spec) is
 *    a carved stone plaque in a niche. It never falls or tears. A notice promoted while on show
 *    turns to stone in place: the stone creeps up it in chips, the pins go, the paper goes.
 *  - file rooms: a workstation whose monitor glows while the file is in the agent's context.
 *  - empty rooms: storage, and whoever lives in the wardrobe.
 *  - abandoned rooms: a folder nobody uses. Dark, dust sheets, cobwebs, the window boarded.
 *  - the lobby (one per building, on the ground floor): a paper notice exactly like the rule notices,
 *    pinned to the same cork board, with one line about what the folder is. It stays lit, even in a
 *    shut building. The rest (summary, exports, rules) is the band's.
 *
 * Rooms are slots: either the facade's own grid (spec.slots: one room per window bay and floor, so
 * every room sits behind its windows) or a uniform grid of floors × bays. setRooms() hands a building
 * a new list of room specs and only the slots whose spec changed are repainted; the lobby slot is
 * pinned and takes the lobby spec. Painting can be deferred: queued rooms are painted a few per frame
 * by pumpRooms(), open buildings first, so a lazy cutaway never stalls a frame.
 */

const fontsReady = document.fonts ? Promise.all(P.FONTS.map((f) => document.fonts.load(f))).catch(() => {}) : Promise.resolve();
const fontsOK = () => !document.fonts || P.FONTS.every((f) => document.fonts.check(f));

const T = 0.34; // slab thickness
const V0 = 0.35; // centre of the ground slab
const K2 = 40; // px per metre on side walls, floor and ceiling

const LAMP = new THREE.Color(1.0, 0.72, 0.4);
const LAMP_RED = new THREE.Color(1.0, 0.1, 0.07);
const AMB_DUSK = new THREE.Color(0.2, 0.17, 0.32);
const AMB_NIGHT = new THREE.Color(0.12, 0.08, 0.2);
const AMB_LIT = new THREE.Color(0.42, 0.35, 0.42);
const AMB_RED = new THREE.Color(0.55, 0.07, 0.08);
const AMB_BLACKOUT = new THREE.Color(0.15, 0.03, 0.05);
const SKY_DUSK = new THREE.Color(0.95, 0.6, 0.55); // the red-moon dusk outside
const PAPER_RED = new THREE.Color(1.0, 0.62, 0.58);
const SKY_NIGHT = new THREE.Color(0.32, 0.16, 0.3);
const SKY_BLACKOUT = new THREE.Color(0.24, 0.07, 0.11);
// abandoned: darker than an empty room, only the moon through the boards
const AMB_GONE = new THREE.Color(0.15, 0.13, 0.24);
const AMB_GONE_NIGHT = new THREE.Color(0.085, 0.065, 0.14);
const AMB_GONE_BLACKOUT = new THREE.Color(0.1, 0.03, 0.05);

const inkMat = new THREE.MeshBasicMaterial({ color: INK });

/*
 * Memory (CONTRACTS 2i). A painted canvas is needed only until the GPU has it: once three uploads a
 * texture, its canvas is shrunk to nothing (texture.onUpdate), so a room costs its GPU copy alone.
 * Nothing here re-uploads a texture (a repaint makes new canvases and textures); a lost WebGL context
 * is the one case, and repaintAll() paints every room again after it.
 * Rooms are painted at half size first (RES_LOW) and again at full size (RES_FULL) once the camera
 * comes close enough for their back wall to take more pixels on screen than the half-size painting
 * has (updateInterior's view): what the GPU's mipmaps would have shown of a full-size painting.
 */
const RES_LOW = 0.5, RES_FULL = 1;
const releaseCanvas = (t) => {
  t.onUpdate = null;
  const c = t.image;
  if (c && typeof c.getContext === "function" && c.width) {
    c.width = 0;
    c.height = 0;
  }
};

function texture(canvas, data = false) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = data ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.onUpdate = releaseCanvas;
  return t;
}
/** a room's texture: freed with the room (dropNodes) */
const roomTex = (room, canvas, data = false) => {
  const t = texture(canvas, data);
  room.texs.add(t);
  return t;
};

/** the BROKEN stamp: the same painting on every notice (paintStamp is seeded), so one texture */
let STAMP = null;
function stamp() {
  if (!STAMP) {
    const cv = P.paintStamp();
    STAMP = { tex: texture(cv), aspect: cv.height / cv.width };
    STAMP.tex.userData.shared = true;
  }
  return STAMP;
}

/** every interior built and not yet disposed (repaintAll) */
const live = new Set();

/** the painted room's shader: MeshBasicMaterial, lit by uniforms */
function roomMaterial(map, mask1, mask2, backR) {
  const u = {
    uMask1: { value: mask1 },
    uMask2: { value: mask2 },
    uBackR: { value: backR },
    uLamp: { value: new THREE.Vector4(0, -100, 0, 0) },
    uLampC: { value: LAMP.clone() },
    uAmb: { value: AMB_DUSK.clone() },
    uSky: { value: SKY_DUSK.clone() },
    uScr: { value: 0 },
    uScrP: { value: new THREE.Vector3(0, -100, 0) },
    uCandle: { value: 1 },
  };
  const m = new THREE.MeshBasicMaterial({ map, side: THREE.DoubleSide });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vPos;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvPos = position;");
    sh.fragmentShader = sh.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec3 vPos;
        uniform sampler2D uMask1; uniform sampler2D uMask2; uniform vec4 uBackR;
        uniform vec4 uLamp; uniform vec3 uLampC; uniform vec3 uAmb; uniform vec3 uSky;
        uniform float uScr; uniform vec3 uScrP; uniform float uCandle;`
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        {
          vec3 alb = diffuseColor.rgb;
          vec2 ub = (vMapUv - uBackR.xy) / uBackR.zw;
          float inB = step(0.0, ub.x) * step(ub.x, 1.0) * step(0.0, ub.y) * step(ub.y, 1.0);
          vec3 m1 = texture2D(uMask1, ub).rgb * inB;
          float m2 = texture2D(uMask2, ub).r * inB;
          // the lamp: a pool that the shade cuts off above, in soft painted bands
          vec3 Lv = uLamp.xyz - vPos;
          float d = length(Lv);
          float cone = smoothstep(-0.1, 0.4, Lv.y / max(d, 1e-3));
          float pool = uLamp.w * mix(0.22, 1.0, cone) / (1.0 + 0.22 * d * d);
          float band = pool + 0.16 * smoothstep(0.3, 0.34, pool) + 0.14 * smoothstep(0.58, 0.62, pool);
          vec3 col = alb * (uAmb + uLampC * band * 1.55);
          // the monitor washes what is near it
          float sd = distance(vPos, uScrP);
          col += alb * vec3(1.0, 0.42, 0.1) * uScr * 0.9 / (1.0 + 5.0 * sd * sd);
          // the window is lit by the sky, the lamp by itself, the screen and candles too
          col = mix(col, alb * uSky, m1.b);
          col += uLampC * m1.r * uLamp.w * 1.3;
          col = mix(col, vec3(1.0, 0.42, 0.07) * (0.45 + 1.7 * m1.g), smoothstep(0.08, 0.3, m1.g) * uScr);
          col += vec3(1.0, 0.62, 0.22) * m2 * uCandle * 1.4;
          diffuseColor.rgb = col;
        }`
      );
  };
  m.customProgramCacheKey = () => "painted-room";
  m.userData.u = u;
  return m;
}

/** two triangles, counter-clockwise from the front */
function quad(pos, uv, corners, uvs) {
  for (const i of [0, 1, 2, 0, 2, 3]) {
    pos.push(...corners[i]);
    uv.push(...uvs[i]);
  }
}

/** What a room shows, as a string: a slot is repainted only when this changes. */
export function roomSig(r) {
  if (r.kind === "rule") {
    const x = r.rule;
    // everything painted on the notice: its words, the strike, its tape and stamps, paper or stone
    return `rule:${x.id}:${x.text}:${x.label ?? x.folder}:${JSON.stringify([x.stone ? x.stoneLabel ?? 1 : 0, x.tape ?? 0, x.stamps ?? 0, x.dropped ?? null, x.keyDropped ?? null])}`;
  }
  if (r.kind === "file") return `file:${r.key}`;
  if (r.kind === "lobby") return `lobby:${JSON.stringify(r.info ?? null)}`;
  return r.kind;
}

/**
 * The slots of a uniform grid (no facade grid known): floors × bays from the top floor down, the
 * lobby on the ground floor in the bay nearest the middle. { slots: [{ u0, u1, y0, y1, floor, lobby }] }
 */
export function uniformSlots({ floors, bays, roomW, floorH, uStart }) {
  const slots = [];
  const mid = Math.floor((bays - 1) / 2);
  for (let i = 0; i < floors * bays; i++) {
    const floor = floors - 1 - Math.floor(i / bays);
    const bay = i % bays;
    const u0 = uStart + bay * roomW;
    slots.push({ u0, u1: u0 + roomW, y0: V0 + floor * floorH, y1: V0 + (floor + 1) * floorH, floor, lobby: floor === 0 && bay === mid });
  }
  return slots;
}

// rooms waiting to be painted (deferred builds and repaints)
const queue = new Set();

/**
 * @param frame   facadeFrame of the face that opens
 * @param spec    { depth, building?, defer?, slots?, floors?, bays?, roomW?, floorH?,
 *                  rooms: [{kind:'rule', rule}|{kind:'file', name, lines, key}|{kind:'empty'}|{kind:'abandoned'}],
 *                  lobby?: {kind:'lobby', info} }
 *                slots: [{ u0, u1, y0, y1, floor, lobby? }] in the frame (u along the facade, y up; y0/y1
 *                  are the floor levels, slab centres). Without slots: a uniform floors × bays grid.
 *                rooms fill the slots that are not the lobby, in order (top floor first).
 *                defer: lay the rooms out now, paint them a few per frame (pumpRooms)
 */
export function buildInterior(frame, spec) {
  const { depth: D } = spec;
  let slots = spec.slots;
  if (!slots?.length) {
    const W = spec.bays * spec.roomW;
    slots = uniformSlots({ ...spec, uStart: THREE.MathUtils.clamp(-W / 2, frame.uMin + 1, frame.uMax - 1 - W) });
  }
  const uStart = Math.min(...slots.map((x) => x.u0));
  const W = Math.max(...slots.map((x) => x.u1)) - uStart;
  const top = Math.max(...slots.map((x) => x.y1));
  const salt = Math.round(Math.abs(frame.origin.x * 131 + frame.origin.z * 71)) | 0;

  const group = new THREE.Group();
  group.matrixAutoUpdate = false;
  group.matrix.copy(frame.matrix());
  group.visible = false;
  group.userData.building = spec.building;

  // ── the shell: ink-black slabs under and over every room, partitions at its sides ──
  const parts = [];
  const seen = new Set();
  const blk = (x0, y0, z0, x1, y1, z1) => {
    const key = [x0, y0, x1, y1].map((v) => v.toFixed(2)).join(",");
    if (seen.has(key)) return;
    seen.add(key);
    parts.push(new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2));
  };
  const floorY = Math.min(...slots.map((x) => x.y0));
  for (const sl of slots) {
    for (const y of [sl.y0, sl.y1]) blk(sl.u0 - 0.15, y === floorY ? Math.min(-0.05, y - T / 2) : y - T / 2, -D - 0.2, sl.u1 + 0.15, y + T / 2, 0.02);
    for (const u of [sl.u0, sl.u1]) blk(u - 0.15, sl.y0, -D - 0.2, u + 0.15, sl.y1, 0.02);
  }
  const shell = new THREE.Mesh(mergeGeometries(parts), inkMat);
  shell.matrixAutoUpdate = false;
  shell.userData.building = spec.building;
  group.add(shell);

  const interior = {
    group,
    rooms: [],
    uStart,
    width: W,
    top,
    capacity: slots.filter((x) => !x.lobby).length,
    /** frame position of a room's centre at depth w (negative: in front of the facade) */
    roomPoint(room, w = 0) {
      return frame.toWorld(room.cx, room.cy, w);
    },
  };

  // ── the rooms: every slot, the lobby pinned, the rest filled in order (top floor first) ──
  let next = 0;
  slots.forEach((sl, i) => {
    const r = sl.lobby ? spec.lobby ?? { kind: "empty" } : spec.rooms[next++] ?? { kind: "empty" };
    const y0 = sl.y0 + T / 2;
    const H = sl.y1 - sl.y0 - T;
    const room = {
      ...r, index: i, floor: sl.floor, cx: (sl.u0 + sl.u1) / 2, y0, cy: y0 + H / 2, pinned: !!sl.lobby,
      hw: (sl.u1 - sl.u0) / 2 - 0.15, H, D, salt, seed: salt * 977 + i * 7919 + 13,
      lv: 0, sv: 0, amb: AMB_DUSK.clone(), lampC: LAMP.clone(), nodes: [], sig: roomSig(r), it: interior,
      res: spec.res ?? RES_LOW, texW: 0, texs: new Set(), // painted at this share of full size; its textures
      // a cutaway built again (a new storey, a new grid): each notice stays where it was
      paperState: r.kind === "rule" ? spec.carry?.get(r.rule.id) ?? null : null,
    };
    interior.rooms.push(room);
    if (spec.defer) queue.add(room);
    else paintRoom(room);
  });
  live.add(interior);
  return interior;
}

/** Paint every room of every interior again (after a lost WebGL context: the canvases were freed). */
export function repaintAll() {
  STAMP = null;
  for (const it of live) for (const room of it.rooms) queue.add(room);
}

/**
 * Give an interior's slots new contents. Slots that keep what they show are left alone; a spec
 * already on show elsewhere stays in its slot; the rest fill the freed slots in order.
 * Returns the number of slots that will be repainted.
 */
export function setRooms(interior, specs, { defer = true, lobby = null } = {}) {
  let changed = 0;
  // the lobby keeps its slot; it is repainted when what it says changes
  for (const room of interior.rooms) {
    if (!room.pinned || !lobby || room.sig === roomSig(lobby)) continue;
    delete room.info;
    Object.assign(room, lobby, { sig: roomSig(lobby), plain: false });
    changed++;
    if (defer) queue.add(room);
    else paintRoom(room);
  }
  const free = interior.rooms.filter((r) => !r.pinned);
  const n = free.length;
  const want = specs.slice(0, n);
  while (want.length < n) want.push({ kind: "empty" });
  const sigs = want.map(roomSig);
  // keep every slot whose current contents are still wanted (each wanted spec claimed once)
  const left = new Map();
  sigs.forEach((s, i) => left.set(s, [...(left.get(s) ?? []), i]));
  const keep = new Array(n).fill(false);
  free.forEach((room, i) => {
    const pool = left.get(room.sig);
    if (pool?.length) {
      const j = pool.shift();
      keep[i] = true;
      // same contents: take the fresh spec's data (a rule's state lives elsewhere)
      if (want[j].kind === "rule") room.rule = want[j].rule;
    }
  });
  const rest = [];
  for (const [, pool] of left) for (const j of pool) rest.push(j);
  rest.sort((a, b) => a - b);
  // a rule whose wording changed (or that was torn differently) stays in its own slot, its paper where it was
  const assign = new Map();
  free.forEach((room, i) => {
    if (keep[i] || room.kind !== "rule") return;
    const at = rest.findIndex((j) => want[j].kind === "rule" && want[j].rule.id === room.rule.id);
    if (at >= 0) assign.set(i, rest.splice(at, 1)[0]);
  });
  free.forEach((room, i) => {
    if (keep[i]) return;
    const same = assign.has(i);
    const r = want[same ? assign.get(i) : rest.shift()];
    // a notice on show that is now kept in steering turns to stone in place
    const petrify = same && room.kind === "rule" && !room.rule?.stone && !!r.rule?.stone ? 0 : null;
    for (const k of ["rule", "key", "name", "lines"]) delete room[k];
    Object.assign(room, r, { sig: roomSig(r), paperState: same ? room.paperState : null, notice: null, petrify, plain: false });
    changed++;
    if (defer) queue.add(room);
    else paintRoom(room);
  });
  return changed;
}

/** Paint queued rooms until the time budget (ms) runs out; open buildings first. Returns the count. */
export function pumpRooms(budget = 8) {
  if (!queue.size) return 0;
  const t0 = performance.now();
  const list = [...queue].sort((a, b) => (b.it.group.visible ? 1 : 0) - (a.it.group.visible ? 1 : 0) || b.floor - a.floor || a.index - b.index);
  let n = 0;
  for (const room of list) {
    if (n && performance.now() - t0 > budget) break;
    queue.delete(room);
    paintRoom(room);
    n++;
  }
  return n;
}

/** rooms still waiting for paint (all of them, or one interior's) */
export function pendingRooms(interior = null) {
  if (!interior) return queue.size;
  let n = 0;
  for (const r of queue) if (r.it === interior) n++;
  return n;
}

/** Paint every queued room of one interior now. */
export function paintNow(interior) {
  for (const room of interior.rooms) if (queue.has(room)) {
    queue.delete(room);
    paintRoom(room);
  }
}

function paintRoom(room) {
  if (room.it.disposed) return;
  try {
    buildRoom(room.it.group, room);
  } catch (e) {
    // one room that cannot be painted must not stop the frame, nor stay black: paint it plain
    console.error(`[rooms] painting ${room.kind}${room.rule ? ` ${room.rule.id}` : ""}`, e);
    if (room.plain) return;
    room.plain = true;
    try {
      buildRoom(room.it.group, room);
    } catch (e2) {
      console.error(`[rooms] painting ${room.kind} plain`, e2);
    }
    return;
  }
  // a notice painted before its fonts arrived: paint it again once they are in
  if (room.kind === "rule" && !fontsOK()) fontsReady.then(() => room.it.disposed || queue.add(room));
}

/** free a room's meshes, materials and painted textures (a notice's torn variants too, on show or not) */
function dropNodes(room) {
  for (const n of room.nodes) {
    n.removeFromParent();
    n.traverse((o) => {
      o.geometry?.dispose();
      for (const m of [o.material ?? []].flat()) {
        for (const v of Object.values(m)) if (v?.isTexture && !v.userData.shared) v.dispose();
        for (const v of Object.values(m.userData.u ?? {})) if (v.value?.isTexture) v.value.dispose();
        m.dispose();
      }
    });
  }
  for (const t of room.texs) t.dispose();
  room.texs.clear();
  room.nodes = [];
}

/** Where each notice of a cutaway is (rule id → its paper's state), to carry into a rebuilt one. */
export function paperStates(interior) {
  const out = new Map();
  for (const room of interior?.rooms ?? []) if (room.kind === "rule" && room.paperState) out.set(room.rule.id, room.paperState);
  return out;
}

/** Free a whole cutaway (its painted rooms are the heavy part: ~3 MB of texture each). */
export function disposeInterior(interior) {
  for (const room of interior.rooms) {
    queue.delete(room);
    dropNodes(room);
    room.mat = null;
    room.paper = null;
  }
  interior.group.removeFromParent();
  interior.group.traverse((o) => o.geometry?.dispose());
  interior.disposed = true;
  live.delete(interior);
}

/** paint one room and build its meshes (again, if it was built before) */
function buildRoom(group, room) {
  dropNodes(room);
  room.nodes = [];
  room.mat = null;
  room.paper = null;
  const { hw, H, D, cx, y0, kind } = room;
  room.shown = { kind, rule: room.rule, key: room.key }; // what the painting shows (until a repaint lands)
  const r = P.rng(room.seed);
  const look = P.pickLook(r, kind);
  const flip = kind === "rule" ? 1 : r.chance(0.5) ? 1 : -1;

  // paint in "virtual metres": the room is drawn as a room of ordinary height, then scaled by s,
  // so furniture keeps its proportions in tall cross-sections (magnified) and low ones (shrunk)
  const s = THREE.MathUtils.clamp(H / 3.6, 0.78, 1.55);
  const vhw = hw / s, vH = H / s, vD = D / s;

  // the notice, laid out first (in real metres: it must read from across the street): the rule's,
  // or the lobby's one line about what the folder is, on the same paper
  let L = null;
  const note = kind === "rule" ? room.rule : kind === "lobby" ? lobbyNote(room.info) : null;
  if (note) {
    const maxW = Math.min(2 * hw - 1.3, 3.9);
    for (const w of [2.6, 3.0, 3.4, 3.9]) {
      L = P.noticeLayout(note, Math.min(w, maxW));
      if (L.words.at(-1).line < 3 || w >= maxW) break;
    }
    const below = (0.62 + 0.34 + 0.2) * s, above = (0.2 + 0.36 + 0.45) * s;
    if (L.hM > H - below - above) L = P.noticeLayout(note, L.wM, { size: Math.max(0.2, 0.3 * ((H - below - above) / L.hM)) });
    // a low room: smaller type, then tighter margins, until the notice fits under the ceiling
    for (let size = 0.18; L.hM > H - below - above && size >= 0.12; size -= 0.02) L = P.noticeLayout(note, L.wM, { size });
    const ny0 = THREE.MathUtils.clamp((H - L.hM) / 2 - 0.2 * s, Math.min(below, Math.max(0.3, H - L.hM - 0.3)), Math.max(below, H - L.hM - above));
    room.notice = { x0: -L.wM / 2, x1: L.wM / 2, y0: ny0, y1: ny0 + L.hM };
  }

  // ── the atlas: back wall at full size; side walls, floor and ceiling smaller ──
  // (laid out in full-size pixels; the canvas is painted at room.res of that size)
  const q = room.res ?? RES_FULL;
  const k1 = P.K;
  const bw = Math.ceil(2 * hw * k1), bh = Math.ceil(H * k1);
  const sw = Math.ceil(D * K2), sh = Math.ceil(H * K2);
  const fw = Math.ceil(2 * hw * K2), fh = Math.ceil(D * K2);
  const x1 = bw + 6, x2 = x1 + sw + 6;
  const CW = x2 + fw, CH = Math.max(bh, 2 * sh + 6, 2 * fh + 6);
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(CW * q);
  canvas.height = Math.ceil(CH * q);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = P.INK;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  room.texW = bw * q; // the back wall's own pixels across (updateInterior compares the screen's)
  // mask 1 carries the monitor's lines of code, so half size; mask 2 is only soft candle glow
  const masks = [2, 4].map((div) => {
    const cv = document.createElement("canvas");
    cv.width = Math.ceil((bw * q) / div);
    cv.height = Math.ceil((bh * q) / div);
    const c = cv.getContext("2d");
    c.fillStyle = "#000";
    c.fillRect(0, 0, cv.width, cv.height);
    return c;
  });

  const n = note ? room.notice : null;
  const rm = {
    hw: vhw, H: vH, D: vD, variant: (room.index + room.salt) % 3, rule: room.rule,
    notice: n && { x0: n.x0 / s, x1: n.x1 / s, y0: n.y0 / s, y1: n.y1 / s },
  };
  const back = new P.Painter(ctx, { k: k1 * s, hw: vhw, H: vH, flip, masks, res: q });
  const gone = kind === "abandoned";
  let painted;
  try {
    if (room.plain) throw new Error("plain");
    painted = kind === "rule" ? P.ruleRoom(back, rm, look, r) : kind === "file" ? P.fileRoom(back, rm, look, r) : kind === "lobby" ? P.lobbyRoom(back, rm, look, r) : gone ? P.abandonedRoom(back, rm, look, r) : P.emptyRoom(back, rm, look, r);
  } catch (e) {
    // a room its furniture cannot fit (or that failed once already): a plain wall and its board, never black
    if (!room.plain) console.warn(`[rooms] ${kind}${room.rule ? ` ${room.rule.id}` : ""}: painted plain`, e);
    for (const m of masks) {
      m.save();
      m.setTransform(1, 0, 0, 1, 0, 0);
      m.fillStyle = "#000";
      m.fillRect(0, 0, m.canvas.width, m.canvas.height);
      m.restore();
    }
    painted = P.plainRoom(back, rm, look, r);
  }
  back.reset();
  back.grain(r, -vhw, 0, vhw, vH, Math.round(hw * H * 160));
  const doorSide = r.chance(0.5) ? 0 : 1;
  for (const side of [0, 1]) {
    const p = new P.Painter(ctx, { k: K2 * s, ox: x1, oy: side * (sh + 6), hw: vD / 2, H: vH, res: q });
    if (gone) P.abandonedSide(p, { hw: vD / 2, H: vH }, look, r);
    else P.sideWall(p, { hw: vD / 2, H: vH }, look, r, { door: side === doorSide && kind !== "empty" });
  }
  (gone ? P.abandonedFloor : P.floorPaint)(new P.Painter(ctx, { k: K2 * s, ox: x2, oy: 0, hw: vhw, H: vD, res: q }), { hw: vhw, H: vD }, look, r);
  (gone ? P.abandonedCeiling : P.ceilingPaint)(new P.Painter(ctx, { k: K2 * s, ox: x2, oy: fh + 6, hw: vhw, H: vD, res: q }), { hw: vhw, H: vD }, look, r);

  // ── geometry: five painted planes ──
  const pos = [], uv = [];
  const U = (px, py) => [(px * q) / canvas.width, 1 - (py * q) / canvas.height];
  const xl = cx - hw + 0.01, xr = cx + hw - 0.01, yb = y0 + 0.01, yt = y0 + H - 0.01, zb = -D + 0.02;
  // back wall
  quad(pos, uv, [[cx - hw, y0, zb], [cx + hw, y0, zb], [cx + hw, y0 + H, zb], [cx - hw, y0 + H, zb]], [U(0, bh), U(bw, bh), U(bw, 0), U(0, 0)]);
  // side walls: u runs from the back corner toward the facade
  const sideUV = (s) => [U(x1, s * (sh + 6) + sh), U(x1 + sw, s * (sh + 6) + sh), U(x1 + sw, s * (sh + 6)), U(x1, s * (sh + 6))];
  {
    const [a, b, c, d] = sideUV(0);
    quad(pos, uv, [[xl, y0, 0], [xl, y0, -D], [xl, y0 + H, -D], [xl, y0 + H, 0]], [b, a, d, c]);
  }
  {
    const [a, b, c, d] = sideUV(1);
    quad(pos, uv, [[xr, y0, -D], [xr, y0, 0], [xr, y0 + H, 0], [xr, y0 + H, -D]], [a, b, c, d]);
  }
  // floor and ceiling: the region's top edge is the back wall
  quad(pos, uv, [[cx - hw, yb, 0], [cx + hw, yb, 0], [cx + hw, yb, -D], [cx - hw, yb, -D]], [U(x2, fh), U(x2 + fw, fh), U(x2 + fw, 0), U(x2, 0)]);
  const co = fh + 6;
  quad(pos, uv, [[cx + hw, yt, 0], [cx - hw, yt, 0], [cx - hw, yt, -D], [cx + hw, yt, -D]], [U(x2 + fw, co + fh), U(x2, co + fh), U(x2, co), U(x2 + fw, co)]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geo.computeBoundingSphere();

  const backR = new THREE.Vector4(0, 1 - (bh * q) / canvas.height, (bw * q) / canvas.width, (bh * q) / canvas.height);
  const mat = roomMaterial(roomTex(room, canvas), roomTex(room, masks[0].canvas, true), roomTex(room, masks[1].canvas, true), backR);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.matrixAutoUpdate = false;
  group.add(mesh);
  room.nodes.push(mesh);
  room.mat = mat;

  // painted positions → the room's 3D space
  const lamp = painted.lamp;
  room.lampP = new THREE.Vector3(cx + flip * lamp.x * s, y0 + lamp.y * s, -D + 1.1);
  mat.userData.u.uLamp.value.set(room.lampP.x, room.lampP.y, room.lampP.z, 0);
  if (painted.screen) mat.userData.u.uScrP.value.set(cx + flip * painted.screen.x * s, y0 + painted.screen.y * s, -D + 0.35);

  if (L) buildNotice(group, room, L);
  // a raycast on any part of the room maps back to its building
  const building = group.userData.building;
  if (building) for (const n of room.nodes) n.traverse((o) => (o.userData.building = building));
}

/**
 * The lobby's notice: a paper like the rule notices, its header ABOUT and the folder, its one line
 * what the folder is (info.what: the first sentence of the audit's line, a note or the summary).
 */
function lobbyNote(info) {
  const path = info?.path ?? "";
  return { id: "ABOUT", folder: path, label: path, text: String(info?.what ?? "").trim() || "Not described yet.", lobby: true };
}

/** a sheet balled up: a lumpy icosahedron, its facets in three paper tones, with an ink rim */
function crumpled(R, seed) {
  const g = new THREE.IcosahedronGeometry(R, 1);
  const pos = g.attributes.position;
  const r = P.rng(seed);
  const disp = new Map();
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const key = `${v.x.toFixed(3)},${v.y.toFixed(3)},${v.z.toFixed(3)}`;
    if (!disp.has(key)) disp.set(key, 0.7 + r() * 0.5);
    v.multiplyScalar(disp.get(key));
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  g.scale(1.1, 0.82, 1);
  g.computeVertexNormals();
  const n = g.attributes.normal;
  const L = new THREE.Vector3(-0.35, 0.8, 0.5).normalize();
  const paper = new THREE.Color(P.PAPER);
  const cols = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i += 3) {
    const d = n.getX(i) * L.x + n.getY(i) * L.y + n.getZ(i) * L.z;
    const tone = d > 0.5 ? 1 : d > 0.05 ? 0.8 : 0.58;
    for (let j = 0; j < 3; j++) {
      cols[(i + j) * 3] = paper.r * tone;
      cols[(i + j) * 3 + 1] = paper.g * tone;
      cols[(i + j) * 3 + 2] = paper.b * tone * 0.97;
    }
  }
  g.setAttribute("color", new THREE.BufferAttribute(cols, 3));
  const ball = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true }));
  const hull = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: INK, side: THREE.BackSide }));
  hull.scale.setScalar(1.09);
  ball.add(hull);
  ball.visible = false;
  ball.userData.R = R * 0.82;
  return ball;
}

/** the back of a sheet: the paper its fronts were painted on, as sRGB (the ink shows through it) */
const BACK_PAPER = (() => {
  const h = P.mix(P.PAPER, P.WALLS[0], 0.2).replace("#", "");
  return [0, 2, 4].map((i) => (parseInt(h.slice(i, i + 2), 16) / 255).toFixed(4)).join(", ");
})();

/**
 * A sheet of a notice: its front painting (map), or its back, the same painting seen through the paper
 * (the ink at 14%, mixed in sRGB as a painted back was). bend: the paper's flutter, in the vertex
 * shader so both sides of the sheet (and its strike) bend alike: a bottom corner lifts off the wall and
 * the sheet shivers. uFl = (lift, flutter, time, side: +1 the right corner, -1 the left); uHalf = the
 * sheet's half size (m).
 */
function paperMaterial(params, { back = false, fl = null } = {}) {
  const mat = new THREE.MeshBasicMaterial(back ? { ...params, side: THREE.BackSide } : params);
  if (fl || back) flutterable(mat, fl, { back });
  return mat;
}

function flutterable(mat, u, { back = false } = {}) {
  mat.onBeforeCompile = (sh) => {
    if (u) {
      sh.uniforms.uFl = u.uFl;
      sh.uniforms.uHalf = u.uHalf;
      sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nuniform vec4 uFl; uniform vec2 uHalf; varying float vCurl;").replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        {
          vec2 c = vec2(uFl.w * uHalf.x, -uHalf.y);
          vec2 d = (transformed.xy - c) / vec2(uHalf.x * 1.1, uHalf.y * 1.5);
          float e = clamp(1.0 - length(d), 0.0, 1.0);
          float e2 = e * e;
          float edge = clamp(-transformed.y / uHalf.y, 0.0, 1.0);
          float wave = 0.6 * sin(uFl.z * 9.0 + transformed.x * 2.3 - transformed.y * 3.1) + 0.4 * sin(uFl.z * 15.0 + transformed.x * 5.0);
          // the corner curls up and in, off the wall (it must read face-on too), and shivers
          float curl = uFl.x * e2 * (1.0 + 0.25 * uFl.y * wave);
          transformed.z += 0.4 * curl + uFl.y * 0.02 * edge * edge * wave;
          transformed.y += 0.3 * curl + uFl.y * 0.025 * e * wave;
          transformed.x -= uFl.w * 0.22 * curl;
          vCurl = curl;
        }`
      );
      // the curled paper turns from the lamp: a cel shade on it
      sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying float vCurl;").replace(
        "#include <color_fragment>",
        "#include <color_fragment>\n      diffuseColor.rgb *= 1.0 - 0.32 * smoothstep(0.08, 0.2, vCurl) - 0.12 * smoothstep(0.3, 0.45, vCurl);"
      );
    }
    if (back) {
      sh.fragmentShader = sh.fragmentShader.replace(
        "#include <map_fragment>",
        `#ifdef USE_MAP
          vec4 sampledDiffuseColor = texture2D( map, vMapUv );
          vec3 paperS = mix( sRGBTransferOETF( sampledDiffuseColor ).rgb, vec3( ${BACK_PAPER} ), 0.86 );
          sampledDiffuseColor.rgb = sRGBTransferEOTF( vec4( paperS, 1.0 ) ).rgb;
          diffuseColor *= sampledDiffuseColor;
        #endif`
      );
    }
  };
  const key = `notice${u ? "-flutter" : ""}${back ? "-back" : ""}`;
  mat.customProgramCacheKey = () => key;
  return mat;
}

const STONE_SIDE = new THREE.Color(P.STONE_SIDE);
const PAPER_GREY = new THREE.Color(P.STONE).multiplyScalar(0.8);

/**
 * The notice: the whole sheet (its back is the same painting seen through the paper), the
 * strike-through, the stamp, and the pins that hold it; for a rule Kiro reloads, the stone plaque
 * that covers it (the paper stays underneath only while it turns to stone). The torn sheet, its
 * fallen corner and the strike are painted when the notice first tears (tornArt).
 */
function buildNotice(group, room, L) {
  const { cx, y0, D } = room;
  const art = P.paintNotice(L, room.seed + 5, { res: room.res });
  const { wM, hM } = L;
  const n = room.notice;
  const home = new THREE.Vector3(cx + (n.x0 + n.x1) / 2, y0 + (n.y0 + n.y1) / 2, -D + 0.06);
  const tex = { full: roomTex(room, art.full), kept: null, rest: null };
  const fl = { uFl: { value: new THREE.Vector4(0, 0, 0, art.tearRight ? -1 : 1) }, uHalf: { value: new THREE.Vector2(wM / 2, hM / 2) } };
  // until it tears, every sheet shows the whole notice (the fallen corner and the strike are hidden)
  const sheet = (geo, bend) => {
    const g = new THREE.Group();
    const f = new THREE.Mesh(geo, paperMaterial({ map: tex.full, alphaTest: 0.5 }, { fl: bend ? fl : null }));
    const b = new THREE.Mesh(geo, paperMaterial({ map: tex.full, alphaTest: 0.5 }, { fl: bend ? fl : null, back: true }));
    g.add(f, b);
    g.userData = { front: f.material, back: b.material };
    return g;
  };
  const landY = y0 + 0.02;
  const r = P.rng(room.seed + 9);

  // the sheet is finely divided so its corner can lift and flutter
  const mainGeo = new THREE.PlaneGeometry(wM, hM, 12, 8);
  const main = sheet(mainGeo, true);
  main.position.copy(home);
  // the red pencil through the dropped words, drawn in by an alpha test sweeping down its timing map
  let strike = null;
  if (P.hasStrikes(L)) {
    const sm = paperMaterial({ map: tex.full, alphaMap: tex.full, alphaTest: 0.999 }, { fl });
    strike = new THREE.Mesh(mainGeo, sm);
    strike.position.z = 0.006;
    strike.visible = false;
    main.add(strike);
  }
  // the falling corner pivots on its own centre; its sheet covers only the corner's box
  const off = new THREE.Vector2(art.restCentre[0] / L.k - wM / 2, hM / 2 - art.restCentre[1] / L.k);
  const [bx0, by0, bx1, by1] = art.restBox;
  const restGeo = new THREE.PlaneGeometry((bx1 - bx0) / L.k, (by1 - by0) / L.k).translate((bx0 + bx1) / 2 / L.k - wM / 2 - off.x, hM / 2 - (by0 + by1) / 2 / L.k - off.y, 0);
  const rest = sheet(restGeo, false);
  rest.visible = false;

  const S = stamp();
  const sw = Math.min(wM * 0.62, 2.4);
  const stampMesh = new THREE.Mesh(new THREE.PlaneGeometry(sw, sw * S.aspect), new THREE.MeshBasicMaterial({ map: S.tex, transparent: true, depthWrite: false }));
  stampMesh.position.set(wM * 0.1, -hM * 0.06, 0.012);
  stampMesh.rotation.z = 0.16;
  stampMesh.visible = false;
  main.add(stampMesh);

  // pins: a head and an ink rim, at the paper's top corners
  const pinParts = [];
  const pinCol = new THREE.Color(P.BLOOD), rim = new THREE.Color(INK);
  for (const sx of [-1, 1]) {
    const px = home.x + sx * (wM / 2 - 0.12), py = home.y + hM / 2 - 0.12;
    const head = new THREE.SphereGeometry(0.065, 12, 8).translate(px, py, home.z + 0.06);
    const ring = new THREE.CircleGeometry(0.085, 16).translate(px, py, home.z + 0.03);
    for (const [g, c] of [[head, pinCol], [ring, rim]]) {
      const cols = new Float32Array(g.attributes.position.count * 3);
      for (let i = 0; i < cols.length; i += 3) (cols[i] = c.r), (cols[i + 1] = c.g), (cols[i + 2] = c.b);
      g.setAttribute("color", new THREE.BufferAttribute(cols, 3));
      g.deleteAttribute("uv");
      g.deleteAttribute("normal");
      pinParts.push(g.index ? g.toNonIndexed() : g);
    }
  }
  const pins = new THREE.Mesh(mergeGeometries(pinParts), new THREE.MeshBasicMaterial({ vertexColors: true }));
  pins.matrixAutoUpdate = false;
  for (const g of pinParts) g.dispose();

  const mainBall = crumpled(0.17 * Math.sqrt(wM * hM), room.seed + 21);
  const restBall = crumpled(Math.max(0.07, 0.17 * Math.sqrt(wM * hM * art.restFrac)), room.seed + 22);
  group.add(main, rest, pins, mainBall, restBall);
  room.nodes.push(main, rest, pins, mainBall, restBall);

  // stone: a slab set in the niche, proud of the paper; its face carved with the same words
  let stone = null;
  if (L.rule.stone) {
    const pl = P.paintPlaque(L, room.seed + 5, { res: room.res });
    const PW = pl.W / L.k, PH = pl.H / L.k, PD = 0.1;
    const dis = roomTex(room, pl.dissolve, true);
    const face = new THREE.MeshBasicMaterial({ map: roomTex(room, pl.face), alphaMap: dis, alphaTest: 0.005 });
    const side = new THREE.MeshBasicMaterial({ color: STONE_SIDE.clone(), alphaMap: dis, alphaTest: 0.005 });
    const hullM = new THREE.MeshBasicMaterial({ color: INK, side: THREE.BackSide, alphaMap: dis, alphaTest: 0.005 });
    const slab = new THREE.Mesh(new THREE.BoxGeometry(PW, PH, PD), [side, side, side, side, face, side]);
    const hull = new THREE.Mesh(new THREE.BoxGeometry(PW + 0.06, PH + 0.06, PD + 0.04), hullM);
    const plaque = new THREE.Group();
    plaque.add(hull, slab);
    plaque.position.set(home.x, home.y, -D + 0.03 + PD / 2);
    // a broken rule is stamped on the stone itself
    plaque.add(stampMesh);
    stampMesh.position.z = PD / 2 + 0.012;
    group.add(plaque);
    room.nodes.push(plaque);
    stone = { plaque, face, side, mats: [face, side, hullM], k: room.petrify === 0 ? 0 : 1 };
    room.petrify = null;
  }

  const body = (node, h, w, homeP, land, rot, side, ball) => {
    ball.position.set(land.x, land.y + ball.userData.R, land.z);
    ball.rotation.set(r.range(-0.4, 0.4), r() * 6, r.range(-0.3, 0.3));
    return { node, ball, home: homeP, land, rot, side, halfH: h / 2, halfW: w / 2, t: 1, target: 1, sway: r.range(0.25, 0.45) * (r.chance(0.5) ? 1 : -1) };
  };
  const [tw, th] = art.restSize;
  room.paper = {
    tex,
    art, // its torn variants, painted when it first tears (tornArt)
    stamp: stampMesh,
    stampK: 0,
    pins,
    torn: false,
    seen: false,
    strike,
    strikeK: 0,
    fl,
    lift: 0,
    stone,
    main: body(main, hM, wM, home, new THREE.Vector3(cx + r.range(-0.5, 0.2), landY, -D * 0.42), new THREE.Euler(Math.PI / 2 - 0.04, r.range(-0.12, 0.12), 0, "YXZ"), art.pinRight ? -1 : 1, mainBall),
    rest: body(rest, th, tw, home.clone().add(new THREE.Vector3(off.x, off.y, 0.004)), new THREE.Vector3(cx + r.range(0.5, 1.1) * (art.pinRight ? -1 : 1), landY + 0.012, -D * 0.3), new THREE.Euler(Math.PI / 2 - 0.05, r.range(-0.5, 0.5), 0, "YXZ"), art.pinRight ? 1 : -1, restBall),
  };
  // the lobby's notice is up from the start; a rule's flies up to the wall when it is first filed
  if (L.rule.lobby) {
    room.paper.main.t = room.paper.main.target = 0;
    room.paper.seen = true;
  }
  // keep the bodies where the room's state left them, if this is a repaint
  if (room.paperState) {
    const ps = room.paperState;
    room.paper.main.t = room.paper.main.target = ps.main;
    room.paper.rest.t = room.paper.rest.target = ps.rest;
    room.paper.torn = ps.torn;
    room.paper.seen = ps.seen;
    room.paper.strikeK = ps.strike ?? (ps.torn ? 1 : 0);
    room.paper.lift = ps.lift ?? 0;
    if (ps.torn) tornArt(room);
  }
}

/** A notice tears for the first time: paint the piece left on the wall, the corner that falls, the strike. */
function tornArt(room) {
  const pp = room.paper;
  if (!pp?.art) return;
  const t = pp.art.torn();
  pp.art = null;
  pp.tex.kept = roomTex(room, t.kept);
  pp.tex.rest = roomTex(room, t.rest);
  const { front, back } = pp.rest.node.userData;
  front.map = back.map = pp.tex.rest;
  if (pp.strike && t.strikes) {
    pp.strike.material.map = roomTex(room, t.strikes.ink);
    pp.strike.material.alphaMap = roomTex(room, t.strikes.time, true);
  }
}

// ───────────────────────── per frame ─────────────────────────
const _e = new THREE.Euler(0, 0, 0, "YXZ");
const _c = new THREE.Color();

/** where a falling sheet is at t (0 pinned, 1 on the floor): it un-pins, sways down, lands face down */
function pose(b) {
  const { node, home, land, rot, side } = b;
  const t = b.t;
  if (t <= 0) {
    node.position.copy(home);
    node.rotation.set(0, 0, 0);
    node.scale.setScalar(1);
    return;
  }
  const u = Math.min(1, t / 0.14);
  const e = Math.max(0, (t - 0.14) / 0.86);
  const fe = e * e * (3 - 2 * e);
  const sw = Math.sin(e * Math.PI * 2.6) * (1 - e);
  const rx = rot.x * Math.pow(fe, 1.3) + 0.3 * Math.sin(e * Math.PI * 2.6 + 1.2) * (1 - e) * Math.min(1, e * 6);
  const rz = side * 0.2 * u * (1 - e) + 0.42 * sw + rot.z * fe;
  const ry = rot.y * fe;
  node.position.set(
    THREE.MathUtils.lerp(home.x, land.x, fe) + b.sway * sw,
    THREE.MathUtils.lerp(home.y, land.y, fe) - 0.08 * u,
    THREE.MathUtils.lerp(home.z, land.z, fe) + 0.22 * u * (1 - fe)
  );
  // never through the floor
  const reach = Math.max(0, Math.cos(rx)) * (b.halfH * Math.abs(Math.cos(rz)) + b.halfW * Math.abs(Math.sin(rz)));
  node.position.y = Math.max(node.position.y, land.y + reach);
  _e.set(rx, ry, rz, "YXZ");
  node.rotation.copy(_e);
  // near the floor it balls up
  const c = THREE.MathUtils.smoothstep(t, 0.8, 0.97);
  node.scale.setScalar(1 - 0.94 * c);
}

function step(b, dt) {
  const rate = b.target > b.t ? 1 / 1.9 : 1 / 1.2;
  b.t = THREE.MathUtils.clamp(b.t + Math.sign(b.target - b.t) * dt * rate, 0, 1);
  if (Math.abs(b.target - b.t) < 1e-4) b.t = b.target;
  pose(b);
}

const _w = new THREE.Vector3();
/**
 * Does a room want its full-size painting: is it on screen, and does its back wall take more pixels
 * across than its painting has? view = { camera, fwd (its unit forward), tanHalf (tan of half its
 * vertical fov), px (the drawing buffer's height) }.
 */
function wantsSharper(room, view) {
  _w.set(room.cx, room.cy, -room.D).applyMatrix4(room.it.group.matrixWorld);
  const cam = view.camera;
  const x = _w.x - cam.position.x, y = _w.y - cam.position.y, z = _w.z - cam.position.z;
  const d = x * view.fwd.x + y * view.fwd.y + z * view.fwd.z;
  if (!(d > cam.near)) return false;
  const half = d * view.tanHalf; // half the picture's height, in metres, at the room's depth
  // off screen (its centre more than a room's width outside the frame): not yet
  _w.project(cam);
  const slackX = (room.hw * 2) / (half * cam.aspect), slackY = room.H / half;
  if (Math.abs(_w.x) > 1 + slackX || Math.abs(_w.y) > 1 + slackY) return false;
  return ((2 * room.hw) / (2 * half)) * view.px > room.texW * 1.05;
}

/**
 * Push a cutaway toward the state for this frame. Besides rules and files, state may carry
 * risk: Map(rule id → 0..1, how strongly the forecast expects a compaction now to drop it) and
 * near: 0..1, how close the midnight clock is to striking (the context meter over its threshold).
 * view (optional, see wantsSharper): rooms the camera has come close to are painted again at full size.
 * Returns true while something in it is still on its way (a notice falling, tearing, turning to
 * stone, a light easing): the frame loop keeps its full rate for it.
 */
export function updateInterior(interior, state, dt, time, blackout, view = null) {
  const night = !!state.night;
  const k = 1 - Math.exp(-dt * 4);
  const risk = state.risk ?? null, near = state.near ?? 0;
  let moving = false;
  for (const room of interior.rooms) {
    if (!room.mat) continue; // not painted yet
    // up close: the full-size painting (a repaint, first in the queue as its building is open)
    if (view && room.res < RES_FULL && !queue.has(room) && wantsSharper(room, view)) {
      room.res = RES_FULL;
      queue.add(room);
    }
    const u = room.mat.userData.u;
    const shown = room.shown; // a slot waiting for its repaint keeps lighting what it still shows
    let lamp = 0, scr = 0, red = false, flicker = false;
    if (shown.kind === "rule") {
      const s = state.rules?.[shown.rule.id] ?? "off";
      red = s === "broken";
      if (shown.rule.stone) lamp = s === "off" ? 0.3 : red ? 0.75 + 0.25 * Math.sin(time * 5) : 1; // stone does not dim with a summary
      else lamp = s === "off" ? 0 : s === "lost" ? 0.05 : s === "weak" ? 0.5 + 0.5 * Math.max(0, Math.sin(time * 19 + room.index) * Math.sin(time * 2.7)) : red ? 0.75 + 0.25 * Math.sin(time * 5) : 1;
      flicker = !shown.rule.stone && s === "weak";
      if (room.paper && updateNotice(room, s, dt, time, risk?.get(shown.rule.id) ?? 0, near)) moving = true;
    } else if (shown.kind === "file") {
      scr = state.files?.[shown.key] ? 1 : 0;
      lamp = scr;
    } else if (shown.kind === "lobby") {
      lamp = 0.75; // the lobby is always lit: its notice must read
      if (room.paper && updateNotice(room, "lit", dt, time, 0, near)) moving = true;
    }
    if (blackout) (lamp = 0), (scr = 0);
    if (!flicker && !red && (Math.abs(room.lv - lamp) > 0.01 || Math.abs(room.sv - scr) > 0.01)) moving = true;
    room.lv = THREE.MathUtils.lerp(room.lv, lamp, flicker ? 1 : k);
    room.sv = THREE.MathUtils.lerp(room.sv, scr, 1 - Math.exp(-dt * 5));
    const gone = shown.kind === "abandoned";
    const dark = gone ? (blackout ? AMB_GONE_BLACKOUT : night ? AMB_GONE_NIGHT : AMB_GONE) : blackout ? AMB_BLACKOUT : night ? AMB_NIGHT : AMB_DUSK;
    _c.copy(dark).lerp(red ? AMB_RED : AMB_LIT, red ? 1 : room.lv);
    room.amb.lerp(_c, k);
    room.lampC.lerp(red ? LAMP_RED : LAMP, k);
    u.uAmb.value.copy(room.amb);
    u.uLampC.value.copy(room.lampC);
    u.uLamp.value.w = room.lv;
    u.uScr.value = room.sv;
    u.uSky.value.copy(blackout ? SKY_BLACKOUT : night ? SKY_NIGHT : SKY_DUSK);
    u.uCandle.value = (blackout ? 0.7 : 1) * (0.88 + 0.12 * Math.sin(time * 11 + room.index * 1.7) * Math.sin(time * 6.3 + room.index));
    if (room.paper) {
      // the paper and pins take the room's light
      _c.copy(room.lampC).multiplyScalar(room.lv * 0.6).add(room.amb);
      if (room.paper.stampK > 0) _c.lerp(PAPER_RED, 0.8); // keep the paper pale enough to read the stamp
      _c.r = Math.min(_c.r, 1.05);
      _c.g = Math.min(_c.g, 1.05);
      _c.b = Math.min(_c.b, 1.05);
      const st = room.paper.stone;
      if (st) {
        // stone: the plaque takes the light; the paper greys as the stone takes it
        st.face.color.copy(_c);
        st.side.color.copy(STONE_SIDE).multiply(_c);
        _c2.copy(_c).lerp(PAPER_GREY, 0.8 * st.k);
      } else _c2.copy(_c);
      paperLight(room.paper.main, _c2);
      paperLight(room.paper.rest, _c2);
      if (room.paper.strike) room.paper.strike.material.color.copy(_c).multiplyScalar(1.1);
      room.paper.pins.material.color.copy(_c);
    }
  }
  return moving;
}
const _c2 = new THREE.Color();
function paperLight(b, c) {
  b.node.userData.front.color.copy(c);
  b.node.userData.back.color.copy(c).multiplyScalar(0.85);
  b.ball.material.color.copy(c);
}
function grow(b, show) {
  const g = show ? THREE.MathUtils.smoothstep(b.t, 0.86, 0.99) : 0;
  b.ball.visible = g > 0.01;
  b.ball.scale.setScalar(0.3 + 0.7 * g);
}

/** move v toward want at `rate` per second */
const toward = (v, want, rate, dt) => (v < want ? Math.min(want, v + rate * dt) : Math.max(want, v - rate * dt));

/** One notice, one frame. Returns true while it is still moving toward where its state puts it. */
function updateNotice(room, s, dt, time, risk, near) {
  const P_ = room.paper;
  const st = P_.stone;
  // stone never falls or tears: Kiro reloads it after every compaction
  const down = !st && (s === "off" || s === "lost");
  const weak = !st && s === "weak";
  // tear: a corner comes away and falls; the words the paraphrase dropped are struck through
  if (weak && !P_.torn && P_.main.t <= 0) {
    tornArt(room);
    P_.torn = true;
    P_.rest.t = 0;
  }
  // mend: once both pieces are back on the wall
  if (P_.torn && !weak && !down && P_.main.t <= 0 && P_.rest.t <= 0) P_.torn = false;
  P_.main.target = down ? 1 : 0;
  P_.rest.target = P_.torn && (weak || down) ? 1 : 0;
  step(P_.main, dt);
  step(P_.rest, dt);
  const m = P_.main.node.userData;
  const wantFront = P_.torn ? P_.tex.kept : P_.tex.full;
  if (wantFront && m.front.map !== wantFront) {
    m.front.map = wantFront;
    m.back.map = wantFront; // the back is the front seen through the paper
  }
  if (P_.main.t <= 0) P_.seen = true;
  P_.rest.node.visible = P_.torn && P_.rest.t < 0.985;
  P_.main.node.visible = P_.main.t < 0.985 && (!st || st.k < 1);
  grow(P_.main, !st && P_.seen && s !== "off");
  grow(P_.rest, P_.torn);
  // the strike: drawn in once the corner has torn, rubbed out when the notice mends
  if (P_.strike) {
    P_.strikeK = toward(P_.strikeK, P_.torn ? 1 : 0, P_.torn ? 0.8 : 1.6, dt);
    P_.strike.visible = P_.strikeK > 0.001;
    P_.strike.material.alphaTest = Math.max(0.005, 1 - P_.strikeK);
  }
  // at risk: the bottom corner lifts off the wall and flutters, more as midnight nears
  const pinned = 1 - P_.main.t;
  P_.lift = toward(P_.lift, st ? 0 : risk * (0.3 + 0.7 * near), 0.6, dt);
  const lift = P_.lift * pinned;
  P_.fl.uFl.value.set(lift, lift * (0.35 + 1.5 * near * near), time, P_.fl.uFl.value.w);
  // stone creeping up the paper, chip by chip; the pins go, then the paper
  if (st) {
    st.k = toward(st.k, 1, 1 / 1.6, dt);
    const a = Math.max(0.005, 1 - st.k);
    for (const mt of st.mats) mt.alphaTest = a;
    st.plaque.scale.setScalar(1 + 0.05 * Math.sin(st.k * Math.PI));
  }
  P_.pins.visible = !st || st.k < 0.55;
  // the stamp comes down hard
  P_.stampK = s === "broken" ? Math.min(1, P_.stampK + dt * 4) : 0;
  P_.stamp.visible = P_.stampK > 0;
  const e = P_.stampK;
  P_.stamp.scale.setScalar(1 + 1.4 * Math.pow(1 - e, 3));
  // where the paper is, kept in one object (no garbage a frame), carried into a repaint
  const ps = (room.paperState ??= {});
  ps.main = P_.main.t;
  ps.rest = P_.rest.t;
  ps.torn = P_.torn;
  ps.seen = P_.seen;
  ps.strike = P_.strikeK;
  ps.lift = P_.lift;
  const liftWant = st ? 0 : risk * (0.3 + 0.7 * near);
  return P_.main.t !== P_.main.target || P_.rest.t !== P_.rest.target || (P_.strike && P_.strikeK !== (P_.torn ? 1 : 0)) || P_.lift !== liftWant || (st && st.k < 1) || (e > 0 && e < 1);
}
