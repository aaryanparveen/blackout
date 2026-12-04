import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { ramp } from "../materials.js";
import * as E from "../exterior-paint.js";
import { el } from "../ui/band.js";
import { when } from "../ui/data.js";

/*
 * C6 graveyard lot: at the dead end of the main street, in front of the last building, a small
 * fenced lot appears with the first compaction. Every compaction gets a painted tombstone, engraved
 * with its number, its time, its moon (lit in the share of rules the summary kept, as its pale moon
 * in the sky), and the ids of the rules it lost. Each rule Blackout put back leaves a marigold at
 * the foot of the stone. Clicking a stone reads that compaction in the band.
 *
 * The spot is the fixed Blender street, not anything about the codebase: the end of the main street
 * is on the cameras' axis but never in a Story shot's subject (the street shot sees it as a speck at
 * the vanishing point; the moon shot frames the sky above it).
 *
 * Explore: the live ledger's compactions. Story: hidden, unless the script's state carries
 * `compactions` (the ledger's array). History: hidden.
 *
 * Draws: six, however many stones. The earth; the fence and gate in one merged mesh; the two
 * candles in another; every stone in one instanced mesh; every engraving in one instanced mesh
 * reading its slot of one atlas; every marigold in one instanced mesh.
 */

// the dead end of the main street, between the two long buildings, in front of the end wall
const LOT = { x0: -8.5, x1: -3.0, back: -197.9 }; // the lot grows toward +z (toward the plaza)
const PER_ROW = 3, ROW = 2.05;
const STONE_W = 1.15, STONE_H = 1.55, STONE_D = 0.24;
const MAX_STONES = 60;
const MAX_FLOWERS = 6; // marigolds at one stone's foot
const K = 260; // engraving pixels per metre
const SLOT_W = Math.ceil(STONE_W * K), SLOT_H = Math.ceil(STONE_H * K);

const STONES = [E.STONE, E.mix(E.STONE, E.WALLS[4], 0.35), E.mix(E.STONE, E.PAPER, 0.18)];

/** The share of a compaction's checked rules its summary kept (as moons.js): 1 when nothing was checked. */
function keptShare(c) {
  const kept = c?.kept?.length ?? 0, weak = c?.weak?.length ?? 0, lost = c?.lost?.length ?? 0;
  const n = kept + weak + lost;
  return n ? (kept + 0.5 * weak) / n : 1;
}

function stoneShape(w, h) {
  const s = new THREE.Shape();
  s.moveTo(-w / 2, 0);
  s.lineTo(w / 2, 0);
  s.lineTo(w / 2, h - w / 2);
  s.absarc(0, h - w / 2, w / 2, 0, Math.PI, false);
  s.lineTo(-w / 2, 0);
  return s;
}

/**
 * The engraving on a stone's face, transparent but for what is cut: from the top, the compaction's
 * number and time, its moon (lit in the share kept), then the ids it lost, large, and any it
 * weakened. The bottom quarter stays clear for the marigolds.
 */
function paintEngraving(c, n) {
  const W = STONE_W, H = STONE_H;
  const p = E.canvasPainter(W, H, { k: K });
  const cut = E.mix(E.STONE, E.INK, 0.9), lip = E.mix(E.STONE, E.PAPER, 0.8);
  const red = E.mix(E.BLOOD, E.INK, 0.18);
  // a letter cut into stone: the dark cut, a pale lip below and to the right of it
  const carve = (str, x, y, size, o = {}) => {
    const d = Math.max(0.008, size * 0.06);
    p.text(str, x + d, y - d, size, { ...o, color: lip });
    p.text(str, x, y, size, { ...o, color: o.color ?? cut });
  };
  const g = p.c;
  // a border cut a hand's width inside the edge, round the arch
  const inset = 0.07, r0 = W / 2 - inset, ac = H - W / 2;
  g.beginPath();
  g.moveTo(inset, 0.2);
  g.lineTo(inset, ac);
  g.arc(W / 2, ac, r0, Math.PI, 0, true);
  g.lineTo(W - inset, 0.2);
  g.lineWidth = 0.014;
  g.strokeStyle = E.rgba(cut, 0.55);
  g.stroke();

  // the top: which compaction, and when
  carve(`No. ${n}`, W / 2, H - 0.16, 0.12, { font: "body", maxW: 0.62 });
  const t = when(c.at);
  if (t) carve(t, W / 2, H - 0.32, 0.15, { font: "body", maxW: 0.82 });

  // its moon, lit from the right
  const mx = W / 2, my = H - 0.5, mr = 0.1;
  const k = 1 - 2 * keptShare(c);
  p.ell(mx, my, mr, mr, E.mix(E.STONE, E.INK, 0.55), 0);
  g.save();
  g.beginPath();
  g.ellipse(mx, my, mr, mr, 0, 0, Math.PI * 2);
  g.clip();
  p.path((q) => {
    // the right limb, then back along the terminator x = k sqrt(1 - y^2)
    q.moveTo(mx, my - mr);
    q.arc(mx, my, mr, -Math.PI / 2, Math.PI / 2, false);
    for (let i = 0; i <= 24; i++) {
      const yy = 1 - (2 * i) / 24;
      q.lineTo(mx + k * Math.sqrt(Math.max(0, 1 - yy * yy)) * mr, my + yy * mr);
    }
    q.closePath();
  }, lip, 0);
  g.restore();
  p.ell(mx, my, mr, mr, null, 0.8);

  // a rule under the moon, then what it lost
  p.line([[W * 0.22, H - 0.66], [W * 0.78, H - 0.66]], 1.6, cut, 0.7);
  const lost = (c.lost ?? []).map(String);
  if (lost.length) {
    carve("LOST", W / 2, H - 0.75, 0.085, { font: "body" });
    const ids = lost.length > 6 ? [...lost.slice(0, 5), `+${lost.length - 5}`] : lost;
    const lines = ids.length > 3 ? [ids.slice(0, Math.ceil(ids.length / 2)), ids.slice(Math.ceil(ids.length / 2))] : [ids];
    const size = lines.length > 1 ? 0.2 : 0.27;
    lines.forEach((ln, i) => carve(ln.join(" "), W / 2, H - 0.93 - i * size * 1.05, size, { maxW: W - 0.26, color: red }));
  } else carve("KEPT ALL", W / 2, H - 0.92, 0.17, { maxW: W - 0.3 });
  const weak = (c.weak ?? []).map(String);
  if (weak.length) {
    const ids = weak.length > 3 ? `${weak.slice(0, 2).join(" ")} +${weak.length - 2}` : weak.join(" ");
    carve(`${ids} weakened`, W / 2, 0.36, 0.085, { font: "body", maxW: W - 0.3 });
  }
  return p.canvas;
}

/** One marigold: a stem and its bloom, coloured by vertex, at the origin (y up). */
function marigold() {
  const stem = new THREE.CylinderGeometry(0.012, 0.014, 0.16, 4);
  stem.translate(0, 0.08, 0);
  const leaf = new THREE.ConeGeometry(0.03, 0.08, 3);
  leaf.rotateZ(-1.0);
  leaf.translate(0.03, 0.07, 0);
  const bloom = new THREE.IcosahedronGeometry(0.065, 0);
  bloom.translate(0, 0.18, 0);
  const paint = (geo, hex) => {
    const c = new THREE.Color(hex);
    const n = geo.attributes.position.count;
    geo.setAttribute("color", new THREE.Float32BufferAttribute(Array.from({ length: n }, () => [c.r, c.g, c.b]).flat(), 3));
    return geo.index ? geo.toNonIndexed() : geo;
  };
  return mergeGeometries([paint(stem, E.LEAF), paint(leaf, E.LEAF), paint(bloom, E.PUMPKIN)]);
}

export function create(ctx) {
  const { scene, city, canvas, camera, band } = ctx;
  const root = new THREE.Group();
  root.name = "Feature_Graveyard";
  root.visible = false;
  scene.add(root);
  let groundY = null; // the pavement's height at the lot, found by casting down once

  const earthMat = new THREE.MeshToonMaterial({ color: new THREE.Color(E.mix(E.LEAF, E.INK, 0.55)), gradientMap: ramp });
  const ironMat = new THREE.MeshToonMaterial({ color: new THREE.Color(E.mix(E.DEEP, E.INK, 0.5)), gradientMap: ramp });
  const candleMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.7, 0.95, 0.35) });
  const stoneGeo = new THREE.ExtrudeGeometry(stoneShape(STONE_W, STONE_H), { depth: STONE_D, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 2, curveSegments: 14 });
  stoneGeo.translate(0, 0, -STONE_D / 2);
  const faceGeo = new THREE.PlaneGeometry(STONE_W, STONE_H);
  faceGeo.translate(0, STONE_H / 2, STONE_D / 2 + 0.04);

  // the plot of earth, the fence and the candles; sized to the rows in use
  const earth = new THREE.Mesh(new THREE.BoxGeometry(1, 0.12, 1), earthMat);
  earth.receiveShadow = true;
  root.add(earth);
  const fence = new THREE.Mesh(new THREE.BufferGeometry(), ironMat);
  fence.castShadow = true;
  const candles = new THREE.Mesh(new THREE.BufferGeometry(), candleMat);
  root.add(fence, candles);
  let fenceRows = -1;

  // every stone: one instanced mesh, coloured per stone
  const bodies = new THREE.InstancedMesh(stoneGeo, new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: ramp }), MAX_STONES);
  bodies.castShadow = bodies.receiveShadow = true;
  bodies.frustumCulled = false;
  for (let i = 0; i < MAX_STONES; i++) bodies.setColorAt(i, new THREE.Color(STONES[i % STONES.length]));
  // every engraving: one instanced plane, each reading its own slot of one atlas
  const slots = new THREE.InstancedBufferAttribute(new Float32Array(MAX_STONES * 4), 4);
  faceGeo.setAttribute("aSlot", slots);
  const faceMat = new THREE.MeshToonMaterial({ gradientMap: ramp, transparent: true, alphaTest: 0.04, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
  faceMat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec4 aSlot;")
      .replace("#include <uv_vertex>", "#include <uv_vertex>\n#ifdef USE_MAP\nvMapUv = aSlot.xy + vMapUv * aSlot.zw;\n#endif");
    // the cut letters keep a little of their own light, so they read at dusk
    sh.fragmentShader = sh.fragmentShader.replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * 0.22;");
  };
  faceMat.customProgramCacheKey = () => "graveyard-engraving";
  const faces = new THREE.InstancedMesh(faceGeo, faceMat, MAX_STONES);
  faces.frustumCulled = false;
  faces.renderOrder = 2;
  // every marigold: one instanced mesh
  const flowers = new THREE.InstancedMesh(marigold(), new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: ramp }), MAX_STONES * MAX_FLOWERS);
  flowers.castShadow = true;
  flowers.frustumCulled = false;
  root.add(bodies, faces, flowers);
  for (const m of [bodies, faces, flowers]) m.count = 0;

  // the atlas of engravings: grows by powers of two, a row of up to eight stones
  const atlas = { cap: 0, cols: 1, canvas: null, ctx: null, tex: null };
  function ensureAtlas(n) {
    if (n <= atlas.cap) return false;
    atlas.cap = Math.max(4, 2 ** Math.ceil(Math.log2(n)));
    atlas.cols = Math.min(8, atlas.cap);
    atlas.canvas = Object.assign(document.createElement("canvas"), { width: atlas.cols * SLOT_W, height: Math.ceil(atlas.cap / atlas.cols) * SLOT_H });
    atlas.ctx = atlas.canvas.getContext("2d");
    atlas.tex?.dispose();
    atlas.tex = E.texture(atlas.canvas);
    faceMat.map = atlas.tex;
    faceMat.needsUpdate = true;
    for (const s of stones) if (s) s.sig = null; // every slot again, on the new sheet
    return true;
  }
  function paintSlot(i, c) {
    const x = (i % atlas.cols) * SLOT_W, y = Math.floor(i / atlas.cols) * SLOT_H;
    atlas.ctx.clearRect(x, y, SLOT_W, SLOT_H);
    atlas.ctx.drawImage(paintEngraving(c, i + 1), x, y, SLOT_W, SLOT_H);
    atlas.tex.needsUpdate = true;
    const Wp = atlas.canvas.width, Hp = atlas.canvas.height;
    slots.setXYZW(i, x / Wp, 1 - (y + SLOT_H) / Hp, SLOT_W / Wp, SLOT_H / Hp);
    slots.needsUpdate = true;
  }

  const stones = []; // index → { sig, t, base: Vector3, rot: Euler, flowers: [{ x, z, lean, s }] }
  let live = [];
  let fonts = false;
  E.fontsReady().then(() => {
    fonts = true;
    for (const s of stones) if (s) s.sig = null; // repaint with the page's faces
  });

  function findGround() {
    const ray = new THREE.Raycaster(new THREE.Vector3((LOT.x0 + LOT.x1) / 2, 60, LOT.back + 3), new THREE.Vector3(0, -1, 0), 0, 80);
    const hits = ray.intersectObject(city.root, true).filter((h) => h.object.visible && !h.object.userData.building && (!h.face || h.face.normal.clone().transformDirection(h.object.matrixWorld).y > 0.7));
    groundY = hits.length ? hits[0].point.y : 0.4;
  }

  // each row fills from the middle out, so one stone stands in the middle of the lot
  const ORDER = [1, 0, 2];
  const spot = (i) => {
    const row = Math.floor(i / PER_ROW), col = ORDER[i % PER_ROW] ?? i % PER_ROW;
    const x = LOT.x0 + ((col + 0.5) * (LOT.x1 - LOT.x0)) / PER_ROW;
    return new THREE.Vector3(x, groundY, LOT.back + 0.7 + row * ROW);
  };

  function buildFence(rows) {
    if (rows === fenceRows) return;
    fenceRows = rows;
    const z0 = LOT.back, z1 = LOT.back + 0.7 + (rows - 1) * ROW + 1.25;
    earth.scale.set(LOT.x1 - LOT.x0 + 0.6, 1, z1 - z0);
    earth.position.set((LOT.x0 + LOT.x1) / 2, groundY + 0.06, (z0 + z1) / 2);
    // the front: a low iron railing with spear tips (it stays under the engravings), a gap for the
    // gate between the stones; all one mesh
    const y = groundY;
    const iron = [], flame = [];
    const at = (geo, x, py, z, ry = 0) => geo.rotateY(ry).translate(x, py, z);
    const gate = [(LOT.x0 + LOT.x1) / 2 - 0.8, (LOT.x0 + LOT.x1) / 2 + 0.8];
    for (const [a, b] of [[LOT.x0 - 0.3, gate[0]], [gate[1], LOT.x1 + 0.3]]) {
      for (const h of [0.14, 0.4]) iron.push(at(new THREE.BoxGeometry(b - a, 0.045, 0.045), (a + b) / 2, y + h, z1));
      for (let x = a; x <= b + 1e-3; x += 0.18) {
        iron.push(at(new THREE.CylinderGeometry(0.02, 0.02, 0.48, 5), x, y + 0.24, z1));
        iron.push(at(new THREE.ConeGeometry(0.045, 0.12, 4), x, y + 0.53, z1));
      }
    }
    // the gate posts, a little taller, each with a candle lantern that burns through a blackout
    for (const x of gate) {
      iron.push(at(new THREE.BoxGeometry(0.11, 0.95, 0.11), x, y + 0.475, z1));
      iron.push(at(new THREE.ConeGeometry(0.14, 0.13, 4), x, y + 1.28, z1, Math.PI / 4));
      flame.push(at(new THREE.BoxGeometry(0.15, 0.2, 0.15), x, y + 1.11, z1));
    }
    const flat = (list) => list.map((g) => (g.index ? g.toNonIndexed() : g));
    fence.geometry.dispose();
    fence.geometry = mergeGeometries(flat(iron));
    candles.geometry.dispose();
    candles.geometry = mergeGeometries(flat(flame));
  }

  function makeStone(i) {
    const r = E.rng(E.hashStr(`stone:${i}`));
    return { sig: null, t: 0, base: spot(i), rot: new THREE.Euler(r.range(-0.05, 0.03), r.range(-0.12, 0.12), r.range(-0.06, 0.06)), flowers: [], nFlowers: -1, seed: i };
  }

  /** The marigolds at a stone's foot: one per rule Blackout put back, in a row on the earth. */
  function setFlowers(s, n) {
    n = Math.min(n, MAX_FLOWERS);
    if (s.nFlowers === n) return;
    s.nFlowers = n;
    const r = E.rng(E.hashStr(`flowers:${s.seed}`));
    s.flowers = Array.from({ length: n }, (_, k) => ({
      x: (k - (n - 1) / 2) * 0.17 + r.range(-0.03, 0.03),
      z: STONE_D / 2 + 0.16 + r.range(-0.03, 0.06),
      lean: r.range(-0.22, 0.22),
      turn: r.range(0, Math.PI * 2),
      s: r.range(0.9, 1.15),
    }));
  }

  // instance matrices for every stone, engraving and flower, from each stone's place and rise
  const m4 = new THREE.Matrix4(), m5 = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3();
  const one = new THREE.Vector3(1, 1, 1), size = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0), e = new THREE.Euler();
  const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
  function place(count) {
    let nf = 0;
    for (let i = 0; i < count; i++) {
      const s = stones[i];
      if (!s || s.t <= 0.005) {
        bodies.setMatrixAt(i, ZERO);
        faces.setMatrixAt(i, ZERO);
        continue;
      }
      const k = s.leaving ? s.t : 1 - Math.pow(1 - s.t, 3);
      v.copy(s.base).setY(s.base.y - (1 - k) * (STONE_H + 0.1));
      m4.compose(v, q.setFromEuler(s.rot), one);
      bodies.setMatrixAt(i, m4);
      faces.setMatrixAt(i, m4);
      // flowers open once the stone is up; they stand on the earth, not on the stone's lean
      const g = THREE.MathUtils.clamp((s.t - 0.6) / 0.4, 0, 1);
      if (g <= 0) continue;
      for (const f of s.flowers) {
        if (nf >= flowers.instanceMatrix.count) break;
        v.set(f.x, 0, f.z).applyAxisAngle(UP, s.rot.y).add(s.base);
        v.y = s.base.y + 0.1;
        m5.compose(v, q.setFromEuler(e.set(0, f.turn, f.lean)), size.setScalar(f.s * g));
        flowers.setMatrixAt(nf++, m5);
      }
    }
    bodies.count = faces.count = count;
    flowers.count = nf;
    for (const m of [bodies, faces, flowers]) {
      m.instanceMatrix.needsUpdate = true;
      m.boundingSphere = null; // picking re-measures where the stones now stand
    }
  }

  const list = (state) => {
    if (ctx.tab === "explore") return live;
    if (ctx.tab === "story" && Array.isArray(state?.compactions)) return state.compactions;
    return [];
  };

  // ── reading a stone in the band ──
  function read(i) {
    const comps = list(null);
    const c = comps[i];
    if (!c || !band) return;
    const ledger = ctx.ledger;
    const byId = new Map((ledger?.rules ?? []).map((r) => [String(r.id), r]));
    const view = Object.create(band);
    view.ix = { ...(band.ix ?? {}), last: c };
    const pick = (ids, state) => (ids ?? []).map((id) => byId.get(String(id))).filter(Boolean).map((r) => ({ ...r, state }));
    const hurt = [...pick(c.lost, "lost"), ...pick(c.weak, "weak")];
    const summary = view.compaction();
    const head = summary.querySelector?.(".compaction__head");
    if (head) head.textContent = `Compaction ${i + 1} of ${comps.length}${c.at ? `, ${when(c.at)}` : ""}. Restored rules were put back word for word.`;
    const ord = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"][i] ?? `${i + 1}th`;
    band.put(el("div.info.info--idle", null,
      el("div.info__lead", null,
        el("p.info__title", null, `The ${ord} compaction${c.at ? `, at ${when(c.at)}` : ""}`),
        el("p.muted", null, [
          `${(c.lost ?? []).length} lost, ${(c.weak ?? []).length} weakened, ${(c.kept ?? []).length} kept`,
          Number.isFinite(c.summaryChars) ? `a summary of ${c.summaryChars} characters` : null,
        ].filter(Boolean).join("; ") + "."),
        el("div.actions", null, el("button.chip", { type: "button", onclick: () => band.idle("explore") }, "Close"))),
      el("section.col", { "aria-label": "What the summary kept" }, el("h3", null, "What the summary kept"), summary),
      el("section.col.col--wide", { "aria-label": "Lost or weakened" },
        el("h3", null, "Lost or weakened", el("span.num", null, hurt.length || "")),
        hurt.length ? view.ruleList(hurt) : el("p.muted", null, "The summary kept every rule."))));
  }

  // clicks on a stone: read it (before main.js's picking, which would fly to a building behind it)
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  let down = null;
  const stoneAt = (e) => {
    if (!root.visible || ctx.tab !== "explore") return null;
    const r = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hit = ray.intersectObject(bodies, false)[0];
    return hit && stones[hit.instanceId]?.t > 0.5 ? hit.instanceId : null;
  };
  canvas.addEventListener("pointerdown", (e) => (down = { x: e.clientX, y: e.clientY, b: e.button }));
  canvas.addEventListener("pointerup", (e) => {
    if (!down || down.b !== 0 || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return;
    const i = stoneAt(e);
    if (i == null) return;
    // claim the click without swallowing the event: main.js skips a click after a drag, and the
    // director still sees its pointerup (stopImmediatePropagation left it mid-drag)
    ctx.director.wasDrag = true;
    read(i);
  });
  let pointing = false;
  canvas.addEventListener("pointermove", (e) => {
    if (e.buttons || ctx.tab !== "explore" || !root.visible) return;
    const on = stoneAt(e) != null;
    if (on) canvas.style.cursor = "pointer";
    else if (pointing && !ctx.hover) canvas.style.cursor = "";
    pointing = on;
  });

  return {
    onLedger(l) {
      live = Array.isArray(l?.compactions) ? l.compactions : [];
    },
    update(state, dt) {
      const comps = list(state).slice(0, MAX_STONES);
      const n = comps.length;
      if (!n && !root.visible) return;
      if (groundY == null) findGround();
      buildFence(Math.max(1, Math.ceil(n / PER_ROW)));
      ensureAtlas(Math.max(n, 1));
      let moving = false;
      for (let i = 0; i < Math.max(n, stones.length); i++) {
        const c = comps[i];
        let s = stones[i];
        if (c && !s) s = stones[i] = makeStone(i);
        if (!s) continue;
        // rising out of the earth when its compaction lands; sinking back if the ledger loses it
        const t0 = s.t;
        s.leaving = !c;
        s.t = THREE.MathUtils.clamp(s.t + (c ? dt / 1.1 : -dt / 0.6), 0, 1);
        if (s.t !== t0) moving = true;
        if (!c) continue;
        const sig = JSON.stringify([c.at, c.lost, c.weak, c.kept, fonts, atlas.cap]);
        if (s.sig !== sig) {
          s.sig = sig;
          paintSlot(i, c);
        }
        const before = s.nFlowers;
        setFlowers(s, (c.restored ?? []).length);
        if (s.nFlowers !== before) moving = true;
      }
      while (stones.length > n && !(stones.at(-1)?.t > 0)) stones.pop();
      if (moving || bodies.count !== stones.length) place(stones.length);
      const shown = stones.some((s) => s && s.t > 0.005);
      root.visible = shown;
      earth.visible = fence.visible = candles.visible = n > 0;
    },
  };
}
