/*
 * Painted rooms. Every room's walls, floor and ceiling are one canvas, painted like an anime
 * background: flat fills, a cel shadow tone, ink line work about 3 px at 512 px per 5 m.
 * Two half-size mask canvases ride along for the shader:
 *   mask 1  r: the lamp (bulb, shade mouth, halo)   g: the monitor (screen, code lines)   b: window glass
 *   mask 2  r: candles and jack-o'-lanterns, which burn through a blackout
 * The rule notices are painted on their own paper canvases, with whole, torn and stamped variants:
 * a strip of orange tape for each compaction a notice came through, a RESTORED stamp for each
 * restore, and a red-pencil strike-through (with its own timing map) for the words a paraphrase
 * dropped. A rule Kiro reloads (steering, spec) is a carved stone plaque instead (paintPlaque),
 * with a dissolve map for turning a notice to stone in place.
 */

export const K = 102.4; // px per metre on the back wall (512 px per 5 m)
const LW = 3; // ink line, px at K

// ───────────────────────── palette (shared with the exteriors) ─────────────────────────
export const INK = "#0b0610";
export const WALLS = ["#8f7fb3", "#5b4a7d", "#3a2a50", "#b98ca0", "#6c6a86"];
export const PAPER = "#f3e7d3";
export const PUMPKIN = "#ff6a1c", CANDLE = "#ffc861", TEAL = "#3f8f8f", BLOOD = "#c8231f";
export const WIN_LIT = "#ffb347", WIN_DARK = "#1d1230";

const hex2 = (h) => {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const toHex = (a) => "#" + a.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("");
export const mix = (a, b, t) => {
  const A = hex2(a), B = hex2(b);
  return toHex(A.map((v, i) => v + (B[i] - v) * t));
};
export const dk = (a, f) => toHex(hex2(a).map((v) => v * f));
export const rgba = (a, alpha) => {
  const [r, g, b] = hex2(a);
  return `rgba(${r},${g},${b},${alpha})`;
};

// derived tones, all mixed from the palette
const WOOD = mix(mix(WALLS[3], PUMPKIN, 0.3), INK, 0.42);
const WOOD_LT = mix(WOOD, PAPER, 0.28);
const WOOD_DK = mix(WOOD, INK, 0.35);
const METAL = mix(WALLS[4], PAPER, 0.25);
const CORK = dk(mix(PUMPKIN, PAPER, 0.55), 0.78);
const CARD = dk(mix(PUMPKIN, PAPER, 0.45), 0.72);
const LEAF = mix(TEAL, INK, 0.25), LEAF_LT = mix(TEAL, PAPER, 0.18), LEAF_DK = mix(TEAL, INK, 0.5);
const PLUM = WALLS[1], DEEP = WALLS[2];
const BOOKS = [TEAL, BLOOD, PUMPKIN, CANDLE, PAPER, WALLS[0], WALLS[1], WALLS[3], DEEP, mix(TEAL, PAPER, 0.4), mix(BLOOD, INK, 0.3), mix(PUMPKIN, INK, 0.35)];
const FABRIC = [TEAL, BLOOD, PLUM, mix(PUMPKIN, INK, 0.2), WALLS[4], mix(TEAL, INK, 0.35)];

// ───────────────────────── random ─────────────────────────
export function rng(seed) {
  let a = seed >>> 0;
  const r = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  r.range = (lo, hi) => lo + (hi - lo) * r();
  r.int = (lo, hi) => Math.floor(lo + (hi - lo + 1) * r());
  r.pick = (arr) => arr[Math.floor(r() * arr.length)];
  r.chance = (p) => r() < p;
  return r;
}

// ───────────────────────── the painter ─────────────────────────
/**
 * Paints in metres, y up. A region of the canvas maps x ∈ [-hw, hw] (mirrored by `flip`) and
 * y ∈ [0, H]. Masks get the same frame at half size.
 * res: the canvas is painted at this share of its full size (k, ox, oy and every pixel measure stay
 * in full-size pixels), so a smaller painting is the same picture, only coarser (CONTRACTS 2i).
 */
export class Painter {
  constructor(ctx, { k = K, ox = 0, oy = 0, hw, H, flip = 1, masks = null, res = 1 }) {
    Object.assign(this, { c: ctx, k, ox, oy, hw, H, flip, masks, res });
    this.reset();
  }
  reset() {
    const { c, k, ox, oy, hw, H, flip } = this;
    const q = this.res ?? 1;
    c.setTransform(flip * k * q, 0, 0, -k * q, (ox + hw * k) * q, (oy + H * k) * q);
    if (this.masks)
      for (const m of this.masks) {
        const km = m.canvas.width / (2 * hw);
        m.setTransform(flip * km, 0, 0, -km, hw * km, H * km);
      }
  }
  px(n) {
    return n / this.k;
  }
  fs(fill, ink) {
    const c = this.c;
    if (fill) {
      c.fillStyle = fill;
      c.fill();
    }
    if (ink) {
      c.lineWidth = this.px(LW * ink);
      c.strokeStyle = INK;
      c.lineJoin = "round";
      c.lineCap = "round";
      c.stroke();
    }
  }
  rect(x0, y0, x1, y1, fill, ink = 1) {
    const c = this.c;
    c.beginPath();
    c.rect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
    this.fs(fill, ink);
  }
  rr(x0, y0, x1, y1, r, fill, ink = 1) {
    const c = this.c;
    c.beginPath();
    const w = Math.abs(x1 - x0), h = Math.abs(y1 - y0);
    c.roundRect(Math.min(x0, x1), Math.min(y0, y1), w, h, Math.max(0, Math.min(r, w / 2, h / 2)));
    this.fs(fill, ink);
  }
  poly(pts, fill, ink = 1, close = true) {
    const c = this.c;
    c.beginPath();
    c.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) c.lineTo(pts[i][0], pts[i][1]);
    if (close) c.closePath();
    this.fs(fill, ink);
  }
  ell(x, y, rx, ry, fill, ink = 1, rot = 0) {
    const c = this.c;
    c.beginPath();
    c.ellipse(x, y, Math.abs(rx), Math.abs(ry), rot, 0, Math.PI * 2);
    this.fs(fill, ink);
  }
  line(pts, w = LW, color = INK, alpha = 1) {
    const c = this.c;
    c.beginPath();
    c.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) c.lineTo(pts[i][0], pts[i][1]);
    c.lineWidth = this.px(w);
    c.strokeStyle = alpha < 1 ? rgba(color, alpha) : color;
    c.lineCap = "round";
    c.lineJoin = "round";
    c.stroke();
  }
  /** soft dark wash, for contact shadows and corners */
  wash(x0, y0, x1, y1, alpha, dir = "up") {
    const c = this.c;
    const g = dir === "up" ? c.createLinearGradient(0, y0, 0, y1) : dir === "down" ? c.createLinearGradient(0, y1, 0, y0) : dir === "right" ? c.createLinearGradient(x0, 0, x1, 0) : c.createLinearGradient(x1, 0, x0, 0);
    g.addColorStop(0, rgba(INK, alpha));
    g.addColorStop(1, rgba(INK, 0));
    c.fillStyle = g;
    c.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
  }
  /**
   * A box seen almost head-on: the front face, plus its top (or bottom) and one side
   * receding toward the room's centre at eye height, so painted furniture has depth.
   */
  box(x0, y0, x1, y1, fill, { d = 0.4, ink = 1, top = null, side = null, eye = this.H * 0.55 } = {}) {
    const f = Math.min(0.22, d * 0.16);
    const back = (x, y) => [x + (0 - x) * f, y + (eye - y) * f];
    if (y1 < eye) this.poly([[x0, y1], [x1, y1], back(x1, y1), back(x0, y1)], top ?? mix(fill, PAPER, 0.22), ink);
    else if (y0 > eye) this.poly([[x0, y0], [x1, y0], back(x1, y0), back(x0, y0)], dk(fill, 0.6), ink);
    if (x1 < -0.05) this.poly([[x1, y0], [x1, y1], back(x1, y1), back(x1, y0)], side ?? dk(fill, 0.72), ink);
    else if (x0 > 0.05) this.poly([[x0, y0], [x0, y1], back(x0, y1), back(x0, y0)], side ?? dk(fill, 0.72), ink);
    this.rect(x0, y0, x1, y1, fill, ink);
  }

  // ── masks ──
  glow(ch, draw) {
    if (!this.masks) return;
    const [mi, col] = { lamp: [0, "255,0,0"], screen: [0, "0,255,0"], sky: [0, "0,0,255"], candle: [1, "255,0,0"] }[ch];
    const m = this.masks[mi];
    m.save();
    m.globalCompositeOperation = "lighter";
    draw(m, (a) => `rgba(${col},${a})`);
    m.restore();
  }
  glowRect(ch, x0, y0, x1, y1, a = 1) {
    this.glow(ch, (m, col) => {
      m.fillStyle = col(a);
      m.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
    });
  }
  glowPoly(ch, pts, a = 1) {
    this.glow(ch, (m, col) => {
      m.beginPath();
      m.moveTo(pts[0][0], pts[0][1]);
      for (const p of pts.slice(1)) m.lineTo(p[0], p[1]);
      m.closePath();
      m.fillStyle = col(a);
      m.fill();
    });
  }
  glowEll(ch, x, y, rx, ry, a = 1) {
    this.glow(ch, (m, col) => {
      m.beginPath();
      m.ellipse(x, y, Math.abs(rx), Math.abs(ry), 0, 0, Math.PI * 2);
      m.fillStyle = col(a);
      m.fill();
    });
  }
  halo(ch, x, y, rad, a = 0.6) {
    if (!(rad > 1e-3)) return; // a prop squeezed to nothing in a tiny room has no halo
    this.glow(ch, (m, col) => {
      const g = m.createRadialGradient(x, y, 0, x, y, rad);
      g.addColorStop(0, col(a));
      g.addColorStop(0.35, col(a * 0.45));
      g.addColorStop(1, col(0));
      m.fillStyle = g;
      m.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    });
  }
  /** a light grain over everything, so flat fills read as paint */
  grain(r, x0, y0, x1, y1, n = 1500) {
    const c = this.c;
    for (let i = 0; i < n; i++) {
      c.fillStyle = r.chance(0.5) ? rgba(INK, 0.05) : rgba(PAPER, 0.05);
      const s = this.px(r.range(1, 2.6));
      c.fillRect(r.range(x0, x1), r.range(y0, y1), s, s);
    }
  }
}

// ───────────────────────── Halloween ─────────────────────────
export function cobweb(p, x, y, sx, size, r) {
  // corner at (x, y) on the ceiling line; the web hangs toward +sx and down
  const c = p.c;
  const n = 6;
  const ends = [];
  for (let i = 0; i < n; i++) {
    const a = (i / (n - 1)) * (Math.PI / 2);
    const len = size * r.range(0.85, 1.1);
    ends.push([Math.cos(a) * sx, -Math.sin(a), len]);
  }
  c.save();
  c.strokeStyle = rgba(PAPER, 0.7);
  c.lineWidth = p.px(1.6);
  for (const [dx, dy, len] of ends) {
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x + dx * len, y + dy * len);
    c.stroke();
  }
  for (let j = 1; j <= 4; j++) {
    const t = j / 4.6;
    c.beginPath();
    for (let i = 0; i < n; i++) {
      const [dx, dy, len] = ends[i];
      const px = x + dx * len * t, py = y + dy * len * t;
      if (!i) c.moveTo(px, py);
      else {
        const [qx, qy, ql] = ends[i - 1];
        const mx = (px + x + qx * ql * t) / 2, my = (py + y + qy * ql * t) / 2;
        c.quadraticCurveTo(x + (mx - x) * 0.82, y + (my - y) * 0.82, px, py);
      }
    }
    c.stroke();
  }
  c.restore();
}

export function spider(p, x, y, len, s = 0.07) {
  p.line([[x, y], [x, y - len]], 1.2, PAPER, 0.7);
  const cy = y - len - s;
  for (const sx of [-1, 1])
    for (let i = 0; i < 4; i++) {
      const a = -0.6 + i * 0.4;
      p.line([[x, cy], [x + sx * s * 1.4 * Math.cos(a), cy + s * Math.sin(a) + s * 0.4], [x + sx * s * 2, cy + s * Math.sin(a) * 1.6 - s * 0.6]], 2, INK);
    }
  p.ell(x, cy, s * 0.7, s * 0.85, INK, 0);
  p.ell(x, cy + s * 0.9, s * 0.45, s * 0.45, INK, 0);
}

/** a bat silhouette: wingspan 2w, centred on (x, y) */
export function bat(p, x, y, w, fill = INK, rot = 0) {
  const pts = [[0, 0.32], [0.09, 0.46], [0.14, 0.3], [0.32, 0.36], [0.6, 0.56], [1, 0.5], [0.86, 0.22], [0.72, 0.02], [0.56, 0.16], [0.42, -0.06], [0.26, 0.08], [0.12, -0.12], [0, -0.3]];
  const all = [...pts, ...pts.slice(1, -1).reverse().map(([a, b]) => [-a, b])];
  const cr = Math.cos(rot), sr = Math.sin(rot);
  p.poly(all.map(([a, b]) => [x + (a * cr - b * sr) * w, y + (a * sr + b * cr) * w]), fill, fill === INK ? 0 : 0.6);
}

export function batGarland(p, rm, r) {
  const { hw, H } = rm;
  const y = H - r.range(0.32, 0.45);
  const x0 = -hw + 0.12, x1 = hw - 0.12;
  const sag = r.range(0.18, 0.32);
  const at = (t) => [x0 + (x1 - x0) * t, y - sag * 4 * t * (1 - t)];
  const pts = [];
  for (let i = 0; i <= 24; i++) pts.push(at(i / 24));
  p.line(pts, 1.8, INK);
  const n = Math.max(5, Math.round((x1 - x0) / 0.45));
  for (let i = 1; i < n; i++) {
    const [bx, by] = at(i / n);
    const orange = i % 3 === 1;
    p.line([[bx, by], [bx, by - 0.08]], 1.4, INK);
    bat(p, bx, by - 0.16, r.range(0.12, 0.16), orange ? PUMPKIN : INK, r.range(-0.2, 0.2));
  }
}

/** a jack-o'-lantern sitting at (x, y); it glows from inside */
export function pumpkin(p, x, y, w, r, carved = true) {
  if (!(w > 0.06)) return;
  const h = w * 0.74;
  const cy = y + h / 2;
  p.ell(x, cy, w / 2, h / 2, PUMPKIN);
  p.ell(x + w * 0.16, cy, w * 0.3, h * 0.46, dk(PUMPKIN, 0.82), 0);
  p.ell(x - w * 0.06, cy, w * 0.3, h * 0.48, null, 0.6);
  p.ell(x + w * 0.1, cy, w * 0.24, h * 0.48, null, 0.6);
  p.ell(x, cy, w / 2, h / 2, null, 1);
  p.poly([[x - w * 0.04, y + h * 0.95], [x + w * 0.05, y + h * 0.95], [x + w * 0.09, y + h * 1.2], [x + w * 0.02, y + h * 1.18]], mix(TEAL, INK, 0.45), 0.8);
  if (!carved) return;
  const eyeL = [[x - w * 0.27, cy + h * 0.02], [x - w * 0.09, cy + h * 0.02], [x - w * 0.18, cy + h * 0.22]];
  const eyeR = eyeL.map(([a, b]) => [2 * x - a, b]);
  const nose = [[x - w * 0.05, cy - h * 0.06], [x + w * 0.05, cy - h * 0.06], [x, cy + h * 0.04]];
  const mouth = [[x - w * 0.3, cy - h * 0.14], [x - w * 0.18, cy - h * 0.22], [x - w * 0.1, cy - h * 0.16], [x, cy - h * 0.26], [x + w * 0.1, cy - h * 0.16], [x + w * 0.18, cy - h * 0.22], [x + w * 0.3, cy - h * 0.14], [x + w * 0.16, cy - h * 0.34], [x - w * 0.16, cy - h * 0.34]];
  for (const s of [eyeL, eyeR, nose, mouth]) {
    p.poly(s, CANDLE, 0.7);
    p.glowPoly("candle", s, 1);
  }
  p.halo("candle", x, cy, w * 0.9, 0.45);
}

export function candle(p, x, y, w, h, r) {
  if (!(w > 0.01) || !(h > 0.02)) return;
  const c = mix(PAPER, CANDLE, 0.15);
  p.rect(x - w / 2, y, x + w / 2, y + h, c, 0.8);
  p.ell(x - w * 0.25, y + h - w * 0.2, w * 0.12, w * 0.4, c, 0.6);
  p.line([[x, y + h], [x, y + h + w * 0.25]], 1.6);
  const fy = y + h + w * 0.28;
  const flame = [[x, fy + w * 1.05], [x + w * 0.28, fy + w * 0.3], [x, fy], [x - w * 0.28, fy + w * 0.3]];
  p.poly(flame, CANDLE, 0.5);
  p.glowPoly("candle", flame, 1);
  p.halo("candle", x, fy + w * 0.35, Math.max(0.22, w * 3), 0.5);
}

export function ghostPeek(p, x, y, s, dir) {
  // a sheet ghost leaning out from behind an edge at x, head centred at y; dir: which way it leans
  const d = dir;
  const body = [[x, y + s * 0.45], ...[...Array(13)].map((_, i) => {
    const a = (i / 12) * Math.PI;
    return [x + d * Math.sin(a) * s * 0.46, y + Math.cos(a) * s * 0.45];
  }), [x + d * s * 0.5, y - s * 0.7], [x + d * s * 0.36, y - s * 0.62], [x + d * s * 0.24, y - s * 0.74], [x, y - s * 0.66]];
  p.poly(body, PAPER, 1);
  p.ell(x + d * s * 0.2, y + s * 0.08, s * 0.06, s * 0.1, INK, 0);
  p.ell(x + d * s * 0.36, y + s * 0.06, s * 0.055, s * 0.095, INK, 0);
  p.ell(x + d * s * 0.29, y - s * 0.16, s * 0.05, s * 0.07, INK, 0);
  // a hand curled round the edge
  p.ell(x + d * s * 0.04, y - s * 0.3, s * 0.1, s * 0.07, PAPER, 0.8);
}

// ───────────────────────── furniture and fittings ─────────────────────────
export function wallBase(p, rm, look, r) {
  const { hw, H } = rm;
  p.rect(-hw, 0, hw, H, look.wall, 0);
  const tone = dk(look.wall, 0.86);
  if (look.paper === "stripes") for (let x = -hw; x < hw; x += 0.5) p.rect(x, 0, x + 0.25, H, rgba(tone, 0.55), 0);
  else if (look.paper === "pin") for (let x = -hw + 0.15; x < hw; x += 0.3) p.line([[x, 0], [x, H]], 1.5, tone, 0.8);
  else if (look.paper === "diamond") {
    for (let y = 0.2, row = 0; y < H; y += 0.42, row++)
      for (let x = -hw + (row % 2) * 0.18; x < hw; x += 0.36) p.poly([[x, y - 0.06], [x + 0.045, y], [x, y + 0.06], [x - 0.045, y]], rgba(tone, 0.85), 0);
  } else if (look.paper === "bats") {
    for (let y = 0.4, row = 0; y < H; y += 0.6, row++) for (let x = -hw + 0.2 + (row % 2) * 0.3; x < hw; x += 0.6) bat(p, x, y, 0.07, rgba(tone, 0.9), r.range(-0.3, 0.3));
  }
  // wainscot, chair rail, skirting, crown
  if (look.wain) {
    const wh = look.wainH;
    p.rect(-hw, 0, hw, wh, look.wain, 0);
    for (let x = -hw + 0.22; x < hw; x += 0.22) p.line([[x, 0.14], [x, wh]], 1.5, dk(look.wain, 0.7));
    p.rect(-hw, wh, hw, wh + 0.07, look.trim, 1);
    p.wash(-hw, wh - 0.12, hw, wh, 0.25, "down");
  }
  p.rect(-hw, 0, hw, 0.15, look.trim, 1);
  p.rect(-hw, H - 0.13, hw, H + 0.05, look.trim, 1);
  // painted occlusion: the corners of the room are darker
  p.wash(-hw, H - 0.13, hw, H - 0.95, 0.35, "down");
  p.wash(-hw, 0, -hw + 0.5, H, 0.28, "right");
  p.wash(hw, 0, hw - 0.5, H, 0.28, "left");
  p.wash(-hw, 0.15, hw, 0.6, 0.22, "up");
  // a socket
  const sx = r.range(-hw + 0.4, hw - 0.4);
  p.rr(sx - 0.07, 0.3, sx + 0.07, 0.42, 0.02, PAPER, 0.8);
  p.line([[sx - 0.02, 0.34], [sx - 0.02, 0.38]], 1.5);
  p.line([[sx + 0.02, 0.34], [sx + 0.02, 0.38]], 1.5);
  rm.socket = sx;
}

/** shadow cast on the wall behind something, offset away from the room's centre */
export function backShadow(p, x0, y0, x1, y1, a = 0.22) {
  const off = Math.sign((x0 + x1) / 2 || 1) * 0.07;
  p.c.fillStyle = rgba(INK, a);
  p.c.fillRect(Math.min(x0, x1) + off, y0, Math.abs(x1 - x0), y1 - y0 + 0.04);
}

export function desk(p, x0, x1, r, { style = r.pick(["legs", "pedestal", "pedestal"]), col } = {}) {
  const h = 0.78;
  col ??= r.pick([WOOD, WOOD_LT, METAL, mix(WALLS[4], PAPER, 0.1)]);
  backShadow(p, x0, 0, x1, h);
  p.wash(x0 + 0.05, 0, x1 - 0.05, 0.55, 0.45, "up");
  if (style === "legs") {
    for (const lx of [x0 + 0.06, x1 - 0.12]) p.box(lx, 0, lx + 0.06, h - 0.06, dk(col, 0.85), { d: 0.06 });
    p.rect(x0 + 0.12, h - 0.2, x1 - 0.12, h - 0.06, dk(col, 0.9), 1);
    p.rr((x0 + x1) / 2 - 0.12, h - 0.15, (x0 + x1) / 2 + 0.12, h - 0.12, 0.01, INK, 0);
  } else {
    const left = r.chance(0.5);
    const pw = 0.5;
    const px0 = left ? x0 + 0.04 : x1 - 0.04 - pw;
    p.box(px0, 0.02, px0 + pw, h - 0.06, col, { d: 0.6 });
    const hs = [0.18, 0.18, 0.32];
    let y = h - 0.08;
    for (const dh of hs) {
      p.rect(px0 + 0.03, y - dh + 0.015, px0 + pw - 0.03, y - 0.015, mix(col, PAPER, 0.08), 1);
      p.rr(px0 + pw / 2 - 0.08, y - 0.06, px0 + pw / 2 + 0.08, y - 0.04, 0.01, INK, 0);
      y -= dh;
    }
    const lx = left ? x1 - 0.1 : x0 + 0.04;
    p.box(lx, 0, lx + 0.06, h - 0.06, dk(col, 0.85), { d: 0.6 });
    p.rect(left ? px0 + pw : lx + 0.06, h - 0.35, left ? lx : px0, h - 0.06, dk(col, 0.62), 1);
  }
  p.box(x0, h - 0.06, x1, h, col, { d: 0.75, top: mix(col, PAPER, 0.3) });
  return { x0, x1, top: h };
}

export function officeChair(p, x, r, col = r.pick(FABRIC)) {
  const frame = mix(INK, WALLS[4], 0.3);
  for (const a of [-1, -0.4, 0.4, 1]) p.line([[x, 0.09], [x + a * 0.3, 0.035]], 4, frame);
  for (const a of [-1, -0.4, 0.4, 1]) p.ell(x + a * 0.3, 0.03, 0.03, 0.03, INK, 0);
  p.rect(x - 0.025, 0.08, x + 0.025, 0.47, METAL, 1);
  p.rr(x - 0.29, 0.45, x + 0.29, 0.55, 0.04, dk(col, 0.8), 1);
  p.rect(x - 0.03, 0.55, x + 0.03, 0.66, frame, 1);
  p.rr(x - 0.27, 0.64, x + 0.27, 1.26, 0.09, col, 1);
  p.rr(x - 0.2, 0.72, x - 0.15, 1.16, 0.025, mix(col, PAPER, 0.3), 0);
  p.rr(x + 0.12, 0.7, x + 0.25, 1.2, 0.05, dk(col, 0.82), 0);
}

export function woodChair(p, x, r) {
  const c = r.pick([WOOD, WOOD_LT]);
  p.rect(x - 0.22, 0, x - 0.17, 0.46, dk(c, 0.85), 1);
  p.rect(x + 0.17, 0, x + 0.22, 0.46, dk(c, 0.85), 1);
  p.rect(x - 0.25, 0.42, x + 0.25, 0.48, c, 1);
  p.rect(x - 0.22, 0.48, x - 0.17, 1.02, c, 1);
  p.rect(x + 0.17, 0.48, x + 0.22, 1.02, c, 1);
  for (const y of [0.66, 0.8, 0.94]) p.rect(x - 0.17, y, x + 0.17, y + 0.06, mix(c, PAPER, 0.12), 1);
}

/** returns the screen's centre */
export function monitor(p, x, y, r) {
  const crt = r.chance(0.3);
  const w = crt ? 0.5 : 0.62, h = crt ? 0.42 : 0.4;
  const body = crt ? mix(PAPER, WALLS[4], 0.25) : mix(INK, WALLS[2], 0.5);
  let sy0;
  if (crt) {
    p.box(x - 0.2, y, x + 0.2, y + 0.07, body, { d: 0.3 });
    sy0 = y + 0.07;
    p.box(x - w / 2, sy0, x + w / 2, sy0 + h, body, { d: 0.5 });
  } else {
    p.rect(x - 0.13, y, x + 0.13, y + 0.03, body, 1);
    p.rect(x - 0.035, y + 0.03, x + 0.035, y + 0.16, body, 1);
    sy0 = y + 0.13;
    p.rr(x - w / 2, sy0, x + w / 2, sy0 + h, 0.025, body, 1);
  }
  const m = 0.035;
  const sx0 = x - w / 2 + m, sx1 = x + w / 2 - m, s0 = sy0 + m, s1 = sy0 + h - m;
  p.rect(sx0, s0, sx1, s1, WIN_DARK, 0.7);
  p.poly([[sx0 + 0.04, s1], [sx0 + 0.14, s1], [sx0 + 0.04, s1 - 0.12]], rgba(PAPER, 0.08), 0);
  // the screen: dim base, bright lines of code (mask only, so it is black while the file is closed)
  p.glowRect("screen", sx0, s0, sx1, s1, 0.42);
  let indent = 0;
  for (let ly = s1 - 0.045; ly > s0 + 0.03; ly -= 0.034) {
    if (r.chance(0.15)) continue;
    indent = Math.max(0, Math.min(3, indent + r.pick([-1, 0, 0, 1])));
    const lx = sx0 + 0.03 + indent * 0.035;
    const len = Math.min(sx1 - 0.03 - lx, r.range(0.08, 0.36));
    p.glowRect("screen", lx, ly - 0.008, lx + len, ly + 0.008, 0.58);
  }
  if (r.chance(0.45)) p.rect(sx1 - 0.02, s1 - 0.02, sx1 + 0.06, s1 + 0.06, r.pick([CANDLE, mix(TEAL, PAPER, 0.5), mix(PUMPKIN, PAPER, 0.5)]), 0.6);
  return { x, y: (s0 + s1) / 2 };
}

export function deskClutter(p, dk_, r, { skip = [] } = {}) {
  const { x0, x1, top } = dk_;
  const spots = [];
  for (let x = x0 + 0.15; x < x1 - 0.15; x += 0.22) if (!skip.some(([a, b]) => x > a - 0.12 && x < b + 0.12)) spots.push(x);
  const take = () => (spots.length ? spots.splice(Math.floor(r() * spots.length), 1)[0] : null);
  const mugX = take();
  if (mugX !== null) {
    const c = r.pick([PAPER, PUMPKIN, TEAL, BLOOD]);
    p.rr(mugX + 0.05, top + 0.04, mugX + 0.1, top + 0.09, 0.02, null, 1);
    p.rect(mugX - 0.05, top, mugX + 0.06, top + 0.12, c, 1);
  }
  const pX = take();
  if (pX !== null) for (let i = 0; i < r.int(2, 5); i++) p.rect(pX - 0.13 + r.range(-0.02, 0.02), top + i * 0.018, pX + 0.13 + r.range(-0.02, 0.02), top + (i + 1) * 0.018, r.pick([PAPER, mix(PAPER, CANDLE, 0.3), mix(PAPER, WALLS[0], 0.3)]), 0.6);
  const extra = take();
  if (extra !== null) {
    const what = r.pick(["candle", "pumpkin", "books", "plant"]);
    if (what === "candle") candle(p, extra, top, 0.06, r.range(0.12, 0.2), r);
    else if (what === "pumpkin") pumpkin(p, extra, top, 0.24, r);
    else if (what === "plant") pot(p, extra, top, 0.26, r, "succulent");
    else {
      let yy = top;
      for (let i = 0; i < r.int(2, 4); i++) {
        const t = r.range(0.04, 0.06);
        p.rect(extra - 0.15 + r.range(-0.02, 0.02), yy, extra + 0.15 + r.range(-0.02, 0.02), yy + t, r.pick(BOOKS), 1);
        yy += t;
      }
    }
  }
}

export function deskLamp(p, x, y, dir, r) {
  const c = r.pick([PUMPKIN, TEAL, INK, PAPER]);
  p.rr(x - 0.1, y, x + 0.1, y + 0.03, 0.01, c, 1);
  p.line([[x, y + 0.03], [x + dir * 0.12, y + 0.36], [x + dir * 0.3, y + 0.46]], 5, INK);
  p.line([[x, y + 0.03], [x + dir * 0.12, y + 0.36], [x + dir * 0.3, y + 0.46]], 3, c);
  const hx = x + dir * 0.33, hy = y + 0.44;
  p.poly([[hx - 0.05, hy + 0.06], [hx + 0.05, hy + 0.06], [hx + 0.1, hy - 0.06], [hx - 0.1, hy - 0.06]], c, 1);
  p.ell(hx, hy - 0.07, 0.05, 0.02, mix(CANDLE, PAPER, 0.5), 0.5);
  p.glowEll("lamp", hx, hy - 0.07, 0.06, 0.03, 1);
  p.halo("lamp", hx, hy - 0.12, 0.35, 0.35);
}

export function pot(p, x, y, w, r, kind = r.pick(["bush", "tall", "snake", "succulent"])) {
  const pc = r.pick([PUMPKIN, PAPER, TEAL, PLUM, mix(BLOOD, PAPER, 0.25)]);
  const h = kind === "tall" ? w * 0.85 : w * 0.75;
  p.poly([[x - w / 2, y + h], [x + w / 2, y + h], [x + w * 0.38, y], [x - w * 0.38, y]], pc, 1);
  p.rect(x - w * 0.54, y + h - w * 0.12, x + w * 0.54, y + h, mix(pc, PAPER, 0.18), 1);
  const top = y + h;
  if (kind === "succulent") {
    for (let i = 0; i < 7; i++) {
      const a = Math.PI * (0.1 + 0.8 * (i / 6));
      p.ell(x + Math.cos(a) * w * 0.25, top + Math.sin(a) * w * 0.22, w * 0.16, w * 0.08, i % 2 ? LEAF : LEAF_LT, 0.8, a);
    }
  } else if (kind === "snake") {
    for (let i = 0; i < 6; i++) {
      const lx = x + (i - 2.5) * w * 0.13, hh = w * r.range(1.4, 2.4);
      p.poly([[lx - w * 0.07, top], [lx + w * 0.07, top], [lx + r.range(-0.05, 0.05), top + hh]], i % 2 ? LEAF : LEAF_LT, 1);
    }
  } else if (kind === "tall") {
    const hh = w * r.range(2.6, 3.4);
    p.line([[x, top], [x + w * 0.05, top + hh * 0.7]], 5, WOOD_DK);
    for (let i = 0; i < 14; i++) {
      const lx = x + r.range(-0.55, 0.55) * w, ly = top + hh * r.range(0.35, 1.0);
      p.ell(lx, ly, w * 0.28, w * 0.16, r.pick([LEAF, LEAF_LT, LEAF_DK]), 1, r.range(-1, 1));
    }
  } else {
    for (let i = 0; i < 9; i++) p.ell(x + r.range(-0.4, 0.4) * w, top + w * r.range(0.2, 0.8), w * 0.3, w * 0.22, r.pick([LEAF, LEAF_LT, LEAF_DK]), 1, r.range(-1, 1));
  }
}

function books(p, x0, x1, y, maxH, r, { holiday = 0.2 } = {}) {
  let x = x0 + 0.02;
  let special = r.chance(holiday);
  while (x < x1 - 0.04) {
    const room = x1 - x;
    if (special && room > 0.3 && r.chance(0.3)) {
      special = false;
      const what = r.pick(["pumpkin", "candle", "cat", "skull"]);
      if (what === "pumpkin") pumpkin(p, x + 0.14, y, Math.min(0.26, maxH * 1.1), r);
      else if (what === "candle") {
        candle(p, x + 0.07, y, 0.06, Math.min(0.18, maxH * 0.5), r);
        candle(p, x + 0.17, y, 0.05, Math.min(0.12, maxH * 0.35), r);
      } else if (what === "cat") blackCat(p, x + 0.14, y, Math.min(0.28, maxH));
      else skull(p, x + 0.13, y, Math.min(0.16, maxH * 0.6));
      x += 0.3;
      continue;
    }
    if (r.chance(0.08)) {
      x += r.range(0.04, 0.1);
      continue;
    }
    const w = r.range(0.035, 0.075);
    const h = Math.min(maxH - 0.02, r.range(0.2, 0.32));
    const c = r.pick(BOOKS);
    if (room < 0.15 && r.chance(0.5)) {
      const a = 0.28;
      p.poly([[x, y], [x + w, y], [x + w + Math.sin(a) * h, y + Math.cos(a) * h], [x + Math.sin(a) * h, y + Math.cos(a) * h]], c, 0.8);
      break;
    }
    p.rect(x, y, x + w, y + h, c, 0.8);
    if (r.chance(0.45)) p.rect(x + 0.008, y + h * 0.72, x + w - 0.008, y + h * 0.8, r.chance(0.5) ? CANDLE : PAPER, 0);
    if (r.chance(0.25)) p.rect(x + 0.008, y + h * 0.2, x + w - 0.008, y + h * 0.25, dk(c, 0.6), 0);
    x += w + 0.004;
  }
}

export function blackCat(p, x, y, h) {
  const s = h;
  p.ell(x, y + s * 0.28, s * 0.32, s * 0.28, INK, 0);
  p.ell(x + s * 0.18, y + s * 0.58, s * 0.17, s * 0.15, INK, 0);
  p.poly([[x + s * 0.06, y + s * 0.66], [x + s * 0.09, y + s * 0.84], [x + s * 0.17, y + s * 0.71]], INK, 0);
  p.poly([[x + s * 0.2, y + s * 0.71], [x + s * 0.29, y + s * 0.85], [x + s * 0.32, y + s * 0.65]], INK, 0);
  p.line([[x - s * 0.28, y + s * 0.15], [x - s * 0.48, y + s * 0.3], [x - s * 0.42, y + s * 0.55]], 5, INK);
  p.ell(x + s * 0.13, y + s * 0.6, s * 0.03, s * 0.02, CANDLE, 0);
  p.ell(x + s * 0.24, y + s * 0.6, s * 0.03, s * 0.02, CANDLE, 0);
  p.glowEll("candle", x + s * 0.13, y + s * 0.6, s * 0.03, s * 0.02, 0.7);
  p.glowEll("candle", x + s * 0.24, y + s * 0.6, s * 0.03, s * 0.02, 0.7);
}

export function skull(p, x, y, s) {
  p.ell(x, y + s * 0.62, s * 0.5, s * 0.45, PAPER, 1);
  p.rr(x - s * 0.28, y, x + s * 0.28, y + s * 0.4, s * 0.08, PAPER, 1);
  p.ell(x - s * 0.18, y + s * 0.56, s * 0.12, s * 0.13, INK, 0);
  p.ell(x + s * 0.18, y + s * 0.56, s * 0.12, s * 0.13, INK, 0);
  for (const dx of [-0.12, 0, 0.12]) p.line([[x + dx * s, y + s * 0.02], [x + dx * s, y + s * 0.2]], 1.5);
}

export function bookshelf(p, x0, x1, h, r, { col = r.pick([WOOD, WOOD_LT, PLUM, mix(PAPER, WALLS[4], 0.3)]) } = {}) {
  backShadow(p, x0, 0, x1, h);
  p.box(x0, 0, x1, h, col, { d: 0.45 });
  const t = 0.05;
  p.rect(x0 + t, 0.1, x1 - t, h - t, dk(col, 0.55), 1);
  const n = Math.max(2, Math.round((h - 0.15) / 0.42));
  const gap = (h - 0.1 - t) / n;
  for (let i = 0; i < n; i++) {
    const y = 0.1 + i * gap;
    p.wash(x0 + t, y + gap - 0.02, x1 - t, y + gap - 0.14, 0.35, "down");
    books(p, x0 + t, x1 - t, y + 0.03, gap - 0.03, r, { holiday: 0.45 });
    p.rect(x0 + t, y, x1 - t, y + 0.03, col, 1);
  }
  p.rect(x0, 0, x1, 0.1, dk(col, 0.85), 1);
}

export function cabinet(p, x0, x1, h, r, { col = r.pick([METAL, mix(WALLS[4], PAPER, 0.12), mix(TEAL, PAPER, 0.3)]), drawers } = {}) {
  backShadow(p, x0, 0, x1, h);
  p.box(x0, 0, x1, h, col, { d: 0.6 });
  const n = drawers ?? Math.max(2, Math.round(h / 0.36));
  const dh = (h - 0.06) / n;
  for (let i = 0; i < n; i++) {
    const y0 = 0.04 + i * dh;
    p.rect(x0 + 0.04, y0 + 0.015, x1 - 0.04, y0 + dh - 0.015, mix(col, PAPER, 0.1), 1);
    const cx = (x0 + x1) / 2;
    p.rr(cx - 0.1, y0 + dh * 0.58, cx + 0.1, y0 + dh * 0.58 + 0.03, 0.01, INK, 0);
    p.rect(cx - 0.06, y0 + dh * 0.72, cx + 0.06, y0 + dh * 0.72 + 0.05, PAPER, 0.6);
  }
  return h;
}

/** a low sideboard; returns its top */
export function sideboard(p, x0, x1, r, { col = r.pick([WOOD, WOOD_LT, PLUM]), h = 0.82 } = {}) {
  backShadow(p, x0, 0, x1, h);
  p.rect(x0 + 0.08, 0, x0 + 0.13, 0.1, INK, 0);
  p.rect(x1 - 0.13, 0, x1 - 0.08, 0.1, INK, 0);
  p.box(x0, 0.1, x1, h, col, { d: 0.5 });
  const n = Math.max(2, Math.round((x1 - x0) / 0.55));
  const dw = (x1 - x0 - 0.06) / n;
  for (let i = 0; i < n; i++) {
    const a = x0 + 0.03 + i * dw;
    p.rect(a + 0.015, 0.14, a + dw - 0.015, h - 0.05, mix(col, PAPER, 0.08), 1);
    p.rect(a + 0.06, 0.2, a + dw - 0.06, h - 0.12, null, 0.5);
    p.ell(i % 2 ? a + 0.08 : a + dw - 0.08, (h + 0.1) / 2, 0.018, 0.018, CANDLE, 0.6);
  }
  return h;
}

export function windowFrame(p, x0, x1, y0, y1, r, { style = r.pick(["curtains", "curtains", "blinds", "plain"]), trim = PAPER } = {}) {
  // the sky (lit by itself, in the shader) with the city beyond
  const c = p.c;
  const g = c.createLinearGradient(0, y0, 0, y1);
  g.addColorStop(0, WIN_LIT);
  g.addColorStop(0.45, mix(WIN_LIT, WALLS[3], 0.6));
  g.addColorStop(1, mix(WALLS[0], WALLS[1], 0.4));
  c.fillStyle = g;
  c.fillRect(x0, y0, x1 - x0, y1 - y0);
  p.glowRect("sky", x0, y0, x1, y1, 1);
  if (r.chance(0.5)) p.ell(x0 + (x1 - x0) * r.range(0.25, 0.75), y0 + (y1 - y0) * 0.72, 0.09, 0.09, mix(PAPER, CANDLE, 0.3), 0);
  for (let i = 0; i < r.int(0, 3); i++) {
    const bx = r.range(x0 + 0.1, x1 - 0.1), by = r.range(y0 + (y1 - y0) * 0.55, y1 - 0.1);
    p.line([[bx - 0.04, by + 0.02], [bx, by], [bx + 0.04, by + 0.02]], 2, INK);
  }
  let bx = x0;
  while (bx < x1) {
    const bw = r.range(0.14, 0.4), bh = r.range(0.12, 0.42) * (y1 - y0);
    const xe = Math.min(x1, bx + bw);
    p.rect(bx, y0, xe, y0 + bh, mix(WALLS[2], WIN_DARK, 0.4), 0);
    if (r.chance(0.5)) p.rect(bx + 0.04, y0 + bh - 0.1, bx + 0.08, y0 + bh - 0.05, WIN_LIT, 0);
    bx = xe;
  }
  const f = 0.07;
  p.rect(x0, y0, x1, y1, null, 1);
  p.rect(x0 - f, y1, x1 + f, y1 + f, trim, 1);
  p.rect(x0 - f, y0 - f, x0, y1, trim, 1);
  p.rect(x1, y0 - f, x1 + f, y1, trim, 1);
  p.rect((x0 + x1) / 2 - 0.025, y0, (x0 + x1) / 2 + 0.025, y1, trim, 1);
  if (y1 - y0 > 1.3) p.rect(x0, y0 + (y1 - y0) * 0.68, x1, y0 + (y1 - y0) * 0.68 + 0.05, trim, 1);
  p.box(x0 - f * 1.8, y0 - f - 0.06, x1 + f * 1.8, y0 - f + 0.0, trim, { d: 0.3 });
  if (style === "blinds") {
    const down = r.range(0.25, 0.6) * (y1 - y0);
    p.rect(x0 + 0.01, y1 - down, x1 - 0.01, y1, mix(PAPER, WALLS[0], 0.15), 1);
    for (let y = y1 - 0.06; y > y1 - down; y -= 0.06) p.line([[x0 + 0.02, y], [x1 - 0.02, y]], 1.4, INK, 0.45);
    p.line([[(x0 + x1) / 2 + 0.15, y1], [(x0 + x1) / 2 + 0.15, y1 - down - 0.25]], 1.4);
    p.rect(x0 - 0.04, y1, x1 + 0.04, y1 + 0.07, PAPER, 1);
  } else if (style === "curtains") {
    const col = r.pick(FABRIC);
    p.rect(x0 - 0.3, y1 + f + 0.06, x1 + 0.3, y1 + f + 0.1, METAL, 1);
    for (const side of [-1, 1]) {
      const edge = side < 0 ? x0 - 0.28 : x1 + 0.28;
      const inner = side < 0 ? x0 + 0.12 : x1 - 0.12;
      const tie = y0 + (y1 - y0) * 0.4;
      const pts = [[edge, y1 + f + 0.08], [inner, y1 + f + 0.08], [inner - side * 0.02, tie + 0.15], [(edge + inner) / 2 + side * 0.04, tie], [inner - side * 0.06, y0 - 0.3], [edge, y0 - 0.3]];
      p.poly(pts, col, 1);
      for (let i = 1; i < 3; i++) {
        const fx = edge + (inner - edge) * (i / 3) * 0.7;
        p.line([[fx, y1 + f + 0.06], [fx + side * 0.03, tie + 0.1]], 1.6, dk(col, 0.6));
        p.line([[fx + side * 0.03, tie - 0.05], [fx - side * 0.02, y0 - 0.28]], 1.6, dk(col, 0.6));
      }
      p.rr((edge + inner) / 2 - 0.06, tie - 0.03, (edge + inner) / 2 + 0.1, tie + 0.03, 0.02, CANDLE, 0.8);
    }
  }
  return { x0: x0 - f * 1.8, x1: x1 + f * 1.8, y0: y0 - f - 0.06, y1: y1 + f };
}

/** a pendant lamp; returns where the light comes from (in painted metres) */
export function pendant(p, x, yb, rm, r, style = r.pick(["cone", "dome", "drum", "cone"]), col = r.pick([TEAL, PUMPKIN, PAPER, INK, BLOOD, PLUM])) {
  const H = rm.H;
  const sh = style === "dome" ? 0.2 : 0.24, sw = style === "drum" ? 0.24 : 0.3;
  p.rr(x - 0.08, H - 0.05, x + 0.08, H + 0.02, 0.02, PAPER, 1);
  if (style === "bare") {
    p.line([[x, H], [x, yb + 0.16]], 2.4);
    p.rect(x - 0.03, yb + 0.07, x + 0.03, yb + 0.16, INK, 0);
    p.ell(x, yb + 0.02, 0.055, 0.065, mix(PAPER, CANDLE, 0.4), 0.8);
    p.glowEll("lamp", x, yb + 0.02, 0.06, 0.07, 1);
    p.halo("lamp", x, yb, 0.8, 0.5);
    return { x, y: yb - 0.02 };
  }
  p.line([[x, H], [x, yb + sh]], 2.4);
  if (style === "dome") {
    const c = p.c;
    c.beginPath();
    c.ellipse(x, yb, Math.abs(sw), Math.abs(sh), 0, 0, Math.PI);
    c.closePath();
    p.fs(col, 1);
  } else if (style === "drum") p.rect(x - sw, yb, x + sw, yb + sh, col, 1);
  else p.poly([[x - 0.07, yb + sh], [x + 0.07, yb + sh], [x + sw, yb], [x - sw, yb]], col, 1);
  p.line([[x - sw * 0.6, yb + 0.03], [x - 0.04, yb + sh * 0.85]], 2.5, PAPER, 0.35);
  p.ell(x, yb, sw * 0.92, 0.035, mix(CANDLE, PAPER, 0.4), 0.8);
  p.ell(x, yb - 0.04, 0.06, 0.05, mix(PAPER, CANDLE, 0.3), 0.6);
  p.glowEll("lamp", x, yb, sw * 0.92, 0.04, 1);
  p.glowEll("lamp", x, yb - 0.04, 0.065, 0.055, 1);
  p.halo("lamp", x, yb - 0.08, 0.9, 0.42);
  return { x, y: yb - 0.06 };
}

export function clock(p, x, y, rad, r) {
  const rim = r.pick([INK, PUMPKIN, TEAL, WOOD, PAPER]);
  backShadow(p, x - rad, y - rad, x + rad, y + rad, 0.18);
  p.ell(x, y, rad, rad, rim, 1);
  p.ell(x, y, rad * 0.82, rad * 0.82, PAPER, 1);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const r0 = i % 3 ? 0.7 : 0.6;
    p.line([[x + Math.sin(a) * rad * r0, y + Math.cos(a) * rad * r0], [x + Math.sin(a) * rad * 0.76, y + Math.cos(a) * rad * 0.76]], i % 3 ? 1.5 : 2.5);
  }
  // it is always nearly midnight here
  const hh = -0.25 + r.range(-0.15, 0.05), mm = r.range(-0.9, -0.2);
  p.line([[x, y], [x + Math.sin(hh) * rad * 0.42, y + Math.cos(hh) * rad * 0.42]], 3.5);
  p.line([[x, y], [x + Math.sin(mm) * rad * 0.66, y + Math.cos(mm) * rad * 0.66]], 2.2);
  p.ell(x, y, rad * 0.06, rad * 0.06, BLOOD, 0);
}

export function corkboard(p, x0, y0, x1, y1, r, { notes = true } = {}) {
  backShadow(p, x0, y0, x1, y1, 0.2);
  p.rect(x0, y0, x1, y1, WOOD, 1);
  p.rect(x0 + 0.07, y0 + 0.07, x1 - 0.07, y1 - 0.07, CORK, 1);
  for (let i = 0; i < (x1 - x0) * (y1 - y0) * 260; i++) {
    p.c.fillStyle = rgba(r.chance(0.5) ? INK : PAPER, 0.12);
    p.c.fillRect(r.range(x0 + 0.08, x1 - 0.08), r.range(y0 + 0.08, y1 - 0.08), p.px(2), p.px(2));
  }
  if (!notes) return;
  const n = Math.max(2, Math.round(((x1 - x0) * (y1 - y0)) / 0.12));
  for (let i = 0; i < n; i++) {
    const w = r.range(0.16, 0.26), h = r.range(0.18, 0.3);
    const cx = r.range(x0 + 0.1 + w / 2, x1 - 0.1 - w / 2), cy = r.range(y0 + 0.1 + h / 2, y1 - 0.1 - h / 2);
    const a = r.range(-0.12, 0.12);
    const c = p.c;
    c.save();
    c.translate(cx, cy);
    c.rotate(a);
    const col = r.pick([PAPER, mix(PAPER, CANDLE, 0.45), mix(PAPER, TEAL, 0.3), mix(PAPER, PUMPKIN, 0.3)]);
    p.rect(-w / 2, -h / 2, w / 2, h / 2, col, 0.7);
    for (let ly = h / 2 - 0.06; ly > -h / 2 + 0.04; ly -= 0.035) p.line([[-w / 2 + 0.03, ly], [w / 2 - 0.03 - r() * 0.06, ly]], 1.3, INK, 0.45);
    if (r.chance(0.3)) bat(p, w * 0.15, -h * 0.2, 0.05);
    c.restore();
    p.ell(cx - Math.sin(a) * h * 0.42, cy + Math.cos(a) * h * 0.42, 0.022, 0.022, r.pick([BLOOD, PUMPKIN, TEAL, CANDLE]), 0.6);
  }
}

export function calendar(p, x, y, r) {
  const w = 0.32, h = 0.44;
  backShadow(p, x - w / 2, y - h / 2, x + w / 2, y + h / 2, 0.16);
  p.rect(x - w / 2, y - h / 2, x + w / 2, y + h / 2, PAPER, 1);
  p.rect(x - w / 2, y + h / 2 - 0.12, x + w / 2, y + h / 2, PUMPKIN, 1);
  bat(p, x, y + h / 2 - 0.06, 0.06);
  for (let i = 0; i <= 5; i++) p.line([[x - w / 2 + 0.02 + i * ((w - 0.04) / 5), y - h / 2 + 0.03], [x - w / 2 + 0.02 + i * ((w - 0.04) / 5), y + h / 2 - 0.15]], 1, INK, 0.5);
  for (let j = 0; j <= 5; j++) p.line([[x - w / 2 + 0.02, y - h / 2 + 0.03 + j * 0.052], [x + w / 2 - 0.02, y - h / 2 + 0.03 + j * 0.052]], 1, INK, 0.5);
  const c = p.c;
  c.beginPath();
  c.ellipse(x + w / 2 - 0.07, y - h / 2 + 0.06, 0.045, 0.035, 0, 0, Math.PI * 2);
  c.lineWidth = p.px(2.5);
  c.strokeStyle = BLOOD;
  c.stroke();
  p.ell(x, y + h / 2 + 0.03, 0.015, 0.015, INK, 0);
}

export function framedPrint(p, x0, y0, x1, y1, r) {
  backShadow(p, x0, y0, x1, y1, 0.18);
  p.rect(x0, y0, x1, y1, r.pick([INK, WOOD, PAPER]), 1);
  const m = 0.05;
  const a0 = x0 + m, a1 = x1 - m, b0 = y0 + m, b1 = y1 - m;
  const art = r.pick(["fuji", "moon", "pumpkins"]);
  const c = p.c;
  if (art === "fuji") {
    const g = c.createLinearGradient(0, b0, 0, b1);
    g.addColorStop(0, WIN_LIT);
    g.addColorStop(1, WALLS[0]);
    c.fillStyle = g;
    c.fillRect(a0, b0, a1 - a0, b1 - b0);
    p.ell(a0 + (a1 - a0) * 0.7, b0 + (b1 - b0) * 0.7, (a1 - a0) * 0.12, (a1 - a0) * 0.12, BLOOD, 0);
    p.poly([[a0, b0], [a1, b0], [a0 + (a1 - a0) * 0.62, b0 + (b1 - b0) * 0.55], [a0 + (a1 - a0) * 0.4, b0 + (b1 - b0) * 0.55]], DEEP, 0);
    p.poly([[a0 + (a1 - a0) * 0.44, b0 + (b1 - b0) * 0.47], [a0 + (a1 - a0) * 0.58, b0 + (b1 - b0) * 0.47], [a0 + (a1 - a0) * 0.62, b0 + (b1 - b0) * 0.55], [a0 + (a1 - a0) * 0.4, b0 + (b1 - b0) * 0.55]], PAPER, 0);
  } else if (art === "moon") {
    p.rect(a0, b0, a1, b1, WIN_DARK, 0);
    p.ell((a0 + a1) / 2, b0 + (b1 - b0) * 0.62, (a1 - a0) * 0.22, (a1 - a0) * 0.22, BLOOD, 0);
    bat(p, a0 + (a1 - a0) * 0.3, b0 + (b1 - b0) * 0.35, (a1 - a0) * 0.1, INK);
    p.poly([[a0, b0], [a1, b0], [a1, b0 + (b1 - b0) * 0.18], [a0 + (a1 - a0) * 0.6, b0 + (b1 - b0) * 0.28], [a0 + (a1 - a0) * 0.3, b0 + (b1 - b0) * 0.16], [a0, b0 + (b1 - b0) * 0.24]], INK, 0);
  } else {
    p.rect(a0, b0, a1, b1, PAPER, 0);
    pumpkin(p, (a0 + a1) / 2, b0 + 0.04, Math.min(a1 - a0, b1 - b0) * 0.6, r, false);
  }
  p.rect(a0, b0, a1, b1, null, 0.8);
}

export function cardboardStack(p, x, n, r) {
  let y = 0;
  let w = r.range(0.55, 0.8);
  for (let i = 0; i < n; i++) {
    const h = r.range(0.32, 0.5);
    const off = r.range(-0.06, 0.06);
    const c = mix(CARD, PAPER, r.range(0, 0.12));
    backShadow(p, x - w / 2 + off, y, x + w / 2 + off, y + h, 0.15);
    p.box(x - w / 2 + off, y, x + w / 2 + off, y + h, c, { d: 0.5 });
    p.rect(x + off - 0.05, y + h - h * 0.4, x + off + 0.05, y + h, mix(c, PAPER, 0.35), 0.6);
    if (r.chance(0.5)) p.rect(x + off - w * 0.4, y + h * 0.25, x + off - w * 0.12, y + h * 0.5, PAPER, 0.6);
    y += h;
    w *= r.range(0.8, 0.98);
  }
  return y;
}

export function wardrobe(p, x0, x1, h, r, { ghost = true, col = r.pick([WOOD, PLUM, WOOD_DK]) } = {}) {
  backShadow(p, x0, 0, x1, h);
  p.box(x0, 0.08, x1, h, col, { d: 0.6 });
  p.rect(x0 + 0.05, 0, x0 + 0.1, 0.08, INK, 0);
  p.rect(x1 - 0.1, 0, x1 - 0.05, 0.08, INK, 0);
  const mid = (x0 + x1) / 2;
  p.rect(x0 + 0.04, 0.12, mid - 0.01, h - 0.12, mix(col, PAPER, 0.08), 1);
  if (ghost) {
    // the right door stands ajar: a dark gap, and someone in it
    p.rect(mid + 0.01, 0.12, mid + 0.2, h - 0.12, INK, 1);
    ghostPeek(p, mid + 0.1, h * 0.6, 0.72, -1);
    p.poly([[mid + 0.2, 0.12], [x1 + 0.14, 0.05], [x1 + 0.14, h - 0.05], [mid + 0.2, h - 0.12]], mix(col, PAPER, 0.12), 1);
  } else p.rect(mid + 0.01, 0.12, x1 - 0.04, h - 0.12, mix(col, PAPER, 0.08), 1);
  p.rect(mid - 0.06, h * 0.5, mid - 0.04, h * 0.5 + 0.14, CANDLE, 0.6);
  p.rect(x0 - 0.02, h - 0.12, x1 + 0.02, h, dk(col, 0.85), 1);
}

export function broom(p, x, r) {
  p.line([[x, 0.2], [x + 0.28, 1.6]], 6, INK);
  p.line([[x, 0.2], [x + 0.28, 1.6]], 3.5, WOOD_LT);
  p.poly([[x - 0.16, 0.0], [x + 0.16, 0.0], [x + 0.08, 0.32], [x - 0.04, 0.32]], mix(CANDLE, WOOD, 0.4), 1);
  for (let i = 0; i < 5; i++) p.line([[x - 0.12 + i * 0.06, 0.02], [x - 0.03 + i * 0.03, 0.28]], 1.2, INK, 0.6);
  p.rect(x - 0.06, 0.26, x + 0.1, 0.32, BLOOD, 0.8);
}

export function dustSheet(p, x, r) {
  const c = mix(PAPER, WALLS[0], 0.15);
  const w = 0.9;
  const pts = [[x - w / 2, 0], [x - w / 2 + 0.05, 0.55], [x - 0.3, 0.62], [x - 0.28, 1.15], [x - 0.1, 1.22], [x + 0.25, 1.18], [x + 0.3, 0.62], [x + w / 2 - 0.05, 0.56], [x + w / 2, 0]];
  backShadow(p, x - w / 2, 0, x + w / 2, 1.2, 0.15);
  p.poly(pts, c, 1);
  for (let i = 0; i < 5; i++) p.line([[x - 0.35 + i * 0.17, 0.02], [x - 0.3 + i * 0.15 + r.range(-0.05, 0.05), 0.5]], 1.6, dk(c, 0.65));
  p.line([[x - 0.25, 1.0], [x + 0.2, 1.05]], 1.4, dk(c, 0.65));
}

export function coatHook(p, x, y, r) {
  p.rect(x - 0.35, y, x + 0.35, y + 0.08, WOOD, 1);
  for (const dx of [-0.22, 0, 0.22]) p.line([[x + dx, y + 0.04], [x + dx, y - 0.04], [x + dx + 0.04, y - 0.02]], 3);
  if (r.chance(0.6)) {
    // a witch's hat on a hook
    p.poly([[x - 0.3, y - 0.12], [x - 0.02, y - 0.12], [x - 0.12, y + 0.32], [x - 0.08, y + 0.18]], INK, 0);
    p.ell(x - 0.16, y - 0.13, 0.2, 0.035, INK, 0);
    p.rect(x - 0.25, y - 0.1, x - 0.06, y - 0.06, PUMPKIN, 0);
  }
  if (r.chance(0.7)) {
    const c = r.pick(FABRIC);
    p.poly([[x + 0.16, y - 0.04], [x + 0.3, y - 0.04], [x + 0.36, y - 0.9], [x + 0.08, y - 0.9]], c, 1);
    p.line([[x + 0.22, y - 0.06], [x + 0.22, y - 0.88]], 1.4, dk(c, 0.6));
  }
}

export function lightSwitch(p, x, y) {
  p.rr(x - 0.06, y - 0.09, x + 0.06, y + 0.09, 0.02, PAPER, 0.8);
  p.rr(x - 0.02, y - 0.04, x + 0.02, y + 0.04, 0.01, mix(PAPER, WALLS[4], 0.3), 0.6);
}

// ───────────────────────── side walls, floor, ceiling ─────────────────────────
export function sideWall(p, rm, look, r, { door = false } = {}) {
  // x runs from the back wall (x = -hw here) to the facade (x = hw); y up
  const { hw, H } = rm;
  p.rect(-hw, 0, hw, H, dk(look.wall, 0.9), 0);
  if (look.paper === "stripes") for (let x = -hw; x < hw; x += 0.5) p.rect(x, 0, x + 0.25, H, rgba(dk(look.wall, 0.78), 0.55), 0);
  if (look.wain) {
    p.rect(-hw, 0, hw, look.wainH, dk(look.wain, 0.92), 0);
    p.rect(-hw, look.wainH, hw, look.wainH + 0.07, look.trim, 1);
  }
  p.rect(-hw, 0, hw, 0.15, look.trim, 1);
  p.rect(-hw, H - 0.13, hw, H + 0.05, look.trim, 1);
  p.wash(-hw, 0, -hw + 0.6, H, 0.35, "right");
  p.wash(-hw, H - 0.13, hw, H - 0.8, 0.3, "down");
  if (door) {
    const x0 = -hw + 0.5, x1 = x0 + 0.9;
    p.rect(x0 - 0.08, 0, x1 + 0.08, 2.1, look.trim, 1);
    p.rect(x0, 0, x1, 2.02, r.pick([WOOD, PLUM, TEAL, WOOD_LT]), 1);
    p.rect(x0 + 0.1, 1.1, x1 - 0.1, 1.9, null, 0.7);
    p.rect(x0 + 0.1, 0.15, x1 - 0.1, 0.95, null, 0.7);
    p.ell(x1 - 0.12, 1.0, 0.04, 0.04, CANDLE, 0.8);
    lightSwitch(p, x1 + 0.3, 1.2);
  } else if (r.chance(0.6)) coatHook(p, -hw + r.range(1.2, 2.4), 1.8, r);
  else framedPrint(p, -hw + 1.2, 1.5, -hw + 1.9, 2.3, r);
  cobweb(p, -hw, H - 0.13, 1, r.range(0.4, 0.7), r);
}

export function floorPaint(p, rm, look, r) {
  const { hw, H } = rm; // here x across the room, y from the facade (0) to the back wall (H)
  p.rect(-hw, 0, hw, H, look.floor, 0);
  if (look.floorKind === "boards") {
    for (let y = 0, row = 0; y < H; y += 0.24, row++) {
      p.line([[-hw, y], [hw, y]], 1.6, INK, 0.45);
      for (let x = -hw + ((row * 0.73) % 1.6); x < hw; x += 1.6) p.line([[x, y], [x, y + 0.24]], 1.4, INK, 0.4);
    }
  } else {
    for (let y = 0; y < H; y += 0.9) p.line([[-hw, y], [hw, y]], 2, INK, 0.5);
    for (let x = -hw; x < hw; x += 0.9) p.line([[x, 0], [x, H]], 2, INK, 0.5);
  }
  if (r.chance(0.5)) {
    const c = r.pick(FABRIC);
    p.rr(-hw * 0.6, H * 0.25, hw * 0.6, H * 0.7, 0.05, c, 1);
    p.rr(-hw * 0.5, H * 0.3, hw * 0.5, H * 0.65, 0.04, null, 0.6);
  }
  p.wash(-hw, H, hw, H - 0.8, 0.4, "down");
}

export function ceilingPaint(p, rm, look, r) {
  const { hw, H } = rm;
  p.rect(-hw, 0, hw, H, mix(look.trim, WALLS[0], 0.3), 0);
  p.wash(-hw, H, hw, H - 1, 0.35, "down");
  p.line([[-hw * 0.3, H * 0.3], [-hw * 0.1, H * 0.45], [hw * 0.05, H * 0.42]], 1.4, INK, 0.4);
}

// ───────────────────────── rule notices ─────────────────────────
const BODY = (px) => `700 ${px}px 'Zen Kaku Gothic New', sans-serif`;
const DISPLAY = (px) => `400 ${px}px 'Dela Gothic One', sans-serif`;
export const FONTS = [BODY(48), DISPLAY(48)];

/**
 * Lay out a rule on paper. Returns the paper's size (m) and where each word sits (px),
 * so the notice can be painted whole, torn, stamped, or carved in stone. Words are the rule's
 * whitespace words, the indexing of the ledger's `weakKeep` and the forecast's `fragile`.
 * The foot under the words holds the restore stamps and the corner that tears.
 */
let measurer = null; // one context measures every notice's words (a canvas per call was garbage)
export function noticeLayout(rule, widthM, { k = 190, size = 0.3 } = {}) {
  const c = (measurer ??= document.createElement("canvas").getContext("2d"));
  const fs = Math.round(size * k);
  c.font = BODY(fs);
  const pad = Math.round(0.26 * k);
  const W = Math.round(widthM * k);
  const maxW = W - pad * 2;
  const head = Math.round(0.5 * k);
  const lineH = Math.round(fs * 1.4);
  const space = c.measureText(" ").width;
  const words = [];
  let x = 0, line = 0;
  String(rule.text).trim().split(/\s+/).filter(Boolean).forEach((text, i) => {
    const w = c.measureText(text).width;
    if (x > 0 && x + w > maxW) (x = 0), line++;
    words.push({ text, i, line, x: pad + x, w });
    x += w + space;
  });
  const lines = line + 1;
  const top = pad + head + Math.round(0.16 * k);
  for (const wd of words) wd.y = top + wd.line * lineH + fs * 0.82;
  const textBottom = top + (lines - 1) * lineH + fs * 1.12;
  const foot = Math.round(0.36 * k);
  const Hpx = Math.round(top + lines * lineH + foot);
  return { rule, k, fs, pad, W, H: Hpx, head, lineH, words, textBottom, foot, wM: W / k, hM: Hpx / k };
}

function paperSheet(c, L, r) {
  const { W, H } = L;
  c.fillStyle = PAPER;
  c.fillRect(0, 0, W, H);
  const g = c.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.2, W / 2, H / 2, Math.max(W, H) * 0.7);
  g.addColorStop(0, "rgba(255,255,255,0.12)");
  g.addColorStop(1, rgba(WALLS[3], 0.22));
  c.fillStyle = g;
  c.fillRect(0, 0, W, H);
  for (let i = 0; i < (W * H) / 300; i++) {
    c.fillStyle = rgba(r.chance(0.6) ? WALLS[1] : "#ffffff", 0.07);
    c.fillRect(r() * W, r() * H, 2, 2);
  }
  // a fold crease
  c.strokeStyle = rgba(WALLS[1], 0.18);
  c.lineWidth = 2;
  c.beginPath();
  c.moveTo(0, H * 0.52);
  c.lineTo(W, H * 0.5);
  c.stroke();
}

function noticeInk(c, L, { only = null, header = true, fade = null } = {}) {
  const { k, pad, W, head, fs } = L;
  const s = k / K;
  if (header) {
    c.fillStyle = INK;
    c.font = DISPLAY(Math.round(0.4 * k));
    c.textBaseline = "alphabetic";
    c.fillText(L.rule.id, pad, pad + head * 0.82);
    // the folder it is filed under, as the city labels it (city.applyLedger sets rule.label)
    const f = L.rule.folder ?? "";
    const label = L.rule.label ?? (f.includes("/") ? f : `${f}/`);
    c.font = BODY(Math.round(0.17 * k));
    c.fillStyle = TEAL;
    const lw = c.measureText(label).width;
    c.fillText(label, W - pad - lw, pad + head * 0.78);
    c.fillStyle = INK;
    c.fillRect(pad, pad + head + 0.03 * k, W - pad * 2, 3 * s);
    c.fillRect(pad, pad + head + 0.07 * k, W - pad * 2, 1.4 * s);
  }
  c.font = BODY(fs);
  c.fillStyle = INK;
  for (const wd of L.words) {
    if (only && !only.includes(wd.i)) continue;
    // a word the paraphrase dropped fades on the torn sheet (the red pencil goes through it)
    c.fillStyle = fade?.has(wd.i) ? rgba(INK, 0.42) : INK;
    c.fillText(wd.text, wd.x, wd.y);
  }
}

function outline(c, pts, s, closed = true) {
  c.beginPath();
  c.moveTo(pts[0][0], pts[0][1]);
  for (const p of pts.slice(1)) c.lineTo(p[0], p[1]);
  if (closed) c.closePath();
  c.lineWidth = LW * s * 1.6;
  c.strokeStyle = INK;
  c.lineJoin = "round";
  c.stroke();
}

/** a jagged edge between two points */
function tearLine(a, b, r, step = 14, amp = 7) {
  const n = Math.max(2, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
  const nx = -(b[1] - a[1]), ny = b[0] - a[0];
  const nl = Math.hypot(nx, ny) || 1;
  const out = [];
  for (let i = 0; i < n; i++) {
    const t = i / n;
    const j = i === 0 ? 0 : (r() - 0.5) * 2 * amp;
    out.push([a[0] + (b[0] - a[0]) * t + (nx / nl) * j, a[1] + (b[1] - a[1]) * t + (ny / nl) * j]);
  }
  return out;
}

// ───────────── what a notice has been through: tape, stamps, strikes (U9, U4) ─────────────
const TAPE = mix(PUMPKIN, PAPER, 0.38);
const STAMP_INK = mix(TEAL, INK, 0.28);
/** a canvas w × h px painted at `res` of that size: its context is scaled, so callers draw in full-size px */
const mkCanvas = (w, h, res = 1) => {
  const cv = document.createElement("canvas");
  cv.width = Math.max(1, Math.ceil(w * res));
  cv.height = Math.max(1, Math.ceil(h * res));
  if (res !== 1) cv.getContext("2d").scale(cv.width / w, cv.height / h);
  return cv;
};

/** a strip of masking tape centred at (x, y) px: length len, width w, turned a radians, torn ends */
function tapeStrip(c, x, y, len, w, a, r, s) {
  c.save();
  c.translate(x, y);
  c.rotate(a);
  const n = 5;
  c.beginPath();
  c.moveTo(-len / 2, -w / 2);
  c.lineTo(len / 2, -w / 2);
  for (let i = 1; i <= n; i++) c.lineTo(len / 2 + (i % 2 ? 1 : -1) * w * 0.14 * r(), -w / 2 + (w * i) / n);
  c.lineTo(-len / 2, w / 2);
  for (let i = 1; i <= n; i++) c.lineTo(-len / 2 + (i % 2 ? 1 : -1) * w * 0.14 * r(), w / 2 - (w * i) / n);
  c.closePath();
  c.fillStyle = rgba(TAPE, 0.86);
  c.fill();
  c.strokeStyle = rgba(dk(TAPE, 0.5), 0.75);
  c.lineWidth = 2 * s;
  c.lineJoin = "round";
  c.stroke();
  c.fillStyle = rgba("#ffffff", 0.2);
  c.fillRect(-len / 2 + w * 0.2, -w / 2 + w * 0.2, len - w * 0.4, w * 0.12);
  c.restore();
}

/**
 * One strip of tape per compaction the notice came through on the wall: the top corners first,
 * then the bottom corner that does not tear, then the edges; the tearing corner last.
 */
function paintTape(c, L, n, tearRight, r) {
  if (!(n > 0)) return;
  const { W, H, k } = L;
  const s = k / K;
  const len = 0.56 * k, w = 0.16 * k, q = Math.PI / 4, i0 = 0.15 * k;
  const spots = [
    [i0, i0, -q], [W - i0, i0, q],
    tearRight ? [i0, H - i0, q] : [W - i0, H - i0, -q],
    [W * 0.5, 0, Math.PI / 2], [0, H * 0.48, 0], [W, H * 0.48, 0], [W * (tearRight ? 0.3 : 0.7), H, Math.PI / 2],
    tearRight ? [W - i0, H - i0, -q] : [i0, H - i0, q],
  ];
  for (let i = 0; i < Math.min(n, spots.length); i++) {
    const [x, y, a] = spots[i];
    tapeStrip(c, x, y, i >= 3 && i < 7 ? len * 0.72 : len, w, a + r.range(-0.12, 0.12), r, s);
  }
}

/** an ink stamp, worn, centred at (cx, cy) px */
function inkStamp(c, cx, cy, w, h, a, label, col, r) {
  const cv = mkCanvas(w + 10, h + 10);
  const g = cv.getContext("2d");
  g.strokeStyle = col;
  g.fillStyle = col;
  g.lineWidth = Math.max(2, h * 0.075);
  g.beginPath();
  g.roundRect(5, 5, w, h, h * 0.2);
  g.stroke();
  g.lineWidth = Math.max(1, h * 0.03);
  g.beginPath();
  g.roundRect(5 + h * 0.13, 5 + h * 0.13, w - h * 0.26, h - h * 0.26, h * 0.1);
  g.stroke();
  let fsz = Math.round(h * 0.42);
  g.font = DISPLAY(fsz);
  while (fsz > 6 && g.measureText(label).width > w - h * 0.5) g.font = DISPLAY((fsz -= 1));
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(label, 5 + w / 2, 5 + h / 2 + h * 0.04);
  g.globalCompositeOperation = "destination-out";
  for (let i = 0; i < (w * h) / 30; i++) {
    g.fillStyle = `rgba(0,0,0,${r.range(0.25, 0.95)})`;
    g.fillRect(r() * cv.width, r() * cv.height, r.range(1, 3.2), r.range(1, 2.4));
  }
  c.save();
  c.translate(cx, cy);
  c.rotate(a);
  c.globalAlpha = 0.9;
  c.drawImage(cv, -cv.width / 2, -cv.height / 2);
  c.restore();
}

/** a stamp per restore in the foot, from the side away from the tear (three at most, then "×n") */
function paintRestores(c, L, n, fromLeft, avail, r) {
  if (!(n > 0)) return;
  const { k, H, foot, pad, W } = L;
  const h = Math.min(foot * 0.62, 0.22 * k), w = h * 2.75;
  let count = Math.min(n, 3);
  while (count > 1 && w + (count - 1) * w * 0.88 > avail) count--;
  for (let i = 0; i < count; i++) {
    const label = i === count - 1 && n > count ? `RESTORED ×${n}` : "RESTORED";
    const cx = fromLeft ? pad * 0.8 + w / 2 + i * w * 0.88 : W - pad * 0.8 - w / 2 - i * w * 0.88;
    inkStamp(c, cx, H - foot * 0.5 + r.range(-0.08, 0.08) * h, w, h, r.range(-0.13, 0.13), label, STAMP_INK, r);
  }
}

/**
 * The red pencil through the words a paraphrase dropped (rule.dropped: word indices; the key terms
 * the checker found missing, rule.keyDropped, get two strokes). Two canvases: the strokes, and when
 * each pixel of them is drawn (grey: 0.98 first … 0.04 last), word after word, left to right, so an
 * alpha test sweeping down draws the strike in.
 */
function paintStrikes(L, seed, res = 1) {
  const dropped = new Set(L.rule.dropped ?? []);
  const keys = new Set(L.rule.keyDropped ?? []);
  const list = L.words.filter((w) => dropped.has(w.i));
  if (!list.length) return null;
  const r = rng(seed + 77);
  const { W, H, k, fs } = L;
  const ink = mkCanvas(W, H, res), time = mkCanvas(W, H, res);
  const ci = ink.getContext("2d"), ct = time.getContext("2d");
  ct.fillStyle = "#000";
  ct.fillRect(0, 0, W, H);
  const grey = (v) => {
    const g = Math.round(255 * v);
    return `rgb(${g},${g},${g})`;
  };
  ci.lineCap = "round";
  list.forEach((wd, j) => {
    const key = keys.has(wd.i);
    const x0 = wd.x - 0.04 * k, x1 = wd.x + wd.w + 0.04 * k;
    const y = wd.y - fs * 0.3;
    for (let p = 0; p < (key ? 2 : 1); p++) {
      const yy = y + (key ? (p ? 0.09 : -0.09) : 0) * fs;
      ci.beginPath();
      ci.moveTo(x0, yy + r.range(-0.05, 0.05) * fs);
      ci.quadraticCurveTo((x0 + x1) / 2, yy + r.range(-0.09, 0.09) * fs, x1, yy + r.range(-0.06, 0.06) * fs);
      ci.strokeStyle = key ? BLOOD : mix(BLOOD, INK, 0.3);
      ci.lineWidth = fs * (key ? 0.075 : 0.085);
      ci.stroke();
    }
    const t0 = j / list.length, t1 = (j + 1) / list.length;
    const g = ct.createLinearGradient(x0 - fs * 0.1, 0, x1 + fs * 0.1, 0);
    g.addColorStop(0, grey(0.98 - 0.94 * t0));
    g.addColorStop(1, grey(0.98 - 0.94 * t1));
    ct.fillStyle = g;
    ct.fillRect(x0 - fs * 0.15, y - fs * 0.42, x1 - x0 + fs * 0.3, fs * 1.0);
  });
  return { ink, time };
}

/** Does a notice have words struck through when it tears (the paraphrase dropped some)? */
export const hasStrikes = (L) => (L.rule.dropped ?? []).some((i) => L.words.some((w) => w.i === i));

/**
 * A notice: the whole sheet now; the torn variants only when it first tears (most never do), from
 * torn(): the piece left on the wall (every word stays up, the words the paraphrase dropped faded for
 * the strike-through), the corner that falls (cropped to restBox, px [x0, y0, x1, y1] of the sheet),
 * and the strike-through. Tape (one strip per compaction it came through) and restore stamps are part
 * of the paper. The backs of the sheets are the fronts seen through the paper (interiors.js shades
 * them), so none are painted. res: painted at that share of the layout's pixels (L.k a metre), the
 * same picture, coarser. Returns the canvases and the torn corner's geometry.
 */
export function paintNotice(L, seed, { res = 1 } = {}) {
  const r = rng(seed);
  const { W, H, k, pad, foot } = L;
  const s = k / K;
  const rule = L.rule;
  const tearRight = r.chance(0.5);
  // the corner that tears: a jagged triangle under the last line of words
  const tw = Math.min(W * 0.4, 1.2 * k);
  const th = Math.max(foot * 0.55, Math.min(foot * 0.95, H - L.textBottom - 0.05 * k));
  const edge = tearRight ? tearLine([W, H - th], [W - tw, H], r) : tearLine([tw, H], [0, H - th], r);
  const poly = tearRight ? [[0, 0], [W, 0], ...edge, [W - tw, H], [0, H]] : [[0, 0], [W, 0], [W, H], ...edge, [0, H - th]];
  const trace = (c, pts) => {
    c.beginPath();
    c.moveTo(pts[0][0], pts[0][1]);
    for (const p of pts.slice(1)) c.lineTo(p[0], p[1]);
    c.closePath();
  };
  const border = [[0, 0], [W, 0], [W, H], [0, H]];
  const decor = (c, fade = null) => {
    paperSheet(c, L, rng(seed));
    noticeInk(c, L, { fade });
    // a little pumpkin doodle in the corner that tears
    const dx = tearRight ? W - pad * 0.9 : pad * 0.9, dy = H - foot * 0.42;
    c.fillStyle = PUMPKIN;
    c.beginPath();
    c.ellipse(dx, dy, 0.07 * k, 0.055 * k, 0, 0, Math.PI * 2);
    c.fill();
    c.lineWidth = 2 * s;
    c.strokeStyle = INK;
    c.stroke();
    const rr = rng(seed + 3);
    paintTape(c, L, rule.tape ?? 0, tearRight, rr);
    paintRestores(c, L, rule.stamps ?? 0, tearRight, W - tw - pad * 1.2, rr);
  };

  // whole
  const full = mkCanvas(W, H, res);
  {
    const c = full.getContext("2d");
    decor(c);
    outline(c, border, s);
  }
  // the corner that falls covers only this much of the sheet (its edge, the corner, a few px of ink)
  const corner = tearRight ? [W, H] : [0, H];
  const xs = [...edge.map((p) => p[0]), corner[0], tearRight ? W - tw : 0];
  const ys = [...edge.map((p) => p[1]), corner[1], tearRight ? H : H - th];
  const m = 8;
  const restBox = [Math.max(0, Math.floor(Math.min(...xs) - m)), Math.max(0, Math.floor(Math.min(...ys) - m)), Math.min(W, Math.ceil(Math.max(...xs) + m)), Math.min(H, Math.ceil(Math.max(...ys) + m))];

  function torn() {
    // the piece left on the wall: everything but the corner
    const kept = mkCanvas(W, H, res);
    {
      const c = kept.getContext("2d");
      c.save();
      trace(c, poly);
      c.clip();
      decor(c, new Set(rule.dropped ?? []));
      c.restore();
      c.strokeStyle = "#fffaf0";
      c.lineWidth = 5 * s;
      c.beginPath();
      c.moveTo(edge[0][0], edge[0][1]);
      for (const p of edge.slice(1)) c.lineTo(p[0], p[1]);
      c.stroke();
      outline(c, poly, s);
    }
    // the corner that falls, painted as the whole sheet is, in its own box
    const [bx0, by0, bx1, by1] = restBox;
    const rest = mkCanvas(bx1 - bx0, by1 - by0, res);
    {
      const c = rest.getContext("2d");
      c.translate(-bx0, -by0);
      decor(c);
      outline(c, border, s);
      c.globalCompositeOperation = "destination-out";
      trace(c, poly);
      c.fill();
      c.globalCompositeOperation = "source-over";
      c.save();
      c.beginPath();
      c.rect(0, 0, W, H);
      trace(c, poly);
      c.clip("evenodd");
      c.strokeStyle = "#fffaf0";
      c.lineWidth = 5 * s;
      trace(c, poly);
      c.stroke();
      outline(c, poly, s);
      c.restore();
    }
    return { kept, rest, strikes: paintStrikes(L, seed, res) };
  }

  // centroid of the falling corner (px, y down): whole sheet minus the kept polygon
  let A = 0, cx = 0, cy = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x0, y0] = poly[i], [x1, y1] = poly[(i + 1) % poly.length];
    const cr = x0 * y1 - x1 * y0;
    A += cr;
    cx += (x0 + x1) * cr;
    cy += (y0 + y1) * cr;
  }
  A /= 2;
  const kA = Math.abs(A);
  const kc = [cx / (6 * A), cy / (6 * A)];
  const fA = W * H;
  const rc = [(W / 2 * fA - kc[0] * kA) / (fA - kA), (H / 2 * fA - kc[1] * kA) / (fA - kA)];
  return {
    full, torn, restBox, restCentre: rc,
    restFrac: Math.max(0.02, (fA - kA) / fA), restSize: [tw / k, th / k], pinRight: !tearRight, tearRight,
  };
}

// ───────────── stone (K4): steering and spec rules are carved, and never fall ─────────────
export const STONE = mix(WALLS[4], PAPER, 0.42);
export const STONE_SIDE = dk(STONE, 0.62);
const STONE_DK = mix(STONE, INK, 0.66), STONE_LT = mix(STONE, PAPER, 0.55);

/**
 * A stone plaque for a rule Kiro reloads (steering or spec): the same words in the same places as
 * its paper notice, carved, on a slab `margin` px bigger all round. rule.stoneLabel is carved in the
 * foot; one tally mark per compaction it came through, a small carved star per restore. Returns the
 * face, and the dissolve map the notice turns to stone with (grey: 0.98 first, from the bottom up).
 */
export function paintPlaque(L, seed, { res = 1 } = {}) {
  const r = rng(seed + 41);
  const { W, H, k, pad, head, fs, foot, rule } = L;
  const s = k / K;
  const m = Math.round(0.08 * k);
  const PW = W + 2 * m, PH = H + 2 * m;
  const face = mkCanvas(PW, PH, res);
  const c = face.getContext("2d");
  const fillPoly = (pts, col) => {
    c.beginPath();
    c.moveTo(pts[0][0], pts[0][1]);
    for (const p of pts.slice(1)) c.lineTo(p[0], p[1]);
    c.closePath();
    c.fillStyle = col;
    c.fill();
  };
  // the slab, its chiselled bevel lit from the top left
  const bev = Math.round(0.065 * k);
  c.fillStyle = STONE;
  c.fillRect(0, 0, PW, PH);
  for (let i = 0; i < (PW * PH) / 140; i++) {
    c.fillStyle = rgba(r.chance(0.55) ? INK : PAPER, r.range(0.05, 0.12));
    const d = r.range(1, 3.2) * s;
    c.fillRect(r() * PW, r() * PH, d, d);
  }
  fillPoly([[0, 0], [PW, 0], [PW - bev, bev], [bev, bev]], STONE_LT);
  fillPoly([[0, 0], [bev, bev], [bev, PH - bev], [0, PH]], mix(STONE, PAPER, 0.3));
  fillPoly([[PW, 0], [PW, PH], [PW - bev, PH - bev], [PW - bev, bev]], dk(STONE, 0.8));
  fillPoly([[0, PH], [bev, PH - bev], [PW - bev, PH - bev], [PW, PH]], dk(STONE, 0.66));
  c.strokeStyle = rgba(INK, 0.55);
  c.lineWidth = 1.6 * s;
  c.strokeRect(bev, bev, PW - 2 * bev, PH - 2 * bev);
  // a crack from one edge, and lichen in a corner
  const cr = r.chance(0.5);
  c.strokeStyle = rgba(INK, 0.5);
  c.lineWidth = 1.8 * s;
  c.beginPath();
  let x = cr ? PW - bev : bev, y = r.range(0.55, 0.8) * PH;
  c.moveTo(x, y);
  for (let i = 0; i < 4; i++) c.lineTo((x += (cr ? -1 : 1) * r.range(0.04, 0.09) * k), (y += r.range(-0.06, 0.08) * k));
  c.stroke();
  for (let i = 0; i < 9; i++) {
    c.fillStyle = rgba(r.chance(0.5) ? LEAF : LEAF_LT, r.range(0.25, 0.45));
    c.beginPath();
    c.ellipse((cr ? bev * 1.2 : PW - bev * 1.2) + r.range(-0.08, 0.08) * k, PH - bev * 1.3 + r.range(-0.06, 0.02) * k, r.range(0.012, 0.03) * k, r.range(0.01, 0.022) * k, r() * 3, 0, Math.PI * 2);
    c.fill();
  }

  // the words, carved where the paper had them: a dark cut, its lower lip catching the light
  c.save();
  c.translate(m, m);
  c.textBaseline = "alphabetic";
  const off = Math.max(1.5, 0.011 * k);
  const carve = (t, tx, ty, font) => {
    c.font = font;
    c.fillStyle = STONE_LT;
    c.fillText(t, tx + off, ty + off);
    c.fillStyle = STONE_DK;
    c.fillText(t, tx, ty);
  };
  carve(rule.id, pad, pad + head * 0.82, DISPLAY(Math.round(0.4 * k)));
  const f = rule.folder ?? "";
  const label = rule.label ?? (f.includes("/") ? f : `${f}/`);
  c.font = BODY(Math.round(0.17 * k));
  carve(label, W - pad - c.measureText(label).width, pad + head * 0.78, BODY(Math.round(0.17 * k)));
  for (const [dy, h, col] of [[0.03, 3, STONE_DK], [0.03 + 3 / k, 1.6, STONE_LT], [0.075, 1.4, STONE_DK]]) {
    c.fillStyle = col;
    c.fillRect(pad, pad + head + dy * k, W - pad * 2, h * s);
  }
  for (const wd of L.words) carve(wd.text, wd.x, wd.y, BODY(fs));
  // the foot: what keeps it, carved; then tallies and stars for what it came through
  const fy = H - foot * 0.36;
  const what = rule.stoneLabel ?? "KIRO STEERING";
  let fz = Math.round(0.15 * k);
  c.font = DISPLAY(fz);
  const room = W - pad * 2 - 0.5 * k;
  while (fz > 10 && c.measureText(what).width > room) c.font = DISPLAY((fz -= 1));
  carve(what, pad, fy, DISPLAY(fz));
  let tx = W - pad;
  const stars = Math.min(rule.stamps ?? 0, 5), tallies = Math.min(rule.tape ?? 0, 12);
  c.lineCap = "round";
  for (let i = 0; i < stars; i++) {
    const sx = tx - 0.05 * k, sy = fy - 0.05 * k, R = 0.045 * k;
    for (const [dx, col] of [[off, STONE_LT], [0, STONE_DK]]) {
      c.beginPath();
      for (let j = 0; j < 10; j++) {
        const a = -Math.PI / 2 + (j * Math.PI) / 5, rr = j % 2 ? R * 0.45 : R;
        c.lineTo(sx + dx + Math.cos(a) * rr, sy + dx + Math.sin(a) * rr);
      }
      c.closePath();
      c.fillStyle = col;
      c.fill();
    }
    tx -= 0.12 * k;
  }
  if (stars) tx -= 0.05 * k;
  for (let i = 0; i < tallies; i++) {
    const five = i % 5 === 4;
    const x1 = tx - 0.035 * k;
    for (const [dx, col] of [[off, STONE_LT], [0, STONE_DK]]) {
      c.strokeStyle = col;
      c.lineWidth = 2.6 * s;
      c.beginPath();
      if (five) {
        c.moveTo(x1 + 0.2 * k + dx, fy - 0.1 * k + dx);
        c.lineTo(x1 - 0.02 * k + dx, fy + dx);
      } else {
        c.moveTo(x1 + dx, fy - 0.11 * k + dx);
        c.lineTo(x1 + dx, fy + dx);
      }
      c.stroke();
    }
    tx -= five ? 0.09 * k : 0.05 * k;
  }
  c.restore();
  // iron bolts at the corners
  for (const [bx, by] of [[bev + 0.05 * k, bev + 0.05 * k], [PW - bev - 0.05 * k, bev + 0.05 * k], [bev + 0.05 * k, PH - bev - 0.05 * k], [PW - bev - 0.05 * k, PH - bev - 0.05 * k]]) {
    c.beginPath();
    c.arc(bx, by, 0.035 * k, 0, Math.PI * 2);
    c.fillStyle = mix(INK, WALLS[4], 0.35);
    c.fill();
    c.lineWidth = 2 * s;
    c.strokeStyle = INK;
    c.stroke();
    c.beginPath();
    c.arc(bx - 0.01 * k, by - 0.01 * k, 0.012 * k, 0, Math.PI * 2);
    c.fillStyle = rgba(PAPER, 0.45);
    c.fill();
  }
  outline(c, [[0, 0], [PW, 0], [PW, PH], [0, PH]], s);

  // the dissolve: stone creeps up the sheet in chips, from the bottom
  const dissolve = mkCanvas(PW, PH, res);
  const g = dissolve.getContext("2d");
  const cell = Math.max(6, Math.round(0.045 * k));
  for (let yy = 0; yy < PH; yy += cell) {
    for (let xx = 0; xx < PW; xx += cell) {
      const u = 1 - (yy + cell / 2) / PH;
      const t = THREE_clamp(0.74 * u + 0.26 * r(), 0, 1);
      const v = Math.round(255 * (0.98 - 0.95 * t));
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.fillRect(xx, yy, cell + 1, cell + 1);
    }
  }
  return { face, dissolve, margin: m / k, W: PW, H: PH };
}

export function paintStamp() {
  const cv = document.createElement("canvas");
  cv.width = 640;
  cv.height = 260;
  const c = cv.getContext("2d");
  const r = rng(31);
  c.strokeStyle = BLOOD;
  c.fillStyle = BLOOD;
  c.lineWidth = 16;
  c.beginPath();
  c.roundRect(14, 14, 612, 232, 26);
  c.stroke();
  c.lineWidth = 5;
  c.beginPath();
  c.roundRect(36, 36, 568, 188, 16);
  c.stroke();
  c.font = DISPLAY(132);
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.lineWidth = 10;
  c.strokeStyle = INK;
  c.lineJoin = "round";
  c.strokeText("BROKEN", 320, 138);
  c.fillText("BROKEN", 320, 138);
  c.globalCompositeOperation = "destination-out";
  for (let i = 0; i < 900; i++) {
    c.fillStyle = `rgba(0,0,0,${r.range(0.3, 1)})`;
    c.fillRect(r() * 640, r() * 260, r.range(1, 5), r.range(1, 4));
  }
  return cv;
}

/** the room's ID plate on the notice board frame */
export function idPlate(p, x0, y0, id) {
  const w = 0.66, h = 0.32;
  p.rr(x0, y0, x0 + w, y0 + h, 0.05, PUMPKIN, 1);
  p.rr(x0 + 0.04, y0 + 0.04, x0 + w - 0.04, y0 + h - 0.04, 0.03, null, 0.6);
  for (const dx of [0.07, w - 0.07]) p.ell(x0 + dx, y0 + h / 2, 0.018, 0.018, INK, 0);
  // text: back to plain canvas pixels
  const c = p.c;
  c.save();
  const q = p.res ?? 1;
  c.setTransform(q, 0, 0, q, 0, 0);
  const px = p.ox + (x0 + w / 2 + p.hw) * p.k, py = p.oy + (p.H - (y0 + h / 2)) * p.k;
  c.font = DISPLAY(Math.round(0.2 * p.k));
  c.fillStyle = INK;
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.fillText(id, px, py + 1);
  c.restore();
}

// ───────────────────────── whole rooms ─────────────────────────
export function pickLook(r, kind) {
  if (kind === "abandoned") return abandonedLook(r);
  const light =[WALLS[0], WALLS[3], WALLS[4], mix(WALLS[0], PAPER, 0.35), mix(WALLS[3], PAPER, 0.3)];
  const wall = kind === "empty" ? r.pick([WALLS[1], WALLS[4], mix(WALLS[4], WALLS[2], 0.3)]) : r.pick(light);
  const wain = r.chance(kind === "empty" ? 0.4 : 0.7) ? r.pick([WALLS[2], WALLS[1], mix(TEAL, INK, 0.35), WOOD, mix(WALLS[3], INK, 0.35)]) : null;
  return {
    wall,
    paper: r.pick(["stripes", "pin", "diamond", "bats", "plain", kind === "empty" ? "plain" : "stripes"]),
    wain,
    wainH: r.range(0.85, 1.05),
    trim: r.pick([PAPER, mix(PAPER, WALLS[0], 0.25), WOOD_DK, DEEP]),
    floor: r.pick([WOOD, WOOD_LT, mix(WALLS[4], INK, 0.2), mix(CANDLE, WOOD, 0.55)]),
    floorKind: r.chance(0.75) ? "boards" : "tatami",
  };
}

/** a free spot on the back wall for a w × h piece, or null */
function spot(rm, r, w, h, y0, y1, tries = 30) {
  rm.used ??= [];
  for (let i = 0; i < tries; i++) {
    const x = r.range(-rm.hw + 0.18 + w / 2, rm.hw - 0.18 - w / 2);
    const y = r.range(y0 + h / 2, Math.max(y0 + h / 2, y1 - h / 2));
    const a = [x - w / 2, y - h / 2, x + w / 2, y + h / 2];
    if (a[3] > rm.H - 0.2 || a[0] < -rm.hw + 0.1 || a[2] > rm.hw - 0.1) continue;
    if (!rm.used.some((u) => a[0] < u[2] + 0.12 && a[2] > u[0] - 0.12 && a[1] < u[3] + 0.12 && a[3] > u[1] - 0.12)) {
      rm.used.push(a);
      return { x, y };
    }
  }
  return null;
}
const use = (rm, x0, y0, x1, y1) => (rm.used ??= []).push([Math.min(x0, x1), y0, Math.max(x0, x1), y1]);

function decorate(p, rm, r, list) {
  for (const what of list) {
    if (what === "clock") {
      const s = spot(rm, r, 0.46, 0.46, 1.6, rm.H - 0.5);
      if (s) clock(p, s.x, s.y, 0.21, r);
    } else if (what === "calendar") {
      const s = spot(rm, r, 0.34, 0.5, 1.4, rm.H - 0.7);
      if (s) calendar(p, s.x, s.y, r);
    } else if (what === "print") {
      const w = r.range(0.45, 0.7), h = r.range(0.55, 0.8);
      const s = spot(rm, r, w, h, 1.5, rm.H - 0.6);
      if (s) framedPrint(p, s.x - w / 2, s.y - h / 2, s.x + w / 2, s.y + h / 2, r);
    } else if (what === "shelf") {
      const w = r.range(0.7, 1.0);
      const sp = spot(rm, r, w, 0.42, 1.9, rm.H - 0.35);
      if (sp) wallShelf(p, sp.x - w / 2, sp.x + w / 2, sp.y - 0.2, r);
    } else if (what === "switch") {
      const s = spot(rm, r, 0.14, 0.2, 1.1, 1.4);
      if (s) lightSwitch(p, s.x, s.y);
    }
  }
}

function halloween(p, rm, r, { garland = true, big = false } = {}) {
  const { hw, H } = rm;
  if (garland) (r.chance(0.35) ? fairyLights : batGarland)(p, rm, r);
  cobweb(p, -hw, H - 0.13, 1, r.range(0.45, 0.75) * (big ? 1.5 : 1), r);
  if (r.chance(big ? 1 : 0.6)) cobweb(p, hw, H - 0.13, -1, r.range(0.35, 0.6) * (big ? 1.5 : 1), r);
  if (big || r.chance(0.35)) spider(p, r.pick([-1, 1]) * (hw - r.range(0.25, 0.45)), H - 0.13, r.range(0.4, 0.9));
}

/** a workstation: desk, monitor, chair, lamp; returns light and screen positions (painted x) */
export function fileRoom(p, rm, look, r) {
  const { hw, H } = rm;
  wallBase(p, rm, look, r);
  const v = rm.variant ?? r.int(0, 2);
  const winTop = H - 0.8;
  let d;
  if (v === 0) {
    const sh = Math.min(2.3, H - 1.0);
    bookshelf(p, -hw + 0.08, -hw + 0.82, sh, r);
    use(rm, -hw + 0.08, 0, -hw + 0.82, sh);
    const wx0 = -hw + 1.08, wx1 = wx0 + 0.9;
    const w = windowFrame(p, wx0, wx1, 1.25, winTop, r);
    use(rm, w.x0 - 0.3, 0, w.x1 + 0.3, w.y1 + 0.15);
    const top = sideboard(p, wx0 - 0.05, wx1 + 0.05, r, { h: 0.78 });
    pumpkin(p, wx0 + 0.2, top, 0.28, r);
    candle(p, wx1 - 0.2, top, 0.07, 0.2, r);
    candle(p, wx1 - 0.08, top, 0.06, 0.13, r);
    d = desk(p, wx1 + 0.28, hw - 0.08, r);
  } else if (v === 1) {
    pot(p, -hw + 0.33, 0, 0.44, r, "tall");
    use(rm, -hw + 0.08, 0, -hw + 0.6, 1.8);
    const cab = hw > 1.9;
    d = desk(p, -hw + 0.68, -hw + 0.68 + Math.min(1.5, 2 * hw - (cab ? 2.5 : 1.8)), r);
    const wx0 = d.x1 + 0.32, wx1 = cab ? hw - 0.95 : hw - 0.3;
    if (wx1 - wx0 > 0.55) {
      const w = windowFrame(p, wx0, wx1, 1.3, winTop, r, { style: r.pick(["blinds", "curtains"]) });
      use(rm, w.x0 - 0.3, 0, w.x1 + 0.3, w.y1 + 0.15);
    }
    if (cab) {
      cabinet(p, hw - 0.62, hw - 0.08, 1.1, r);
      use(rm, hw - 0.62, 0, hw - 0.08, 1.1);
    }
    const cb = [d.x0 + 0.1, 1.65, Math.min(d.x1 - 0.05, d.x0 + 1.1), Math.min(H - 1.2, 2.5)];
    if (cb[3] - cb[1] > 0.45) {
      corkboard(p, ...cb, r);
      use(rm, ...cb);
    }
  } else {
    const ch = cabinet(p, -hw + 0.08, -hw + 0.6, 1.2, r);
    use(rm, -hw + 0.08, 0, -hw + 0.6, ch);
    d = desk(p, -hw + 0.72, -hw + 0.72 + Math.min(1.45, 2 * hw - 1.4), r);
    const mid = (d.x0 + d.x1) / 2;
    const w = windowFrame(p, mid - 0.5, mid + 0.5, 1.55, winTop, r);
    use(rm, w.x0 - 0.3, 1.3, w.x1 + 0.3, w.y1 + 0.15);
    if (hw - 0.08 - (d.x1 + 0.15) > 0.5) {
      const sh = Math.min(2.2, H - 1.1);
      bookshelf(p, d.x1 + 0.15, hw - 0.08, sh, r);
      use(rm, d.x1 + 0.15, 0, hw - 0.08, sh);
    } else pot(p, (d.x1 + hw) / 2, 0, 0.36, r, "snake");
  }
  use(rm, d.x0, 0, d.x1, 1.45);
  // on the desk
  const mx = d.x0 + (d.x1 - d.x0) * r.range(0.35, 0.5);
  const scr = monitor(p, mx, d.top, r);
  p.rr(mx - 0.22, d.top, mx + 0.22, d.top + 0.03, 0.01, mix(PAPER, WALLS[4], 0.2), 0.8);
  const lampSide = mx - d.x0 > d.x1 - mx ? -1 : 1;
  if (r.chance(0.5)) deskLamp(p, lampSide < 0 ? d.x0 + 0.2 : d.x1 - 0.2, d.top, -lampSide, r);
  deskClutter(p, d, r, { skip: [[mx - 0.35, mx + 0.35], lampSide < 0 ? [d.x0, d.x0 + 0.4] : [d.x1 - 0.4, d.x1]] });
  // cable to the socket
  if (rm.socket !== undefined) p.line([[mx + 0.05, d.top - 0.02], [mx + 0.1, 0.25], [rm.socket, 0.2], [rm.socket, 0.33]], 2.4, INK);
  // the chair, pulled out a little
  const cx = mx + (mx - d.x0 > d.x1 - mx ? -0.66 : 0.66);
  if (r.chance(0.75)) officeChair(p, Math.max(d.x0 + 0.25, Math.min(d.x1 - 0.25, cx)), r);
  else woodChair(p, Math.max(d.x0 + 0.25, Math.min(d.x1 - 0.25, cx)), r);
  const bx = d.x1 + 0.2 < hw - 0.2 ? d.x1 + 0.18 : d.x0 - 0.18;
  if (Math.abs(bx) < hw - 0.15) {
    p.poly([[bx - 0.13, 0.38], [bx + 0.13, 0.38], [bx + 0.1, 0], [bx - 0.1, 0]], r.pick([DEEP, TEAL, METAL]), 1);
    p.ell(bx - 0.03, 0.4, 0.05, 0.04, PAPER, 0.6);
  }
  decorate(p, rm, r, r.chance(0.5) ? ["clock", "calendar", "shelf", "switch"] : ["print", "shelf", "clock", "switch"]);
  halloween(p, rm, r, { garland: r.chance(0.6) });
  const lamp = pendant(p, mx, Math.min(H - 0.85, 2.1), rm, r);
  return { lamp, screen: scr };
}

/** a room that holds a rule: a notice board with the rule pinned to it (the paper is 3D) */
export function ruleRoom(p, rm, look, r) {
  const { hw, H } = rm;
  const n = rm.notice;
  wallBase(p, rm, look, r);
  const b = { x0: n.x0 - 0.2, x1: n.x1 + 0.2, y0: n.y0 - 0.2, y1: n.y1 + 0.2 };
  backShadow(p, b.x0 - 0.09, b.y0 - 0.09, b.x1 + 0.09, b.y1 + 0.09, 0.28);
  if (rm.rule?.stone) {
    // a rule Kiro reloads: a stone niche let into the wall, the plaque (3D) set in it
    p.rect(b.x0 - 0.09, b.y0 - 0.09, b.x1 + 0.09, b.y1 + 0.09, mix(STONE, INK, 0.28), 1);
    p.rect(b.x0, b.y0, b.x1, b.y1, mix(STONE, INK, 0.58), 1);
    p.wash(b.x0, b.y1, b.x1, b.y1 - 0.4, 0.45, "down");
    p.wash(b.x0, b.y0, b.x0 + 0.3, b.y1, 0.3, "right");
  } else {
    p.rect(b.x0 - 0.09, b.y0 - 0.09, b.x1 + 0.09, b.y1 + 0.09, WOOD_DK, 1);
    p.rect(b.x0, b.y0, b.x1, b.y1, CORK, 1);
    for (let i = 0; i < (b.x1 - b.x0) * (b.y1 - b.y0) * 300; i++) {
      p.c.fillStyle = rgba(r.chance(0.5) ? INK : PAPER, 0.13);
      p.c.fillRect(r.range(b.x0, b.x1), r.range(b.y0, b.y1), p.px(2.2), p.px(2.2));
    }
    // older notes, mostly hidden under the rule; they show when it falls
    for (let i = 0; i < 4; i++) {
      const w = 0.3, h = 0.36;
      const x = r.range(n.x0 + 0.2, n.x1 - 0.5), y = r.range(n.y0 + 0.1, n.y1 - 0.5);
      p.rect(x, y, x + w, y + h, r.pick([mix(PAPER, CANDLE, 0.4), mix(PAPER, TEAL, 0.3), PAPER]), 0.7);
      for (let ly = y + h - 0.08; ly > y + 0.05; ly -= 0.04) p.line([[x + 0.04, ly], [x + w - 0.05, ly]], 1.2, INK, 0.4);
    }
    p.wash(b.x0, b.y1, b.x1, b.y1 - 0.3, 0.3, "down");
  }
  idPlate(p, b.x0 + 0.12, b.y1 + 0.04, rm.rule.id);
  use(rm, b.x0 - 0.1, 0, b.x1 + 0.1, b.y1 + 0.4);
  // a sideboard with candles under the board, as tall as the room under the board allows (none in a tiny room)
  const sx = Math.min(1.3, hw - 0.45);
  const sbH = Math.min(0.62, b.y0 - 0.2);
  const top = sbH >= 0.3 && sx > 0.4 ? sideboard(p, -sx, sx, r, { h: sbH }) : null;
  const items = r.chance(0.5) ? ["candles", "pumpkin", "books"] : ["books", "candles", "pumpkin"];
  if (top != null && n.y0 - top > 0.2) items.forEach((it, i) => {
    const x = -sx + 0.35 + i * ((2 * sx - 0.7) / 2);
    if (it === "candles") {
      candle(p, x - 0.1, top, 0.07, Math.min(0.26, n.y0 - top - 0.22), r);
      candle(p, x + 0.02, top, 0.06, Math.min(0.17, n.y0 - top - 0.22), r);
      candle(p, x + 0.12, top, 0.05, Math.min(0.11, n.y0 - top - 0.22), r);
    } else if (it === "pumpkin") pumpkin(p, x, top, Math.min(0.34, (n.y0 - top - 0.05) / 0.9), r);
    else {
      let yy = top;
      for (let j = 0; j < r.int(2, 3); j++) {
        const t = r.range(0.05, 0.07);
        p.rect(x - 0.18 + r.range(-0.03, 0.03), yy, x + 0.18 + r.range(-0.03, 0.03), yy + t, r.pick(BOOKS), 1);
        yy += t;
      }
    }
  });
  // the corners beside the board
  const corner = hw - (b.x1 + 0.12);
  for (const side of [-1, 1]) {
    const cx = side * (hw - corner / 2 - 0.05);
    if (corner > 0.26) {
      if (side < 0) pot(p, cx, 0, Math.min(0.42, corner * 0.85), r, corner > 0.4 ? r.pick(["snake", "tall"]) : "snake");
      else if (r.chance(0.5)) broom(p, cx - 0.12, r);
      else {
        p.rect(cx - 0.04, 0, cx + 0.04, 1.2, INK, 0);
        p.rect(cx - 0.16, 0, cx + 0.16, 0.06, INK, 0);
        candle(p, cx, 1.2, 0.08, 0.2, r);
      }
    }
  }
  if (corner > 0.4 && H - b.y1 > 1.0) clock(p, (hw - corner / 2 - 0.05) * r.pick([-1, 1]), H - 0.75, Math.min(0.2, corner * 0.4), r);
  halloween(p, rm, r, { garland: H - (b.y1 + 0.42) > 0.75 });
  const free = H - (b.y1 + 0.42);
  const lamp = free > 0.6 ? pendant(p, 0, b.y1 + 0.42 + Math.min(0.4, free * 0.3), rm, r) : pendant(p, 0, H - 0.26, rm, r, "dome");
  return { lamp, screen: null };
}

/** an empty room: storage, dust sheets, boxes, and someone in the wardrobe */
export function emptyRoom(p, rm, look, r) {
  const { hw, H } = rm;
  wallBase(p, rm, look, r);
  // where a picture used to hang, and wallpaper coming away
  const fx = r.range(-0.3, 0.6);
  p.rect(fx, 2.0, fx + 0.6, 2.75, rgba(PAPER, 0.12), 0);
  p.poly([[hw - 0.9, H - 0.2], [hw - 0.6, H - 0.2], [hw - 0.68, H - 1.1], [hw - 0.82, H - 0.95]], dk(look.wall, 0.7), 0.8);
  const wh = Math.min(2.15, H - 0.9);
  wardrobe(p, -hw + 0.12, -hw + 1.12, wh, r);
  const wx0 = r.range(-0.15, 0.1), wx1 = wx0 + 0.95;
  const wTop = H - 0.85;
  windowFrame(p, wx0, wx1, 1.5, wTop, r, { style: "plain" });
  // boarded up
  for (const [a, b] of [[1.65, 1.95], [2.35, 2.2], [wTop - 0.35, wTop - 0.2]]) {
    const c = mix(WOOD_LT, PAPER, 0.1);
    p.poly([[wx0 - 0.15, a - 0.08], [wx1 + 0.15, b - 0.08], [wx1 + 0.15, b + 0.08], [wx0 - 0.15, a + 0.08]], c, 1);
    p.ell(wx0 - 0.05, a, 0.015, 0.015, INK, 0);
    p.ell(wx1 + 0.05, b, 0.015, 0.015, INK, 0);
  }
  const top = cardboardStack(p, hw - 0.42, r.int(2, 3), r);
  const t2 = cardboardStack(p, wx1 + 0.05, r.int(1, 2), r);
  candle(p, wx1 + 0.05, t2, 0.08, 0.2, r);
  if (top < H - 1.2) pumpkin(p, hw - 0.5, top, 0.32, r);
  dustSheet(p, -0.2 + r.range(-0.1, 0.1), r);
  broom(p, -hw + 1.25, r);
  halloween(p, rm, r, { garland: false, big: true });
  const lamp = pendant(p, r.range(-0.3, 0.3), H - 1.0, rm, r, "bare");
  return { lamp, screen: null };
}

/** a floating shelf with a few things on it */
export function wallShelf(p, x0, x1, y, r) {
  const c = r.pick([WOOD, WOOD_LT, PAPER, PLUM]);
  backShadow(p, x0, y - 0.05, x1, y + 0.02, 0.2);
  for (const bx of [x0 + 0.12, x1 - 0.14]) p.poly([[bx, y], [bx + 0.02, y], [bx + 0.02, y - 0.16], [bx, y - 0.14]], INK, 0);
  let x = x0 + 0.06;
  const items = [r.pick(["books", "books", "pot"]), r.pick(["pumpkin", "candles", "skull", "cat"]), r.pick(["pot", "books"])];
  const seg = (x1 - x0 - 0.12) / items.length;
  for (const it of items) {
    const mid = x + seg / 2;
    if (it === "books") books(p, x, x + seg - 0.04, y + 0.04, 0.3, r, { holiday: 0 });
    else if (it === "pot") pot(p, mid, y + 0.04, Math.min(0.2, seg * 0.6), r, r.pick(["succulent", "bush", "snake"]));
    else if (it === "pumpkin") pumpkin(p, mid, y + 0.04, Math.min(0.24, seg * 0.8), r);
    else if (it === "candles") {
      candle(p, mid - 0.05, y + 0.04, 0.06, 0.16, r);
      candle(p, mid + 0.06, y + 0.04, 0.05, 0.1, r);
    } else if (it === "skull") skull(p, mid, y + 0.04, 0.14);
    else blackCat(p, mid, y + 0.04, 0.24);
    x += seg;
  }
  p.box(x0, y, x1, y + 0.045, c, { d: 0.25 });
}

/** a string of small orange bulbs, sagging under the ceiling; they glow like candles */
export function fairyLights(p, rm, r) {
  const { hw, H } = rm;
  const y = H - r.range(0.28, 0.38);
  const sag = r.range(0.2, 0.32);
  for (const [a, b] of [[-hw + 0.1, 0.05], [0.05, hw - 0.1]]) {
    const at = (t) => [a + (b - a) * t, y - sag * 4 * t * (1 - t)];
    const pts = [];
    for (let i = 0; i <= 16; i++) pts.push(at(i / 16));
    p.line(pts, 1.5, INK);
    const n = Math.round((b - a) / 0.2);
    for (let i = 1; i < n; i++) {
      const [bx, by] = at(i / n);
      const c = i % 2 ? PUMPKIN : CANDLE;
      p.ell(bx, by - 0.035, 0.022, 0.032, c, 0.5);
      p.glowEll("candle", bx, by - 0.035, 0.024, 0.034, 0.9);
      p.halo("candle", bx, by - 0.035, 0.14, 0.25);
    }
  }
}

// ───────────────────────── abandoned rooms ─────────────────────────
/*
 * A folder nobody uses: every room is shut up and left. The paper peels off the walls, damp has
 * run down from the ceiling, the furniture sits under dust sheets, the window is boarded and the
 * moon gets in through the gaps. Cobwebs everywhere, a spider the size of a hand, and now and
 * then someone who never left. The moonlight and the ghost go to the sky mask, so they are the
 * only things that read in the dark.
 */
const SHEET = mix(PAPER, WALLS[4], 0.22);
const DUST = mix(PAPER, WALLS[4], 0.45);

function abandonedLook(r) {
  return {
    wall: r.pick([mix(WALLS[1], WALLS[4], 0.5), mix(WALLS[0], WALLS[2], 0.5), mix(WALLS[3], WALLS[2], 0.55), mix(TEAL, DEEP, 0.6), mix(WALLS[4], WALLS[2], 0.4)]),
    paper: r.pick(["stripes", "diamond", "pin", "plain", "bats"]),
    wain: r.chance(0.5) ? r.pick([mix(WOOD, DEEP, 0.4), mix(WALLS[2], INK, 0.2), mix(TEAL, INK, 0.5)]) : null,
    wainH: r.range(0.85, 1.05),
    trim: r.pick([mix(PAPER, WALLS[4], 0.45), mix(WOOD_DK, WALLS[4], 0.3), DEEP]),
    floor: r.pick([mix(WOOD, WALLS[4], 0.35), mix(WOOD_DK, WALLS[4], 0.25), mix(WOOD_LT, WALLS[4], 0.45)]),
    floorKind: "boards",
  };
}

/** a web fanned out from (x, y) between angles a0 and a1 (radians, 0 = +x, ccw) */
export function fanWeb(p, x, y, a0, a1, size, r, { alpha = 0.7, rings = 5, spokes = 7 } = {}) {
  const c = p.c;
  const ends = [];
  for (let i = 0; i < spokes; i++) {
    const a = a0 + ((a1 - a0) * i) / (spokes - 1);
    ends.push([Math.cos(a), Math.sin(a), size * r.range(0.8, 1.12)]);
  }
  c.save();
  c.strokeStyle = rgba(PAPER, alpha);
  c.lineWidth = p.px(1.5);
  for (const [dx, dy, len] of ends) {
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x + dx * len, y + dy * len);
    c.stroke();
  }
  for (let j = 1; j <= rings; j++) {
    const t = j / (rings + 0.6);
    c.beginPath();
    for (let i = 0; i < spokes; i++) {
      const [dx, dy, len] = ends[i];
      const px = x + dx * len * t, py = y + dy * len * t;
      if (!i) c.moveTo(px, py);
      else {
        const [qx, qy, ql] = ends[i - 1];
        const mx = (px + x + qx * ql * t) / 2, my = (py + y + qy * ql * t) / 2;
        c.quadraticCurveTo(x + (mx - x) * 0.84, y + (my - y) * 0.84, px, py);
      }
    }
    c.stroke();
  }
  // a tear in it, and a strand blowing loose
  const [lx, ly, ll] = ends[r.int(1, spokes - 2)];
  p.line([[x + lx * ll, y + ly * ll], [x + lx * ll + r.range(-0.15, 0.15), y + ly * ll - r.range(0.2, 0.45)]], 1.2, PAPER, alpha * 0.7);
  c.restore();
}

/** loose strands sagging between two points, the grey of old webs */
function strands(p, a, b, n, r, sag = 0.25) {
  for (let i = 0; i < n; i++) {
    const s = sag * r.range(0.6, 1.4);
    const pts = [];
    for (let k = 0; k <= 12; k++) {
      const t = k / 12;
      pts.push([a[0] + (b[0] - a[0]) * t + r.range(-0.01, 0.01), a[1] + (b[1] - a[1]) * t - s * 4 * t * (1 - t)]);
    }
    p.line(pts, 1.1, PAPER, r.range(0.35, 0.6));
  }
}

/** a dust sheet thrown over something: pale cloth, folds, dust lying in its creases */
function sheet(p, pts, r, { folds = [], hem = true } = {}) {
  backShadow(p, Math.min(...pts.map((q) => q[0])), 0, Math.max(...pts.map((q) => q[0])), Math.max(...pts.map((q) => q[1])), 0.3);
  p.poly(pts, SHEET, 1);
  const c = p.c;
  c.save();
  c.beginPath();
  c.moveTo(pts[0][0], pts[0][1]);
  for (const q of pts.slice(1)) c.lineTo(q[0], q[1]);
  c.closePath();
  c.clip();
  // shade the side away from the window, and the dust settled on top
  const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y1 = Math.max(...ys);
  c.fillStyle = rgba(WALLS[2], 0.28);
  c.fillRect(x0 + (x1 - x0) * 0.62, 0, (x1 - x0) * 0.4, y1);
  p.wash(x0, y1, x1, y1 - 0.25, 0.18, "down");
  for (const f of folds) p.line(f, 1.8, dk(SHEET, 0.62));
  for (let i = 0; i < 40; i++) {
    c.fillStyle = rgba(INK, 0.06);
    c.fillRect(r.range(x0, x1), r.range(0, y1), p.px(2), p.px(2));
  }
  c.restore();
  if (hem) {
    // the hem lies on the floor in scallops
    const b = pts.filter((q) => q[1] < 0.02).map((q) => q[0]);
    if (b.length >= 2) {
      const h0 = Math.min(...b), h1 = Math.max(...b);
      for (let x = h0 + 0.12; x < h1 - 0.05; x += 0.22) p.line([[x, 0.0], [x - 0.04, 0.16 + r.range(0, 0.1)]], 1.4, dk(SHEET, 0.6), 0.8);
    }
  }
}

/** something tall under a sheet: a wardrobe, a grandfather clock, a mirror */
function sheetedTall(p, x0, x1, h, r) {
  const w = x1 - x0, m = (x0 + x1) / 2;
  const top = r.pick(["square", "round", "peak"]);
  const sh = top === "round" ? [[x1 - 0.08, h - 0.12], [m + w * 0.25, h], [m - w * 0.25, h], [x0 + 0.08, h - 0.12]] : top === "peak" ? [[x1 - 0.06, h - 0.25], [m, h + 0.1], [x0 + 0.06, h - 0.25]] : [[x1 - 0.04, h - 0.04], [x1 - 0.12, h], [x0 + 0.12, h], [x0 + 0.04, h - 0.04]];
  const pts = [[x0 - 0.1, 0], [x1 + 0.1, 0], [x1 + 0.02, 0.4], [x1, h * 0.6], ...sh, [x0, h * 0.6], [x0 - 0.02, 0.4]];
  sheet(p, pts, r, { folds: [[[m - 0.1, h - 0.1], [m - 0.18, 0.5], [m - 0.3, 0.04]], [[x0 + w * 0.75, h - 0.2], [x0 + w * 0.8, 0.6], [x1 - 0.02, 0.05]], [[x0 + w * 0.2, h * 0.7], [x0 + w * 0.15, 0.03]]] });
  // the sheet has slipped off a corner: the dark wood shows
  if (r.chance(0.5)) p.poly([[x1 - 0.02, h * 0.45], [x1, h * 0.75], [x1 - 0.22, h * 0.68]], WOOD_DK, 1);
  return h;
}

/** an armchair under a sheet: a high back and two arms */
function sheetedChair(p, x, r, w = 0.95) {
  const a = x - w / 2, b = x + w / 2;
  const pts = [[a - 0.06, 0], [b + 0.06, 0], [b + 0.02, 0.38], [b + 0.04, 0.62], [b - 0.1, 0.7], [b - 0.16, 0.58], [b - 0.2, 1.05], [x, 1.14], [a + 0.2, 1.05], [a + 0.16, 0.58], [a + 0.1, 0.7], [a - 0.04, 0.62], [a - 0.02, 0.38]];
  sheet(p, pts, r, { folds: [[[a + 0.2, 0.98], [a + 0.26, 0.56], [a + 0.14, 0.04]], [[b - 0.22, 0.98], [b - 0.3, 0.5], [b - 0.2, 0.04]], [[x, 0.6], [x + 0.06, 0.05]]] });
}

/** a table under a sheet, its legs below the hem, chairs stacked legs-up on top */
function sheetedTable(p, x0, x1, r, { chairs = true } = {}) {
  const h = 0.78;
  for (const lx of [x0 + 0.08, x1 - 0.14]) p.rect(lx, 0, lx + 0.06, 0.32, WOOD_DK, 1);
  const pts = [[x0 - 0.04, 0.28], [x1 + 0.04, 0.3], [x1 + 0.08, h - 0.04], [x1 - 0.04, h], [x0 + 0.04, h], [x0 - 0.08, h - 0.04]];
  sheet(p, pts, r, { hem: false, folds: [[[x0 + 0.3, h - 0.05], [x0 + 0.24, 0.32]], [[x1 - 0.35, h - 0.05], [x1 - 0.3, 0.33]]] });
  p.line([[x0 - 0.04, 0.28], [x0 + (x1 - x0) * 0.3, 0.24], [x0 + (x1 - x0) * 0.6, 0.29], [x1 + 0.04, 0.3]], 1.6, dk(SHEET, 0.6));
  if (!chairs) return h;
  // a chair upside down on the table: seat on the cloth, legs up
  const cx = x0 + (x1 - x0) * r.range(0.35, 0.6), c = mix(WOOD, WALLS[4], 0.3);
  p.rect(cx - 0.25, h, cx + 0.25, h + 0.06, c, 1);
  for (const dx of [-0.22, 0.17]) p.rect(cx + dx, h + 0.06, cx + dx + 0.05, h + 0.5, c, 1);
  p.rect(cx - 0.22, h + 0.3, cx + 0.22, h + 0.34, c, 0.8);
  fanWeb(p, cx + 0.22, h + 0.5, Math.PI, Math.PI * 1.5, 0.32, r, { alpha: 0.55, rings: 3, spokes: 5 });
  return h + 0.5;
}

/** the window, boarded up; the moon comes in through the gaps between the planks */
function boardedWindow(p, x0, x1, y0, y1, r) {
  windowFrame(p, x0, x1, y0, y1, r, { style: "plain", trim: mix(PAPER, WALLS[4], 0.45) });
  // dark behind the boards, the gaps lit by the sky
  const n = r.int(4, 6);
  const step = (y1 - y0) / n;
  for (let i = 0; i < n; i++) {
    const a = y0 + i * step + step * 0.18, b = a + step * r.range(0.6, 0.8);
    const tilt = r.range(-0.08, 0.08);
    const c = mix(mix(WOOD_LT, WALLS[4], 0.35), PAPER, r.range(0, 0.12));
    p.poly([[x0 - 0.18, a - tilt], [x1 + 0.18, a + tilt], [x1 + 0.18, b + tilt], [x0 - 0.18, b - tilt]], c, 1);
    p.line([[x0 - 0.1, (a + b) / 2 - tilt], [x1 + 0.1, (a + b) / 2 + tilt]], 1.2, INK, 0.3);
    for (const nx of [x0 - 0.08, x1 + 0.08]) p.ell(nx, (a + b) / 2 + (nx > x0 ? tilt : -tilt), 0.018, 0.018, INK, 0);
  }
  // the moonlit slits
  for (let i = 0; i < n; i++) {
    const a = y0 + i * step + step * 0.18 + step * 0.7, b = y0 + (i + 1) * step + step * 0.18;
    if (b > y1 - 0.02) continue;
    p.glowRect("sky", x0 + 0.02, a, x1 - 0.02, Math.min(b, y1), 0.85);
  }
  return { x0, x1, y0, y1 };
}

/** a shaft of moonlight from the window down to the floor, dust turning in it */
function moonShaft(p, w, r) {
  const dir = r.chance(0.5) ? 1 : -1;
  const pts = [[w.x0, w.y1 - 0.1], [w.x1, w.y1 - 0.1], [w.x1 + dir * 1.1, 0], [w.x0 + dir * 1.1, 0]];
  p.poly(pts, rgba(PAPER, 0.06), 0);
  p.glowPoly("sky", pts, 0.16);
  const c = p.c;
  for (let i = 0; i < 70; i++) {
    const t = r(), u = r();
    const y = w.y1 - 0.1 - t * (w.y1 - 0.1);
    const xa = w.x0 + dir * 1.1 * t, xb = w.x1 + dir * 1.1 * t;
    const x = xa + (xb - xa) * u;
    const s = r.range(0.008, 0.02);
    c.fillStyle = rgba(PAPER, r.range(0.3, 0.7));
    c.fillRect(x, y, s, s);
    p.glowRect("sky", x - s, y - s, x + s * 2, y + s * 2, 0.7);
  }
}

/** the bulb on its frayed cord, dead, webbed to the ceiling */
function deadBulb(p, x, yb, rm, r) {
  const { H } = rm;
  const sway = r.range(-0.12, 0.12);
  p.rr(x - 0.08, H - 0.05, x + 0.08, H + 0.02, 0.02, mix(PAPER, WALLS[4], 0.4), 1);
  p.line([[x, H], [x + sway * 0.5, (H + yb) / 2], [x + sway, yb + 0.16]], 2.4);
  p.rect(x + sway - 0.03, yb + 0.07, x + sway + 0.03, yb + 0.16, INK, 0);
  p.ell(x + sway, yb + 0.02, 0.055, 0.065, mix(WALLS[4], PAPER, 0.35), 0.8);
  p.line([[x + sway - 0.02, yb + 0.05], [x + sway + 0.01, yb], [x + sway - 0.015, yb - 0.02]], 1.2, INK, 0.7);
  strands(p, [x + sway, yb + 0.1], [x + sway + 0.6, H - 0.05], 2, r, 0.12);
  strands(p, [x + sway, yb + 0.12], [x + sway - 0.5, H - 0.05], 1, r, 0.1);
  return { x: x + sway, y: yb };
}

/** a ghost that never left: a sheet floating in the dark, lit by the moon */
function floatingGhost(p, x, y, s, r) {
  const d = r.chance(0.5) ? 1 : -1;
  const body = [];
  for (let i = 0; i <= 16; i++) {
    const a = (i / 16) * Math.PI;
    body.push([x + Math.cos(a) * s * 0.42, y + Math.sin(a) * s * 0.46]);
  }
  const tail = [[x - s * 0.44, y - s * 0.5], [x - s * 0.3, y - s * 0.78], [x - s * 0.12, y - s * 0.62], [x + s * 0.04, y - s * 0.86], [x + s * 0.2, y - s * 0.66], [x + s * 0.36, y - s * 0.84], [x + s * 0.48, y - s * 0.52]];
  const pts = [...body, ...tail.map(([a, b]) => [a + d * 0.06 * s * (b - y), b])];
  p.poly(pts, rgba(PAPER, 0.82), 1);
  p.glowPoly("sky", pts, 0.6);
  p.ell(x - s * 0.13 + d * s * 0.05, y + s * 0.1, s * 0.07, s * 0.11, INK, 0);
  p.ell(x + s * 0.11 + d * s * 0.05, y + s * 0.1, s * 0.07, s * 0.11, INK, 0);
  p.ell(x + d * s * 0.04, y - s * 0.12, s * 0.06, s * 0.09, INK, 0);
  // an arm reaching
  p.poly([[x + d * s * 0.38, y - s * 0.05], [x + d * s * 0.7, y + s * 0.08], [x + d * s * 0.66, y - s * 0.04], [x + d * s * 0.4, y - s * 0.2]], rgba(PAPER, 0.82), 0.8);
  p.halo("sky", x, y, s * 1.1, 0.25);
}

/** damp, peeling paper, cracks and the pale squares where pictures hung */
function decay(p, rm, look, r) {
  const { hw, H } = rm;
  const c = p.c;
  // water stains run down from the ceiling
  for (let i = 0; i < r.int(2, 4); i++) {
    const x = r.range(-hw + 0.3, hw - 0.3), w = r.range(0.3, 0.8), h = r.range(0.5, 1.4);
    const col = dk(look.wall, 0.62);
    p.ell(x, H - 0.13 - h * 0.35, w / 2, h * 0.45, rgba(col, 0.35), 0);
    p.ell(x + r.range(-0.05, 0.05), H - 0.13 - h * 0.3, w * 0.42, h * 0.38, null, 0);
    c.save();
    c.strokeStyle = rgba(dk(look.wall, 0.45), 0.5);
    c.lineWidth = p.px(1.6);
    c.beginPath();
    c.ellipse(x, H - 0.13 - h * 0.35, Math.abs(w / 2), Math.abs(h * 0.45), 0, Math.PI * 0.05, Math.PI * 0.95, true);
    c.stroke();
    c.restore();
    for (let k = 0; k < r.int(1, 3); k++) {
      const dx = x + r.range(-w * 0.35, w * 0.35);
      p.line([[dx, H - 0.13 - h * 0.6], [dx + r.range(-0.03, 0.03), H - 0.13 - h * r.range(0.9, 1.5)]], 2, dk(look.wall, 0.55), 0.45);
    }
  }
  // where the pictures hung
  for (let i = 0; i < r.int(1, 2); i++) {
    const x = r.range(-hw + 0.4, hw - 0.9), y = r.range(1.7, Math.max(1.8, H - 1.2)), w = r.range(0.4, 0.7), h = r.range(0.5, 0.75);
    p.rect(x, y, x + w, y + h, rgba(mix(look.wall, PAPER, 0.5), 0.35), 0);
    p.ell(x + w / 2, y + h + 0.06, 0.015, 0.015, INK, 0);
  }
  // the paper coming away: a flap curling off the wall, the plaster and lath behind it
  for (let i = 0; i < r.int(2, 3); i++) {
    const x = r.range(-hw + 0.2, hw - 0.7), y1 = r.range(H * 0.55, H - 0.2), w = r.range(0.35, 0.7), h = r.range(0.5, 1.1);
    const y0 = Math.max(0.2, y1 - h);
    p.rect(x, y0, x + w, y1, mix(PAPER, WALLS[4], 0.5), 0.8);
    for (let y = y0 + 0.06; y < y1; y += 0.07) p.line([[x + 0.02, y], [x + w - 0.02, y]], 1.4, mix(WOOD, WALLS[4], 0.4), 0.8);
    const curl = r.chance(0.5) ? 1 : -1;
    const ex = curl > 0 ? x + w : x;
    p.poly([[ex, y1], [ex, y0 + h * 0.35], [ex + curl * w * 0.35, y0 + h * 0.15], [ex + curl * w * 0.55, y0 + h * 0.4], [ex + curl * w * 0.3, y1 - 0.05]], mix(look.wall, PAPER, 0.35), 1);
    p.wash(ex, y0, ex + curl * w * 0.4, y1, 0.25, curl > 0 ? "right" : "left");
  }
  // cracks
  for (let i = 0; i < r.int(2, 3); i++) {
    let x = r.pick([-hw + 0.05, hw - 0.05, r.range(-hw, hw)]), y = r.chance(0.5) ? H - 0.15 : r.range(0.3, H * 0.5);
    const pts = [[x, y]];
    const dy = y > H / 2 ? -1 : 1;
    for (let k = 0; k < 7; k++) pts.push([(x += r.range(-0.18, 0.18)), (y += dy * r.range(0.08, 0.2))]);
    p.line(pts, 1.6, INK, 0.6);
  }
}

/** a picture fallen off its nail, leaning against the wall */
function fallenFrame(p, x, r) {
  const w = r.range(0.45, 0.65), h = r.range(0.55, 0.8), t = r.range(0.12, 0.22);
  const pts = [[x, 0], [x + w, 0], [x + w + t, h], [x + t, h]];
  backShadow(p, x, 0, x + w + t, h, 0.25);
  p.poly(pts, r.pick([WOOD_DK, INK, mix(PAPER, WALLS[4], 0.4)]), 1);
  const m = 0.06;
  p.poly([[x + m, m], [x + w - m, m], [x + w + t - m, h - m], [x + t + m, h - m]], mix(WALLS[2], WALLS[4], 0.4), 0.8);
  p.line([[x + w * 0.3, m + 0.05], [x + w * 0.55 + t * 0.5, h * 0.5], [x + w * 0.4 + t, h - m - 0.04]], 1.5, PAPER, 0.5);
}

/** a fine grey haze: everything faded under years of dust */
function dustOver(p, rm, r, n = 2200) {
  const { hw, H } = rm;
  const c = p.c;
  c.fillStyle = rgba(DUST, 0.1);
  c.fillRect(-hw - 0.1, -0.1, 2 * hw + 0.2, H + 0.2);
  for (let i = 0; i < n; i++) {
    c.fillStyle = rgba(r.chance(0.7) ? DUST : INK, r.range(0.06, 0.16));
    const s = p.px(r.range(1, 3));
    c.fillRect(r.range(-hw, hw), r.range(0, H), s, s);
  }
  // drifts along the skirting
  c.fillStyle = rgba(DUST, 0.18);
  c.fillRect(-hw, 0, 2 * hw, 0.05);
}

/** the back wall of an abandoned room; returns the dead bulb's position */
export function abandonedRoom(p, rm, look, r) {
  const { hw, H } = rm;
  wallBase(p, rm, look, r);
  decay(p, rm, look, r);
  const v = rm.variant ?? r.int(0, 2);
  // the boarded window, and the moon through it
  const ww = r.range(0.9, 1.1);
  const wx0 = THREE_clamp(r.range(-0.55, 0.15), -hw + 1.3, hw - 1.4 - ww);
  const w = boardedWindow(p, wx0, wx0 + ww, 1.45, H - 0.8, r);
  // under the sheets
  const tallH = Math.min(2.2, H - 0.9);
  sheetedTall(p, -hw + 0.15, -hw + 1.05, tallH, r);
  if (v === 0) {
    sheetedChair(p, (wx0 + ww / 2) * 0.6 + 0.1, r);
    sheetedTable(p, hw - 1.45, hw - 0.15, r);
  } else if (v === 1) {
    sheetedTable(p, wx0 - 0.15, wx0 + ww + 0.2, r, { chairs: r.chance(0.6) });
    const top = cardboardStack(p, hw - 0.45, r.int(2, 3), r);
    p.rect(hw - 0.8, top - 0.01, hw - 0.1, top + 0.02, rgba(DUST, 0.8), 0);
    fanWeb(p, hw - 0.12, top, Math.PI / 2, Math.PI, 0.45, r, { alpha: 0.6, rings: 4 });
  } else {
    sheetedChair(p, wx0 + ww / 2, r, 1.15);
    fallenFrame(p, hw - 1.25, r);
    sheetedChair(p, hw - 0.5, r, 0.7);
  }
  if (r.chance(0.6)) fallenFrame(p, -hw + 1.15, r);
  broom(p, r.chance(0.5) ? -hw + 1.3 : hw - 0.35, r);
  // webs: every corner, over the furniture, across the window
  cobweb(p, -hw, H - 0.13, 1, r.range(1.0, 1.4), r);
  cobweb(p, hw, H - 0.13, -1, r.range(0.9, 1.3), r);
  fanWeb(p, -hw + 1.05, tallH, Math.PI * 0.15, Math.PI * 0.5, Math.min(0.9, H - tallH - 0.15), r, { alpha: 0.6 });
  fanWeb(p, w.x1, w.y1, 0, Math.PI * 0.5, 0.5, r, { alpha: 0.5, rings: 4 });
  fanWeb(p, -hw, 0.15, 0, Math.PI * 0.5, 0.5, r, { alpha: 0.45, rings: 3 });
  fanWeb(p, hw, 0.15, Math.PI * 0.5, Math.PI, 0.45, r, { alpha: 0.45, rings: 3 });
  strands(p, [-hw + 0.3, H - 0.14], [hw - 0.4, H - 0.14], r.int(2, 4), r, 0.35);
  strands(p, [-hw + 1.0, tallH], [w.x0, w.y1 - 0.1], 2, r, 0.2);
  moonShaft(p, w, r);
  const lamp = deadBulb(p, r.range(-0.4, 0.4), H - r.range(0.9, 1.15), rm, r);
  // who still lives here
  const who = r();
  if (who < 0.26) floatingGhost(p, r.range(-hw + 1.2, hw - 1.0), r.range(1.4, Math.max(1.5, H - 1.0)), r.range(0.75, 0.95), r);
  else if (who < 0.72) {
    const sx = r.range(-hw + 0.5, hw - 0.5);
    spider(p, sx, H - 0.13, r.range(0.6, 1.3), 0.12);
    fanWeb(p, sx, H - 0.13, -Math.PI * 0.85, -Math.PI * 0.15, 0.6, r, { alpha: 0.55 });
  }
  if (r.chance(0.3)) blackCat(p, hw - 0.6, 0, 0.32);
  dustOver(p, rm, r);
  return { lamp, screen: null };
}
const THREE_clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/** a side wall of an abandoned room: x from the back corner (-hw) to the facade (+hw) */
export function abandonedSide(p, rm, look, r) {
  const { hw, H } = rm;
  p.rect(-hw, 0, hw, H, dk(look.wall, 0.86), 0);
  if (look.paper === "stripes") for (let x = -hw; x < hw; x += 0.5) p.rect(x, 0, x + 0.25, H, rgba(dk(look.wall, 0.74), 0.55), 0);
  if (look.wain) {
    p.rect(-hw, 0, hw, look.wainH, dk(look.wain, 0.9), 0);
    p.rect(-hw, look.wainH, hw, look.wainH + 0.07, look.trim, 1);
  }
  p.rect(-hw, 0, hw, 0.15, look.trim, 1);
  p.rect(-hw, H - 0.13, hw, H + 0.05, look.trim, 1);
  decay(p, rm, look, r);
  p.wash(-hw, 0, -hw + 0.8, H, 0.45, "right");
  p.wash(-hw, H - 0.13, hw, H - 0.9, 0.35, "down");
  if (r.chance(0.5)) {
    // a door, nailed shut
    const x0 = -hw + 0.5, x1 = x0 + 0.9;
    p.rect(x0 - 0.08, 0, x1 + 0.08, 2.1, look.trim, 1);
    p.rect(x0, 0, x1, 2.02, mix(WOOD_DK, WALLS[4], 0.3), 1);
    for (const [a, b] of [[0.7, 0.85], [1.35, 1.2]]) p.poly([[x0 - 0.12, a - 0.06], [x1 + 0.12, b - 0.06], [x1 + 0.12, b + 0.06], [x0 - 0.12, a + 0.06]], mix(WOOD_LT, WALLS[4], 0.35), 1);
  }
  cobweb(p, -hw, H - 0.13, 1, r.range(0.8, 1.2), r);
  fanWeb(p, -hw, 0.15, 0, Math.PI * 0.5, 0.45, r, { alpha: 0.45, rings: 3 });
  strands(p, [-hw + 0.2, H - 0.15], [hw - 0.2, H - 0.15], 2, r, 0.3);
  dustOver(p, rm, r, 900);
}

/** the floor: boards under dust, a few missing, footprints going somewhere */
export function abandonedFloor(p, rm, look, r) {
  const { hw, H } = rm; // x across the room, y from the facade (0) to the back wall (H)
  p.rect(-hw, 0, hw, H, look.floor, 0);
  for (let y = 0, row = 0; y < H; y += 0.24, row++) {
    p.line([[-hw, y], [hw, y]], 1.6, INK, 0.4);
    for (let x = -hw + ((row * 0.73) % 1.6); x < hw; x += 1.6) p.line([[x, y], [x, y + 0.24]], 1.4, INK, 0.35);
  }
  // boards gone: the dark beneath
  for (let i = 0; i < r.int(1, 3); i++) {
    const y = Math.floor(r.range(0.3, H - 0.6) / 0.24) * 0.24, x = r.range(-hw + 0.3, hw - 1.2);
    p.rect(x, y, x + r.range(0.5, 1.1), y + 0.24, mix(INK, DEEP, 0.3), 1);
  }
  // dust: thick at the walls, thinner where the moon falls
  const c = p.c;
  c.fillStyle = rgba(DUST, 0.32);
  c.fillRect(-hw, 0, 2 * hw, H);
  for (let i = 0; i < 500; i++) {
    c.fillStyle = rgba(r.chance(0.6) ? DUST : INK, r.range(0.1, 0.25));
    const s = p.px(r.range(2, 5));
    c.fillRect(r.range(-hw, hw), r.range(0, H), s, s);
  }
  // plaster fallen from the ceiling
  for (let i = 0; i < r.int(3, 7); i++) {
    const x = r.range(-hw + 0.2, hw - 0.2), y = r.range(0.2, H - 0.2), s = r.range(0.04, 0.1);
    p.poly([[x - s, y - s * 0.6], [x + s * 0.8, y - s], [x + s, y + s * 0.5], [x - s * 0.4, y + s]], mix(PAPER, WALLS[4], 0.4), 0.6);
  }
  // footprints in the dust, from the facade toward the back wall, and they stop
  if (r.chance(0.55)) {
    let x = r.range(-hw * 0.5, hw * 0.5);
    const drift = r.range(-0.15, 0.15);
    for (let y = 0.25, k = 0; y < H * r.range(0.5, 0.85); y += 0.32, k++) {
      const fx = x + (k % 2 ? 0.09 : -0.09);
      p.ell(fx, y, 0.045, 0.09, rgba(dk(look.floor, 0.7), 0.7), 0);
      x += drift * 0.3;
    }
  }
  p.wash(-hw, H, hw, H - 0.9, 0.45, "down");
}

/** the ceiling: cracked plaster, a hole to the lath, the damp spreading */
export function abandonedCeiling(p, rm, look, r) {
  const { hw, H } = rm;
  p.rect(-hw, 0, hw, H, mix(look.trim, WALLS[2], 0.4), 0);
  const x = r.range(-hw + 0.5, hw - 1.2), y = r.range(0.3, H - 0.9);
  p.ell(x + 0.35, y + 0.3, r.range(0.5, 0.8), r.range(0.3, 0.5), rgba(dk(look.trim, 0.5), 0.35), 0);
  p.poly([[x, y], [x + 0.6, y - 0.05], [x + 0.7, y + 0.35], [x + 0.2, y + 0.45]], mix(PAPER, WALLS[4], 0.45), 1);
  for (let ly = y + 0.04; ly < y + 0.42; ly += 0.06) p.line([[x + 0.05, ly], [x + 0.62, ly]], 1.3, mix(WOOD, WALLS[4], 0.4));
  for (let i = 0; i < 3; i++) {
    let cx = r.range(-hw, hw), cy = r.range(0, H);
    const pts = [[cx, cy]];
    for (let k = 0; k < 6; k++) pts.push([(cx += r.range(-0.25, 0.25)), (cy += r.range(-0.2, 0.2))]);
    p.line(pts, 1.4, INK, 0.5);
  }
  p.wash(-hw, H, hw, H - 1, 0.45, "down");
  dustOver(p, rm, r, 400);
}

// ───────────────────────── the lobby ─────────────────────────
/*
 * Every building's ground floor has a lobby. On its back wall, a paper notice exactly like the rule
 * notices upstairs, pinned to the same cork board, says in one line what the folder is (its audit
 * line, a note, or the analyzer's summary; the band says which). The paper is 3D (interiors.js);
 * the board, the bench and the lamps are painted on the wall.
 */
const BRASS = mix(CANDLE, WOOD, 0.35);

/** the cork board a notice is pinned to, painted around rm.notice (painted metres); returns its rect */
function corkBoard(p, n, r, { older = true } = {}) {
  const b = { x0: n.x0 - 0.2, x1: n.x1 + 0.2, y0: n.y0 - 0.2, y1: n.y1 + 0.2 };
  backShadow(p, b.x0 - 0.09, b.y0 - 0.09, b.x1 + 0.09, b.y1 + 0.09, 0.28);
  p.rect(b.x0 - 0.09, b.y0 - 0.09, b.x1 + 0.09, b.y1 + 0.09, WOOD_DK, 1);
  p.rect(b.x0, b.y0, b.x1, b.y1, CORK, 1);
  for (let i = 0; i < (b.x1 - b.x0) * (b.y1 - b.y0) * 300; i++) {
    p.c.fillStyle = rgba(r.chance(0.5) ? INK : PAPER, 0.13);
    p.c.fillRect(r.range(b.x0, b.x1), r.range(b.y0, b.y1), p.px(2.2), p.px(2.2));
  }
  // older notes, mostly hidden under the notice
  if (older) {
    for (let i = 0; i < 4; i++) {
      const w = 0.3, h = 0.36;
      const x = r.range(n.x0 + 0.2, n.x1 - 0.5), y = r.range(n.y0 + 0.1, Math.max(n.y0 + 0.1, n.y1 - 0.5));
      p.rect(x, y, x + w, y + h, r.pick([mix(PAPER, CANDLE, 0.4), mix(PAPER, TEAL, 0.3), PAPER]), 0.7);
      for (let ly = y + h - 0.08; ly > y + 0.05; ly -= 0.04) p.line([[x + 0.04, ly], [x + w - 0.05, ly]], 1.2, INK, 0.4);
    }
  }
  p.wash(b.x0, b.y1, b.x1, b.y1 - 0.3, 0.3, "down");
  return b;
}

/** a lobby's back wall around its notice (rm.notice, painted metres): the board, a bench, plants, a lamp */
export function lobbyRoom(p, rm, look, r) {
  const { hw, H } = rm;
  wallBase(p, rm, look, r);
  const b = corkBoard(p, rm.notice, r, { older: false });
  use(rm, b.x0 - 0.25, 0, b.x1 + 0.25, b.y1 + 0.35);
  // a bench under the board
  const bx = Math.min(1.1, (b.x1 - b.x0) / 2 - 0.1), seat = Math.min(0.46, b.y0 - 0.12);
  if (seat > 0.25) {
    for (const x of [-bx + 0.12, bx - 0.12]) p.rect(x - 0.04, 0, x + 0.04, seat, WOOD_DK, 0.8);
    p.box(-bx, seat - 0.07, bx, seat, mix(WOOD, PUMPKIN, 0.15), { d: 0.35 });
    pumpkin(p, bx - 0.28, seat, Math.min(0.3, b.y0 - seat - 0.04), r);
  }
  // the corners: a lamp standard on one side, a tall plant or an umbrella stand on the other
  const corner = hw - (b.x1 + 0.14);
  let lamp = null;
  if (corner > 0.35) {
    const lx = hw - corner / 2;
    const top = Math.min(H - 0.5, b.y1 + 0.2);
    p.line([[lx, 0.06], [lx, top - 0.2]], 3.2);
    p.ell(lx, 0.05, 0.16, 0.04, INK, 0);
    p.poly([[lx - 0.2, top - 0.22], [lx + 0.2, top - 0.22], [lx + 0.13, top + 0.08], [lx - 0.13, top + 0.08]], mix(PAPER, CANDLE, 0.3), 1);
    p.glowPoly("lamp", [[lx - 0.19, top - 0.21], [lx + 0.19, top - 0.21], [lx + 0.12, top + 0.07], [lx - 0.12, top + 0.07]], 0.9);
    p.halo("lamp", lx, top - 0.05, 1.1, 0.5);
    lamp = { x: lx, y: top - 0.05 };
    const ox = -lx;
    if (r.chance(0.6)) pot(p, ox, 0, Math.min(0.5, corner * 0.8), r, "tall");
    else {
      p.poly([[ox - 0.14, 0.62], [ox + 0.14, 0.62], [ox + 0.11, 0], [ox - 0.11, 0]], mix(TEAL, INK, 0.3), 1);
      p.line([[ox - 0.04, 0.6], [ox - 0.09, 1.05]], 3, BLOOD);
      p.line([[ox + 0.05, 0.6], [ox + 0.1, 0.95]], 3, INK);
    }
  }
  // a candle on each side above the board, where there is room
  if (H - (b.y1 + 0.14) > 0.5) {
    for (const s of [-1, 1]) {
      const x = s * Math.min(hw - 0.3, (b.x1 - b.x0) / 2 - 0.15);
      p.rect(x - 0.12, b.y1 + 0.16, x + 0.12, b.y1 + 0.2, BRASS, 0.7);
      candle(p, x, b.y1 + 0.2, 0.06, 0.16, r);
    }
  }
  halloween(p, rm, r, { garland: H - (b.y1 + 0.14) > 0.85 });
  if (!lamp) lamp = pendant(p, 0, Math.max(b.y1 + 0.2, H - 0.3), rm, r, "dome", BRASS);
  return { lamp, screen: null };
}

/**
 * A plain room: the wall, and the board a notice is pinned to when it has one. What a room falls back
 * to when its furnished painting fails (a room too small for its props), so it is never left black.
 */
export function plainRoom(p, rm, look, r) {
  p.reset();
  wallBase(p, rm, look, r);
  if (rm.notice) corkBoard(p, rm.notice, r, { older: false });
  return { lamp: { x: 0, y: Math.max(0.4, rm.H - 0.3) }, screen: null };
}
