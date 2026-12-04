/*
 * The Story as a film. Press Play and the picture takes the whole window: no top bar, no band, two
 * heavy black bars, and music under it all (features/story-music.js). The story is told in the
 * picture, in one voice: the cards (state.card) in the middle of the frame, the narration
 * (state.note) in the corner each shot leaves free, and what people say (state.say) as subtitles in
 * the bottom bar. The top bar names the chapter and how full the agent's memory is.
 *
 * The whole film is an old western: sepia, grain, a vignette, a flicker. The prologue (state.bars)
 * goes out from the crossing and comes back to it, and three Kiro ghosts carry on a small story there
 * in the background, never mentioned:
 *   1  one comes from the left, bumps into the stand in its way, backs off and goes round it; two come
 *      from the right; they stop and look at you; then the first rushes the lens until its sheet fills
 *      the frame, rides along over the lens while the camera moves, and backs away to show the clock
 *   2  (after the clock) it backs off, sheepish; they finish crossing and look up at the city
 *   3  (after the city) they wave from the far kerb, and float up over the rooftops
 *
 * Between them the camera rises over the city and looks up at the sky, where the code's graph is drawn
 * (a star for every folder in its district's colour, a line for every import), then tilts down as each
 * star sinks into its building.
 *
 * Everything follows the Story's clock (state.t): pausing or seeking holds the ghosts and the sheet.
 * Keys: Space plays and pauses (demo.js), → the next line or chapter, ← the previous chapter, Esc
 * skips the intro or leaves the film. A click on the picture: the next line in the prologue, pause
 * and play after it.
 */
import "@fontsource-variable/fraunces/full.css";
import "@fontsource-variable/fraunces/full-italic.css";
import "./story-film.css";
import { story } from "../demo.js";
import { EVENTS, CHAPTERS, DURATION } from "../demo-script.js";
import { makeKiroGhostGeometry } from "../ghost.js";
import { INK } from "../materials.js";
import { createMusic } from "./story-music.js";

const P = CHAPTERS.findIndex((c) => c.id === "prologue");
const PRO_END = P >= 0 ? (CHAPTERS[P + 1]?.t ?? DURATION) : 0;
const CARDS = EVENTS.filter((e) => e.card).map((e) => e.t);
const SHOTS = EVENTS.filter((e) => e.shot);
/** The crossing's scenes, in order: [t0, t1) of each beat on the prologue's shot. */
const CROSSING = SHOTS.map((e, i) => ({ shot: e.shot, t0: e.t, t1: SHOTS[i + 1]?.t ?? DURATION })).filter((x) => x.shot === "prologue");
/** The cut from the first crossing scene to the clock: the ghost's sheet is over the lens. */
const SHEET = CROSSING[0]?.t1 ?? -10;
/** The sky scenes: the graph drawn overhead, then the tilt down to the city it becomes. */
const SKY = (() => {
  const g = SHOTS.findIndex((e) => e.shot === "skygraph"), c = SHOTS.findIndex((e) => e.shot === "skyline");
  return g < 0 || c < 0 ? null : { g0: SHOTS[g].t, c0: SHOTS[c].t, c1: SHOTS[c + 1]?.t ?? DURATION };
})();

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const sm = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const lerp = (a, b, t) => a + (b - a) * t;
const TAU = Math.PI * 2;
const lerpAngle = (a, b, t) => a + ((((b - a) % TAU) + TAU * 1.5) % TAU - Math.PI) * t;

/** Their sizes: A comes from the left (and later inspects the lens), B and C from the right. */
const SCALES = [2.0, 1.75, 1.85];
const R = Math.PI / 2; // facing +x

/**
 * The three ghosts' walks across the road in the first crossing scene: A from the left, B and C from
 * the right. Whatever stands in a lane is found in the scene itself (a few rays along it), so the
 * bump lands on a real stand whichever way the street is dressed: A walks into it, backs off, and
 * goes round its near side; B and C just step round.
 */
const LANES = [
  { from: -12.5, to: -1.2, z: -5, r0: 0.3, r1: 5.6, bump: true },
  { from: 12.5, to: 2.6, z: -6.2, r0: 0.8, r1: 5.4 },
  { from: 14, to: 4.4, z: -7.6, r0: 1.4, r1: 5.8 },
];

/**
 * A lane's walk, as keyframes { t, x, z, bump?, back?, hold? }: straight across, or, if something
 * stands at `hit`, up to it (a bump, a step back, a pause) and round its near side.
 */
function route(L, hit) {
  const s = Math.sign(L.to - L.from), z = L.z;
  const pts = [{ x: L.from, z }];
  if (hit != null && (hit - L.to) * s < 1 && (hit - L.from) * s > 2.2) {
    const stop = hit - s * 1.25;
    if (L.bump) {
      pts.push({ x: stop, z, bump: true });
      pts.push({ x: stop - s * 0.9, z, back: true, pause: 0.6 });
    } else pts.push({ x: hit - s * 2.4, z });
    pts.push({ x: hit - s * 0.3, z: z + 2.4 });
    pts.push({ x: hit + s * 1.9, z: z + 2.4 });
    pts.push({ x: Math.min(Math.max(hit + s * 3.2, Math.min(L.from, L.to)), Math.max(L.from, L.to)), z });
  }
  pts.push({ x: L.to, z });
  const legs = [];
  let T = 0;
  for (let i = 1; i < pts.length; i++) {
    const d = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
    const dur = pts[i].back ? 0.4 : Math.max(0.3, d / 1.9);
    legs.push(dur);
    T += dur + (pts[i].pause ?? 0);
  }
  const k = (L.r1 - L.r0) / T;
  let t = L.r0;
  const keys = [{ t, ...pts[0] }];
  for (let i = 1; i < pts.length; i++) {
    t += legs[i - 1] * k;
    keys.push({ t, ...pts[i] });
    if (pts[i].pause) {
      t += pts[i].pause * k;
      keys.push({ t, x: pts[i].x, z: pts[i].z, hold: true });
    }
  }
  return keys;
}

/** Where a walk is at time r: position, which way it faces, and how squashed it is by a bump. */
function walkAt(keys, r, s0) {
  let i = keys.findIndex((k) => k.t > r);
  if (i < 0) i = keys.length - 1;
  if (i === 0) return { x: keys[0].x, z: keys[0].z, yaw: s0, squash: 0 };
  const a = keys[i - 1], b = keys[i];
  const u = r >= b.t ? 1 : sm(a.t, b.t, r);
  // face the way it moves; backing off or holding, keep the last heading
  const head = (k0, k1) => (Math.hypot(k1.x - k0.x, k1.z - k0.z) < 1e-3 || k1.back || k1.hold ? null : Math.atan2(k1.x - k0.x, k1.z - k0.z));
  let yaw = s0, prev = s0;
  for (let j = 1; j <= i; j++) {
    if (j < i) prev = head(keys[j - 1], keys[j]) ?? prev;
    yaw = head(keys[j - 1], keys[j]) ?? yaw;
  }
  yaw = lerpAngle(prev, yaw, sm(a.t, a.t + 0.35, r));
  const bump = keys.find((k) => k.bump);
  const squash = bump ? Math.exp(-(((r - bump.t) / 0.13) ** 2)) : 0;
  return { x: lerp(a.x, b.x, u), z: lerp(a.z, b.z, u), yaw, squash };
}


/** The ghosts' material and geometry, shared; each ghost is a group with an inner group to squash. */
function ghostKit(THREE) {
  const G = makeKiroGhostGeometry({ ink: 0.03 });
  const ramp = new THREE.DataTexture(new Uint8Array([150, 212, 255]), 3, 1, THREE.RedFormat);
  ramp.minFilter = ramp.magFilter = THREE.NearestFilter;
  ramp.needsUpdate = true;
  const body = new THREE.MeshToonMaterial({ color: 0xeeeaf6, gradientMap: ramp, emissive: 0x4a3480, emissiveIntensity: 0.6, side: THREE.DoubleSide });
  const ink = new THREE.MeshBasicMaterial({ color: INK, side: THREE.BackSide });
  const eyes = new THREE.MeshBasicMaterial({ color: INK });
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const x = c.getContext("2d");
  const grad = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, "rgba(155,102,255,0.9)");
  grad.addColorStop(0.45, "rgba(155,102,255,0.28)");
  grad.addColorStop(1, "rgba(155,102,255,0)");
  x.fillStyle = grad;
  x.fillRect(0, 0, 64, 64);
  const glow = new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.75 });
  return (scale) => {
    // each ghost its own materials, so each can fade on its own
    const m = { body: body.clone(), ink: ink.clone(), eyes: eyes.clone(), glow: glow.clone() };
    for (const k of ["body", "ink", "eyes"]) m[k].transparent = true;
    const g = new THREE.Group(), inner = new THREE.Group();
    g.name = "FilmGhost";
    const s = new THREE.Sprite(m.glow);
    s.scale.setScalar(2.6);
    s.position.y = 0.8;
    inner.add(s, new THREE.Mesh(G.hull, m.ink), new THREE.Mesh(G.body, m.body), new THREE.Mesh(G.eyes, m.eyes));
    g.add(inner);
    g.scale.setScalar(scale);
    g.visible = false;
    return { g, inner, m };
  };
}

/**
 * A tile of film grain: every pixel a grey around the middle (a bell curve of brightness, as real
 * grain), opaque, for an overlay blend. The film draws a different one every frame.
 */
function grainTile(n = 128) {
  const c = document.createElement("canvas");
  c.width = c.height = n;
  const g = c.getContext("2d");
  const img = g.createImageData(n, n);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = 128 + (Math.random() + Math.random() + Math.random() - 1.5) * 92;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v < 0 ? 0 : v > 255 ? 255 : v;
    img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return c;
}

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

export function create(ctx) {
  const { THREE } = ctx;
  const stage = ctx.page("sheets") ?? ctx.canvas.parentElement;
  const storyEl = ctx.page("story");

  // ── the layer ──
  const layer = el("div", "film");
  layer.dataset.on = "false";
  const grade = el("div", "film__grade");
  // film grain: a fresh field of noise every frame (one of a few tiles, at a random offset), drawn at
  // half the picture's resolution so each grain is about two pixels; never a picture that moves
  const grainEl = el("canvas", "film__grain");
  const gctx = grainEl.getContext("2d");
  const tiles = Array.from({ length: 8 }, () => grainTile());
  let pats = null, grainAt = 0, tileAt = 0;
  function drawGrain(now) {
    const w = Math.max(1, Math.ceil(grainEl.clientWidth / 2)), h = Math.max(1, Math.ceil(grainEl.clientHeight / 2));
    if (grainEl.width !== w || grainEl.height !== h) {
      grainEl.width = w;
      grainEl.height = h;
    }
    if (now - grainAt < 1000 / 24) return; // 24 frames a second, as film
    grainAt = now;
    pats ??= tiles.map((t) => gctx.createPattern(t, "repeat"));
    tileAt = (tileAt + 1 + Math.floor(Math.random() * (tiles.length - 1))) % tiles.length;
    gctx.setTransform(1, 0, 0, 1, Math.floor(Math.random() * 128), Math.floor(Math.random() * 128));
    gctx.fillStyle = pats[tileAt];
    gctx.fillRect(-128, -128, w + 128, h + 128);
  }
  const scratch = el("div", "film__scratch");
  const note = el("div", "film__notes");
  const cards = el("div", "film__cards");
  cards.setAttribute("aria-live", "polite");
  const top = el("div", "film__bar film__bar--top");
  const chapterEl = el("span", "film__chapter");
  const memEl = el("span", "film__mem");
  top.append(chapterEl, el("span", "film__fill"), memEl);
  const bottom = el("div", "film__bar film__bar--bottom");
  const sub = el("p", "film__sub");
  sub.setAttribute("aria-live", "polite");
  const controls = el("div", "film__controls");
  const playBtn = el("button", "film__btn film__play");
  const musicBtn = el("button", "film__btn film__music");
  const hint = el("span", "film__hint", "Click for the next line");
  const skipBtn = el("button", "film__btn film__skip", "Skip the intro");
  const leaveBtn = el("button", "film__btn film__leave", "Leave the film");
  for (const b of [playBtn, musicBtn, skipBtn, leaveBtn]) b.type = "button";
  controls.append(playBtn, musicBtn, el("span", "film__fill"), hint, skipBtn, leaveBtn);
  const progress = el("div", "film__progress");
  const progressFill = el("i");
  progress.append(progressFill);
  bottom.append(sub, controls, progress);
  const black = el("div", "film__black");
  layer.append(grade, grainEl, scratch, note, cards, top, bottom, black);
  stage.append(layer);

  // ── the ghosts ──
  const make = ghostKit(THREE);
  const ghosts = SCALES.map((k) => make(k));
  for (const { g } of ghosts) ctx.scene.add(g);
  const groundAt = (x, z) => ctx.cast?.groundAt?.(x, z) ?? 0;
  let plans = null;

  /** Find what stands in each lane (rays at three heights, three across), and route round it. */
  function plan() {
    const skip = new Set();
    for (const { g } of ghosts) g.traverse((o) => skip.add(o));
    for (const m of ctx.cast?.members ?? []) m.node?.traverse((o) => skip.add(o));
    if (ctx.city?.sky) skip.add(ctx.city.sky);
    const solids = [];
    ctx.scene.traverse((o) => {
      if (skip.has(o) || !(o.isMesh || o.isInstancedMesh) || o.isSprite || !o.visible) return;
      const m = Array.isArray(o.material) ? o.material[0] : o.material;
      if (!m || m.transparent || m.blending === THREE.AdditiveBlending || /ghost|halo|glow|pool|sky|sheet|eyes|ink/i.test(o.name)) return;
      solids.push(o);
    });
    const ray = new THREE.Raycaster();
    ray.camera = ctx.camera;
    return LANES.map((L) => {
      const s = Math.sign(L.to - L.from), dir = new THREE.Vector3(s, 0, 0);
      let best = Infinity;
      for (const dz of [-0.8, 0, 0.8]) {
        for (const h of [0.6, 1.4, 2.3]) {
          ray.set(new THREE.Vector3(L.from, groundAt(L.from, L.z + dz) + h, L.z + dz), dir);
          ray.far = Math.abs(L.to - L.from) + 1.3;
          const hit = ray.intersectObjects(solids, false).find((x) => x.distance > 0.5);
          if (hit) best = Math.min(best, hit.distance);
        }
      }
      const hit = Number.isFinite(best) ? L.from + s * best : null;
      return { hit, keys: route(L, hit) };
    });
  }

  /**
   * Each ghost's pose at story time t, by the crossing scene it is in (or null: not in this scene).
   *   1  A and B cross the zebra from the left kerb at walking pace; A stops halfway to look at you
   *      and B, not looking, bumps into it, backs off and steps round; C waits on the far kerb.
   *      Then A floats up to the lens, eyes level with it, to see what this is.
   *   2  A backs off, sheepish; A and B finish crossing to C; all three look up the street at the city.
   *   3  On the far kerb they turn to you, wave, and float up over the rooftops.
   */
  const cf = new THREE.Vector3(), cr = new THREE.Vector3(), cu = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0);
  /** A point `dist` metres in front of the lens (dx right, dy up), where A's eyes go, and the yaw that faces the lens. */
  function atLens(dist, dx = 0, dy = 0) {
    const cam = ctx.camera;
    cam.getWorldDirection(cf);
    cr.crossVectors(cf, Y).normalize();
    cu.crossVectors(cr, cf);
    const p = cam.position.clone().addScaledVector(cf, dist).addScaledVector(cr, dx).addScaledVector(cu, dy);
    return { x: p.x, z: p.z, eyeY: p.y, yaw: Math.atan2(-cf.x, -cf.z) };
  }
  /**
   * How big A must be, and how close, to fill the whole frame: its head (0.45 of its scale across)
   * reaches past the frame's corners while its front stays just beyond the near plane.
   */
  function cover() {
    const cam = ctx.camera, tv = Math.tan((cam.fov * Math.PI) / 360);
    const a = Math.min(0.85, Math.hypot(tv * cam.aspect, tv) * 1.12);
    const gap = cam.near + 0.15;
    const R = Math.max(0.45 * SCALES[0], (a * gap) / (1 - a));
    return { s: R / 0.45, D: R + gap };
  }

  /**
   * Each ghost's pose, faded: they stay in the picture through a glide out of a crossing scene (up to
   * the sky) and fade away during it, and are there to fade in during the glide back down to the last
   * one, so nobody just vanishes or pops in while the camera is still on them.
   */
  function pose(i, t, time) {
    const p = poseIn(i, t, time);
    if (p) {
      // the last scene: they float off over the rooftops, fading as they go
      const c = CROSSING[2];
      if (c && t >= c.t0 && t < c.t1) p.fade = 1 - sm(c.t1 - 3.6, c.t1 - 0.4, t);
      return p;
    }
    const out = CROSSING[1], into = CROSSING[2];
    if (out && t >= out.t1 && t < out.t1 + 3.2) {
      const q = poseIn(i, out.t1 - 0.001, time);
      if (q) return { ...q, fade: 1 - sm(out.t1 + 0.6, out.t1 + 3.0, t) };
    }
    if (into && t >= into.t0 - 3.0 && t < into.t0) {
      const q = poseIn(i, into.t0 + 0.001, time);
      if (q) return { ...q, fade: sm(into.t0 - 2.8, into.t0 - 0.3, t) };
    }
    return null;
  }

  function poseIn(i, t, time) {
    // A at the lens: it rushes the last few metres until it fills the whole frame; behind it the picture
    // cuts to the clock (shots.js "clock-close" has no glide); then it eases back off the lens and floats
    // down onto the street beside the clock, where it stays for the rest of the scene
    if (i === 0 && t > SHEET - 1.0 && t < (CROSSING[1]?.t0 ?? SHEET + 8)) {
      const r = t - SHEET, c = cover();
      const into = sm(-1.0, -0.35, r), back = sm(0.5, 2.8, r), down = sm(2.2, 5.2, r);
      const D = lerp(lerp(4.0, c.D, into), c.D + 6.5, back);
      const sc = lerp(lerp(SCALES[0], c.s, into), SCALES[0], back);
      const L = atLens(D, 2.4 * sm(1.0, 3.4, r), -0.35 * back - 1.5 * down);
      return { x: L.x, z: L.z, eyeY: L.eyeY, s: sc, yaw: L.yaw + Math.PI * 0.35 * sm(2.0, 3.4, r), roll: Math.sin(time * 2.6) * 0.14 * (1 - back), lift: 0, squash: 0, bob: Math.sin(time * 2.1) * (0.03 + 0.06 * down) };
    }
    const k = CROSSING.findIndex((c) => t >= c.t0 && t < c.t1);
    if (k < 0) return null;
    const r = t - CROSSING[k].t0, len = CROSSING[k].t1 - CROSSING[k].t0;
    if (!plans) plans = plan();
    const home = { x: LANES[i].to, z: LANES[i].z };
    let x, z, yaw, roll = 0, lift = 0, squash = 0;
    if (k === 0) {
      const L = LANES[i], w = walkAt(plans[i].keys, r, Math.sign(L.to - L.from) * R);
      ({ x, z, yaw, squash } = w);
      // they stop and look at you, one after another
      yaw = lerpAngle(yaw, 0, sm(6.0 + i * 0.2, 6.45 + i * 0.2, r));
      if (i === 0) {
        // it rushes the lens, head tilting (pose's lens branch takes the last metres)
        const Lz = atLens(4.0), end = len - 1.0;
        const a = sm(7.6, end, r);
        x = lerp(x, Lz.x, a);
        z = lerp(z, Lz.z, a);
        lift = a * (Lz.eyeY - 0.87 * SCALES[0] - 0.3 - groundAt(Lz.x, Lz.z));
        yaw = lerpAngle(yaw, Lz.yaw, sm(7.4, 7.8, r));
        roll = a * Math.sin(time * 2.6) * 0.2;
      } else {
        // the other two hop, one after the other, to see what it's looking at
        lift = 0.4 * Math.max(0, Math.sin(Math.PI * clamp01((r - (6.9 + i * 0.35)) / 0.45)));
      }
    } else if (k === 1) {
      // A drops back into its place from above (clear of anything on the street), sheepish
      x = home.x;
      z = home.z;
      yaw = 0;
      if (i === 0) {
        const a = sm(0, 2.6, r);
        lift = 6 * (1 - a) * (1 - a);
        roll = Math.sin(time * 5) * 0.1 * (1 - a);
      }
      // all three turn and look up the street at the city, and rise a little to see
      yaw = lerpAngle(yaw, Math.PI, sm(6.4 + i * 0.2, 7.1 + i * 0.2, r));
      lift += 1.0 * sm(7.2, len - 0.5, r);
    } else {
      const wave = sm(0.6, 1.0, r) * (1 - sm(4.0, 4.4, r));
      roll = wave * Math.sin((r - 0.6) * 7 + i) * 0.28;
      lift = wave * Math.abs(Math.sin((r - 0.6) * 3.5 + i)) * 0.22;
      yaw = lerpAngle(Math.PI, 0, sm(0, 0.6, r));
      // up and away over the rooftops
      const up = sm(4.6 + i * 0.25, len - 0.3, r);
      x = home.x + 2.5 * up;
      z = lerp(home.z, home.z - 4, up);
      lift += 16 * up * up;
    }
    return { x, z, yaw, roll, lift, squash, bob: Math.sin(time * 2.1 + i * 1.7) * 0.08 };
  }

  function placeGhosts(t, time, on) {
    for (let i = 0; i < ghosts.length; i++) {
      const { g, inner, m } = ghosts[i];
      const p = on ? pose(i, t, time) : null;
      g.visible = !!p;
      if (!p) continue;
      const sc = p.s ?? SCALES[i];
      g.scale.setScalar(sc);
      const y = p.eyeY != null ? p.eyeY - 0.87 * sc : groundAt(p.x, p.z) + 0.3 + p.lift;
      g.position.set(p.x, y + p.bob, p.z);
      g.rotation.set(0, p.yaw, 0);
      const f = p.fade ?? 1;
      m.body.opacity = m.ink.opacity = m.eyes.opacity = f;
      m.glow.opacity = 0.75 * f;
      m.body.depthWrite = m.ink.depthWrite = m.eyes.depthWrite = f > 0.98;
      inner.rotation.set(-0.3 * p.squash, 0, p.roll);
      inner.scale.set(1 + 0.16 * p.squash, 1 - 0.2 * p.squash, 1 + 0.16 * p.squash);
    }
  }

  // ── the graph in the sky: a star for every folder (in its district's colour), a line for every import ──
  const sky = { group: new THREE.Group(), nodes: [], edges: [], lines: null, frame: null };
  sky.group.name = "FilmSkyGraph";
  sky.group.visible = false;
  ctx.scene.add(sky.group);
  const dot = (() => {
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    const x = c.getContext("2d");
    const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.24, "rgba(255,255,255,0.9)");
    g.addColorStop(0.5, "rgba(255,255,255,0.3)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    x.fillStyle = g;
    x.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(c);
  })();
  const css = getComputedStyle(document.documentElement);
  const tone = (i) => new THREE.Color((css.getPropertyValue(`--tone-${i ?? 0}`) || "#e8c46c").trim());

  /** Lay the graph out for the current framing (shots.js: shots.skygraph.sky); again after a resize. */
  function buildSky(frame) {
    for (const n of sky.nodes) {
      sky.group.remove(n.sprite);
      n.sprite.material.dispose();
    }
    if (sky.lines) {
      sky.group.remove(sky.lines);
      sky.lines.geometry.dispose();
      sky.lines.material.dispose();
    }
    sky.nodes = [];
    sky.edges = [];
    sky.frame = frame;
    const by = new Map(), weight = new Map();
    const links = (ctx.data?.links ?? []).filter(([a, b]) => ctx.city?.buildings?.get?.(a)?.box && ctx.city.buildings.get(b)?.box);
    for (const [a, b, n] of links) {
      weight.set(a, (weight.get(a) ?? 0) + n);
      weight.set(b, (weight.get(b) ?? 0) + n);
    }
    // the best connected first: they appear first, and the rest join them
    const folders = [...(ctx.data?.folders?.values?.() ?? [])].sort((p, q) => (weight.get(q.path) ?? 0) - (weight.get(p.path) ?? 0));
    // the city's layout, stood up to face the lens: across stays across, away becomes up; a signed
    // square root brings the far districts in and opens out the close-packed middle
    const soft = (x) => Math.sign(x) * Math.sqrt(Math.abs(x));
    const laid = folders.map((f) => {
      const b = ctx.city?.buildings?.get?.(f.path);
      if (!b?.box || b.box.isEmpty()) return null;
      const q = b.box.getCenter(new THREE.Vector3());
      const rel = new THREE.Vector3(q.x - frame.center.x, 0, q.z - frame.center.z);
      return { f, b, q, u: soft(rel.dot(frame.across)), v: soft(rel.dot(frame.away)) };
    }).filter(Boolean);
    const mu = Math.max(1, ...laid.map((x) => Math.abs(x.u))), mv = Math.max(1, ...laid.map((x) => Math.abs(x.v)));
    const ku = (0.78 * frame.halfH * frame.aspect) / mu, kv = (0.4 * frame.halfH) / mv;
    const mid = frame.G.clone().addScaledVector(frame.up, -0.2 * frame.halfH);
    for (const { f, b, q, u, v } of laid) {
      const at = mid.clone().addScaledVector(frame.right, u * ku).addScaledVector(frame.up, v * kv);
      const color = tone(f.tone);
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: dot, color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false, opacity: 0 }));
      const size = (frame.halfH / 70) * (1.6 + Math.sqrt(f.fileCount ?? 1) * 0.55);
      sprite.scale.setScalar(size);
      sprite.renderOrder = 3;
      sky.group.add(sprite);
      const n = { sprite, size, color, sky: at, roof: new THREE.Vector3(q.x, b.box.max.y + 1.5, q.z), pos: at.clone(), i: sky.nodes.length };
      sky.nodes.push(n);
      by.set(f.path, n);
    }
    const max = Math.max(1, ...links.map((l) => l[2]));
    sky.edges = links.filter(([a, b]) => by.has(a) && by.has(b)).map(([a, b, n], j) => ({ a: by.get(a), b: by.get(b), w: 0.22 + 0.78 * (Math.log1p(n) / Math.log1p(max)), j }));
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(sky.edges.length * 6), 3));
    geo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(sky.edges.length * 6), 3));
    sky.lines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ vertexColors: true, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false }));
    sky.lines.frustumCulled = false;
    sky.lines.renderOrder = 2;
    sky.group.add(sky.lines);
  }

  function placeSky(t, time, on) {
    const show = on && SKY && t >= SKY.g0 && t < SKY.c1;
    sky.group.visible = !!show;
    if (!show) return;
    const frame = ctx.shots?.skygraph?.sky;
    if (!frame) return;
    if (frame !== sky.frame) buildSky(frame);
    const rg = t - SKY.g0, rs = t - SKY.c0, N = Math.max(1, sky.nodes.length - 1);
    for (const n of sky.nodes) {
      const k = n.i / N;
      n.appear = sm(1.3 + k * 1.8, 1.8 + k * 1.8, rg);
      // during the tilt down each star sinks to its building's roof, flares, and is gone
      n.fall = sm(0.2 + k * 0.9, 2.4 + k * 0.9, rs);
      n.fade = 1 - sm(2.9 + k * 0.9, 3.7 + k * 0.9, rs);
      n.pos.lerpVectors(n.sky, n.roof, n.fall);
      n.sprite.position.copy(n.pos);
      const twinkle = 1 + 0.08 * Math.sin(time * 2.3 + n.i * 1.7);
      const flare = 1 + 0.9 * Math.exp(-(((rs - (2.4 + k * 0.9)) / 0.25) ** 2));
      n.sprite.scale.setScalar(n.size * (0.4 + 0.6 * n.appear) * twinkle * (1 - 0.55 * n.fall) * flare);
      n.sprite.material.opacity = n.appear * n.fade;
    }
    const pos = sky.lines.geometry.attributes.position, col = sky.lines.geometry.attributes.color, E = Math.max(1, sky.edges.length);
    for (const e of sky.edges) {
      const drawn = sm(2.0 + (e.j / E) * 1.8, 2.8 + (e.j / E) * 1.8, rg);
      const v = e.w * drawn * Math.min(e.a.fade, e.b.fade) * Math.min(e.a.appear, e.b.appear) * 0.85;
      pos.setXYZ(e.j * 2, e.a.pos.x, e.a.pos.y, e.a.pos.z);
      pos.setXYZ(e.j * 2 + 1, e.b.pos.x, e.b.pos.y, e.b.pos.z);
      col.setXYZ(e.j * 2, e.a.color.r * v, e.a.color.g * v, e.a.color.b * v);
      col.setXYZ(e.j * 2 + 1, e.b.color.r * v, e.b.color.g * v, e.b.color.b * v);
    }
    pos.needsUpdate = col.needsUpdate = true;
  }

  // ── the music ──
  const music = createMusic();
  let musicOn = !(ctx.sound?.chosen && !ctx.sound?.enabled);
  const paintMusic = () => (musicBtn.textContent = musicOn ? "Music on" : "Music off");
  paintMusic();

  // ── state ──
  let on = false, pro = false, now = 0, cardKey = null, noteKey = null, sayKey = null, shotKey = null, chapter = -1;
  let curCard = null, curNote = null;

  const seek = (t, cut = false) => story.player?.seek(t, cut);
  function nextLine() {
    const t = CARDS.find((c) => c > now + 0.05 && c < PRO_END);
    seek(t ?? PRO_END);
  }
  const chapterStart = (d) => {
    const i = CHAPTERS.reduce((acc, c, j) => (now >= c.t - 0.05 ? j : acc), 0);
    const j = Math.min(CHAPTERS.length - 1, Math.max(0, i + d));
    seek(CHAPTERS[j].t, true);
  };
  const leave = () => story.player?.exit?.();

  layer.addEventListener("click", (e) => {
    if (!on) return;
    e.stopPropagation();
    const b = e.target.closest("button");
    b?.blur(); // so Space goes back to playing and pausing
    if (b === skipBtn) return seek(PRO_END);
    if (b === leaveBtn) return leave();
    if (b === playBtn) return story.player?.toggle();
    if (b === musicBtn) {
      musicOn = !musicOn;
      paintMusic();
      if (musicOn) music.start();
      else music.stop(0.6);
      return;
    }
    if (pro) nextLine();
    else story.player?.toggle();
  });
  addEventListener("keydown", (e) => {
    if (!on || e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.("input, select, textarea")) return;
    if (e.code === "ArrowRight" || (pro && e.code === "Enter")) {
      e.preventDefault();
      e.stopImmediatePropagation();
      pro ? nextLine() : chapterStart(1);
    } else if (e.code === "ArrowLeft") {
      e.preventDefault();
      e.stopImmediatePropagation();
      chapterStart(-1);
    } else if (e.code === "Escape") {
      e.preventDefault();
      e.stopImmediatePropagation();
      pro ? seek(PRO_END) : leave();
    }
  }, true);

  /** Cut to black now, then fade the picture in: `quick` for a cut between scenes. */
  function fromBlack(quick = false) {
    black.dataset.quick = String(quick);
    black.style.transition = "none";
    black.style.opacity = "1";
    void black.offsetWidth;
    black.style.transition = "";
    black.style.opacity = "0";
  }

  function swap(container, prev, next) {
    if (prev) {
      prev.dataset.state = "out";
      setTimeout(() => prev.remove(), 700);
    }
    if (!next) return null;
    next.dataset.state = "in";
    container.append(next);
    void next.offsetWidth;
    next.dataset.state = "";
    return next;
  }

  function showCard(c) {
    let n = null;
    if (c) {
      n = el("div", "fcard");
      n.append(el("p", "fcard__big", c.big));
      if (c.small) n.append(el("p", "fcard__small", c.small));
    }
    curCard = swap(cards, curCard, n);
  }
  function showNote(c) {
    let n = null;
    if (c) {
      n = el("div", `fnote fnote--${c.at ?? "tl"}`);
      const head = el("p", "fnote__head");
      head.append(el("span", "fnote__id", c.head ?? ""));
      if (c.label) head.append(el("span", "fnote__label", c.label));
      n.append(head, el("p", "fnote__text", c.text));
    }
    curNote = swap(note, curNote, n);
  }
  function showSay(s) {
    sub.replaceChildren();
    sub.dataset.who = (s?.who ?? "").toLowerCase();
    if (!s) return;
    const who = el("span", "film__who", s.who);
    if (s.hook) who.append(el("code", null, s.hook));
    sub.append(who, el("span", "film__line", s.text));
    sub.classList.remove("is-in");
    void sub.offsetWidth;
    sub.classList.add("is-in");
  }

  function setOn(v) {
    if (v === on) return;
    on = v;
    layer.dataset.on = String(v);
    document.body.classList.toggle("is-film", v);
    fromBlack();
    if (v && musicOn) music.start();
    if (!v) {
      music.stop();
      setPro(false);
      cardKey = noteKey = sayKey = shotKey = null;
      showCard(null);
      showNote(null);
      showSay(null);
    }
  }
  function setPro(v) {
    if (v === pro) return;
    pro = v;
    layer.dataset.prologue = String(v);
    document.body.classList.toggle("is-prologue", v);
    if (on && !v) fromBlack(true); // out of the western, through black
  }

  return {
    update(state, dt, time) {
      if (on && !ctx.reduced) drawGrain(performance.now());
      const v = ctx.tab === "story" && storyEl?.dataset.started === "true";
      setOn(v);
      if (!v) {
        placeGhosts(0, time, false);
        placeSky(0, time, false);
        return;
      }
      now = state.t ?? 0;
      setPro(!!state.bars);
      // a cut between the prologue's scenes goes through black (not the one the sheet covers)
      if (state.shot !== shotKey) {
        if (shotKey && pro && Math.abs(now - SHEET) > 0.35 && !ctx.shots?.[state.shot]?.glide) fromBlack(true);
        shotKey = state.shot;
      }
      placeGhosts(now, time, pro);
      placeSky(now, time, pro);
      // no line over the ghost while it fills the lens
      cards.style.opacity = pro && now > SHEET - 2.0 && now < SHEET + 1.4 ? "0" : "";

      const playing = storyEl.dataset.playing === "true";
      playBtn.textContent = playing ? "Pause" : now >= DURATION ? "Replay" : "Play";
      if (musicOn) {
        music.pause(!playing);
        music.level(pro ? 0.55 : state.blackout ? 0.04 : 0.3);
      }

      const ck = state.card ? state.card.t : null;
      if (ck !== cardKey) {
        cardKey = ck;
        layer.dataset.card = String(ck != null);
        showCard(state.card);
      }
      const nk = state.note ? state.note.t : null;
      if (nk !== noteKey) {
        noteKey = nk;
        showNote(state.note);
      }
      const sk = state.say ? state.say.t : null;
      if (sk !== sayKey) {
        sayKey = sk;
        showSay(state.say);
      }
      if (state.chapter !== chapter) {
        chapter = state.chapter;
        chapterEl.textContent = CHAPTERS[chapter]?.label ?? "";
      }
      memEl.textContent = `Memory ${state.meter}% full`;
      progressFill.style.transform = `scaleX(${clamp01(now / DURATION)})`;
    },
    onTab(name) {
      if (name !== "story") setOn(false);
    },
  };
}
