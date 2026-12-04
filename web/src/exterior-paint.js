import * as THREE from "three";
import { ramp } from "./materials.js";
import * as R from "./room-paint.js";

/*
 * The exterior painter: facades, signs and rooftop panels, painted by the hand that painted the
 * rooms (room-paint.js). It *is* that painter: Ext extends the room Painter, so the fills, the ink
 * weight, the washes, and every Halloween prop (pumpkins, candles, cobwebs, cats, ghosts, bats)
 * are the same code. Text is painted into the canvas in the page's fonts, never built in 3D.
 *
 * Every painting has a mask canvas at half size, read by the painted material's shader:
 *   r  windows that can be lit: by their file (in context) or by the building's life (power)
 *   g  candles and jack-o'-lanterns: they burn through a blackout
 *   b  electric signs and bulbs: they go with the power, and redden at night
 */

// ───────────────────────── palette (room-paint.js is the source) ─────────────────────────
export const { INK, WALLS, PAPER, PUMPKIN, CANDLE, TEAL, BLOOD, WIN_LIT, WIN_DARK, mix, dk, rgba, rng } = R;
export const WOOD = mix(mix(WALLS[3], PUMPKIN, 0.3), INK, 0.42);
export const WOOD_LT = mix(WOOD, PAPER, 0.28);
export const WOOD_DK = mix(WOOD, INK, 0.35);
export const METAL = mix(WALLS[4], PAPER, 0.25);
export const PLUM = WALLS[1], DEEP = WALLS[2];
export const STONE = mix(WALLS[4], PAPER, 0.42);
export const BRICK = mix(mix(BLOOD, WALLS[3], 0.5), INK, 0.3);
export const COPPER = mix(TEAL, PAPER, 0.28);
export const TAR = mix(DEEP, INK, 0.3);
export const LEAF = mix(TEAL, INK, 0.25);
export const FABRIC = [TEAL, BLOOD, PLUM, mix(PUMPKIN, INK, 0.2), WALLS[4], mix(TEAL, INK, 0.35)];
export const BOOKS = [TEAL, BLOOD, PUMPKIN, CANDLE, PAPER, WALLS[0], WALLS[1], WALLS[3], DEEP];

export const hashStr = (s) => {
  let h = 2166136261;
  for (const ch of String(s)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
};

// ───────────────────────── fonts and text ─────────────────────────
const FAMILY = {
  display: "'Dela Gothic One', 'Zen Kaku Gothic New', sans-serif",
  body: "'Zen Kaku Gothic New', 'Yu Gothic', 'Microsoft YaHei', 'PingFang SC', sans-serif",
};
const fontCss = (font, px) => (font === "body" ? `700 ${px}px ${FAMILY.body}` : `400 ${px}px ${FAMILY.display}`);
let fontsP = null;
/** The page fonts, loaded before anything is lettered. */
export function fontsReady() {
  fontsP ??= document.fonts
    ? Promise.all([document.fonts.load("400 64px 'Dela Gothic One'"), document.fonts.load("700 64px 'Zen Kaku Gothic New'")]).catch(() => {})
    : Promise.resolve();
  return fontsP;
}
const mctx = document.createElement("canvas").getContext("2d");
/** Width in metres of `text` at cap size `size` metres. */
export function measure(text, size, font = "display") {
  mctx.font = fontCss(font, 100);
  return (mctx.measureText(text).width / 100) * size;
}

// ───────────────────────── the painter ─────────────────────────
const U = 0.014; // metres per ink "pixel": the room ink (3 px) is ~4 cm on a wall
const CH = { lamp: "255,0,0", screen: "255,0,0", win: "255,0,0", candle: "0,255,0", sign: "0,0,255" };
const grainTile = (() => {
  const cv = document.createElement("canvas");
  cv.width = cv.height = 96;
  const c = cv.getContext("2d");
  const r = rng(7);
  for (let i = 0; i < 70; i++) {
    c.fillStyle = r.chance(0.5) ? rgba(INK, 0.07) : rgba(PAPER, 0.07);
    const s = r.range(1, 2.6);
    c.fillRect(r() * 96, r() * 96, s, s);
  }
  return cv;
})();

/**
 * The room painter, outdoors: metres, y up, x from the left edge of the region (0..W).
 * Glows go to one mask canvas (`mctx`) at `ms` scale.
 */
export class Ext extends R.Painter {
  constructor(ctx, mask, { k = 28, ox = 0, oy = 0, W, H, ms = 0.5 }) {
    super(ctx, { k, ox, oy, hw: W / 2, H });
    Object.assign(this, { m: mask, W, ms });
    this.reset();
  }
  reset() {
    const { c, k, ox, oy, H } = this;
    c.setTransform(k, 0, 0, -k, ox, oy + H * k);
    if (this.m) this.m.setTransform(k * this.ms, 0, 0, -k * this.ms, ox * this.ms, (oy + H * k) * this.ms);
  }
  px(n) {
    return n * Math.max(U, 0.4 / this.k);
  }
  glow(ch, draw) {
    const col = CH[ch];
    if (!this.m || !col) return;
    const m = this.m;
    m.save();
    m.globalCompositeOperation = "lighter";
    draw(m, (a) => `rgba(${col},${a})`);
    m.restore();
  }
  /** grain as a pattern in device pixels: the rooms' speckle, at a fraction of the cost */
  grain(r, x0, y0, x1, y1) {
    const c = this.c;
    const pat = c.createPattern(grainTile, "repeat");
    pat.setTransform(new DOMMatrix([1 / this.k, 0, 0, -1 / this.k, 0, 0]));
    c.fillStyle = pat;
    c.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
  }
  /** a path built by `build(ctx)`, filled and inked like everything else */
  path(build, fill, ink = 1) {
    this.c.beginPath();
    build(this.c);
    this.fs(fill, ink);
  }
  /** many strokes in one path: segments [[x0,y0,x1,y1], ...] */
  strokes(segs, w, color = INK, alpha = 1) {
    const c = this.c;
    c.beginPath();
    for (const [a, b, d, e] of segs) c.moveTo(a, b), c.lineTo(d, e);
    c.lineWidth = this.px(w);
    c.strokeStyle = alpha < 1 ? rgba(color, alpha) : color;
    c.lineCap = "round";
    c.stroke();
  }
  /**
   * Text, painted upright. Size is the em in metres; (x, y) the anchor.
   * o: font ('display'|'body'), color, align, base, maxW (squeezes), outline (m), glow channel, rot
   */
  text(str, x, y, size, o = {}) {
    this._text(this.c, 1, str, x, y, size, o, null);
    if (o.glow && this.m) this._text(this.m, this.ms, str, x, y, size, o, CH[o.glow]);
  }
  _text(c, s, str, x, y, size, o, glowCol) {
    const k = this.k * s;
    const { font = "display", color = INK, align = "center", base = "middle", maxW = 0, outline = 0, outlineColor = INK, rot = 0 } = o;
    c.save();
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.font = fontCss(font, Math.max(1, size * k));
    c.textAlign = align;
    c.textBaseline = base;
    let sq = 1;
    if (maxW) {
      const mw = c.measureText(str).width;
      if (mw > maxW * k) sq = (maxW * k) / mw;
    }
    c.translate(this.ox * s + x * k, this.oy * s + (this.H - y) * k);
    if (rot) c.rotate(-rot);
    c.scale(sq, 1);
    if (glowCol) {
      c.globalCompositeOperation = "lighter";
      c.fillStyle = `rgba(${glowCol},1)`;
    } else {
      if (outline) {
        c.lineJoin = "round";
        c.lineWidth = outline * k;
        c.strokeStyle = outlineColor;
        c.strokeText(str, 0, 0);
      }
      c.fillStyle = color;
    }
    c.fillText(str, 0, 0);
    c.restore();
  }
  clip(build) {
    for (const c of [this.c, this.m]) {
      if (!c) continue;
      c.save();
      c.beginPath();
      build(c);
      c.clip();
    }
  }
  unclip() {
    this.c.restore();
    this.m?.restore();
  }
}

/** A canvas + mask pair, painted as one region W × H metres. */
export function canvasPainter(W, H, { k = 28, ms = 0.5, max = 4096 } = {}) {
  k = Math.min(k, max / W, max / H);
  const cv = Object.assign(document.createElement("canvas"), { width: Math.max(4, Math.ceil(W * k)), height: Math.max(4, Math.ceil(H * k)) });
  const mv = Object.assign(document.createElement("canvas"), { width: Math.max(2, Math.ceil(cv.width * ms)), height: Math.max(2, Math.ceil(cv.height * ms)) });
  const mc = mv.getContext("2d");
  mc.fillStyle = "#000";
  mc.fillRect(0, 0, mv.width, mv.height);
  const p = new Ext(cv.getContext("2d"), mc, { k, W, H, ms });
  p.canvas = cv;
  p.mask = mv;
  return p;
}

// ───────────────────────── atlas ─────────────────────────
/**
 * Many small paintings packed into one canvas (and one mask), so a whole rooftop is one
 * texture and one draw. `panel()` hands back a region whose uv is known after build().
 */
export class Atlas {
  constructor({ k = 40, ms = 0.5, pad = 3 } = {}) {
    Object.assign(this, { k, ms, pad, items: [], keys: new Map() });
  }
  panel(key, wM, hM, paint, { k = this.k, base = null } = {}) {
    if (key && this.keys.has(key)) return this.keys.get(key);
    const it = { key, wM, hM, k, paint, base, u0: 0, v0: 0, u1: 1, v1: 1 };
    it.pw = Math.max(2, Math.ceil(wM * k));
    it.ph = Math.max(2, Math.ceil(hM * k));
    this.items.push(it);
    if (key) this.keys.set(key, it);
    return it;
  }
  /** skyline packing at width W: each panel goes where it rests lowest; returns the height */
  pack(items, W) {
    const pad = this.pad;
    let sky = [{ x: 0, y: 0, w: W }];
    let y = 0;
    for (const it of items) {
      const w = it.pw + 2 * pad, h = it.ph + 2 * pad;
      let best = null;
      for (let i = 0; i < sky.length; i++) {
        if (sky[i].x + w > W) break;
        let top = 0, span = 0, j = i;
        while (span < w && j < sky.length) {
          top = Math.max(top, sky[j].y);
          span += sky[j].w;
          j++;
        }
        if (span < w) break;
        if (!best || top < best.y) best = { x: sky[i].x, y: top };
      }
      it.px = best.x + pad;
      it.py = best.y + pad;
      y = Math.max(y, best.y + h);
      const next = [];
      for (const s of sky) {
        const s0 = s.x, s1 = s.x + s.w, b0 = best.x, b1 = best.x + w;
        if (s1 <= b0 || s0 >= b1) next.push(s);
        else {
          if (s0 < b0) next.push({ x: s0, y: s.y, w: b0 - s0 });
          if (s1 > b1) next.push({ x: b1, y: s.y, w: s1 - b1 });
        }
      }
      next.push({ x: best.x, y: best.y + h, w });
      next.sort((a, b) => a.x - b.x);
      sky = [];
      for (const s of next) {
        const last = sky[sky.length - 1];
        if (last && last.y === s.y && last.x + last.w === s.x) last.w += s.w;
        else sky.push({ ...s });
      }
    }
    return y;
  }
  build() {
    const pad = this.pad;
    const items = [...this.items].sort((a, b) => b.ph - a.ph || b.pw - a.pw);
    const minW = Math.max(...items.map((it) => it.pw + 2 * pad));
    // the narrowest power of two that packs into the least area
    let W = 0, y = Infinity;
    for (let w = 128; w <= 4096; w *= 2) {
      if (w < minW) continue;
      const h = this.pack(items, w);
      if (w * Math.max(h, w / 4) < W * Math.max(y, W / 4) || !W) (W = w), (y = h);
    }
    if (!W) W = minW;
    y = this.pack(items, W);
    const rowH = 0;
    const H = Math.ceil((y + rowH) / 4) * 4;
    const cv = Object.assign(document.createElement("canvas"), { width: W, height: H });
    const mv = Object.assign(document.createElement("canvas"), { width: Math.ceil(W * this.ms), height: Math.ceil(H * this.ms) });
    const c = cv.getContext("2d"), m = mv.getContext("2d");
    m.fillStyle = "#000";
    m.fillRect(0, 0, mv.width, mv.height);
    for (const it of items) {
      // the region and its padding take the panel's base colour, so mips do not bleed holes
      if (it.base) {
        c.fillStyle = it.base;
        c.fillRect(it.px - pad, it.py - pad, it.pw + 2 * pad, it.ph + 2 * pad);
      }
      c.save();
      c.beginPath();
      c.rect(it.px, it.py, it.pw, it.ph);
      c.clip();
      m.save();
      m.beginPath();
      m.rect(it.px * this.ms, it.py * this.ms, it.pw * this.ms, it.ph * this.ms);
      m.clip();
      const p = new Ext(c, m, { k: it.k, ox: it.px, oy: it.py, W: it.wM, H: it.hM, ms: this.ms });
      it.paint(p, it);
      c.restore();
      m.restore();
      it.u0 = it.px / W;
      it.u1 = (it.px + it.wM * it.k) / W;
      it.v1 = 1 - it.py / H;
      it.v0 = 1 - (it.py + it.hM * it.k) / H;
    }
    this.canvas = cv;
    this.mask = mv;
    return this;
  }
}

// ───────────────────────── the painted material ─────────────────────────
const G = { uPower: { value: 1 }, uNight: { value: 0 }, uFlame: { value: 1 } };
export const LIGHTS = { power: 1, night: 0 };
/**
 * `folder/file` → how lit the file is (0..1), written by the rooftops each frame. It counts its
 * changes (`version`), so the paintings' file lights are worked out again only when one moved.
 */
const levels = new Map();
export const fileLevel = {
  version: 0,
  get: (k) => levels.get(k),
  has: (k) => levels.has(k),
  set(k, v) {
    // to a 1/1024 step: a light fading out exponentially stops counting as a change once it is out
    const q = Math.round(v * 1024) / 1024;
    if (levels.get(k) !== q) {
      levels.set(k, q);
      fileLevel.version++;
    }
    return fileLevel;
  },
  delete(k) {
    fileLevel.version++;
    return levels.delete(k);
  },
  keys: () => levels.keys(),
  entries: () => levels.entries(),
  get size() {
    return levels.size;
  },
};
const PAINTED = [];

export function texture(canvas, { data = false, repeat = false } = {}) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = data ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** a 1×1 stand-in for a canvas let go once on the GPU */
export const BLANK = Object.assign(document.createElement("canvas"), { width: 1, height: 1 });
const FREED = new Set();
/**
 * Let a painting's canvases go once they are on the GPU: when every texture of the set is up to date
 * (and `ready()`), each one's image becomes a 1×1 stand-in and `free()` drops the owner's own references.
 * Only for textures nothing paints into again (a later needsUpdate would upload the stand-in). If the WebGL
 * context is lost, restorePainted() calls `repaint()` for fresh canvases (in the same order); without one
 * the owner builds its painting again itself.
 */
export function freeOnUpload(texs, opts = {}) {
  const { ready = null, free = null, repaint = null } = opts;
  for (const t of texs)
    t.onUpdate = () => {
      t.upV = t.version;
      if ((ready && !ready()) || texs.some((x) => x.upV !== x.version)) return;
      for (const x of texs) (x.onUpdate = null), (x.image = BLANK);
      free?.();
      if (!repaint) return;
      const entry = { texs, opts };
      FREED.add(entry);
      texs[0].addEventListener("dispose", () => FREED.delete(entry));
    };
}
/** the WebGL context came back: paintings let go after upload (with a way to repaint) are painted again */
export function restorePainted() {
  for (const e of [...FREED]) {
    FREED.delete(e);
    const cs = e.opts.repaint();
    e.texs.forEach((t, i) => ((t.image = cs[i]), (t.needsUpdate = true)));
    freeOnUpload(e.texs, e.opts);
  }
}

/*
 * Building state, for the district's merged meshes (many buildings in one draw): one texel per
 * building in a float texture, read in the vertex shader by each vertex's `aB` code (building index
 * × 4 + part; part 0 its body, 1 its painted front, 2 the parts the cutaway clips, 3 spare).
 *   g  metres the building stands lower than its plot (it rises out of the ground, or sinks)
 *   b  parts hidden: bit 0 the whole building, bit n part n (its own meshes stand in for them)
 *   a  hover: a faint warm lift, as ui/world.js gives a hovered building
 *   r  fade 0..1: a neighbour of an open building, a little see-through (an ordered dither drops about
 *      one pixel in five at 1; its pixels are marked as mist, so the ink pass draws nothing over them)
 */
export const BSTATE = (() => {
  const W = 128, H = 64;
  const data = new Float32Array(W * H * 4);
  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.FloatType);
  tex.needsUpdate = true;
  const st = {
    W, H, tex, uniform: { value: tex }, dirty: false, max: W * H,
    get(i) {
      return data.subarray(i * 4, i * 4 + 4);
    },
    set(i, { dy = null, hide = null, tint = null } = {}) {
      const o = i * 4;
      if (dy != null && data[o + 1] !== dy) (data[o + 1] = dy), (st.dirty = true);
      if (hide != null && data[o + 2] !== hide) (data[o + 2] = hide), (st.dirty = true);
      if (tint != null && data[o + 3] !== tint) (data[o + 3] = tint), (st.dirty = true);
    },
    /** how see-through a building is (0..1) */
    fade(i, f) {
      const o = i * 4;
      if (data[o] !== f) (data[o] = f), (st.dirty = true);
    },
    /** the hidden parts and the hover lift (the per-frame call: no object to allocate) */
    look(i, hide, tint) {
      const o = i * 4;
      if (data[o + 2] !== hide || data[o + 3] !== tint) {
        data[o + 2] = hide;
        data[o + 3] = tint;
        st.dirty = true;
      }
    },
    clear(i) {
      data.fill(0, i * 4, i * 4 + 4);
      st.dirty = true;
    },
    flush() {
      if (!st.dirty) return;
      st.dirty = false;
      tex.needsUpdate = true;
    },
  };
  return st;
})();
/** the warm lift of a hovered building (ui/world.js HOVER), as linear emissive */
export const HOVER_LIFT = new THREE.Color(0x2e1607);
const BSTATE_VERT_HEAD = `
#ifdef PAINT_BSTATE
attribute float aB;
uniform sampler2D uBState;
varying float vBTint;
varying float vBFade;
#endif`;
/** fragment side: the fade's dither (after the clipping planes) and its mist mark (after the output) */
const BSTATE_FRAG_HEAD = `
#ifdef PAINT_BSTATE
varying float vBFade;
const float BAYER[16] = float[16](0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
#endif`;
const BSTATE_FRAG_DROP = `
#ifdef PAINT_BSTATE
if (vBFade > 0.003) {
  ivec2 bq = ivec2(mod(gl_FragCoord.xy, 4.0));
  if ((BAYER[bq.x + bq.y * 4] + 0.5) / 16.0 < vBFade * 0.22) discard;
}
#endif`;
const BSTATE_FRAG_MARK = `
#ifdef PAINT_BSTATE
if (vBFade > 0.003) gl_FragColor.a = 0.7;
#endif`;
const BSTATE_VERT = `
#ifdef PAINT_BSTATE
vBTint = 0.0;
vBFade = 0.0;
{
  int code = int(floor(aB + 0.5));
  if (code >= 0) {
    int bi = code / 4;
    int part = code - bi * 4;
    vec4 bs = texelFetch(uBState, ivec2(bi % ${BSTATE.W}, bi / ${BSTATE.W}), 0);
    int hide = int(bs.b + 0.5);
    if ((hide & 1) == 1 || ((hide >> part) & 1) == 1) transformed = vec3(0.0);
    else transformed.y += bs.g;
    vBTint = bs.a;
    vBFade = bs.r;
  }
}
#endif`;

/*
 * Mist, for the scenery the city has no folder for (CONTRACTS 2g): the filler blocks and the
 * Blender buildings with no folder. Greyed and washed toward the fog's colour (the horizon), most at
 * the ground and more with distance, so they read as silhouettes dissolving into mist. `uFogTint`
 * follows the scene's fog. Alpha 0.7 marks them for render.js: no ink on them, nor round them.
 */
export const MIST = { uFogTint: { value: new THREE.Color(0x6a4a5c) }, uFogAmt: { value: 0.58 }, uFogH: { value: 48 }, uFogFar: { value: 420 } };
const MIST_VERT_HEAD = "varying float vMistY; varying float vMistD;";
const MIST_VERT = "vMistY = (modelMatrix * vec4(transformed, 1.0)).y; vMistD = -mvPosition.z;";
const MIST_FRAG_HEAD = "uniform vec3 uFogTint; uniform float uFogAmt; uniform float uFogH; uniform float uFogFar; varying float vMistY; varying float vMistD;";
const MIST_FRAG = `{
  float mh = clamp(vMistY / uFogH, 0.0, 1.0);
  // thick at the ground, thinner up the walls; and gone into the haze with distance
  float mf = uFogAmt + (1.0 - mh) * (1.0 - mh) * (1.0 - uFogAmt) * 0.85 + smoothstep(30.0, uFogFar, vMistD) * 0.5;
  mf = clamp(mf, 0.0, 0.985);
  float mg = dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722));
  gl_FragColor.rgb = mix(mix(gl_FragColor.rgb, vec3(mg), 0.85), uFogTint, mf);
  // alpha 0.7: render.js draws no ink on it, nor round it; it melts into the mist
  gl_FragColor.a = 0.7;
}`;
/** Write alpha straight through, opaque (render.js marks glows the same way: no ink over them). */
function writeAlpha(m) {
  Object.assign(m, {
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.ZeroFactor,
    blendEquationAlpha: THREE.AddEquation, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.ZeroFactor,
  });
}
/**
 * The same material, sunk into the mist: a clone whose shader (its own patch first) ends in the
 * mist wash. Cached per source. For scenery only: it is never picked or lit by files.
 */
const misted = new WeakMap();
export function mistMaterial(src) {
  if (!src || !src.isMaterial) return src;
  if (misted.has(src)) return misted.get(src);
  const c = src.clone();
  c.name = `${src.name}:mist`;
  if (src.defines) c.defines = { ...src.defines };
  c.userData = { ...src.userData, mist: true };
  const own = Object.hasOwn(src, "onBeforeCompile") ? src.onBeforeCompile : null;
  c.onBeforeCompile = (sh, r) => {
    own?.call(c, sh, r);
    Object.assign(sh.uniforms, MIST);
    sh.vertexShader = sh.vertexShader.replace("#include <common>", `#include <common>\n${MIST_VERT_HEAD}`).replace("#include <project_vertex>", `#include <project_vertex>\n${MIST_VERT}`);
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", `#include <common>\n${MIST_FRAG_HEAD}`).replace(/(#include <(opaque|output)_fragment>)/, `$1\n${MIST_FRAG}`);
  };
  const key = Object.hasOwn(src, "customProgramCacheKey") ? src.customProgramCacheKey : null;
  c.customProgramCacheKey = () => `${key ? key.call(src) : ""}:mist`;
  if (!c.transparent) writeAlpha(c);
  misted.set(src, c);
  return c;
}

/** The ink hull of merged meshes that carry building codes (aB): hidden parts drop out of it too. */
let bstateInkMat = null;
export function bstateInk() {
  if (bstateInkMat) return bstateInkMat;
  const m = new THREE.MeshBasicMaterial({ color: INK, side: THREE.BackSide });
  m.name = "DistrictInk";
  m.defines = { PAINT_BSTATE: "" };
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uBState = BSTATE.uniform;
    sh.vertexShader = sh.vertexShader.replace("#include <common>", `#include <common>\n${BSTATE_VERT_HEAD}`).replace("#include <begin_vertex>", `#include <begin_vertex>\n${BSTATE_VERT}`);
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", `#include <common>\n${BSTATE_FRAG_HEAD}`)
      .replace("#include <clipping_planes_fragment>", `#include <clipping_planes_fragment>\n${BSTATE_FRAG_DROP}`)
      .replace(/(#include <(opaque|output)_fragment>)/, `$1\n${BSTATE_FRAG_MARK}`);
  };
  m.customProgramCacheKey = () => "district-ink";
  m.userData.shared = true;
  return (bstateInkMat = m);
}

/**
 * A toon material over a painting, lit by its mask:
 *   rects  file windows on a facade: [{x0,y0,x1,y1} in uv], driven by `files[i]`
 *   slots  file towers on a roof: a per-vertex `aSlot` attribute, driven by `files[i]`
 *   level  () → 0..1, the building's own life (default: the power)
 *   alive  () → 0..1, whether anyone uses the building: its candles and signs burn only then (default 1)
 *   vertexColors  multiply the painting by the vertex colours (massing in an atlas's white patch)
 *   tile   a per-vertex `aTile` region [u0, v0, du, dv]: uv repeats inside it (template walls in an atlas)
 *   bstate the vertices carry building codes (`aB`, see BSTATE): parts hide, buildings rise and lift
 *   mist   washed into the mist (MIST): scenery
 */
export function paintedMaterial({ map, mask, rects = null, slots = 0, files = null, base = null, level = null, alive = null, alphaTest = 0, side = THREE.FrontSide, name = "Painted", vertexColors = false, tile = false, bstate = false, mist = false }) {
  const n = rects ? rects.length : slots;
  // many slots (a district area's roofs): the levels go in a 1-row texture, not a uniform array
  const big = !rects && n > 48;
  const levTex = big ? new THREE.DataTexture(new Uint8Array(n), n, 1, THREE.RedFormat, THREE.UnsignedByteType) : null;
  if (levTex) levTex.needsUpdate = true;
  const u = {
    uPMask: { value: mask },
    uLife: { value: 1 },
    uAlive: { value: 1 },
    uLev: { value: new Float32Array(Math.max(1, n)) },
    uLevTex: { value: levTex },
    uLevN: { value: Math.max(1, n) },
    uRect: { value: (rects ?? []).map((r) => new THREE.Vector4(r.x0, r.y0, r.x1, r.y1)) },
  };
  const m = new THREE.MeshToonMaterial({ map, gradientMap: ramp, alphaTest, side, vertexColors });
  m.name = name;
  m.defines = { PAINT_N: big ? 0 : n };
  if (n && rects) m.defines.PAINT_RECT = "";
  if (n && !rects) m.defines.PAINT_ATTR = "";
  // (the texture's width is a uniform, not a define: every big roof shares one program)
  if (big) m.defines.PAINT_TEX = "";
  if (tile) m.defines.PAINT_TILE = "";
  if (bstate) m.defines.PAINT_BSTATE = "";
  if (mist) {
    m.defines.PAINT_MIST = "";
    writeAlpha(m);
  }
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uPMask = u.uPMask;
    sh.uniforms.uLife = u.uLife;
    sh.uniforms.uAlive = u.uAlive;
    if (n && !big) sh.uniforms.uLev = u.uLev;
    if (big) Object.assign(sh.uniforms, { uLevTex: u.uLevTex, uLevN: u.uLevN });
    if (n && rects) sh.uniforms.uRect = u.uRect;
    Object.assign(sh.uniforms, G);
    if (bstate) Object.assign(sh.uniforms, { uBState: BSTATE.uniform, uHoverLift: { value: HOVER_LIFT } });
    if (mist) Object.assign(sh.uniforms, MIST);
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", `#include <common>\n#ifdef PAINT_ATTR\nattribute float aSlot;\nvarying float vSlot;\n#endif\n#ifdef PAINT_TILE\nattribute vec4 aTile;\nvarying vec4 vTile;\n#endif\n${BSTATE_VERT_HEAD}\n#ifdef PAINT_MIST\n${MIST_VERT_HEAD}\n#endif`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>\n#ifdef PAINT_ATTR\nvSlot = aSlot;\n#endif\n#ifdef PAINT_TILE\nvTile = aTile;\n#endif\n${BSTATE_VERT}`)
      .replace("#include <project_vertex>", `#include <project_vertex>\n#ifdef PAINT_MIST\n${MIST_VERT}\n#endif`);
    sh.fragmentShader = sh.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform sampler2D uPMask; uniform float uLife; uniform float uAlive; uniform float uPower; uniform float uNight; uniform float uFlame;
        #if PAINT_N > 0
        uniform float uLev[PAINT_N];
        #endif
        #ifdef PAINT_RECT
        uniform vec4 uRect[PAINT_N];
        #endif
        #ifdef PAINT_ATTR
        varying float vSlot;
        #endif
        #ifdef PAINT_TEX
        uniform sampler2D uLevTex; uniform float uLevN;
        #endif
        #ifdef PAINT_TILE
        varying vec4 vTile;
        #endif
        #ifdef PAINT_BSTATE
        varying float vBTint; uniform vec3 uHoverLift;
        #endif
        ${BSTATE_FRAG_HEAD}
        #ifdef PAINT_MIST
        ${MIST_FRAG_HEAD}
        #endif
        float paintLevel(vec2 uv) {
          float l = uLife;
          #ifdef PAINT_RECT
          for (int i = 0; i < PAINT_N; i++) {
            vec4 r = uRect[i];
            if (uv.x >= r.x && uv.x <= r.z && uv.y >= r.y && uv.y <= r.w) l = uLev[i];
          }
          #endif
          #if defined(PAINT_ATTR) && defined(PAINT_TEX)
          if (vSlot > -0.5) l = texture2D(uLevTex, vec2((floor(vSlot + 0.5) + 0.5) / uLevN, 0.5)).r;
          #elif defined(PAINT_ATTR)
          if (vSlot > -0.5) l = uLev[int(vSlot + 0.5)];
          #endif
          return l;
        }`
      )
      .replace(
        "#include <map_fragment>",
        `#ifdef PAINT_TILE
        // a template wall in an atlas: the uv repeats inside its region; gradients from the unwrapped uv, so no seams
        // (a region with a negative height is the massing's white patch: plain colour, no glow of its own)
        vec2 pSz = max(vTile.zw, 0.0);
        vec2 pUv = vTile.xy + fract(vMapUv) * pSz;
        vec2 pDx = dFdx(vMapUv) * pSz, pDy = dFdy(vMapUv) * pSz;
        diffuseColor *= textureGrad(map, pUv, pDx, pDy);
        vec3 pM = textureGrad(uPMask, pUv, pDx, pDy).rgb;
        #else
        #include <map_fragment>
        vec3 pM = texture2D(uPMask, vMapUv).rgb;
        #endif
        vec3 pAlb = diffuseColor.rgb;
        float pLev = paintLevel(vMapUv);
        // a window with its light off: the room behind is dark, its things a shade darker still
        diffuseColor.rgb = mix(pAlb, pAlb * vec3(0.2, 0.14, 0.27), pM.r * (1.0 - pLev));`
      )
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        {
          vec3 tint = mix(vec3(1.0), vec3(1.0, 0.34, 0.26), uNight);
          totalEmissiveRadiance += pAlb * vec3(1.0, 0.86, 0.7) * pM.r * pLev * mix(0.42, 0.9, uNight) * tint;
          totalEmissiveRadiance += vec3(1.0, 0.62, 0.22) * pM.g * uFlame * 0.85 * uAlive;
          totalEmissiveRadiance += pAlb * pM.b * uPower * mix(0.45, 0.95, uNight) * tint * uAlive;
          // a little of the paint's own colour, so a painting reads in the red dusk as it was painted
          #ifdef PAINT_TILE
          if (vTile.w >= 0.0)
          #endif
          totalEmissiveRadiance += diffuseColor.rgb * 0.13 * (1.0 - 0.75 * uNight);
          #ifdef PAINT_BSTATE
          totalEmissiveRadiance += uHoverLift * vBTint;
          #endif
        }`
      )
      .replace(/(#include <(opaque|output)_fragment>)/, `$1\n#ifdef PAINT_MIST\n${MIST_FRAG}\n#endif\n${BSTATE_FRAG_MARK}`)
      .replace("#include <clipping_planes_fragment>", `#include <clipping_planes_fragment>\n${BSTATE_FRAG_DROP}`);
  };
  m.customProgramCacheKey = () => "painted";
  m.userData.u = u;
  PAINTED.push({ m, u, level, alive, files, base });
  return m;
}

/** Work to run once a frame (the district's queue and animations): setLights calls them. */
const FRAME = [];
export function onFrame(fn) {
  FRAME.push(fn);
}

/** Every frame: the power (0..1, out in a blackout) and the night (0..1, the red moon). */
export function setLights(power, night) {
  for (const fn of FRAME) fn();
  LIGHTS.power = power;
  LIGHTS.night = night;
  G.uPower.value = power;
  G.uNight.value = night;
  const t = performance.now() / 1000;
  G.uFlame.value = 0.9 + 0.1 * Math.sin(t * 11) * Math.sin(t * 6.3);
  // the roofs' file slots follow the power in 1/64 steps: a blackout fade would otherwise recompute
  // every slot of every roof on every frame (about 2.7 ms at n8n's 3,076 buildings)
  const powerStep = Math.round(power * 64) / 64;
  for (const p of PAINTED) {
    p.u.uLife.value = p.level ? p.level() : power;
    if (p.alive) p.u.uAlive.value = p.alive();
    // a roof's slots follow hundreds of files: only when a file's light (or the power) moved
    if (p.files && (p.ver !== fileLevel.version || p.pow !== powerStep || p.filesSeen !== p.files)) {
      p.ver = fileLevel.version;
      p.pow = powerStep;
      p.filesSeen = p.files;
      for (let i = 0; i < p.files.length; i++) {
        // a slot may follow several keys (a file, and its building's life): the brightest wins
        const f = p.files[i];
        let l = p.base?.[i] ?? 0;
        if (typeof f === "string") l = Math.max(l, fileLevel.get(f) ?? 0);
        else for (let j = 0; j < f.length; j++) l = Math.max(l, fileLevel.get(f[j]) ?? 0);
        p.u.uLev.value[i] = l * powerStep;
      }
      p.levDirty = true;
    }
    const lt = p.u.uLevTex.value;
    if (lt && p.levDirty) {
      p.levDirty = false;
      // only re-upload when a level moved
      const d = lt.image.data, v = p.u.uLev.value;
      let dirty = false;
      for (let i = 0; i < d.length; i++) {
        const b = Math.round(Math.min(1, v[i]) * 255);
        if (d[i] !== b) (d[i] = b), (dirty = true);
      }
      if (dirty) lt.needsUpdate = true;
    }
  }
}

// ───────────────────────── walls ─────────────────────────
/** a wall: flat colour, its masonry in ink at low alpha, the rooms' grain */
export function wall(p, x0, y0, x1, y1, col, kind, r) {
  p.rect(x0, y0, x1, y1, col, 0);
  const segs = [];
  if (kind === "brick") {
    for (let y = y0, row = 0; y < y1; y += 0.26, row++) {
      segs.push([x0, y, x1, y]);
      for (let x = x0 + (row % 2) * 0.27; x < x1; x += 0.54) segs.push([x, y, x, Math.min(y1, y + 0.26)]);
    }
    p.strokes(segs, 1.1, INK, 0.16);
  } else if (kind === "stone") {
    for (let y = y0, row = 0; y < y1; y += 0.62, row++) {
      segs.push([x0, y, x1, y]);
      for (let x = x0 + (row % 2) * 0.65; x < x1; x += 1.3) segs.push([x, y, x, Math.min(y1, y + 0.62)]);
    }
    p.strokes(segs, 1.4, INK, 0.16);
  } else if (kind === "tile") {
    for (let y = y0; y < y1; y += 0.5) segs.push([x0, y, x1, y]);
    for (let x = x0; x < x1; x += 0.5) segs.push([x, y0, x, y1]);
    p.strokes(segs, 0.9, INK, 0.12);
  } else if (kind === "siding") {
    for (let y = y0; y < y1; y += 0.32) segs.push([x0, y, x1, y]);
    p.strokes(segs, 1.2, INK, 0.2);
  } else if (kind === "panel") {
    for (let x = x0; x < x1; x += 1.5) segs.push([x, y0, x, y1]);
    for (let y = y0; y < y1; y += 3.2) segs.push([x0, y, x1, y]);
    p.strokes(segs, 1.2, INK, 0.16);
  } else if (kind === "tin") {
    for (let x = x0; x < x1; x += 0.18) segs.push([x, y0, x, y1]);
    p.strokes(segs, 1, INK, 0.22);
  }
  // rain stains from the top, a few patches of damp
  for (let i = 0; i < (x1 - x0) / 5; i++) {
    const sx = r.range(x0, x1), sl = r.range(1.2, 4);
    p.c.fillStyle = rgba(INK, 0.07);
    p.c.fillRect(sx, y1 - sl, r.range(0.2, 0.6), sl);
  }
  p.grain(r, x0, y0, x1, y1);
}

/** a ledge: a lit top edge, the face, its shadow under (all in the room style) */
export function ledge(p, x0, x1, y, h, col) {
  p.wash(x0, y - 0.02, x1, y - 0.45, 0.32, "down");
  p.rect(x0, y, x1, y + h, col, 1);
  p.rect(x0, y + h - Math.min(0.06, h * 0.3), x1, y + h, mix(col, PAPER, 0.3), 0.6);
}

export function cornice(p, W, H, col) {
  ledge(p, -0.2, W + 0.2, H - 0.55, 0.4, col);
  p.rect(-0.2, H - 0.15, W + 0.2, H, mix(col, INK, 0.25), 0.8);
}

// ───────────────────────── windows ─────────────────────────
/** what is in a window; drawn inside its glass (clipped) */
export const CONTENT = {
  curtains(p, x, y, w, h, lit, r) {
    const col = r.pick(FABRIC);
    for (const side of [-1, 1]) {
      const edge = side < 0 ? x : x + w, inner = side < 0 ? x + w * 0.3 : x + w * 0.7;
      const tie = y + h * 0.42;
      p.poly([[edge, y + h], [inner, y + h], [inner - side * w * 0.04, tie + 0.1], [(edge + inner) / 2, tie], [edge, y - 0.1]], col, 0.8);
      p.line([[(edge * 2 + inner) / 3, y + h], [(edge * 2 + inner) / 3 + side * 0.03, tie + 0.05]], 1.4, dk(col, 0.6));
    }
  },
  blinds(p, x, y, w, h) {
    const down = h * 0.45;
    p.rect(x, y + h - down, x + w, y + h, mix(PAPER, WALLS[0], 0.2), 0.7);
    const segs = [];
    for (let v = y + h - 0.08; v > y + h - down; v -= 0.08) segs.push([x, v, x + w, v]);
    p.strokes(segs, 1, INK, 0.4);
  },
  lamp(p, x, y, w, h) {
    const cx = x + w * 0.5;
    p.line([[cx, y + h], [cx, y + h * 0.72]], 1.4);
    p.poly([[cx - 0.06, y + h * 0.72], [cx + 0.06, y + h * 0.72], [cx + 0.2, y + h * 0.58], [cx - 0.2, y + h * 0.58]], DEEP, 0.8);
    p.c.fillStyle = rgba(CANDLE, 0.35);
    p.c.beginPath();
    p.c.moveTo(cx - 0.2, y + h * 0.58);
    p.c.lineTo(cx + 0.2, y + h * 0.58);
    p.c.lineTo(cx + w * 0.45, y);
    p.c.lineTo(cx - w * 0.45, y);
    p.c.fill();
  },
  plant(p, x, y, w, h, lit, r) {
    R.pot(p, x + w * r.range(0.25, 0.75), y, Math.min(0.42, w * 0.32), r, r.pick(["bush", "snake", "succulent"]));
  },
  pumpkin(p, x, y, w, h, lit, r) {
    R.pumpkin(p, x + w * r.range(0.3, 0.7), y + 0.01, Math.min(0.46, w * 0.34), r);
  },
  candles(p, x, y, w, h, lit, r) {
    for (let i = 0; i < 3; i++) R.candle(p, x + w * (0.3 + i * 0.2), y, 0.07, [0.2, 0.13, 0.17][i], r);
  },
  cat(p, x, y, w, h) {
    R.blackCat(p, x + w * 0.35, y, Math.min(0.6, h * 0.42));
  },
  ghost(p, x, y, w, h) {
    R.ghostPeek(p, x + 0.02, y + h * 0.55, Math.min(0.95, h * 0.62, w * 0.9), 1);
  },
  skull(p, x, y, w, h) {
    p.rect(x, y + h * 0.3, x + w, y + h * 0.3 + 0.05, WOOD, 0.6);
    R.skull(p, x + w * 0.4, y + h * 0.3 + 0.05, Math.min(0.24, w * 0.2));
  },
  books(p, x, y, w, h, lit, r) {
    const n = h > 1.4 ? 3 : 2;
    for (let s = 0; s < n; s++) {
      const sy = y + (s * h) / n;
      let bx = x + 0.03;
      while (bx < x + w - 0.06) {
        const bw = r.range(0.05, 0.1), bh = (h / n) * r.range(0.5, 0.82);
        p.rect(bx, sy + 0.05, bx + bw, sy + 0.05 + bh, r.pick(BOOKS), 0.6);
        bx += bw + 0.008;
      }
      p.rect(x, sy, x + w, sy + 0.05, WOOD_DK, 0.6);
    }
  },
  tubes(p, x, y, w, h, lit, r) {
    const by = y + h * 0.22;
    p.rect(x + 0.04, by, x + w - 0.04, by + 0.05, METAL, 0.6);
    const n = Math.max(3, Math.floor(w / 0.16));
    for (let i = 0; i < n; i++) {
      const tx = x + 0.1 + (i * (w - 0.2)) / (n - 1);
      const th = h * r.range(0.25, 0.42);
      const lq = r.pick([TEAL, BLOOD, PUMPKIN, CANDLE, mix(TEAL, PAPER, 0.45)]);
      p.rr(tx - 0.035, by + 0.02, tx + 0.035, by + th, 0.03, rgba(PAPER, 0.35), 0.6);
      p.rr(tx - 0.03, by + 0.03, tx + 0.03, by + th * r.range(0.3, 0.75), 0.025, lq, 0);
    }
    if (r.chance(0.6)) {
      const fx = x + w * 0.78;
      p.ell(fx, by + 0.2, 0.15, 0.15, mix(TEAL, PAPER, 0.4), 0.8);
      p.rect(fx - 0.035, by + 0.33, fx + 0.035, by + 0.5, rgba(PAPER, 0.4), 0.6);
      for (let i = 0; i < 3; i++) p.ell(fx + r.range(-0.05, 0.05), by + 0.55 + i * 0.09, 0.025, 0.025, rgba(PAPER, 0.6), 0);
    }
  },
  screens(p, x, y, w, h, lit, r) {
    const n = Math.max(1, Math.floor(w / 0.65));
    for (let i = 0; i < n; i++) {
      const sx = x + 0.07 + (i * (w - 0.14)) / n, sw = (w - 0.14) / n - 0.07, sy = y + h * 0.3;
      p.rect(sx, sy, sx + sw, sy + sw * 0.62, mix(TEAL, PAPER, 0.35), 0.7);
      p.rect(sx, sy + sw * 0.5, sx + sw, sy + sw * 0.62, DEEP, 0.5);
      for (const k of [0, 1, 2]) p.ell(sx + 0.05 + k * 0.05, sy + sw * 0.56, 0.015, 0.015, [BLOOD, CANDLE, TEAL][k], 0);
      p.line([[sx + sw / 2, sy], [sx + sw / 2, sy - 0.1]], 2);
      // the player at the screen, from behind
      p.ell(sx + sw / 2, y + h * 0.2, 0.12, 0.13, INK, 0);
      p.path((c) => {
        c.moveTo(sx + sw / 2 - 0.28, y);
        c.quadraticCurveTo(sx + sw / 2, y + h * 0.3, sx + sw / 2 + 0.28, y);
        c.closePath();
      }, INK, 0);
    }
  },
  boxes(p, x, y, w, h, lit, r) {
    let yy = y;
    for (let i = 0; i < 3 && yy < y + h * 0.7; i++) {
      const bw = w * r.range(0.4, 0.6), bh = r.range(0.25, 0.4), bx = x + r.range(0.05, w - bw - 0.05);
      p.rect(bx, yy, bx + bw, yy + bh, mix(mix(PUMPKIN, PAPER, 0.45), INK, 0.3), 0.7);
      p.rect(bx + bw / 2 - 0.04, yy + bh * 0.6, bx + bw / 2 + 0.04, yy + bh, mix(PAPER, CANDLE, 0.2), 0.4);
      yy += bh;
    }
  },
  witch(p, x, y, w, h) {
    // a witch's hat on a stand, a broom in the corner
    const cx = x + w * 0.4;
    p.line([[cx, y], [cx, y + h * 0.4]], 3, WOOD_DK);
    p.ell(cx, y + h * 0.42, 0.26, 0.05, INK, 0);
    p.poly([[cx - 0.17, y + h * 0.43], [cx + 0.17, y + h * 0.43], [cx + 0.06, y + h * 0.8], [cx + 0.2, y + h * 0.74]], INK, 0);
    p.rect(cx - 0.16, y + h * 0.44, cx + 0.16, y + h * 0.48, PUMPKIN, 0);
  },
  bottles(p, x, y, w, h, lit, r) {
    p.rect(x, y + h * 0.45, x + w, y + h * 0.45 + 0.04, WOOD, 0.5);
    for (let bx = x + 0.08; bx < x + w - 0.08; bx += 0.14) {
      const c = r.pick([TEAL, BLOOD, mix(PUMPKIN, INK, 0.3), PLUM]);
      p.rr(bx - 0.04, y + h * 0.45 + 0.04, bx + 0.04, y + h * 0.45 + r.range(0.18, 0.28), 0.02, c, 0.6);
    }
  },
  web(p, x, y, w, h, lit, r) {
    R.cobweb(p, x, y + h, 1, Math.min(w, h) * 0.6, r);
    R.spider(p, x + w * 0.6, y + h, h * 0.35, 0.05);
  },
  plain() {},
};

/**
 * One painted window. (x, y) is the bottom-left of its glass.
 * o: lit, content, trim, arch, panes [nx, ny], sill, shutters (colour), boarded, cobweb, stain, box (flower box)
 */
export function win(p, x, y, w, h, o = {}, r = rng(1)) {
  if (!(w > 0.12 && h > 0.12)) return;
  const trim = o.trim ?? PAPER;
  const f = o.f ?? THREE.MathUtils.clamp(w * 0.07, 0.05, 0.11);
  const arch = o.arch && w > 0.5;
  const shape = (X, Y, W, Hh) => (c) => {
    if (arch) {
      c.moveTo(X, Y);
      c.lineTo(X, Y + Hh - W / 2);
      c.arc(X + W / 2, Y + Hh - W / 2, W / 2, Math.PI, 0, true);
      c.lineTo(X + W, Y);
      c.closePath();
    } else c.rect(X, Y, W, Hh);
  };
  const glass = shape(x, y, w, h);
  const c = p.c;
  if (o.stain) {
    c.fillStyle = rgba(INK, 0.1);
    c.fillRect(x + w * 0.25, y - f - 1.4, w * 0.5, 1.3);
  }
  // a shadow cast by the frame, then the frame
  c.fillStyle = rgba(INK, 0.2);
  c.beginPath();
  shape(x - f + 0.06, y - f - 0.06, w + 2 * f, h + 2 * f)(c);
  c.fill();
  p.path(shape(x - f, y - f, w + 2 * f, h + 2 * f), trim, 1);
  // the glass, and the room behind it
  const lit = !!o.lit;
  c.save();
  c.beginPath();
  glass(c);
  c.clip();
  if (lit) {
    const g = c.createLinearGradient(0, y + h, 0, y);
    g.addColorStop(0, mix(WIN_LIT, CANDLE, 0.35));
    g.addColorStop(1, mix(WIN_LIT, PUMPKIN, 0.4));
    c.fillStyle = g;
    c.fillRect(x, y, w, h);
    c.fillStyle = rgba(PUMPKIN, 0.22);
    c.fillRect(x, y, w, h * 0.28);
  } else {
    c.fillStyle = WIN_DARK;
    c.fillRect(x, y, w, h);
    c.fillStyle = rgba(WALLS[3], 0.2);
    c.beginPath();
    c.moveTo(x, y + h * 0.2);
    c.lineTo(x + w * 0.5, y + h);
    c.lineTo(x + w * 0.68, y + h);
    c.lineTo(x, y + h * 0.42);
    c.fill();
  }
  const content = o.content ?? "plain";
  if (CONTENT[content]) {
    if (!lit) c.globalAlpha = 0.45;
    CONTENT[content](p, x, y, w, h, lit, r);
    c.globalAlpha = 1;
  }
  p.wash(x, y + h, x + w, y + h - Math.min(0.45, h * 0.28), 0.4, "down");
  c.restore();
  if (lit)
    p.glow("win", (m, col) => {
      m.beginPath();
      glass(m);
      m.fillStyle = col(1);
      m.fill();
    });
  // glazing bars
  const bars = [];
  if (o.panes) {
    for (let i = 1; i < o.panes[0]; i++) bars.push([x + (i * w) / o.panes[0], y, x + (i * w) / o.panes[0], y + (arch ? h - w / 2 : h)]);
    for (let j = 1; j < o.panes[1]; j++) bars.push([x, y + (j * h) / o.panes[1], x + w, y + (j * h) / o.panes[1]]);
  } else if (w > 0.8 && o.mullion !== false) bars.push([x + w / 2, y, x + w / 2, y + (arch ? h - w / 2 : h)]);
  if (bars.length) {
    p.strokes(bars, 5, INK);
    p.strokes(bars, 2.6, trim);
  }
  c.beginPath();
  glass(c);
  p.fs(null, 0.8);
  if (o.boarded) {
    const wc = mix(WOOD_LT, PAPER, 0.1);
    for (const [a, b] of [[0.25, 0.7], [0.72, 0.3]]) {
      p.poly([[x - 0.12, y + h * a - 0.09], [x + w + 0.12, y + h * b - 0.09], [x + w + 0.12, y + h * b + 0.09], [x - 0.12, y + h * a + 0.09]], wc, 0.8);
      p.ell(x - 0.03, y + h * a, 0.02, 0.02, INK, 0);
      p.ell(x + w + 0.03, y + h * b, 0.02, 0.02, INK, 0);
    }
  }
  if (o.shutters) {
    for (const s of [-1, 1]) {
      const sx = s < 0 ? x - f - w * 0.42 : x + w + f;
      p.rect(sx, y - f, sx + w * 0.42, y + h + f, o.shutters, 1);
      const segs = [];
      for (let v = y + 0.06; v < y + h; v += 0.11) segs.push([sx + 0.05, v, sx + w * 0.42 - 0.05, v]);
      p.strokes(segs, 1.2, INK, 0.5);
    }
  }
  if (o.cobweb) R.cobweb(p, x, y + h, 1, Math.min(w, h) * 0.5, r);
  if (o.sill !== false) {
    p.rect(x - f - 0.08, y - f - 0.1, x + w + f + 0.08, y - f, o.sillC ?? mix(trim, INK, 0.12), 0.8);
    p.wash(x - f, y - f - 0.1, x + w + f, y - f - 0.35, 0.25, "down");
  }
  if (o.box) {
    p.rect(x - 0.05, y - f - 0.1, x + w + 0.05, y - f + 0.18, o.box, 0.8);
    for (let i = 0; i < Math.floor(w / 0.18); i++) p.ell(x + 0.08 + i * 0.18, y - f + 0.22, 0.09, 0.07, i % 3 ? LEAF : mix(PUMPKIN, PAPER, 0.2), 0.5);
  }
}

// ───────────────────────── doors, shops, signs ─────────────────────────
export function door(p, x, y, w, h, col = WOOD, { glass = true, lamp = true, number = null, trim = PAPER, arch = false } = {}) {
  p.c.fillStyle = rgba(INK, 0.25);
  p.c.fillRect(x - 0.1, y, w + 0.2, h + 0.12);
  p.rect(x - 0.1, y, x + w + 0.1, y + h + 0.12, trim, 1);
  if (arch) {
    p.path((c) => {
      c.moveTo(x, y);
      c.lineTo(x, y + h - w / 2);
      c.arc(x + w / 2, y + h - w / 2, w / 2, Math.PI, 0, true);
      c.lineTo(x + w, y);
      c.closePath();
    }, col, 1);
  } else p.rect(x, y, x + w, y + h, col, 1);
  const leaves = w > 1.3 ? 2 : 1;
  for (let i = 0; i < leaves; i++) {
    const lx = x + (i * w) / leaves, lw = w / leaves;
    p.rect(lx + lw * 0.16, y + h * 0.1, lx + lw * 0.84, y + h * 0.42, null, 0.6);
    if (glass) {
      p.rect(lx + lw * 0.16, y + h * 0.52, lx + lw * 0.84, y + h * (arch ? 0.7 : 0.86), WIN_LIT, 0.7);
      p.glowRect("win", lx + lw * 0.16, y + h * 0.52, lx + lw * 0.84, y + h * (arch ? 0.7 : 0.86), 1);
    }
    p.ell(lx + (i ? lw * 0.18 : lw * 0.82), y + h * 0.47, 0.035, 0.035, CANDLE, 0.6);
  }
  if (leaves === 2) p.line([[x + w / 2, y], [x + w / 2, y + h]], 2);
  p.rect(x - 0.18, y - 0.08, x + w + 0.18, y, mix(STONE, INK, 0.15), 0.8);
  if (lamp) {
    const lx = x + w + 0.3, ly = y + h - 0.2;
    p.rect(lx - 0.02, ly - 0.05, lx + 0.12, ly, INK, 0);
    p.rr(lx, ly - 0.36, lx + 0.18, ly - 0.05, 0.03, CANDLE, 0.8);
    p.glowRect("candle", lx, ly - 0.36, lx + 0.18, ly - 0.05, 1);
    p.halo("candle", lx + 0.09, ly - 0.2, 0.7, 0.4);
  }
  if (number) {
    p.rr(x + w / 2 - 0.2, y + h + 0.16, x + w / 2 + 0.2, y + h + 0.42, 0.04, TEAL, 0.7);
    p.text(number, x + w / 2, y + h + 0.29, 0.2, { font: "body", color: PAPER });
  }
}

export function awning(p, x0, x1, y, col, col2 = PAPER, drop = 0.75) {
  const n = Math.max(2, Math.round((x1 - x0) / 0.5));
  const sw = (x1 - x0) / n;
  p.wash(x0, y - drop, x1, y - drop - 0.5, 0.35, "down");
  for (let i = 0; i < n; i++) {
    const a = x0 + i * sw;
    p.path((c) => {
      c.moveTo(a, y);
      c.lineTo(a + sw, y);
      c.lineTo(a + sw, y - drop + sw / 2);
      c.arc(a + sw / 2, y - drop + sw / 2, sw / 2, 0, Math.PI, true);
      c.closePath();
    }, i % 2 ? col2 : col, 0.8);
  }
  p.rect(x0 - 0.05, y - 0.08, x1 + 0.05, y + 0.06, dk(col, 0.7), 1);
}

/** a roller shutter, pulled down; `closed` hangs a sign on it */
export function shutter(p, x0, y0, x1, y1, r, { closed = false, tilt = 0, text = "CLOSED" } = {}) {
  const col = mix(WALLS[4], PAPER, 0.38);
  p.rect(x0, y0, x1, y1, col, 1);
  const segs = [];
  for (let v = y0 + 0.1; v < y1; v += 0.12) segs.push([x0, v, x1, v]);
  p.strokes(segs, 1.1, INK, 0.35);
  p.wash(x0, y1, x1, y1 - 0.6, 0.3, "down");
  p.rect(x0 - 0.06, y1, x1 + 0.06, y1 + 0.32, mix(WALLS[4], INK, 0.2), 1);
  p.rect((x0 + x1) / 2 - 0.16, y0 + 0.08, (x0 + x1) / 2 + 0.16, y0 + 0.16, INK, 0);
  // rust and a poster or two
  for (let i = 0; i < 2; i++) {
    p.c.fillStyle = rgba(BRICK, 0.25);
    p.c.fillRect(r.range(x0, x1 - 0.3), r.range(y0, y1 - 0.5), r.range(0.1, 0.3), r.range(0.3, 0.6));
  }
  if (closed) {
    const cx = (x0 + x1) / 2 + r.range(-0.3, 0.3), cy = y0 + (y1 - y0) * 0.58;
    const sw = Math.min(1.5, (x1 - x0) * 0.62);
    const c = p.c;
    c.save();
    c.translate(cx, cy);
    c.rotate(tilt || r.range(-0.12, 0.12));
    p.line([[-sw * 0.32, sw * 0.2], [0, sw * 0.44], [sw * 0.32, sw * 0.2]], 1.6);
    p.ell(0, sw * 0.44, 0.03, 0.03, INK, 0);
    p.rect(-sw / 2, -sw * 0.18, sw / 2, sw * 0.2, PAPER, 1);
    c.restore();
    // the lettering, rotated with its card
    p.text(text, cx, cy + 0.01, sw * 0.19, { color: BLOOD, maxW: sw * 0.86, rot: tilt });
  }
}

/** a signboard: one or two lines, sized to fit, in the page's display face */
export function signboard(p, x, y, w, h, lines, o = {}) {
  const { bg = PAPER, fg = INK, accent = PUMPKIN, sub = null, bulbs = false, font = "display", glow = null, subFg = fg } = o;
  p.c.fillStyle = rgba(INK, 0.28);
  p.c.fillRect(x + 0.12, y - 0.12, w, h);
  p.rr(x, y, x + w, y + h, Math.min(0.15, h * 0.1), accent, 1);
  const pad = Math.min(0.16, h * 0.09);
  p.rr(x + pad, y + pad, x + w - pad, y + h - pad, Math.min(0.1, h * 0.06), bg, 0.7);
  if (glow) p.glowRect("sign", x + pad, y + pad, x + w - pad, y + h - pad, 0.55);
  const subH = sub ? Math.min(0.5, h * 0.22) : 0;
  const n = lines.length;
  const lh = (h - 2 * pad - subH - 0.12) / n;
  const size = Math.min(lh * 0.9, 2.6);
  lines.forEach((ln, i) => p.text(ln, x + w / 2, y + h - pad - 0.05 - lh * (i + 0.52), size, { font, color: fg, maxW: w - 2 * pad - 0.3, glow }));
  if (sub) p.text(sub, x + w / 2, y + pad + subH * 0.62, subH * 0.74, { font: "body", color: subFg, maxW: w - 2 * pad - 0.4, glow });
  if (bulbs) {
    const step = 0.42;
    for (let u = x + 0.22; u < x + w - 0.12; u += step)
      for (const v of [y + pad * 0.5, y + h - pad * 0.5]) {
        p.ell(u, v, 0.05, 0.05, CANDLE, 0.4);
        p.glowEll("sign", u, v, 0.07, 0.07, 1);
      }
  }
}

/** a vertical sign hung off the wall, one character per cell */
export function vsign(p, x, y, w, h, text, { bg = DEEP, fg = CANDLE, glow = "sign", accent = PUMPKIN } = {}) {
  p.line([[x - 0.35, y + h - 0.25], [x, y + h - 0.25]], 3);
  p.line([[x - 0.35, y + 0.25], [x, y + 0.25]], 3);
  p.rr(x, y, x + w, y + h, 0.06, accent, 1);
  p.rr(x + 0.07, y + 0.07, x + w - 0.07, y + h - 0.07, 0.04, bg, 0.6);
  const ch = [...text];
  const step = Math.min((h - 0.3) / ch.length, w * 1.1);
  ch.forEach((t, i) => p.text(t, x + w / 2, y + h - 0.15 - step * (i + 0.5), step * 0.72, { color: fg, glow, maxW: w * 0.75 }));
}

/** a string of paper lanterns (or pumpkin bulbs) between two points, sagging */
export function lanternString(p, x0, y0, x1, y1, r, { sag = 0.5, step = 0.9, kind = "lantern" } = {}) {
  const at = (t) => [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t - sag * 4 * t * (1 - t)];
  const pts = [];
  for (let i = 0; i <= 24; i++) pts.push(at(i / 24));
  p.line(pts, 1.6);
  const n = Math.max(2, Math.round(Math.hypot(x1 - x0, y1 - y0) / step));
  for (let i = 1; i < n; i++) {
    const [lx, ly] = at(i / n);
    if (kind === "pumpkin") {
      R.pumpkin(p, lx, ly - 0.32, 0.3, r);
      continue;
    }
    const col = i % 3 === 1 ? BLOOD : i % 3 === 2 ? PAPER : PUMPKIN;
    p.line([[lx, ly], [lx, ly - 0.08]], 1.2);
    p.rr(lx - 0.13, ly - 0.42, lx + 0.13, ly - 0.08, 0.1, col, 0.8);
    p.rect(lx - 0.09, ly - 0.12, lx + 0.09, ly - 0.07, INK, 0);
    p.rect(lx - 0.09, ly - 0.44, lx + 0.09, ly - 0.39, INK, 0);
    p.glowEll("candle", lx, ly - 0.25, 0.1, 0.13, 0.8);
    p.halo("candle", lx, ly - 0.25, 0.55, 0.3);
  }
}

export function bunting(p, x0, x1, y, sag, cols = [PUMPKIN, PLUM, CANDLE]) {
  const at = (t) => [x0 + (x1 - x0) * t, y - sag * 4 * t * (1 - t)];
  const pts = [];
  for (let i = 0; i <= 20; i++) pts.push(at(i / 20));
  p.line(pts, 1.4);
  const n = Math.max(2, Math.floor((x1 - x0) / 0.55));
  for (let i = 0; i < n; i++) {
    const [cx, cy] = at((i + 0.5) / n);
    p.poly([[cx - 0.18, cy], [cx + 0.18, cy], [cx, cy - 0.38]], cols[i % cols.length], 0.6);
  }
}

export function batFlock(p, x, y, n, r, s = 0.22) {
  for (let i = 0; i < n; i++) R.bat(p, x + r.range(-1.6, 1.6), y + r.range(-0.8, 0.8), s * r.range(0.7, 1.3), r.chance(0.2) ? PUMPKIN : INK, r.range(-0.4, 0.4));
}

export function ac(p, x, y) {
  p.line([[x + 0.12, y - 0.15], [x + 0.12, y], [x + 0.68, y], [x + 0.68, y - 0.15]], 2);
  p.rect(x, y, x + 0.8, y + 0.55, mix(WALLS[4], PAPER, 0.55), 1);
  p.ell(x + 0.3, y + 0.27, 0.19, 0.19, mix(WALLS[4], INK, 0.45), 0.7);
  p.strokes([[x + 0.12, y + 0.27, x + 0.48, y + 0.27], [x + 0.3, y + 0.1, x + 0.3, y + 0.44]], 1.2, PAPER, 0.5);
  p.strokes([0, 1, 2, 3].map((i) => [x + 0.56, y + 0.12 + i * 0.1, x + 0.74, y + 0.12 + i * 0.1]), 1);
  p.line([[x + 0.8, y + 0.2], [x + 0.9, y + 0.2], [x + 0.9, y - 0.6]], 1.5, WALLS[4]);
}

export function pipe(p, x, y0, y1, col = mix(WALLS[4], PAPER, 0.15)) {
  p.rect(x - 0.07, y0, x + 0.07, y1, col, 0.8);
  for (let y = y0 + 1; y < y1; y += 2.4) p.rect(x - 0.11, y, x + 0.11, y + 0.08, WALLS[4], 0.6);
}

export function tombstones(p, x0, x1, y0, r) {
  for (let x = x0 + 0.3; x < x1 - 0.5; x += r.range(0.8, 1.5)) {
    const w = r.range(0.42, 0.7), h = r.range(0.55, 0.95);
    if (r.chance(0.25)) {
      const cx = x + w / 2;
      p.poly([[cx - 0.06, y0], [cx + 0.06, y0], [cx + 0.06, y0 + h * 0.68], [cx + 0.24, y0 + h * 0.68], [cx + 0.24, y0 + h * 0.8], [cx + 0.06, y0 + h * 0.8], [cx + 0.06, y0 + h], [cx - 0.06, y0 + h], [cx - 0.06, y0 + h * 0.8], [cx - 0.24, y0 + h * 0.8], [cx - 0.24, y0 + h * 0.68], [cx - 0.06, y0 + h * 0.68]], STONE, 0.8);
    } else {
      p.path((c) => {
        c.moveTo(x, y0);
        c.lineTo(x, y0 + h - w / 2);
        c.arc(x + w / 2, y0 + h - w / 2, w / 2, Math.PI, 0, true);
        c.lineTo(x + w, y0);
        c.closePath();
      }, STONE, 0.8);
      p.rect(x + w * 0.6, y0, x + w, y0 + h * 0.6, rgba(INK, 0.12), 0);
      if (w > 0.55) p.text("RIP", x + w / 2, y0 + h * 0.55, w * 0.3, { font: "body", color: DEEP });
    }
  }
  p.rect(x0, y0 - 0.04, x1, y0 + 0.08, mix(LEAF, INK, 0.3), 0);
}

export function fence(p, x0, x1, y0, h = 1.0) {
  const segs = [[x0, y0 + h * 0.8, x1, y0 + h * 0.8], [x0, y0 + h * 0.25, x1, y0 + h * 0.25]];
  for (let x = x0; x <= x1; x += 0.18) segs.push([x, y0, x, y0 + h]);
  p.strokes(segs, 2.4);
  for (let x = x0; x <= x1; x += 0.18) p.poly([[x - 0.045, y0 + h], [x + 0.045, y0 + h], [x, y0 + h + 0.12]], INK, 0);
}

/** a crow, perched, facing `dir` (1 right, -1 left); its feet at (x, y) */
export function crow(p, x, y, s, dir = 1) {
  const d = dir;
  const pts = [[0, 0.02], [0.18, 0.12], [0.34, 0.34], [0.42, 0.56], [0.4, 0.72], [0.5, 0.74], [0.62, 0.7], [0.46, 0.64], [0.48, 0.5], [0.42, 0.3], [0.3, 0.12], [0.12, 0], [-0.2, -0.02], [-0.46, 0.04], [-0.3, 0.1]];
  p.poly(pts.map(([a, b]) => [x + d * a * s, y + b * s]), INK, 0);
  p.ell(x + d * 0.42 * s, y + 0.64 * s, 0.035 * s, 0.035 * s, CANDLE, 0);
  p.glowEll("candle", x + d * 0.42 * s, y + 0.64 * s, 0.05 * s, 0.05 * s, 0.8);
  p.line([[x + d * 0.04 * s, y + 0.02 * s], [x + d * 0.04 * s, y - 0.1 * s]], 1.4);
  p.line([[x + d * 0.14 * s, y + 0.06 * s], [x + d * 0.14 * s, y - 0.1 * s]], 1.4);
}

// ───────────────────────── window grids ─────────────────────────
/**
 * A grid of windows for a facade W × H of a given role (the district's buildings). The openings are
 * big enough to read the room behind each one through the glass: a room per bay per floor
 * (building.grid). [bay width, window width, window height] per role.
 */
export const BAYS = {
  lab: [4.8, 3.6, 2.4], clinic: [4.8, 3.4, 2.4], factory: [5.2, 4.2, 2.7], cafe: [5.0, 4.2, 2.5], apartment: [4.6, 3.0, 2.6],
  library: [4.4, 2.6, 3.0], archive: [4.0, 2.4, 2.6], showroom: [6.0, 4.8, 2.8], toyshop: [4.4, 3.0, 2.4], printshop: [4.4, 3.2, 2.4],
};
export function layoutWindows(role, W, H, r, { groundH = TEMPLATE.ground, floorH = TEMPLATE.floor, bays = 0 } = {}) {
  let [bayW, ww, wh] = BAYS[role] ?? [4.4, 3.0, 2.2];
  const nb = bays || Math.max(1, Math.floor((W - 1.0) / bayW));
  if (bays) {
    bayW = (W - 1.0) / bays;
    ww = Math.min(ww, bayW - 0.9);
  }
  const x0 = (W - nb * bayW) / 2;
  const wins = [], bands = [];
  for (let y = groundH; y + floorH <= H - 0.5; y += floorH) {
    bands.push(y);
    for (let i = 0; i < nb; i++) {
      const cx = x0 + (i + 0.5) * bayW;
      wins.push({ x: cx - ww / 2, y: y + (floorH - wh) / 2 + 0.1, w: ww, h: wh, bay: i, floor: bands.length - 1 });
    }
  }
  return { wins, groundH, bands, bayW, nb, x0, floorH };
}

// ───────────────────────── the designs ─────────────────────────
/*
 * A facade, the same for the Blender faces and the district's:
 *   W, H        the face in metres (H: the wall top, parapet included)
 *   top         the painting's height (above H: a rooftop board, see-through elsewhere)
 *   groundH     the street floor's height; bands: the floor lines above it
 *   wins        [{x, y, w, h}] glass, bottom-left; doors [{x, y, w, h}]
 *   files       ['folder/file', ...]: the first windows (or shops) light with these files
 *   label, sub  the folder's path and what it is; main: false for a side face
 */
export const STYLE = {
  gateway: { wall: mix(WALLS[0], PAPER, 0.3), tex: "stone", trim: PAPER, cornice: mix(WALLS[1], INK, 0.1), accent: BLOOD },
  civic: { wall: mix(WALLS[0], PAPER, 0.38), tex: "stone", trim: PAPER, cornice: mix(WALLS[0], PAPER, 0.15), accent: CANDLE },
  station: { wall: mix(WALLS[4], TEAL, 0.22), tex: "tile", trim: PAPER, cornice: DEEP, accent: TEAL },
  shops: { wall: WALLS[1], tex: "siding", trim: PAPER, cornice: DEEP, accent: PUMPKIN },
  registry: { wall: mix(WALLS[4], PAPER, 0.3), tex: "panel", trim: PAPER, cornice: mix(TEAL, INK, 0.3), accent: TEAL },
  closed: { wall: mix(WALLS[2], WALLS[1], 0.45), tex: "brick", trim: mix(WALLS[4], INK, 0.1), cornice: DEEP, accent: BLOOD },
  wings: { wall: mix(TEAL, DEEP, 0.55), tex: "panel", trim: mix(WALLS[4], PAPER, 0.2), cornice: DEEP, accent: TEAL },
  kiosk: { wall: mix(WALLS[1], WALLS[4], 0.35), tex: "brick", trim: mix(WALLS[4], PAPER, 0.25), cornice: DEEP, accent: PUMPKIN },
  lab: { wall: mix(PAPER, WALLS[0], 0.38), tex: "tile", trim: PAPER, cornice: mix(TEAL, INK, 0.2), accent: TEAL },
  clinic: { wall: mix(PAPER, TEAL, 0.25), tex: "tile", trim: PAPER, cornice: mix(TEAL, INK, 0.3), accent: BLOOD },
  factory: { wall: BRICK, tex: "brick", trim: mix(WALLS[4], INK, 0.1), cornice: mix(BRICK, INK, 0.35), accent: PUMPKIN },
  cafe: { wall: mix(WALLS[2], TEAL, 0.3), tex: "panel", trim: DEEP, cornice: INK, accent: TEAL },
  apartment: { wall: WALLS[0], tex: "siding", trim: PAPER, cornice: WALLS[1], accent: PUMPKIN },
  library: { wall: WALLS[1], tex: "stone", trim: PAPER, cornice: mix(WALLS[1], PAPER, 0.25), accent: CANDLE },
  archive: { wall: DEEP, tex: "stone", trim: mix(WALLS[4], PAPER, 0.2), cornice: mix(DEEP, PAPER, 0.2), accent: CANDLE },
  showroom: { wall: mix(WALLS[4], DEEP, 0.4), tex: "panel", trim: INK, cornice: INK, accent: PUMPKIN },
  toyshop: { wall: WALLS[3], tex: "siding", trim: PAPER, cornice: mix(WALLS[3], INK, 0.3), accent: TEAL },
  printshop: { wall: mix(WALLS[4], WALLS[0], 0.4), tex: "brick", trim: PAPER, cornice: DEEP, accent: BLOOD },
  office: { wall: WALLS[4], tex: "panel", trim: mix(WALLS[4], PAPER, 0.3), cornice: DEEP, accent: TEAL },
  shop: { wall: WALLS[1], tex: "siding", trim: PAPER, cornice: DEEP, accent: PUMPKIN },
  tower: { wall: mix(DEEP, WALLS[4], 0.35), tex: "panel", trim: mix(WALLS[4], PAPER, 0.15), cornice: INK, accent: TEAL },
};

const MOODS = {
  gateway: ["curtains", "lamp", "pumpkin", "candles", "ghost", "plant"],
  civic: ["curtains", "lamp", "books", "candles", "blinds", "pumpkin", "ghost"],
  station: ["blinds", "lamp", "screens", "plain", "pumpkin", "cat"],
  shops: ["curtains", "plant", "cat", "pumpkin", "blinds", "lamp", "witch", "ghost"],
  registry: ["blinds", "books", "boxes", "lamp", "candles"],
  closed: ["plain", "web", "boxes", "ghost", "cat", "plain"],
  wings: ["blinds", "screens", "plain"],
  kiosk: ["curtains", "plain", "blinds", "cat", "pumpkin", "web"],
  lab: ["tubes", "tubes", "blinds", "skull", "lamp", "pumpkin"],
  clinic: ["tubes", "blinds", "skull", "plant", "lamp"],
  factory: ["plain", "boxes", "candles", "pumpkin", "web"],
  cafe: ["screens"],
  apartment: ["curtains", "curtains", "plant", "blinds", "pumpkin", "cat", "ghost", "lamp", "candles"],
  library: ["books", "books", "books", "candles", "cat", "lamp"],
  archive: ["boxes", "books", "web", "skull", "plain"],
  showroom: ["pumpkin", "lamp", "bottles"],
  toyshop: ["pumpkin", "curtains", "cat", "bottles", "ghost"],
  printshop: ["boxes", "blinds", "lamp", "candles"],
  office: ["blinds", "lamp", "plain", "screens", "plain", "ghost"],
  shop: ["curtains", "plant", "pumpkin", "cat", "lamp"],
  tower: ["blinds", "plain", "plain", "lamp", "screens"],
};

/** Paint a facade. Returns { canvas, mask, rects, files } for facadeMaterial(). */
export function paintFacade(role, f, { k = 24, ms = 0.5 } = {}) {
  const st = { ...(STYLE[role] ?? STYLE.apartment), ...(f.wall ? { wall: f.wall } : {}) };
  const r = rng(f.seed ?? hashStr(`${f.label}:${role}`));
  const top = f.top ?? f.H;
  const p = canvasPainter(f.W, top, { k, ms });
  f.groundH ??= 4.2;
  f.wins ??= layoutWindows(role, f.W, f.H, r, { groundH: f.groundH }).wins;
  f.doors ??= [];
  f.files ??= [];
  const out = { rects: [], files: [], q: 0 };
  f._out = out;
  f.top = top;
  wall(p, 0, 0, f.W, f.H, st.wall, st.tex, r);
  if (top > f.H) {
    p.c.save();
    p.c.setTransform(1, 0, 0, 1, 0, 0);
    p.c.clearRect(0, 0, p.canvas.width, Math.floor((top - f.H) * p.k));
    p.c.restore();
  }
  // floors: a plinth, string courses, a cornice
  for (const y of f.bands ?? []) p.rect(-0.1, y - 0.06, f.W + 0.1, y + 0.06, mix(st.wall, PAPER, 0.3), 0.6);
  p.wash(0, 0.55, f.W, 1.6, 0.28, "up");
  p.rect(-0.1, 0, f.W + 0.1, 0.55, mix(st.wall, INK, 0.38), 1);
  cornice(p, f.W, f.H, st.cornice);
  (ROLES[role] ?? ROLES.apartment)(p, f, st, r);
  halloween(p, f, st, r);
  if (f.board) board(p, f, st);
  p.line([[0, 0], [0, f.H]], 4);
  p.line([[f.W, 0], [f.W, f.H]], 4);
  return { canvas: p.canvas, mask: p.mask, rects: out.rects, files: out.files, W: f.W, H: top };
}

/** the material for a painted facade; `level` is the building's life */
export function facadeMaterial(art, { level = null, alive = null, alphaTest = 0, name = "Facade" } = {}) {
  return paintedMaterial({
    alive,
    map: texture(art.canvas),
    mask: texture(art.mask, { data: true }),
    rects: art.rects.length ? art.rects : null,
    files: art.files.length ? art.files : null,
    base: art.rects.map((r) => r.base ?? 0),
    level,
    alphaTest,
    name,
  });
}

/**
 * Put a new painting (paintFacade's result) on an existing facade material: fresh textures, the same
 * shader. Returns false when the painting has a different number of file windows; build a new
 * material then (facadeMaterial) and drop this one (dropPainted).
 */
export function repaint(mat, art) {
  const u = mat.userData.u;
  if (art.rects.length !== u.uRect.value.length) return false;
  const old = [mat.map, u.uPMask.value];
  mat.map = texture(art.canvas);
  u.uPMask.value = texture(art.mask, { data: true });
  art.rects.forEach((r, i) => u.uRect.value[i].set(r.x0, r.y0, r.x1, r.y1));
  const entry = PAINTED.find((p) => p.m === mat);
  if (entry && art.rects.length) Object.assign(entry, { files: art.files, base: art.rects.map((r) => r.base ?? 0) });
  for (const t of old) t?.dispose();
  return true;
}
/** Stop driving a painted material's lights (it was replaced or taken down). */
export function dropPainted(mat, { keepMaps = false } = {}) {
  const i = PAINTED.findIndex((p) => p.m === mat);
  if (i >= 0) PAINTED.splice(i, 1);
  if (!keepMaps) {
    mat.map?.dispose();
    mat.userData.u?.uPMask.value?.dispose();
  }
  mat.userData.u?.uLevTex.value?.dispose();
  mat.dispose();
}

const ground = (f) => f.wins.filter((w) => w.y < f.groundH - 0.8);
const upper = (f) => f.wins.filter((w) => w.y >= f.groundH - 0.8);

/** the upper windows: the first ones (top floor down, left to right) belong to files */
function windows(p, f, st, r, o = {}) {
  const { moods = MOODS[o.role] ?? MOODS.apartment, life = 0.12, arch = false, panes = null, trim = st.trim, shutters = 0, box = 0, acRate = 0, filter = () => true, files = f.main !== false, mullion = true } = o;
  const out = f._out;
  const ws = upper(f).filter(filter).sort((a, b) => b.y - a.y || a.x - b.x);
  for (const w of ws) {
    let lit = r.chance(life);
    if (files && out.q < f.files.length) {
      lit = true;
      claim(f, w, f.files[out.q++]);
    }
    win(p, w.x, w.y, w.w, w.h, { lit, content: r.pick(moods), trim, mullion, arch: typeof arch === "function" ? arch(w) : arch, panes, shutters: r.chance(shutters) ? r.pick(FABRIC) : null, box: r.chance(box) ? r.pick([WOOD, TEAL, PLUM]) : null, cobweb: r.chance(0.07), stain: r.chance(0.3) }, r);
    if (acRate && r.chance(acRate) && w.x + w.w + 1.3 < f.W) ac(p, w.x + w.w + 0.3, w.y - 0.15);
  }
}
/** a rectangle of the facade that lights with a file */
function claim(f, w, file, base = 0) {
  const t = f.top ?? f.H;
  f._out.rects.push({ x0: w.x / f.W, y0: w.y / t, x1: (w.x + w.w) / f.W, y1: (w.y + w.h) / t, base });
  f._out.files.push(file);
}
/** the next file for a window, if this face lights with files */
const nextFile = (f) => (f.main !== false && f._out.q < f.files.length ? f.files[f._out.q++] : null);

/** the folder's name on a board standing on the roof edge (the district's buildings) */
function board(p, f, st) {
  const b = f.board;
  for (const u of [b.x + 0.7, b.x + b.w - 0.7]) {
    p.rect(u - 0.09, f.H - 0.1, u + 0.09, b.y, DEEP, 0.8);
    p.line([[u - 0.6, f.H - 0.1], [u + 0.05, b.y]], 2);
  }
  signboard(p, b.x, b.y, b.w, b.h, f.lines ?? [f.label], { sub: f.sub, bulbs: true, accent: st.accent });
  R.bat(p, b.x + b.w - 0.5, b.y + b.h + 0.18, 0.3, INK, -0.3);
  if (f.crow) crow(p, b.x + 0.9, b.y + b.h, 0.7, 1);
}

/** Halloween, a little everywhere: cobwebs, bats, pumpkins on the pavement */
function halloween(p, f, st, r) {
  const { W, H } = f;
  R.cobweb(p, 0.02, H - 0.6, 1, r.range(1.0, 1.8), r);
  if (r.chance(0.6)) R.cobweb(p, W - 0.02, H - 0.6, -1, r.range(0.9, 1.6), r);
  if (r.chance(0.5)) R.spider(p, r.range(1, W - 1), H - 0.6, r.range(0.6, 1.6), 0.09);
  const flocks = Math.max(1, Math.floor(W / 40));
  for (let i = 0; i < flocks; i++) if (r.chance(0.7)) batFlock(p, r.range(2, W - 2), r.range(f.groundH + 2, Math.max(f.groundH + 2.5, H - 2)), r.int(3, 6), r);
  const n = Math.max(1, Math.round(W / 14));
  for (let i = 0; i < n; i++) R.pumpkin(p, r.range(0.6, W - 0.6), 0.02, r.range(0.36, 0.55), r);
}

/** the station's lines (its signs), each with its colour */
const LINE_COLS = [PUMPKIN, TEAL, WALLS[0], BLOOD, CANDLE, PLUM];
const DEPARTS = [["23:59", "ON TIME", CANDLE], ["00:00", "DELAYED", PUMPKIN], ["00:13", "BOARDING", mix(TEAL, PAPER, 0.4)], ["00:31", "CANCELLED", BLOOD]];
export const stationLines = (f) => (f.signs?.length ? f.signs : ["north", "south", "east"]).map((name, i) => [name, LINE_COLS[i % LINE_COLS.length]]);

const ROLES = {
  // ── lib/ : the axios gateway ──
  gateway(p, f, st, r) {
    const gx = f.gate ?? f.W / 2;
    const gw = Math.min(6.4, f.W * 0.36), gh = Math.min(f.H - 1.1, 6.6);
    windows(p, f, st, r, { role: "gateway", filter: (w) => Math.abs(w.x + w.w / 2 - gx) > gw / 2 + 0.4, shutters: 0.3 });
    for (const w of ground(f)) if (Math.abs(w.x + w.w / 2 - gx) > gw / 2 + 0.4) win(p, w.x, w.y, w.w, w.h, { lit: r.chance(0.5), content: r.pick(["candles", "pumpkin", "curtains"]), trim: st.trim }, r);
    // the passage under the gate: dark, with the city's light at the far end
    p.rect(gx - gw / 2 + 0.5, 0, gx + gw / 2 - 0.5, gh - 1.6, mix(DEEP, INK, 0.5), 1);
    p.rect(gx - 0.9, 0, gx + 0.9, 2.6, WIN_LIT, 0.8);
    p.glowRect("win", gx - 0.9, 0, gx + 0.9, 2.6, 0.8);
    p.wash(gx - gw / 2 + 0.5, gh - 1.6, gx + gw / 2 - 0.5, gh - 3.2, 0.5, "down");
    // the gate: two red pillars, a black kasagi with upturned ends, the plaque between
    for (const s of [-1, 1]) {
      const px = gx + s * (gw / 2 - 0.3);
      p.rect(px - 0.32, 0, px + 0.32, gh - 0.4, BLOOD, 1);
      p.rect(px + (s < 0 ? 0.12 : -0.32), 0, px + (s < 0 ? 0.32 : -0.12), gh - 0.4, dk(BLOOD, 0.75), 0);
      p.rect(px - 0.42, 0, px + 0.42, 0.45, INK, 1);
    }
    p.rect(gx - gw / 2 - 0.2, gh - 1.4, gx + gw / 2 + 0.2, gh - 1.05, BLOOD, 1);
    p.path((c) => {
      c.moveTo(gx - gw / 2 - 0.9, gh);
      c.quadraticCurveTo(gx, gh - 0.42, gx + gw / 2 + 0.9, gh);
      c.lineTo(gx + gw / 2 + 0.75, gh - 0.42);
      c.quadraticCurveTo(gx, gh - 0.8, gx - gw / 2 - 0.75, gh - 0.42);
      c.closePath();
    }, INK, 1);
    p.rr(gx - 1.35, gh - 1.45, gx + 1.35, gh - 0.45, 0.08, INK, 1);
    p.rr(gx - 1.22, gh - 1.33, gx + 1.22, gh - 0.57, 0.05, null, 0.5);
    p.text(f.signs?.[0] ?? f.label ?? "", gx, gh - 0.95, 0.62, { color: PAPER, glow: "sign", maxW: 2.2 });
    // paper lanterns under the beam
    for (const s of [-1, 1]) {
      const lx = gx + s * gw * 0.26;
      p.line([[lx, gh - 1.4], [lx, gh - 1.75]], 1.4);
      p.rr(lx - 0.3, gh - 2.75, lx + 0.3, gh - 1.75, 0.22, s < 0 ? BLOOD : PUMPKIN, 1);
      for (const v of [0.25, 0.5, 0.75]) p.line([[lx - 0.29, gh - 2.75 + v], [lx + 0.29, gh - 2.75 + v]], 1, INK, 0.4);
      p.glowEll("candle", lx, gh - 2.25, 0.28, 0.42, 0.75);
      p.halo("candle", lx, gh - 2.25, 1.4, 0.35);
    }
    lanternString(p, 0.3, f.H - 1.0, gx - gw / 2 - 0.3, gh - 0.3, r, { sag: 0.4 });
    lanternString(p, gx + gw / 2 + 0.3, gh - 0.3, f.W - 0.3, f.H - 1.0, r, { sag: 0.4 });
  },

  // ── lib/core : the civic hall ──
  civic(p, f, st, r) {
    const xs = [...new Set(f.wins.map((w) => Math.round((w.x + w.w / 2) * 2) / 2))].sort((a, b) => a - b);
    const pil = mix(st.wall, PAPER, 0.35);
    for (let i = 0; i <= xs.length; i++) {
      const x = i === 0 ? 0.45 : i === xs.length ? f.W - 0.45 : (xs[i - 1] + xs[i]) / 2;
      if (i > 0 && i < xs.length && xs[i] - xs[i - 1] > 7) continue;
      p.rect(x - 0.3, 0.55, x + 0.3, f.H - 1.4, pil, 1);
      p.rect(x + 0.1, 0.55, x + 0.3, f.H - 1.4, rgba(INK, 0.12), 0);
      p.rect(x - 0.42, f.H - 1.55, x + 0.42, f.H - 1.35, pil, 0.8);
      p.rect(x - 0.42, 0.55, x + 0.42, 0.85, pil, 0.8);
    }
    const topY = Math.max(...f.wins.map((w) => w.y));
    windows(p, f, st, r, { role: "civic", arch: (w) => w.y >= topY - 0.3, life: 0.1 });
    for (const w of ground(f)) win(p, w.x, w.y, w.w, w.h, { lit: r.chance(0.4), content: r.pick(["blinds", "books", "candles"]), trim: st.trim }, r);
    // the frieze: the hall's name carved over the doors
    const fy = f.H - 1.15;
    p.rect(1, fy - 0.42, f.W - 1, fy + 0.25, mix(st.wall, PAPER, 0.2), 1);
    p.text(`${f.sub ?? "CIVIC HALL"}  ·  ${f.label ?? ""}`, f.W / 2, fy - 0.08, 0.5, { color: DEEP, maxW: f.W - 4 });
    for (const d of f.doors) {
      const dx = d.x, dw = Math.max(d.w, 2.2);
      // steps and a portico: two columns, a pediment
      for (let i = 0; i < 3; i++) p.rect(dx - 0.9 - i * 0.3, i * 0.18 - 0.05, dx + dw + 0.9 + i * 0.3, (i + 1) * 0.18 - 0.05, mix(STONE, PAPER, 0.2 - i * 0.05), 0.8);
      door(p, dx, 0.5, dw, Math.max(d.h, 2.4), mix(WOOD, BLOOD, 0.3), { lamp: false, arch: true });
      for (const s of [-1, 1]) {
        const cx = s < 0 ? dx - 0.6 : dx + dw + 0.6;
        p.rect(cx - 0.22, 0.5, cx + 0.22, 3.6, PAPER, 1);
        p.strokes([[cx - 0.08, 0.6, cx - 0.08, 3.5], [cx + 0.08, 0.6, cx + 0.08, 3.5]], 1, INK, 0.4);
        R.candle(p, cx, 3.62, 0.12, 0.3, r);
      }
      p.poly([[dx - 1.0, 3.6], [dx + dw + 1.0, 3.6], [dx + dw / 2, 4.5]], mix(st.wall, PAPER, 0.3), 1);
      R.pumpkin(p, dx - 1.1, 0.5, 0.5, r);
      R.pumpkin(p, dx + dw + 1.15, 0.5, 0.42, r);
      R.blackCat(p, dx + dw + 0.4, 0.5, 0.5);
    }
    // banners between the bays, bats on them
    for (let x = 3, i = 0; x < f.W - 3; x += 10.5, i++) {
      const by = f.H - 2.0;
      p.rect(x - 0.6, by + 0.05, x + 0.6, by + 0.15, WOOD_DK, 0.8);
      p.poly([[x - 0.5, by + 0.05], [x + 0.5, by + 0.05], [x + 0.5, by - 3.4], [x, by - 3.0], [x - 0.5, by - 3.4]], i % 2 ? PLUM : PUMPKIN, 1);
      R.bat(p, x, by - 1.3, 0.34, INK);
    }
    // a round oculus, a candle behind it and a bat across it (the street clock is the only clock: CONTRACTS 2g)
    const cx = f.clock ?? f.W * 0.72, cy = f.H - 3.2;
    p.ell(cx, cy, 1.05, 1.05, mix(st.wall, PAPER, 0.35), 1);
    p.ell(cx, cy, 0.86, 0.86, mix(PUMPKIN, CANDLE, 0.45), 1);
    p.glowEll("candle", cx, cy, 0.86, 0.86, 0.8);
    p.line([[cx - 0.86, cy], [cx + 0.86, cy]], 2.2, mix(st.wall, INK, 0.35));
    p.line([[cx, cy - 0.86], [cx, cy + 0.86]], 2.2, mix(st.wall, INK, 0.35));
    R.bat(p, cx + 0.1, cy + 0.15, 0.32, INK);
  },

  // ── lib/adapters : the transit station, lines http / xhr / fetch ──
  station(p, f, st, r) {
    const gH = f.groundH;
    const LINES = stationLines(f);
    windows(p, f, st, r, { role: "station", life: 0.12, acRate: 0.08 });
    for (const w of ground(f)) {
      win(p, w.x, w.y, w.w, w.h, { lit: r.chance(0.55), content: r.pick(["blinds", "lamp", "screens"]), trim: st.trim }, r);
      if (w.w > 1.2) {
        p.rr(w.x + w.w / 2 - 0.4, w.y + w.h + 0.12, w.x + w.w / 2 + 0.4, w.y + w.h + 0.46, 0.05, DEEP, 0.8);
        p.text("TICKETS", w.x + w.w / 2, w.y + w.h + 0.29, 0.17, { font: "body", color: CANDLE, glow: "sign" });
      }
    }
    // the three lines run the length of the station
    LINES.forEach(([, c], i) => p.rect(-0.1, gH - 0.55 + i * 0.22, f.W + 0.1, gH - 0.37 + i * 0.22, c, 0.8));
    // grand arched entrances
    for (const d of f.doors) {
      const cx = d.x + d.w / 2, aw = Math.max(d.w + 1.2, 3.2);
      p.path((c) => {
        c.moveTo(cx - aw / 2 - 0.35, 0);
        c.lineTo(cx - aw / 2 - 0.35, gH - 1.8);
        c.arc(cx, gH - 1.8, aw / 2 + 0.35, Math.PI, 0, true);
        c.lineTo(cx + aw / 2 + 0.35, 0);
        c.closePath();
      }, mix(st.wall, PAPER, 0.35), 1);
      win(p, cx - aw / 2, gH - 1.8 - 0.01, aw, aw / 2 + 0.01, { lit: true, content: "plain", arch: true, panes: [5, 1], trim: PAPER, sill: false }, r);
      door(p, cx - aw / 2 + 0.1, 0.05, aw - 0.2, gH - 1.95, DEEP, { lamp: false });
      p.rr(cx - 0.75, gH - 1.75, cx + 0.75, gH - 1.42, 0.05, INK, 0.8);
      p.text("GATE", cx, gH - 1.585, 0.22, { font: "body", color: CANDLE, glow: "sign" });
    }
    // platform signs, one per line
    const step = f.W / (LINES.length + 1);
    LINES.forEach(([name, c], i) => {
      const x = step * (i + 1) + (i - 1) * 2;
      p.line([[x - 1.1, gH + 0.1], [x - 1.1, gH + 0.55]], 3);
      p.line([[x + 1.1, gH + 0.1], [x + 1.1, gH + 0.55]], 3);
      p.rr(x - 1.7, gH + 0.5, x + 1.7, gH + 1.45, 0.08, PAPER, 1);
      p.ell(x - 1.12, gH + 0.975, 0.36, 0.36, c, 1);
      p.text(String(i + 1), x - 1.12, gH + 0.975, 0.42, { color: PAPER, outline: 0.06 });
      p.text(name, x + 0.35, gH + 0.975, 0.58, { color: DEEP, maxW: 2.2 });
      p.glowRect("sign", x - 1.6, gH + 0.6, x + 1.6, gH + 1.35, 0.35);
    });
    // the departures board, and a hanging station lamp
    const bx = f.W * 0.42, by = f.H - 3.9;
    p.rr(bx, by, bx + 7, by + 2.7, 0.08, INK, 1);
    p.text("DEPARTURES", bx + 0.35, by + 2.3, 0.36, { font: "body", color: CANDLE, glow: "sign", align: "left" });
    const rowH = Math.min(0.52, 1.56 / LINES.length);
    LINES.slice(0, 6).map(([a], i) => [a, ...DEPARTS[i % DEPARTS.length]]).forEach(([a, b, c, col], i) => {
      const y = by + 1.75 - i * rowH;
      p.text(a, bx + 0.35, y, 0.32, { font: "body", color: col, glow: "sign", align: "left" });
      p.text(b, bx + 2.5, y, 0.32, { font: "body", color: col, glow: "sign", align: "left" });
      p.text(c, bx + 4.1, y, 0.32, { font: "body", color: col, glow: "sign", align: "left" });
    });
    const cx = bx + 8.4, cy = by + 1.35;
    p.line([[cx, cy + 0.7], [cx, cy + 1.4]], 4);
    p.poly([[cx - 0.5, cy + 0.7], [cx + 0.5, cy + 0.7], [cx + 0.3, cy + 0.95], [cx - 0.3, cy + 0.95]], DEEP, 1);
    p.ell(cx, cy, 0.62, 0.72, mix(CANDLE, PAPER, 0.3), 1);
    p.glowEll("sign", cx, cy, 0.62, 0.72, 0.8);
    p.line([[cx - 0.62, cy], [cx + 0.62, cy]], 1.6, mix(INK, CANDLE, 0.3));
    // the station's name across the top floor
    const nw = Math.min(f.W - 4, 30);
    p.rect(2, f.H - 1.45, 2 + nw, f.H - 0.62, INK, 1);
    p.text(f.sub ?? "STATION", 2 + nw / 2, f.H - 1.03, 0.46, { color: CANDLE, glow: "sign", maxW: nw - 1 });
    bunting(p, 0.5, f.W - 0.5, gH + 0.05, 0.5, [PUMPKIN, TEAL, WALLS[0]]);
  },

  // ── lib/helpers : a row of tiny shops, one per helper ──
  shops(p, f, st, r) {
    const gH = f.groundH;
    windows(p, f, st, r, { role: "shops", files: false, life: 0.14, acRate: 0.3, box: 0.25, shutters: 0.15 });
    const names = f.signs ?? [];
    // a shop per name, as many as fit at 3.2 m or more each
    const n = Math.max(1, Math.min(names.length || Math.round(f.W / 4.2), Math.floor(f.W / 3.2)));
    const sw = f.W / n;
    const COLS = [PUMPKIN, TEAL, BLOOD, PLUM, CANDLE, WALLS[0]];
    const GOODS = ["bottles", "pumpkin", "candles", "books", "plant", "cat", "witch", "lamp", "boxes", "skull"];
    for (let i = 0; i < n; i++) {
      const x0 = i * sw + 0.12, x1 = (i + 1) * sw - 0.12;
      const col = COLS[i % COLS.length];
      p.rect(x0, 0.5, x1, gH - 0.1, mix(col, INK, 0.3), 1);
      const dw = Math.min(0.9, (x1 - x0) * 0.28);
      const doorLeft = i % 2 === 0;
      const dx = doorLeft ? x0 + 0.15 : x1 - 0.15 - dw;
      door(p, dx, 0.5, dw, 2.1, mix(WOOD, col, 0.2), { lamp: false, trim: mix(col, PAPER, 0.4) });
      const wx0 = doorLeft ? dx + dw + 0.25 : x0 + 0.2, wx1 = doorLeft ? x1 - 0.2 : dx - 0.25;
      const name = names[i];
      const file = name ? f.files?.[i] : null;
      win(p, wx0, 0.95, wx1 - wx0, gH - 2.3, { lit: true, content: GOODS[(i * 7) % GOODS.length], trim: mix(col, PAPER, 0.45), panes: [2, 1], sill: false }, r);
      // a shop is open (dimly) all evening; it lights up when its helper is in the agent's context
      if (file) claim(f, { x: wx0, y: 0.95, w: wx1 - wx0, h: gH - 2.3 }, file, 0.4);
      awning(p, x0 - 0.05, x1 + 0.05, gH - 1.1, col, PAPER, 0.55);
      // the shop's name, painted on its fascia
      p.rect(x0, gH - 1.0, x1, gH - 0.2, i % 2 ? DEEP : PAPER, 1);
      if (name) p.text(name, (x0 + x1) / 2, gH - 0.6, 0.34, { font: "body", color: i % 2 ? CANDLE : INK, maxW: x1 - x0 - 0.3, glow: i % 2 ? "sign" : null });
      if (i % 5 === 2) R.pumpkin(p, (x0 + x1) / 2 + 0.6, 0.5, 0.42, r);
      if (i % 7 === 4) R.blackCat(p, x0 + 0.5, 0.5, 0.45);
    }
    // vertical signs and lanterns overhead
    for (let x = 7; x < f.W - 4; x += r.range(14, 22)) vsign(p, x, gH + 0.4, 0.8, Math.min(5.5, f.H - gH - 2.2), r.pick(["BOO!", "OPEN", "BAR", "TEA", "SALE", "HEX"]), { bg: r.pick([DEEP, BLOOD, mix(TEAL, INK, 0.3)]), fg: PAPER, accent: r.pick([PUMPKIN, CANDLE]) });
    for (let x = 1; x < f.W - 12; x += r.range(18, 30)) lanternString(p, x, gH + 0.7, x + r.range(7, 11), gH + 0.7, r, { sag: 0.45 });
  },

  // ── lib/defaults : the registry office ──
  registry(p, f, st, r) {
    windows(p, f, st, r, { role: "registry", life: 0.15, shutters: 0.5 });
    ground(f).forEach((w, i) => {
      win(p, w.x, w.y, w.w, w.h, { lit: true, content: "blinds", trim: st.trim }, r);
      p.rr(w.x + w.w / 2 - 0.5, w.y + w.h + 0.18, w.x + w.w / 2 + 0.5, w.y + w.h + 0.62, 0.05, TEAL, 1);
      p.text(`No.${i + 1}`, w.x + w.w / 2, w.y + w.h + 0.4, 0.28, { font: "body", color: PAPER, glow: "sign" });
    });
    for (const d of f.doors) door(p, d.x, d.y + 0.5, d.w, d.h - 0.4, mix(TEAL, INK, 0.35), { number: "1A" });
    // the office's name in brass letters, a notice board of forms
    p.rect(0.6, f.H - 1.45, f.W - 0.6, f.H - 0.7, INK, 1);
    p.text(f.sub ?? "REGISTRY OFFICE", f.W / 2, f.H - 1.07, 0.48, { color: CANDLE, glow: "sign", maxW: f.W - 2 });
    const nx = f.notice ?? 0.9, ny = 1.0;
    p.rect(nx, ny, nx + 2.4, ny + 1.6, WOOD, 1);
    p.rect(nx + 0.1, ny + 0.1, nx + 2.3, ny + 1.5, mix(PUMPKIN, PAPER, 0.5), 0.6);
    for (let i = 0; i < 4; i++) {
      const fx = nx + 0.18 + (i % 2) * 1.1, fy = ny + 0.18 + Math.floor(i / 2) * 0.68;
      p.rect(fx, fy, fx + 0.95, fy + 0.58, PAPER, 0.6);
      p.strokes([0, 1, 2].map((k) => [fx + 0.1, fy + 0.42 - k * 0.12, fx + 0.8, fy + 0.42 - k * 0.12]), 1, INK, 0.5);
      p.ell(fx + 0.47, fy + 0.54, 0.03, 0.03, BLOOD, 0);
    }
    p.text(f.signs?.[0] ?? "FORMS", nx + 1.2, ny + 1.75, 0.22, { color: INK, maxW: 2.3 });
    p.rr(f.W - 2.1, 1.2, f.W - 0.8, 1.7, 0.06, DEEP, 0.8);
    p.text(f.signs?.[1] ?? "TAKE A NUMBER", f.W - 1.45, 1.45, 0.13, { font: "body", color: CANDLE, glow: "sign", maxW: 1.2 });
  },

  // ── lib/cancel : the shuttered shop, CLOSED ──
  closed(p, f, st, r) {
    for (const w of upper(f)) win(p, w.x, w.y, w.w, w.h, { lit: r.chance(0.04), content: r.pick(MOODS.closed), trim: st.trim, boarded: r.chance(0.35), cobweb: r.chance(0.35), stain: true }, r);
    // the words: short ones on the cards and flyers, long ones in the faded advert on the brick
    const all = f.signs?.length ? f.signs : [f.sub ?? "CLOSED"];
    const short = all.filter((x) => [...x].length < 12), long = all.filter((x) => [...x].length >= 12);
    const words = short.length ? short : ["CLOSED", "CANCELLED", "SORRY", "VOID"];
    const n = Math.max(1, Math.round(f.W / 5));
    for (let i = 0; i < n; i++) {
      const x0 = (i * f.W) / n + 0.35, x1 = ((i + 1) * f.W) / n - 0.35;
      shutter(p, x0, 0.55, x1, f.groundH - 0.8, r, { closed: r.chance(0.75), text: r.pick([words[0], ...words.slice(0, 3)]) });
    }
    // the shop's own board, dead neon and all
    const bx = f.W * 0.3, bw = Math.min(16, f.W * 0.4);
    signboard(p, bx, f.groundH - 0.55, bw, 1.3, [f.sub ?? "SORRY, WE'RE CLOSED"], { accent: BLOOD, bg: PAPER, fg: BLOOD });
    const ox = f.W * 0.78;
    p.rr(ox, f.groundH + 0.3, ox + 2.6, f.groundH + 1.3, 0.1, INK, 1);
    p.text("OPEN", ox + 1.3, f.groundH + 0.8, 0.62, { color: mix(BLOOD, PAPER, 0.15) });
    p.line([[ox + 0.5, f.groundH + 1.3], [ox + 0.9, f.groundH + 0.4]], 3, BLOOD);
    for (let i = 0; i < 5; i++) {
      const x = r.range(2, f.W - 2), y = r.range(f.groundH + 0.2, f.groundH + 1.6), a = r.range(-0.25, 0.25);
      p.c.save();
      p.c.translate(x, y);
      p.c.rotate(a);
      p.rect(-0.55, -0.4, 0.55, 0.4, PAPER, 0.8);
      p.c.restore();
      p.text(r.pick([words[1] ?? words[0], words[3] ?? words[0], words[0]]), x, y, 0.2, { color: BLOOD, rot: a, maxW: 1.0 });
    }
    tombstones(p, 1, Math.min(f.W - 1, 9), 0.55, r);
    fence(p, 0.8, Math.min(f.W - 1, 9.3), 0.55, 0.9);
    // a ghost sign: an old painted advert, faded into the brick above the windows
    const top = Math.max(...upper(f).map((w) => w.y + w.h), f.groundH + 1);
    if (f.H - top > 2.6 && f.main !== false && long.length) {
      const gy = top + 0.6, gh = Math.min(3.2, f.H - top - 1.4), gw = Math.min(f.W * 0.7, 40), gx = (f.W - gw) / 2;
      const c = p.c;
      c.save();
      c.globalAlpha = 0.5;
      p.rect(gx, gy, gx + gw, gy + gh, mix(PAPER, st.wall, 0.45), 0);
      p.rect(gx + 0.25, gy + 0.25, gx + gw - 0.25, gy + gh - 0.25, null, 0.6);
      c.restore();
      p.text(long[0], f.W / 2, gy + gh * (long[1] ? 0.62 : 0.5), gh * 0.36, { color: rgba(BLOOD, 0.55), maxW: gw - 1 });
      if (long[1]) p.text(long[1], f.W / 2, gy + gh * 0.24, gh * 0.16, { font: "body", color: rgba(DEEP, 0.6), maxW: gw - 2 });
      R.ghostPeek(p, gx + gw - 0.4, gy + gh * 0.55, gh * 0.8, -1);
    }
  },

  // ── lib/platform : the node wing and the browser wing ──
  wings(p, f, st, r) {
    const mid = f.W / 2;
    wall(p, mid, 0.55, f.W, f.H - 0.6, mix(WALLS[1], WALLS[0], 0.35), "tile", r);
    p.rect(mid - 0.45, 0, mid + 0.45, f.H, PAPER, 1);
    const node = (w) => w.x + w.w / 2 < mid;
    windows(p, f, st, r, { role: "wings", filter: node, moods: ["screens", "blinds", "plain"], life: 0.1 });
    windows(p, f, st, r, { role: "wings", filter: (w) => !node(w), moods: ["curtains", "screens", "pumpkin", "ghost", "plain"], life: 0.14, trim: PAPER });
    for (const w of upper(f)) {
      if (node(w)) {
        // server lights under the node windows
        for (let i = 0; i < 5; i++) {
          p.ell(w.x + 0.15 + i * 0.2, w.y - 0.32, 0.045, 0.045, i % 2 ? TEAL : mix(TEAL, PAPER, 0.5), 0.4);
          p.glowEll("sign", w.x + 0.15 + i * 0.2, w.y - 0.32, 0.06, 0.06, 1);
        }
      } else {
        // the browser chrome: a title bar, three dots
        p.rr(w.x - 0.12, w.y + w.h + 0.06, w.x + w.w + 0.12, w.y + w.h + 0.34, 0.05, DEEP, 0.8);
        [BLOOD, CANDLE, TEAL].forEach((c, i) => p.ell(w.x + 0.06 + i * 0.16, w.y + w.h + 0.2, 0.05, 0.05, c, 0));
      }
    }
    for (const w of ground(f)) win(p, w.x, w.y, w.w, w.h, { lit: r.chance(0.4), content: node(w) ? "screens" : "curtains", trim: st.trim }, r);
    for (const [x, t, c] of [[mid * 0.5, f.signs?.[0] ?? "NODE WING", TEAL], [mid * 1.5, f.signs?.[1] ?? "BROWSER WING", PUMPKIN]]) {
      p.rr(x - 4, f.groundH - 0.7, x + 4, f.groundH + 0.4, 0.1, INK, 1);
      p.text(t, x, f.groundH - 0.15, 0.7, { color: c, glow: "sign", maxW: 7.4 });
    }
    p.rr(mid - 2.6, f.H - 1.6, mid + 2.6, f.H - 0.7, 0.08, PAPER, 1);
    p.text(f.label ?? "lib/platform", mid, f.H - 1.15, 0.5, { color: INK, maxW: 4.8 });
  },

  // ── lib/env : one tiny kiosk on a long, sleeping street front ──
  kiosk(p, f, st, r) {
    windows(p, f, st, r, { role: "kiosk", life: 0.06, files: false, shutters: 0.2 });
    for (const w of ground(f)) win(p, w.x, w.y, w.w, w.h, { lit: false, content: r.pick(["web", "plain", "boxes"]), trim: st.trim, boarded: r.chance(0.3) }, r);
    const kx = f.kiosk ?? f.W / 2;
    p.rect(kx - 2.4, 0.5, kx + 2.4, 3.6, BLOOD, 1);
    p.rect(kx - 2.4, 0.5, kx + 2.4, 1.3, dk(BLOOD, 0.75), 1);
    win(p, kx - 2.0, 1.45, 4.0, 1.5, { lit: true, content: "candles", trim: PAPER, sill: false }, r);
    if (f.files?.length && f.main !== false) claim(f, { x: kx - 2.0, y: 1.45, w: 4.0, h: 1.5 }, f.files[0], 0.45);
    for (let i = 0; i < 6; i++) p.rect(kx - 2.2 + i * 0.72, 0.62, kx - 1.6 + i * 0.72, 1.18, i % 2 ? PAPER : CANDLE, 0.6);
    awning(p, kx - 2.7, kx + 2.7, 3.9, PUMPKIN, PAPER, 0.6);
    p.rr(kx - 1.1, 3.95, kx + 1.1, 4.6, 0.06, INK, 1);
    p.text(f.sub ?? "KIOSK", kx, 4.27, 0.38, { color: CANDLE, glow: "sign", maxW: 2.0 });
    R.pumpkin(p, kx + 2.9, 0.5, 0.5, r);
    R.candle(p, kx - 2.8, 0.5, 0.12, 0.35, r);
    R.blackCat(p, kx - 3.4, 0.5, 0.5);
  },

  // ── tests/* : labs and a clinic ──
  lab(p, f, st, r) {
    windows(p, f, st, r, { role: f.role ?? "lab", life: 0.16, acRate: 0.2 });
    const gH = f.groundH, cx = f.W / 2, dw = Math.min(4.4, f.W * 0.4);
    win(p, cx - dw / 2, 0.75, dw, gH - 1.9, { lit: true, content: "tubes", trim: DEEP, panes: [3, 1], sill: false }, r);
    p.rect(cx - dw / 2 - 0.5, gH - 1.0, cx + dw / 2 + 0.5, gH - 0.35, PAPER, 1);
    p.text(f.sub ?? "TEST LAB", cx, gH - 0.67, 0.38, { font: "body", color: DEEP, maxW: dw + 0.8 });
    for (const s of [-1, 1]) {
      const x0 = s < 0 ? 0.5 : cx + dw / 2 + 0.7, x1 = s < 0 ? cx - dw / 2 - 0.7 : f.W - 0.5;
      if (x1 - x0 > 1.4) win(p, x0, 1.0, x1 - x0, gH - 2.4, { lit: r.chance(0.6), content: "tubes", trim: st.trim, panes: [Math.max(1, Math.round((x1 - x0) / 1.2)), 1] }, r);
    }
    // the emblem: a flask, or a red cross for the clinic
    const ex = f.W - 1.3, ey = gH + 0.9;
    p.ell(ex, ey, 0.65, 0.65, PAPER, 1);
    if (f.role === "clinic") {
      p.rect(ex - 0.42, ey - 0.13, ex + 0.42, ey + 0.13, BLOOD, 0);
      p.rect(ex - 0.13, ey - 0.42, ex + 0.13, ey + 0.42, BLOOD, 0);
      p.glowEll("sign", ex, ey, 0.6, 0.6, 0.6);
    } else {
      p.poly([[ex - 0.1, ey + 0.4], [ex + 0.1, ey + 0.4], [ex + 0.1, ey + 0.15], [ex + 0.36, ey - 0.35], [ex - 0.36, ey - 0.35], [ex - 0.1, ey + 0.15]], TEAL, 0.8);
      p.glowEll("sign", ex, ey, 0.5, 0.5, 0.5);
    }
  },

  // ── tests/smoke/* : a little factory ──
  factory(p, f, st, r) {
    for (const w of upper(f)) {
      const file = nextFile(f);
      if (file) claim(f, w, file);
      win(p, w.x, w.y, w.w, w.h, { lit: !!file || r.chance(0.22), content: r.pick(MOODS.factory), trim: st.trim, panes: [Math.max(2, Math.round(w.w / 0.5)), Math.max(2, Math.round(w.h / 0.55))], stain: true }, r);
    }
    const gH = f.groundH, dw = Math.min(5, f.W * 0.38);
    shutter(p, 0.8, 0.55, 0.8 + dw, gH - 0.5, r, { closed: false });
    // a hazard stripe along the base
    const c = p.c;
    c.save();
    c.beginPath();
    c.rect(0, 0, f.W, 0.55);
    c.clip();
    for (let x = -1; x < f.W + 1; x += 0.6) p.poly([[x, 0], [x + 0.3, 0], [x + 0.62, 0.55], [x + 0.32, 0.55]], PUMPKIN, 0);
    c.restore();
    door(p, dw + 1.8, 0.55, 1.1, 2.2, DEEP, { lamp: true });
    pipe(p, f.W - 0.5, 0.55, f.H - 0.6);
    pipe(p, 0.35, gH, f.H - 0.6);
    const gx = dw + 2.35, gy = gH - 0.2;
    p.path((cc) => {
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2, rr = i % 2 ? 0.42 : 0.56;
        cc[i ? "lineTo" : "moveTo"](gx + Math.cos(a) * rr, gy + Math.sin(a) * rr);
      }
      cc.closePath();
    }, CANDLE, 1);
    p.ell(gx, gy, 0.16, 0.16, st.wall, 0.8);
    p.text(f.sub ?? "SMOKE WORKS", f.W / 2 + 1.5, gH - 0.6, 0.42, { color: PAPER, outline: 0.08, maxW: f.W * 0.5 });
  },

  // ── tests/browser : an internet café, open all night ──
  cafe(p, f, st, r) {
    for (const w of upper(f)) {
      const file = nextFile(f);
      if (file) claim(f, w, file);
      win(p, w.x, w.y, w.w, w.h, { lit: !!file || r.chance(0.35), content: "screens", trim: DEEP, mullion: false }, r);
    }
    const gH = f.groundH;
    win(p, 0.6, 0.75, f.W - 3.4, gH - 1.95, { lit: true, content: "screens", trim: DEEP, sill: false }, r);
    door(p, f.W - 2.3, 0.55, 1.4, 2.4, mix(TEAL, INK, 0.4), { lamp: false });
    vsign(p, f.W - 1.25, gH + 0.2, 0.9, Math.min(5.2, f.H - gH - 1.8), f.signs?.[0] ?? "NET24", { bg: INK, fg: mix(TEAL, PAPER, 0.45), accent: TEAL });
    p.rr(0.6, gH - 1.0, f.W - 2.4, gH - 0.3, 0.08, INK, 1);
    p.text(f.sub ?? "NET CAFÉ  ·  OPEN ALL NIGHT", (f.W - 1.8) / 2, gH - 0.65, 0.42, { color: mix(TEAL, PAPER, 0.5), glow: "sign", maxW: f.W - 3.6 });
  },

  // ── tests/module/cjs and esm : twin apartment blocks ──
  apartment(p, f, st, r) {
    for (const w of upper(f)) {
      const file = nextFile(f);
      if (file) claim(f, w, file);
      win(p, w.x, w.y, w.w, w.h, { lit: !!file || r.chance(0.13), content: r.pick(MOODS.apartment), trim: st.trim, sill: false }, r);
      // a balcony with its rail, laundry, a pumpkin
      const bx0 = w.x - 0.4, bx1 = w.x + w.w + 0.4, by = w.y - 0.08;
      p.wash(bx0, by, bx1, by - 0.6, 0.3, "down");
      if (r.chance(0.35)) {
        const ly = w.y + w.h - 0.15;
        p.line([[bx0 + 0.1, ly], [bx1 - 0.1, ly]], 1.2);
        for (let u = bx0 + 0.25; u < bx1 - 0.6; u += r.range(0.45, 0.7)) p.rect(u, ly - r.range(0.35, 0.55), u + 0.32, ly, r.pick([PAPER, PUMPKIN, TEAL, WALLS[3], CANDLE]), 0.6);
      }
      if (f.rail === "bars") {
        const segs = [];
        for (let u = bx0 + 0.08; u < bx1; u += 0.13) segs.push([u, by + 0.12, u, by + 0.95]);
        p.strokes(segs, 1.6);
        p.rect(bx0, by + 0.92, bx1, by + 1.0, DEEP, 0.6);
      } else p.rect(bx0, by + 0.12, bx1, by + 0.92, mix(PAPER, st.wall, 0.4), 1);
      p.rect(bx0 - 0.05, by, bx1 + 0.05, by + 0.14, mix(PAPER, WALLS[4], 0.25), 0.8);
      if (r.chance(0.15)) R.pumpkin(p, bx1 - 0.5, by + 1.0, 0.36, r);
      if (r.chance(0.3) && bx1 + 1.0 < f.W) ac(p, bx1 + 0.15, w.y + 0.2);
    }
    const cx = f.W / 2;
    door(p, cx - 0.95, 0.55, 1.9, 2.5, DEEP, { lamp: true });
    p.rect(cx - 1.7, 3.2, cx + 1.7, 3.62, PAPER, 1);
    p.text(f.sub ?? "HEIGHTS", cx, 3.41, 0.27, { font: "body", color: DEEP, maxW: 3.2 });
    for (let i = 0; i < 6; i++) p.rect(cx + 1.4 + (i % 3) * 0.32, 1.1 + Math.floor(i / 3) * 0.32, cx + 1.68 + (i % 3) * 0.32, 1.38 + Math.floor(i / 3) * 0.32, WALLS[4], 0.6);
    for (let x = 0.6; x < f.W - 1.6; x += 3.4) if (Math.abs(x + 0.8 - cx) > 2.6) win(p, x, 1.2, 1.6, 1.5, { lit: r.chance(0.3), content: r.pick(MOODS.apartment), trim: st.trim }, r);
  },

  // ── docs/* : the library, and its branches ──
  library(p, f, st, r) {
    const xs = [...new Set(f.wins.map((w) => Math.round((w.x + w.w / 2) * 2) / 2))].sort((a, b) => a - b);
    const pil = mix(st.wall, PAPER, 0.22);
    for (let i = 0; i <= xs.length; i++) {
      const x = i === 0 ? 0.4 : i === xs.length ? f.W - 0.4 : (xs[i - 1] + xs[i]) / 2;
      p.rect(x - 0.26, 0.55, x + 0.26, f.H - 0.9, pil, 1);
    }
    windows(p, f, st, r, { role: "library", arch: true, life: 0.18 });
    const cx = f.W / 2;
    win(p, cx - 1.15, 2.75, 2.3, 1.35, { lit: true, content: "books", arch: true, trim: PAPER, sill: false }, r);
    door(p, cx - 1.15, 0.55, 2.3, 2.1, mix(WOOD, BLOOD, 0.35), { lamp: false });
    for (const s of [-1, 1]) {
      const lx = cx + s * 1.75;
      p.rect(lx - 0.05, 2.2, lx + 0.05, 2.6, INK, 0);
      p.rr(lx - 0.16, 1.75, lx + 0.16, 2.2, 0.04, CANDLE, 0.8);
      p.glowRect("candle", lx - 0.16, 1.75, lx + 0.16, 2.2, 1);
      p.halo("candle", lx, 1.97, 0.8, 0.35);
    }
    p.text(f.sub ?? "LIBRARY", cx, f.groundH - 0.25, 0.48, { color: PAPER, outline: 0.07, maxW: f.W - 1.5 });
    if (f.flag) {
      // the branch's colours, on a short pole
      const fx = f.W - 1.2, fy = f.groundH + 1.2;
      p.line([[fx - 0.8, fy - 0.6], [fx + 0.4, fy + 0.6]], 3, WOOD_DK);
      const c = p.c;
      c.save();
      c.translate(fx + 0.4, fy + 0.6);
      c.rotate(-0.2);
      f.flag.forEach((col, i) => p.rect(0, -0.25 * (i + 1), 1.1, -0.25 * i, col, 0.6));
      c.restore();
    }
    // a book cart on the pavement
    const bx = 0.8;
    p.rect(bx, 0.85, bx + 1.6, 0.95, WOOD_DK, 0.8);
    CONTENT.books(p, bx + 0.05, 0.95, 1.5, 0.75, true, r);
    p.ell(bx + 0.25, 0.7, 0.13, 0.13, INK, 0);
    p.ell(bx + 1.35, 0.7, 0.13, 0.13, INK, 0);
  },

  archive(p, f, st, r) {
    windows(p, f, st, r, { role: "archive", life: 0.08 });
    const cx = f.W / 2;
    door(p, cx - 0.85, 0.55, 1.7, 2.5, DEEP, { lamp: true });
    p.rect(cx - 2.3, 3.2, cx + 2.3, 3.85, PAPER, 1);
    p.text(f.signs?.[0] ?? "{ ARCHIVE }", cx, 3.52, 0.4, { color: DEEP, maxW: 4.2 });
    for (const s of [-1, 1]) win(p, cx + s * 3.0 - 0.8, 0.95, 1.6, 1.9, { lit: false, content: "boxes", trim: st.trim, boarded: s > 0 }, r);
  },

  showroom(p, f, st, r) {
    const gH = f.groundH;
    windows(p, f, st, r, { role: "showroom", life: 0.3, mullion: false });
    const n = Math.max(1, Math.floor((f.W - 1) / 4.6));
    for (let i = 0; i < n; i++) {
      const x0 = 0.6 + i * ((f.W - 1.2) / n), w = (f.W - 1.2) / n - 0.5;
      win(p, x0, 0.75, w, gH - 1.5, { lit: true, content: r.pick(["pumpkin", "bottles", "lamp"]), trim: INK, sill: false }, r);
      p.c.fillStyle = rgba(CANDLE, 0.25);
      p.c.beginPath();
      p.c.moveTo(x0 + w / 2 - 0.1, gH - 0.8);
      p.c.lineTo(x0 + w / 2 + 0.1, gH - 0.8);
      p.c.lineTo(x0 + w * 0.85, 0.8);
      p.c.lineTo(x0 + w * 0.15, 0.8);
      p.c.fill();
    }
    for (let x = 1.2, i = 0; x < f.W - 1; x += 3.2, i++) {
      p.line([[x, f.H - 1.1], [x, f.H - 1.5]], 1.4);
      p.rect(x - 0.45, f.H - 3.8, x + 0.45, f.H - 1.5, i % 2 ? PLUM : PUMPKIN, 1);
      R.bat(p, x, f.H - 2.6, 0.26, INK);
    }
    p.text(f.sub ?? "SHOWROOM", f.W / 2, gH - 0.35, 0.5, { color: PAPER, outline: 0.08, maxW: f.W - 2 });
  },

  toyshop(p, f, st, r) {
    for (let i = 0; i < f.W * (f.H - f.groundH) * 0.2; i++) p.ell(r.range(0, f.W), r.range(f.groundH, f.H - 1), 0.1, 0.1, mix(st.wall, PAPER, 0.35), 0);
    windows(p, f, st, r, { role: "toyshop", life: 0.2, trim: CANDLE, shutters: 0.4 });
    const gH = f.groundH;
    win(p, 0.6, 0.85, f.W - 3.6, gH - 2.1, { lit: true, content: "pumpkin", trim: TEAL, sill: false, panes: [3, 1] }, r);
    awning(p, 0.3, f.W - 2.7, gH - 0.9, TEAL, CANDLE, 0.6);
    door(p, f.W - 2.4, 0.55, 1.5, 2.4, PUMPKIN, { lamp: false });
    for (let i = 0; i < 3; i++) {
      const bx = f.W - 2.6 + i * 0.45, by = gH + 0.3 + i * 0.38;
      p.line([[f.W - 2.2, 2.9], [bx, by]], 1.2);
      p.ell(bx, by + 0.3, 0.24, 0.3, [PUMPKIN, TEAL, CANDLE][i], 0.8);
    }
    p.text(f.sub ?? "TOYS", (f.W - 2.4) / 2, gH - 0.45, 0.44, { color: PAPER, outline: 0.08, maxW: f.W - 4 });
  },

  printshop(p, f, st, r) {
    windows(p, f, st, r, { role: "printshop", life: 0.15, acRate: 0.3 });
    const gH = f.groundH;
    win(p, 0.6, 0.85, f.W * 0.55, gH - 2.0, { lit: true, content: "boxes", trim: PAPER, panes: [3, 1], sill: false }, r);
    door(p, f.W * 0.55 + 1.2, 0.55, 1.2, 2.4, DEEP, { lamp: true });
    for (let i = 0; i < 4; i++) {
      const px = f.W * 0.55 + 2.9 + (i % 2) * 1.1, py = 0.9 + Math.floor(i / 2) * 1.35;
      if (px + 1 > f.W) continue;
      p.rect(px, py, px + 0.9, py + 1.15, i % 2 ? PAPER : CANDLE, 0.8);
      if (i === 0) R.ghostPeek(p, px + 0.45, py + 0.6, 0.6, 1);
      else p.strokes([0, 1, 2, 3].map((k) => [px + 0.12, py + 0.3 + k * 0.2, px + 0.78, py + 0.3 + k * 0.2]), 1.2, DEEP, 0.7);
    }
    p.text(f.sub ?? "PRINT SHOP", f.W * 0.3, gH - 0.5, 0.42, { color: PAPER, outline: 0.08, maxW: f.W * 0.55 });
  },
};
ROLES.clinic = (p, f, st, r) => {
  f.role = "clinic";
  ROLES.lab(p, f, st, r);
};
ROLES.office = (p, f, st, r) => windows(p, f, st, r, { role: "office", life: 0.1, panes: [2, 1] });
ROLES.shop = ROLES.apartment;
ROLES.tower = ROLES.office;

// ───────────────────────── templates: walls nobody needs to read ─────────────────────────
export const TEMPLATE = { w: 12, h: 46.2, ground: 4.4, floor: 3.8 };
const templates = new Map();

/**
 * A strip 12 m wide and 48 m tall that tiles sideways (and upward, for the tallest): the street
 * floor at the bottom, then floors of windows, a few of them lit. `k` sets the detail.
 */
export function templateMaterial(kind, { k = 12 } = {}) {
  const key = `${kind}:${k}`;
  if (templates.has(key)) return templates.get(key);
  const p = paintTemplate(kind, k);
  const m = paintedMaterial({ map: texture(p.canvas, { repeat: true }), mask: texture(p.mask, { data: true, repeat: true }), name: `Template:${kind}` });
  m.userData.shared = true; // cached: shared by every building that uses it
  templates.set(key, m);
  return m;
}

/** The template painting itself: a painter over a canvas 12 m × 46.2 m at k px per metre. */
function paintTemplate(kind, k) {
  const key = `${kind}:${k}`;
  const { w: W, h: H, ground: gH, floor: fH } = TEMPLATE;
  const st = STYLE[kind] ?? STYLE.apartment;
  const r = rng(hashStr(key));
  const p = canvasPainter(W, H, { k, ms: 0.5 });
  wall(p, 0, 0, W, H, st.wall, st.tex, r);
  const moods = MOODS[kind] ?? MOODS.apartment;
  const bays = kind === "tower" ? 4 : 3;
  const bw = W / bays;
  for (let y = gH; y < H - fH + 0.1; y += fH) {
    p.rect(0, y - 0.06, W, y + 0.06, mix(st.wall, PAPER, 0.3), 0.6);
    for (let i = 0; i < bays; i++) {
      const cx = (i + 0.5) * bw;
      const lit = r.chance(kind === "tower" ? 0.08 : 0.11);
      if (kind === "tower") win(p, cx - bw / 2 + 0.15, y + 0.75, bw - 0.3, 2.3, { lit, content: r.pick(moods), trim: st.trim, sill: false, mullion: false }, r);
      else if (kind === "office") win(p, cx - bw / 2 + 0.35, y + 0.85, bw - 0.7, 2.2, { lit, content: r.pick(moods), trim: st.trim, sill: false, panes: [2, 1] }, r);
      else if (kind === "factory") win(p, cx - 1.4, y + 0.6, 2.8, 2.5, { lit, content: r.pick(moods), trim: st.trim, panes: [4, 3], stain: true }, r);
      else if (kind === "library") win(p, cx - 0.95, y + 0.45, 1.9, 2.9, { lit, content: r.pick(moods), trim: st.trim, arch: true }, r);
      else {
        win(p, cx - 1.05, y + 0.8, 2.1, 2.2, { lit, content: r.pick(moods), trim: st.trim, stain: r.chance(0.3), shutters: r.chance(0.15) ? r.pick(FABRIC) : null, box: r.chance(0.15) ? WOOD : null }, r);
        if (kind === "apartment" && r.chance(0.5)) {
          p.rect(cx - 1.5, y + 0.65, cx + 1.5, y + 1.4, mix(PAPER, st.wall, 0.45), 1);
          p.rect(cx - 1.55, y + 0.58, cx + 1.55, y + 0.7, mix(PAPER, WALLS[4], 0.25), 0.8);
        } else if (r.chance(0.25)) ac(p, cx + 1.15, y + 0.55);
      }
    }
    if (r.chance(0.07)) bunting(p, 0.2, W - 0.2, y + fH - 0.25, 0.4);
    if (r.chance(0.06)) R.bat(p, r.range(1, W - 1), y + 2.6, 0.25, INK, 0.3);
  }
  // the street floor: shops, shutters, a door
  p.rect(0, 0, W, 0.5, mix(st.wall, INK, 0.38), 1);
  if (kind === "shop" || kind === "apartment" || kind === "office") {
    for (let i = 0; i < 3; i++) {
      const x0 = i * 4 + 0.25, x1 = (i + 1) * 4 - 0.25;
      if (r.chance(0.35)) shutter(p, x0, 0.5, x1, gH - 0.7, r, { closed: r.chance(0.5) });
      else {
        win(p, x0 + 0.1, 0.8, x1 - x0 - 0.2, gH - 2.1, { lit: r.chance(0.5), content: r.pick(MOODS.shop), trim: DEEP, sill: false }, r);
        awning(p, x0, x1, gH - 0.85, r.pick([PUMPKIN, TEAL, BLOOD, PLUM]), PAPER, 0.55);
      }
    }
  } else for (let i = 0; i < 3; i++) win(p, 0.6 + i * 4, 1.0, 2.8, 2.0, { lit: r.chance(0.3), content: r.pick(moods), trim: st.trim, panes: [2, 1] }, r);
  p.rect(0, gH - 0.1, W, gH + 0.1, mix(st.wall, INK, 0.3), 0.8);
  return p;
}

/**
 * Every template wall in one atlas, so the district's walls and massing are one material: each
 * kind a column (its edges padded with its own wrap, for the mips), and a white patch the massing's
 * vertex colours paint through. `region(kind)` → [u0, v0, du, dv] for a vertex's `aTile`; the wall's
 * uv counts tiles (12 m across, 46.2 m up), as it did with the repeating template.
 *   wallAtlas().material      lit, building codes (BSTATE): the district
 *   wallAtlas().mistMaterial  the same walls sunk into the mist: the filler blocks
 */
export const WALL_KINDS = ["apartment", "office", "shop", "lab", "factory", "library", "tower"];
let wallAtlasCache = null;
export function wallAtlas({ k = 12 } = {}) {
  if (wallAtlasCache) return wallAtlasCache;
  const pad = 6, ms = 0.5;
  const pw = Math.ceil(TEMPLATE.w * k), ph = Math.ceil(TEMPLATE.h * k);
  const colW = pw + 2 * pad;
  const W = WALL_KINDS.length * colW + 16, H = ph + 2 * pad;
  const cv = Object.assign(document.createElement("canvas"), { width: W, height: H });
  const mv = Object.assign(document.createElement("canvas"), { width: Math.ceil(W * ms), height: Math.ceil(H * ms) });
  const c = cv.getContext("2d"), m = mv.getContext("2d");
  m.fillStyle = "#000";
  m.fillRect(0, 0, mv.width, mv.height);
  const regions = {};
  WALL_KINDS.forEach((kind, i) => {
    const p = paintTemplate(kind, k);
    const x = i * colW + pad;
    for (const [ctx, src, s] of [[c, p.canvas, 1], [m, p.mask, ms]]) {
      const sw = src.width, sh = src.height, X = Math.round(x * s), Y = Math.round(pad * s), P = Math.round(pad * s), w = Math.round(pw * s), h = Math.round(ph * s);
      ctx.drawImage(src, X, Y, w, h);
      // the pads: the column wraps sideways (left pad from its right edge and back); top and bottom rows stretch
      ctx.drawImage(src, sw - P, 0, P, sh, X - P, Y, P, h);
      ctx.drawImage(src, 0, 0, P, sh, X + w, Y, P, h);
      ctx.drawImage(ctx.canvas, X - P, Y, w + 2 * P, 1, X - P, 0, w + 2 * P, Y);
      ctx.drawImage(ctx.canvas, X - P, Y + h - 1, w + 2 * P, 1, X - P, Y + h, w + 2 * P, P);
    }
    regions[kind] = [x / W, 1 - (pad + ph) / H, pw / W, ph / H];
  });
  // the white patch: massing colours come from its vertices
  const wx = WALL_KINDS.length * colW;
  c.fillStyle = "#fff";
  c.fillRect(wx, 0, 16, 16);
  const white = [(wx + 8) / W, 1 - 8 / H, 0, -1];
  const map = texture(cv), mask = texture(mv, { data: true });
  const material = paintedMaterial({ map, mask, vertexColors: true, tile: true, bstate: true, name: "District:walls" });
  material.userData.shared = true;
  const mistMat = paintedMaterial({ map, mask, vertexColors: true, tile: true, mist: true, name: "District:mist" });
  mistMat.userData.shared = true;
  return (wallAtlasCache = { material, mistMaterial: mistMat, region: (kind) => regions[kind] ?? regions.office, white, canvas: cv });
}

/** The same template painting with a building's own life: its windows go dark when it is unused. */
export function templateVariant(kind, { k = 12, level = null, alive = null, name = null } = {}) {
  const base = templateMaterial(kind, { k });
  return paintedMaterial({ map: base.map, mask: base.userData.u.uPMask.value, level, alive, name: name ?? `Template:${kind}:own` });
}
