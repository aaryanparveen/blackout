import * as THREE from "three";
import * as R from "./room-paint.js";
import * as E from "./exterior-paint.js";

/*
 * Rooftops carry the codebase. Every file in a folder is a structure on its folder's roof, sized
 * by its line count (towerSize): stair huts, water towers, billboards, sheds, chimneys, masts,
 * a lantern tower. Each building speaks one rooftop language (the civic hall's belfries, the
 * station's signal gear, the helpers' jumble of tin and brick), painted by the hand that painted
 * the rooms, with cobwebs, crows, a witch's-hat water tank and strings of paper lanterns.
 *
 * A roof is one merged mesh over one painted atlas, plus one ink hull: two draws. A file in the
 * agent's context lights its structure's windows and lamps (the atlas mask's red channel, keyed
 * by a per-vertex slot); a new file grows out of the roof as a mesh of its own.
 */

const { INK, WALLS, PAPER, PUMPKIN, CANDLE, TEAL, BLOOD, WIN_LIT, mix, dk, rgba, rng, hashStr } = E;
const { WOOD, WOOD_LT, WOOD_DK, METAL, PLUM, DEEP, STONE, BRICK, COPPER, TAR, LEAF } = E;
const UP = new THREE.Vector3(0, 1, 0);
const ray = new THREE.Raycaster();
const down = new THREE.Vector3(0, -1, 0);

export function roofHeight(node, x, z, fallback) {
  ray.set(new THREE.Vector3(x, 400, z), down);
  const hit = ray.intersectObject(node, true)[0];
  return hit ? hit.point.y : fallback;
}

export const towerSize = (lines) => ({
  h: THREE.MathUtils.clamp(0.42 * Math.sqrt(lines), 0.7, 16),
  s: THREE.MathUtils.clamp(1.1 + Math.sqrt(lines) * 0.075, 1.2, 4.2),
});

// ───────────────────────── geometry: one kit per roof ─────────────────────────
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _n = new THREE.Vector3();

/**
 * Merged painted geometry (position, normal, uv in a region, slot) and its ink hull. A coded kit
 * also gives every vertex the building code in `code` (exterior-paint.js BSTATE), as `aB`.
 */
export class Kit {
  constructor() {
    Object.assign(this, { P: [], N: [], L: [], G: [], S: [], I: [], HP: [], HI: [], BC: [], HBC: [], code: -1, coded: false });
  }
  get n() {
    return this.P.length / 3;
  }
  v(p, n, u, v, reg, slot) {
    this.P.push(p.x, p.y, p.z);
    this.N.push(n.x, n.y, n.z);
    this.L.push(u, v);
    this.G.push(reg);
    this.S.push(slot);
    this.BC.push(this.code);
  }
  /** a quad from corner o along U (the region's u) and V (its v) */
  quad(o, U, V, n, reg, slot, [u0, v0, u1, v1] = [0, 0, 1, 1]) {
    const b = this.n;
    this.v(o, n, u0, v0, reg, slot);
    this.v(_a.copy(o).add(U), n, u1, v0, reg, slot);
    this.v(_a.copy(o).add(U).add(V), n, u1, v1, reg, slot);
    this.v(_a.copy(o).add(V), n, u0, v1, reg, slot);
    this.I.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  hquad(o, U, V) {
    const b = this.HP.length / 3;
    for (const p of [o, _a.copy(o).add(U), _b.copy(o).add(U).add(V), new THREE.Vector3().copy(o).add(V)]) this.HP.push(p.x, p.y, p.z);
    this.HBC.push(this.code, this.code, this.code, this.code);
    this.HI.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  /**
   * A box standing on c (bottom centre): w across (B.r), d deep (B.f), h tall.
   * regs: { front, back, left, right, top } regions (or arrays [region, uv] to use a part of one).
   */
  box(c, w, h, d, B, regs, slot, ink = 0.05) {
    const { r, f } = B;
    const at = (sr, sf, y) => new THREE.Vector3().copy(c).addScaledVector(r, (sr * w) / 2).addScaledVector(f, (sf * d) / 2).setY(c.y + y);
    const R_ = r.clone().multiplyScalar(w), F = f.clone().multiplyScalar(d), H = UP.clone().multiplyScalar(h);
    const face = (reg, o, U, V, n) => {
      if (!reg) return;
      const [rg, uv] = Array.isArray(reg) ? reg : [reg, undefined];
      this.quad(o, U, V, n, rg, slot, uv);
    };
    face(regs.front, at(-1, 1, 0), R_, H, f);
    face(regs.back ?? regs.side, at(1, -1, 0), R_.clone().negate(), H, f.clone().negate());
    face(regs.right ?? regs.side, at(1, 1, 0), F.clone().negate(), H, r);
    face(regs.left ?? regs.side, at(-1, -1, 0), F, H, r.clone().negate());
    face(regs.top, at(-1, 1, h), R_, F.clone().negate(), UP);
    if (ink > 0) this.hbox(c, w + 2 * ink, h + ink, d + 2 * ink, B);
  }
  hbox(c, w, h, d, B) {
    const { r, f } = B;
    const at = (sr, sf, y) => new THREE.Vector3().copy(c).addScaledVector(r, (sr * w) / 2).addScaledVector(f, (sf * d) / 2).setY(c.y + y);
    const R_ = r.clone().multiplyScalar(w), F = f.clone().multiplyScalar(d), H = UP.clone().multiplyScalar(h);
    this.hquad(at(-1, 1, 0), R_, H);
    this.hquad(at(1, -1, 0), R_.clone().negate(), H);
    this.hquad(at(1, 1, 0), F.clone().negate(), H);
    this.hquad(at(-1, -1, 0), F, H);
    this.hquad(at(-1, 1, h), R_, F.clone().negate());
  }
  /**
   * A surface of revolution about c: profile [[radius, y], ...] bottom to top; u runs round
   * from the back, so the region's middle faces front (B.f). `lean` bends the top sideways.
   */
  lathe(c, prof, B, reg, slot, { seg = 14, ink = 0.05, lean = null, vRange = null } = {}) {
    const { r, f } = B;
    const n = prof.length;
    const y0 = prof[0][1], y1 = prof[n - 1][1];
    const ring = (rad, y, i, k) => {
      const th = (i / seg - 0.5) * Math.PI * 2;
      const t = (y - y0) / Math.max(1e-6, y1 - y0);
      const p = new THREE.Vector3().copy(c).addScaledVector(r, Math.sin(th) * rad).addScaledVector(f, Math.cos(th) * rad).setY(c.y + y);
      if (lean) p.addScaledVector(lean, t * t);
      return p;
    };
    for (const [scale, hull] of ink > 0 ? [[1, false], [1, true]] : [[1, false]]) {
      const base = hull ? this.HP.length / 3 : this.n;
      for (let j = 0; j < n; j++) {
        const [rad, y] = prof[j];
        const rr = hull ? rad + ink : rad;
        const yy = hull ? y + (j === n - 1 ? ink : j === 0 ? 0 : 0) : y;
        const v = vRange ? vRange[0] + ((y - y0) / Math.max(1e-6, y1 - y0)) * (vRange[1] - vRange[0]) : (y - y0) / Math.max(1e-6, y1 - y0);
        // slope of the profile, for the normal
        const [ra, ya] = prof[Math.max(0, j - 1)], [rb, yb] = prof[Math.min(n - 1, j + 1)];
        const dr = rb - ra, dy = yb - ya;
        for (let i = 0; i <= seg; i++) {
          const p = ring(rr, yy, i, j);
          if (hull) this.HP.push(p.x, p.y, p.z), this.HBC.push(this.code);
          else {
            const th = (i / seg - 0.5) * Math.PI * 2;
            _n.copy(r).multiplyScalar(Math.sin(th)).addScaledVector(f, Math.cos(th)).multiplyScalar(dy).addScaledVector(UP, -dr).normalize();
            this.v(p, _n, i / seg, v, reg, slot);
          }
        }
      }
      const I = hull ? this.HI : this.I;
      for (let j = 0; j < n - 1; j++)
        for (let i = 0; i < seg; i++) {
          const a = base + j * (seg + 1) + i, b = a + seg + 1;
          I.push(a, a + 1, b + 1, a, b + 1, b);
        }
    }
  }
  cyl(c, rad, h, B, reg, slot, o = {}) {
    this.lathe(c, [[rad, 0], [rad, h]], B, reg, slot, o);
  }
  /** a flat vertical cut-out facing B.f (its material is double-sided) */
  card(c, w, h, B, reg, slot, { turn = false } = {}) {
    const r = turn ? B.f : B.r, f = turn ? B.r.clone().negate() : B.f;
    const o = new THREE.Vector3().copy(c).addScaledVector(r, -w / 2);
    this.quad(o, r.clone().multiplyScalar(w), UP.clone().multiplyScalar(h), f, reg, slot);
  }
  /** a lying quad, e.g. the deck: x0..x1 along B.r, z along -B.f */
  flat(o, U, V, reg, slot) {
    this.quad(o, U, V, UP, reg, slot);
  }
  /** any BufferGeometry already in place, its uv squeezed into a region */
  geo(g, reg, slot) {
    const src = g.index ? g.toNonIndexed() : g;
    const pos = src.attributes.position, nrm = src.attributes.normal, uv = src.attributes.uv;
    const b = this.n;
    for (let i = 0; i < pos.count; i++) {
      _a.fromBufferAttribute(pos, i);
      _n.fromBufferAttribute(nrm, i);
      this.v(_a, _n, uv ? uv.getX(i) : 0.5, uv ? uv.getY(i) : 0.5, reg, slot);
    }
    for (let i = 0; i < pos.count; i++) this.I.push(b + i);
  }
  /** after the atlas is built: the geometry, and its hull */
  build() {
    const uv = new Float32Array(this.L.length);
    for (let i = 0; i < this.G.length; i++) {
      const g = this.G[i];
      uv[i * 2] = g.u0 + this.L[i * 2] * (g.u1 - g.u0);
      uv[i * 2 + 1] = g.v0 + this.L[i * 2 + 1] * (g.v1 - g.v0);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(this.P, 3));
    geo.setAttribute("normal", new THREE.Float32BufferAttribute(this.N, 3));
    geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    geo.setAttribute("aSlot", new THREE.Float32BufferAttribute(this.S, 1));
    if (this.coded) geo.setAttribute("aB", new THREE.Float32BufferAttribute(this.BC, 1));
    geo.setIndex(this.n > 65535 ? new THREE.Uint32BufferAttribute(this.I, 1) : new THREE.Uint16BufferAttribute(this.I, 1));
    geo.computeBoundingSphere();
    const hull = new THREE.BufferGeometry();
    hull.setAttribute("position", new THREE.Float32BufferAttribute(this.HP, 3));
    if (this.coded) hull.setAttribute("aB", new THREE.Float32BufferAttribute(this.HBC, 1));
    hull.setIndex(this.HP.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(this.HI, 1) : new THREE.Uint16BufferAttribute(this.HI, 1));
    hull.computeBoundingSphere();
    return { geo, hull };
  }
}

const inkMat = new THREE.MeshBasicMaterial({ color: INK, side: THREE.BackSide });
inkMat.name = "RoofInk";
inkMat.userData.shared = true;

// ───────────────────────── palettes: one rooftop language per building ─────────────────────────
const PAL = {
  gate: { wall: mix(WALLS[0], PAPER, 0.3), tex: "stone", trim: PAPER, roof: BLOOD, accent: BLOOD, door: mix(WOOD, BLOOD, 0.35) },
  civic: { wall: mix(WALLS[0], PAPER, 0.42), tex: "stone", trim: PAPER, roof: COPPER, accent: CANDLE, door: mix(WOOD, BLOOD, 0.3) },
  station: { wall: mix(WALLS[4], TEAL, 0.25), tex: "tile", trim: PAPER, roof: DEEP, accent: TEAL, door: DEEP },
  shops: { wall: WALLS[3], tex: "tin", trim: PAPER, roof: mix(TEAL, INK, 0.2), accent: PUMPKIN, door: WOOD },
  shops2: { wall: mix(PUMPKIN, WALLS[3], 0.55), tex: "tin", trim: PAPER, roof: DEEP, accent: TEAL, door: TEAL },
  shops3: { wall: mix(TEAL, WALLS[4], 0.4), tex: "tin", trim: PAPER, roof: BRICK, accent: CANDLE, door: PLUM },
  registry: { wall: mix(WALLS[4], PAPER, 0.35), tex: "panel", trim: PAPER, roof: mix(TEAL, INK, 0.3), accent: TEAL, door: mix(TEAL, INK, 0.35) },
  closed: { wall: mix(WALLS[2], WALLS[1], 0.4), tex: "brick", trim: mix(WALLS[4], INK, 0.1), roof: INK, accent: BLOOD, door: WOOD_DK },
  wings: { wall: mix(TEAL, DEEP, 0.5), tex: "panel", trim: mix(WALLS[4], PAPER, 0.2), roof: DEEP, accent: TEAL, door: DEEP },
  kiosk: { wall: mix(WALLS[1], WALLS[4], 0.35), tex: "brick", trim: PAPER, roof: BLOOD, accent: PUMPKIN, door: WOOD },
  lab: { wall: mix(PAPER, WALLS[0], 0.35), tex: "tile", trim: PAPER, roof: mix(TEAL, INK, 0.2), accent: TEAL, door: DEEP },
  factory: { wall: BRICK, tex: "brick", trim: mix(WALLS[4], INK, 0.1), roof: INK, accent: PUMPKIN, door: DEEP },
  cafe: { wall: mix(WALLS[2], TEAL, 0.3), tex: "panel", trim: DEEP, roof: INK, accent: TEAL, door: DEEP },
  apartment: { wall: WALLS[0], tex: "siding", trim: PAPER, roof: WALLS[1], accent: PUMPKIN, door: WOOD },
  library: { wall: WALLS[1], tex: "stone", trim: PAPER, roof: COPPER, accent: CANDLE, door: mix(WOOD, BLOOD, 0.35) },
  archive: { wall: DEEP, tex: "stone", trim: mix(WALLS[4], PAPER, 0.2), roof: INK, accent: CANDLE, door: WOOD_DK },
  toy: { wall: WALLS[3], tex: "siding", trim: PAPER, roof: TEAL, accent: PUMPKIN, door: PUMPKIN },
  print: { wall: mix(WALLS[4], WALLS[0], 0.4), tex: "brick", trim: PAPER, roof: DEEP, accent: BLOOD, door: DEEP },
};
for (const [id, p] of Object.entries(PAL)) p.id = id;

// ───────────────────────── panels: painted once per roof, shared by its structures ─────────────
const K_STRUCT = 40; // px per metre on the rooftop structures
/** a wall of a hut: door, window or blank; lit things on the mask's red channel */
function hutPanel(A, pal, kind, k = K_STRUCT) {
  return A.panel(`hut:${kind}:${pal.id}`, 2.0, 2.4, (p) => {
    const r = rng(hashStr(`${kind}${pal.id}`));
    E.wall(p, 0, 0, 2, 2.4, pal.wall, pal.tex, r);
    p.wash(0, 2.4, 2, 1.8, 0.3, "down");
    p.wash(0, 0, 2, 0.4, 0.3, "up");
    if (kind === "door") {
      E.door(p, 0.55, 0.02, 0.9, 1.8, pal.door, { trim: pal.trim, lamp: false });
      // a caged lamp over the door: it burns through anything
      p.rr(0.92, 2.0, 1.08, 2.24, 0.03, CANDLE, 0.7);
      p.glowRect("candle", 0.92, 2.0, 1.08, 2.24, 1);
      p.halo("candle", 1.0, 2.1, 0.6, 0.4);
      R.cobweb(p, 0, 2.4, 1, 0.55, r);
    } else if (kind === "win") {
      E.win(p, 0.5, 0.75, 1.0, 1.05, { lit: true, content: r.pick(["curtains", "lamp", "pumpkin", "candles"]), trim: pal.trim }, r);
    } else if (kind === "glass") {
      // a signal box's glazed top: lit all round
      E.win(p, 0.12, 0.35, 1.76, 1.6, { lit: true, content: "lamp", trim: pal.trim, panes: [3, 2], sill: false }, r);
    } else {
      E.pipe(p, 0.35, 0, 2.4);
      E.win(p, 1.05, 1.15, 0.5, 0.5, { lit: true, content: "plain", trim: pal.trim, f: 0.05 }, r);
      R.bat(p, 1.3, 0.6, 0.16, INK, 0.2);
    }
  }, { k, base: pal.wall });
}

function swatch(A, key, col, paint = null) {
  return A.panel(`sw:${key}`, 0.5, 0.5, (p) => {
    p.rect(-0.1, -0.1, 0.6, 0.6, col, 0);
    paint?.(p);
  }, { k: 24, base: col });
}

function capPanel(A, pal) {
  return A.panel(`cap:${pal.id}`, 1, 1, (p) => {
    p.rect(-0.1, -0.1, 1.1, 1.1, pal.roof, 0);
    p.strokes([0.2, 0.4, 0.6, 0.8].map((x) => [x, 0, x, 1]), 1.4, INK, 0.3);
    p.grain(rng(3), 0, 0, 1, 1);
  }, { k: 24, base: pal.roof });
}

/** water-tank staves wrapped round; the file's name on a plate facing the street */
function stavesPanel(A, pal, name, circ, h) {
  const key = name ? `staves:${name}:${circ.toFixed(1)}` : `staves:${pal.id}:${Math.round(circ)}:${Math.round(h * 2)}`;
  return A.panel(key, circ, h, (p) => {
    const r = rng(hashStr(key));
    const col = pal.tank ?? mix(WOOD, pal.wall, 0.25);
    p.rect(-0.1, -0.1, circ + 0.1, h + 0.1, col, 0);
    const segs = [];
    for (let x = 0; x < circ; x += 0.28) segs.push([x, 0, x, h]);
    p.strokes(segs, 1.2, INK, 0.35);
    p.grain(r, 0, 0, circ, h);
    // iron hoops; the top one carries a ring of lamps
    for (const y of [h * 0.18, h * 0.5, h * 0.85]) p.rect(-0.1, y - 0.05, circ + 0.1, y + 0.05, METAL, 0.8);
    for (let x = 0.15; x < circ; x += 0.45) {
      p.ell(x, h * 0.85, 0.06, 0.06, WIN_LIT, 0.5);
      p.glowEll("win", x, h * 0.85, 0.09, 0.09, 1);
    }
    p.wash(0, h, circ, h * 0.6, 0.3, "down");
    if (name) {
      const label = name.replace(/\.js$/, "");
      const size = Math.min(h * 0.26, (circ * 0.42) / Math.max(1, E.measure(label, 1)));
      const w = E.measure(label, size) + 0.5;
      const cx = circ / 2, cy = h * 0.5;
      p.rr(cx - w / 2, cy - size * 0.75, cx + w / 2, cy + size * 0.75, 0.08, PAPER, 1);
      p.glowRect("win", cx - w / 2, cy - size * 0.75, cx + w / 2, cy + size * 0.75, 0.55);
      p.text(label, cx, cy, size, { color: pal.accent === CANDLE ? DEEP : pal.ink ?? INK, maxW: w - 0.3 });
    }
    R.cobweb(p, circ * 0.15, h * 0.85, 1, 0.4, r);
  }, { base: pal.tank ?? mix(WOOD, pal.wall, 0.25) });
}

/** a witch's hat, unrolled: purple felt, an orange band and a buckle at the front */
function hatPanel(A) {
  return A.panel("hat", 4, 3, (p) => {
    const r = rng(13);
    p.rect(-0.1, -0.1, 4.1, 3.1, mix(DEEP, PLUM, 0.35), 0);
    const segs = [];
    for (let x = 0; x < 4; x += 0.5) segs.push([x, 0, x + r.range(-0.1, 0.1), 3]);
    p.strokes(segs, 1.2, INK, 0.25);
    p.rect(-0.1, 0.25, 4.1, 0.75, PUMPKIN, 1);
    p.rr(1.75, 0.2, 2.25, 0.8, 0.04, CANDLE, 1);
    p.rr(1.86, 0.32, 2.14, 0.68, 0.03, mix(PUMPKIN, INK, 0.2), 0.6);
    for (let i = 0; i < 10; i++) p.ell(r.range(0, 4), r.range(1, 2.8), 0.04, 0.04, CANDLE, 0);
    p.rect(0.6, 1.5, 1.0, 1.9, mix(TEAL, INK, 0.3), 0.6);
    p.strokes([[0.6, 1.6, 1.0, 1.6], [0.7, 1.5, 0.7, 1.9]], 1, PAPER, 0.6);
    p.grain(r, 0, 0, 4, 3);
  }, { k: 32, base: mix(DEEP, PLUM, 0.35) });
}

/** the brim of the hat, seen from above and below */
function brimPanel(A) {
  return swatch(A, "brim", mix(DEEP, PLUM, 0.2), (p) => p.strokes([[0, 0.25, 0.5, 0.25]], 2, INK, 0.3));
}

function conePanel(A, pal) {
  return A.panel(`cone:${pal.id}`, 3, 1.5, (p) => {
    p.rect(-0.1, -0.1, 3.1, 1.6, pal.roof, 0);
    const segs = [];
    for (let x = 0; x < 3; x += 0.25) segs.push([x, 0, x, 1.5]);
    p.strokes(segs, 1.3, INK, 0.35);
    p.rect(-0.1, 0, 3.1, 0.12, mix(pal.roof, INK, 0.3), 0.6);
    p.grain(rng(5), 0, 0, 3, 1.5);
  }, { k: 28, base: pal.roof });
}

/** cross-braced legs, cut out */
function bracePanel(A) {
  return A.panel("brace", 1, 1.5, (p) => {
    p.line([[0.03, 0.03], [0.97, 1.47]], 5);
    p.line([[0.97, 0.03], [0.03, 1.47]], 5);
    p.line([[0, 0.75], [1, 0.75]], 4);
    p.line([[0.03, 0.03], [0.97, 1.47]], 2.4, WOOD_LT);
    p.line([[0.97, 0.03], [0.03, 1.47]], 2.4, WOOD_LT);
  }, { k: 40 });
}

/** a lattice mast, cut out, its beacon on top */
function latticePanel(A, pal) {
  return A.panel(`lattice:${pal.id}`, 1.6, 8, (p) => {
    const segs = [];
    const xl = (y) => 0.1 + (0.62 * y) / 8, xr = (y) => 1.5 - (0.62 * y) / 8;
    segs.push([xl(0), 0, xl(7.6), 7.6], [xr(0), 0, xr(7.6), 7.6]);
    for (let y = 0, i = 0; y < 7.4; y += 0.7, i++) {
      segs.push([xl(y), y, xr(y), y]);
      segs.push(i % 2 ? [xl(y), y, xr(y + 0.7), y + 0.7] : [xr(y), y, xl(y + 0.7), y + 0.7]);
    }
    p.strokes(segs, 6);
    p.strokes(segs, 2.6, pal.lat ?? mix(BLOOD, PAPER, 0.15));
    p.rect(0.7, 7.55, 0.9, 7.75, INK, 0);
    p.ell(0.8, 7.85, 0.14, 0.14, BLOOD, 1);
    p.glowEll("win", 0.8, 7.85, 0.18, 0.18, 1);
    p.halo("win", 0.8, 7.85, 0.6, 0.5);
    p.strokes([[0.2, 6.6, 1.4, 6.6]], 5);
    p.strokes([[0.2, 6.6, 1.4, 6.6]], 2.6, METAL);
  }, { k: 40 });
}

function crowPanel(A) {
  return A.panel("crow", 1, 1, (p) => E.crow(p, 0.45, 0.1, 0.8, 1), { k: 56 });
}

/** the billboard's face: the file's name, sized to fit, lamps along the edge */
function boardPanel(A, pal, name, lines, w, h, seed) {
  return A.panel(`board:${name}:${lines}:${w.toFixed(1)}`, w, h, (p) => {
    const r = rng(seed);
    const label = name.replace(/\.js$/, "");
    p.rect(-0.1, -0.1, w + 0.1, h + 0.1, pal.accent, 0);
    p.rr(0.12, 0.12, w - 0.12, h - 0.12, 0.08, PAPER, 1);
    const size = Math.min(h * 0.42, ((w - 0.6) / Math.max(1, E.measure(label, 1))) * 0.98);
    p.text(label, w / 2, h * 0.58, size, { color: INK, maxW: w - 0.5 });
    p.text(`${lines.toLocaleString("en")} lines`, w / 2, h * 0.22, Math.min(0.32, h * 0.14), { font: "body", color: DEEP });
    R.bat(p, w - 0.45, h - 0.42, 0.2, INK, 0.3);
    if (w > 2.4) R.pumpkin(p, 0.5, 0.2, 0.34, r);
    for (let u = 0.25; u < w - 0.15; u += 0.36)
      for (const v of [0.06, h - 0.06]) {
        p.ell(u, v, 0.045, 0.045, WIN_LIT, 0.4);
        p.glowEll("win", u, v, 0.07, 0.07, 1);
      }
    p.glowRect("win", 0.15, 0.15, w - 0.15, h - 0.15, 0.32);
  }, { k: 48, base: pal.accent });
}

function boardBack(A) {
  return A.panel("boardback", 2, 1.4, (p) => {
    p.rect(-0.1, -0.1, 2.1, 1.5, WOOD, 0);
    p.strokes([0.28, 0.56, 0.84, 1.12].map((y) => [0, y, 2, y]), 1.3, INK, 0.4);
    p.strokes([[0.1, 0.1, 1.9, 1.3], [0.1, 1.3, 1.9, 0.1]], 3, WOOD_DK);
    p.grain(rng(9), 0, 0, 2, 1.4);
  }, { k: 24, base: WOOD });
}

function brickPanel(A, pal) {
  const col = pal.brick ?? BRICK;
  return A.panel(`brick:${pal.id}`, 1, 2, (p) => {
    const r = rng(21);
    E.wall(p, 0, 0, 1, 2, col, "brick", r);
    // a band of iron at the top that glows when its file is open
    p.rect(-0.1, 1.72, 1.1, 1.88, mix(PUMPKIN, INK, 0.2), 0.8);
    p.glowRect("win", -0.1, 1.72, 1.1, 1.88, 1);
    p.wash(0, 2, 1, 1.5, 0.35, "down");
  }, { k: 36, base: col });
}

function tinPanel(A, pal, kind) {
  return A.panel(`tin:${kind}:${pal.id}`, 2, 1.6, (p) => {
    const r = rng(hashStr(kind + pal.id));
    E.wall(p, 0, 0, 2, 1.6, pal.wall, "tin", r);
    for (let i = 0; i < 3; i++) {
      p.c.fillStyle = rgba(BRICK, 0.3);
      p.c.fillRect(r.range(0, 1.8), r.range(0.4, 1.4), r.range(0.05, 0.15), -r.range(0.3, 0.7));
    }
    if (kind === "front") {
      p.rect(0.25, 0, 0.95, 1.35, pal.door, 1);
      p.ell(0.85, 0.7, 0.03, 0.03, CANDLE, 0.5);
      E.win(p, 1.2, 0.6, 0.55, 0.5, { lit: true, content: r.pick(["candles", "pumpkin", "plain"]), trim: pal.trim, f: 0.05 }, r);
    } else {
      E.win(p, 0.75, 0.6, 0.5, 0.45, { lit: true, content: "plain", trim: pal.trim, f: 0.05 }, r);
      if (r.chance(0.5)) R.bat(p, 1.6, 1.2, 0.14, PUMPKIN, 0.3);
    }
    p.rect(-0.1, 1.5, 2.1, 1.7, mix(pal.wall, INK, 0.3), 0.6);
  }, { k: 36, base: pal.wall });
}

function ventPanel(A, pal) {
  return A.panel(`vent:${pal.id}`, 1, 0.8, (p) => {
    const col = mix(WALLS[4], PAPER, 0.5);
    p.rect(-0.1, -0.1, 1.1, 0.9, col, 0);
    p.rect(0.04, 0.04, 0.96, 0.76, null, 0.6);
    p.ell(0.36, 0.4, 0.26, 0.26, mix(WALLS[4], INK, 0.45), 0.8);
    p.strokes([[0.12, 0.4, 0.6, 0.4], [0.36, 0.16, 0.36, 0.64]], 1.4, PAPER, 0.5);
    p.strokes([0, 1, 2, 3].map((i) => [0.7, 0.18 + i * 0.14, 0.9, 0.18 + i * 0.14]), 1.2);
    p.ell(0.86, 0.68, 0.035, 0.035, pal.accent === TEAL ? TEAL : PUMPKIN, 0.4);
    p.glowEll("win", 0.86, 0.68, 0.06, 0.06, 1);
    p.glowEll("win", 0.36, 0.4, 0.24, 0.24, 0.35);
  }, { k: 40, base: mix(WALLS[4], PAPER, 0.5) });
}

function rackPanel(A, pal) {
  return A.panel(`rack:${pal.id}`, 1, 1.4, (p) => {
    const r = rng(33);
    p.rect(-0.1, -0.1, 1.1, 1.5, mix(DEEP, INK, 0.3), 0);
    for (let y = 0.1; y < 1.3; y += 0.18) {
      p.rect(0.08, y, 0.92, y + 0.14, mix(WALLS[4], INK, 0.35), 0.6);
      for (let i = 0; i < 4; i++) {
        const c = r.pick([TEAL, mix(TEAL, PAPER, 0.5), CANDLE, PUMPKIN]);
        p.ell(0.2 + i * 0.09, y + 0.07, 0.025, 0.025, c, 0);
        p.glowEll("win", 0.2 + i * 0.09, y + 0.07, 0.04, 0.04, 1);
      }
      p.strokes([[0.6, y + 0.04, 0.86, y + 0.04], [0.6, y + 0.1, 0.86, y + 0.1]], 1, PAPER, 0.3);
    }
  }, { k: 44, base: mix(DEEP, INK, 0.3) });
}

function dishPanel(A) {
  return A.panel("dish", 1.2, 1.2, (p) => {
    p.line([[0.6, 0], [0.6, 0.35]], 4);
    p.c.save();
    p.c.translate(0.6, 0.7);
    p.c.rotate(-0.5);
    p.ell(0, 0, 0.5, 0.36, PAPER, 1);
    p.ell(0.04, -0.02, 0.38, 0.26, mix(PAPER, WALLS[4], 0.3), 0);
    p.line([[0, 0], [0.05, 0.38]], 2.4);
    p.ell(0.05, 0.4, 0.06, 0.06, BLOOD, 0.6);
    p.c.restore();
    p.glowEll("win", 0.63, 1.12, 0.07, 0.07, 1);
  }, { k: 48 });
}

/** a lantern stage: an arched, louvred opening with a candle burning in it (no clock: CONTRACTS 2g) */
function lanternPanel(A, pal) {
  return A.panel(`lantern:${pal.id}`, 2, 2, (p) => {
    const r = rng(41);
    E.wall(p, 0, 0, 2, 2, pal.wall, "stone", r);
    p.path((c) => {
      c.moveTo(0.42, 0.22);
      c.lineTo(0.42, 1.2);
      c.arc(1, 1.2, 0.58, Math.PI, 0, true);
      c.lineTo(1.58, 0.22);
      c.closePath();
    }, mix(DEEP, INK, 0.4), 1);
    p.glowEll("win", 1, 0.95, 0.5, 0.62, 0.8);
    // the lantern's flame, and the louvres across the opening
    p.ell(1, 0.78, 0.13, 0.22, CANDLE, 0.6);
    p.glowEll("candle", 1, 0.82, 0.3, 0.38, 1);
    for (let y = 0.4; y < 1.6; y += 0.24) p.rect(0.44, y, 1.56, y + 0.05, mix(pal.wall, INK, 0.45), 0.4);
    p.rect(0.3, 0.1, 1.7, 0.22, mix(pal.wall, PAPER, 0.3), 0.8);
    R.bat(p, 1.6, 1.8, 0.14, INK, -0.2);
  }, { k: 48, base: pal.wall });
}

function belfryPanel(A, pal) {
  return A.panel(`belfry:${pal.id}`, 2, 2.2, (p) => {
    const r = rng(43);
    E.wall(p, 0, 0, 2, 2.2, pal.wall, "stone", r);
    p.path((c) => {
      c.moveTo(0.4, 0.25);
      c.lineTo(0.4, 1.35);
      c.arc(1, 1.35, 0.6, Math.PI, 0, true);
      c.lineTo(1.6, 0.25);
      c.closePath();
    }, mix(DEEP, INK, 0.45), 1);
    // the bell, lit from below when its file is open
    p.line([[1, 1.95], [1, 1.6]], 2);
    p.path((c) => {
      c.moveTo(0.72, 0.78);
      c.quadraticCurveTo(0.76, 1.55, 1, 1.6);
      c.quadraticCurveTo(1.24, 1.55, 1.28, 0.78);
      c.closePath();
    }, mix(CANDLE, WOOD, 0.35), 1);
    p.ell(1, 0.74, 0.07, 0.07, INK, 0);
    p.glowEll("win", 1, 1.05, 0.45, 0.55, 0.7);
    for (let i = 0; i < 3; i++) R.bat(p, r.range(0.6, 1.4), r.range(0.4, 1.2), 0.1, INK, r.range(-0.4, 0.4));
    p.rect(0.3, 0.12, 1.7, 0.25, mix(pal.wall, PAPER, 0.3), 0.8);
  }, { k: 44, base: pal.wall });
}

function tombPanel(A) {
  return A.panel("tomb", 1, 1.3, (p) => {
    p.path((c) => {
      c.moveTo(0.05, 0);
      c.lineTo(0.05, 0.8);
      c.arc(0.5, 0.8, 0.45, Math.PI, 0, true);
      c.lineTo(0.95, 0);
      c.closePath();
    }, STONE, 1);
    p.rect(0.55, 0, 0.95, 0.9, rgba(INK, 0.12), 0);
    p.text("RIP", 0.5, 0.78, 0.26, { color: DEEP });
    p.strokes([[0.25, 0.45, 0.75, 0.45], [0.3, 0.32, 0.7, 0.32]], 1.2, INK, 0.5);
    p.ell(0.5, 1.1, 0.04, 0.04, CANDLE, 0);
    p.glowEll("win", 0.5, 1.1, 0.06, 0.06, 1);
  }, { k: 48 });
}

function catPanel(A) {
  return A.panel("cat", 0.8, 0.8, (p) => R.blackCat(p, 0.4, 0.02, 0.7), { k: 56 });
}

function pumpkinPanel(A) {
  return A.panel("pumpkin", 0.9, 0.8, (p) => R.pumpkin(p, 0.45, 0.04, 0.8, rng(7)), { k: 56 });
}

function lanternSkin(A) {
  return A.panel("lantern", 1, 0.6, (p) => {
    p.rect(-0.1, -0.1, 1.1, 0.7, PUMPKIN, 0);
    p.strokes([0.2, 0.4, 0.6, 0.8].map((x) => [x, 0, x, 0.6]), 1.4, INK, 0.45);
    p.poly([[0.42, 0.32], [0.48, 0.32], [0.45, 0.4]], CANDLE, 0);
    p.poly([[0.52, 0.32], [0.58, 0.32], [0.55, 0.4]], CANDLE, 0);
    p.poly([[0.4, 0.22], [0.6, 0.22], [0.55, 0.16], [0.45, 0.16]], CANDLE, 0);
    p.glowRect("candle", -0.1, -0.1, 1.1, 0.7, 0.55);
  }, { k: 32, base: PUMPKIN });
}

function woodPanel(A) {
  return swatch(A, "wood", WOOD, (p) => p.strokes([[0.1, 0, 0.1, 0.5], [0.3, 0, 0.3, 0.5]], 1.2, INK, 0.3));
}

// ───────────────────────── structures ─────────────────────────
/*
 * Every builder stands a structure for one file inside its footprint: s × s, h tall, its
 * front to the street (B.f). `t` = { name, lines, h, s, c (bottom centre), slot, pal, B, r }.
 */
const S = {
  /** a stair hut: one storey per 2.4 m, a door at the bottom, a pent roof */
  hut(K, A, t, { glassTop = false } = {}) {
    const { h, s, c, B, pal, slot } = t;
    const w = s * 0.86, d = s * 0.86;
    const capH = Math.min(0.3, h * 0.12);
    const bodyH = Math.max(0.5, h - capH);
    const storeys = Math.max(1, Math.round(bodyH / 2.3));
    const sh = bodyH / storeys;
    const cols = Math.max(1, Math.round(w / 2.0));
    const door = hutPanel(A, pal, "door"), win = hutPanel(A, pal, "win"), side = hutPanel(A, pal, "side"), glass = hutPanel(A, pal, "glass");
    for (let k = 0; k < storeys; k++) {
      const y = c.y + k * sh;
      const top = k === storeys - 1;
      const front = k === 0 ? door : top && glassTop ? glass : win;
      // a storey as a row of columns, so its panels keep their shape
      for (let j = 0; j < cols; j++) {
        const cc = new THREE.Vector3().copy(c).addScaledVector(B.r, (j - (cols - 1) / 2) * (w / cols)).setY(y);
        K.box(cc, w / cols, sh, d, B, { front: j === Math.floor(cols / 2) || k > 0 ? front : side, back: top && glassTop ? glass : side, left: j === 0 ? (top && glassTop ? glass : side) : null, right: j === cols - 1 ? (top && glassTop ? glass : side) : null }, slot, 0);
      }
    }
    K.hbox(new THREE.Vector3().copy(c), w + 0.1, bodyH + 0.05, d + 0.1, B);
    const cap = new THREE.Vector3().copy(c).setY(c.y + bodyH);
    K.box(cap, w + 0.3, capH, d + 0.3, B, { front: capPanel(A, pal), side: capPanel(A, pal), top: capPanel(A, pal) }, slot, 0.04);
    if (h > 2.2 && t.r.chance(0.5)) {
      // a flue pipe and its cowl
      const pc = new THREE.Vector3().copy(cap).addScaledVector(B.r, w * 0.3).addScaledVector(B.f, -d * 0.25).setY(cap.y + capH);
      K.cyl(pc, 0.08, Math.min(0.9, h * 0.25), B, swatch(A, "metal", METAL), slot, { seg: 6, ink: 0.025 });
    }
  },

  /** a water tower: legs, staves, a conical roof; `witch` puts a witch's hat on it */
  tank(K, A, t, { witch = false } = {}) {
    const { h, s, c, B, pal, slot, name } = t;
    const legH = h < 3 ? h * 0.12 : h * 0.4;
    const tankH = h < 3 ? h * 0.55 : h * (witch ? 0.3 : 0.36);
    const rad = s * 0.44;
    // legs and their bracing
    const lw = Math.max(0.1, s * 0.05);
    const wood = woodPanel(A);
    for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const lc = new THREE.Vector3().copy(c).addScaledVector(B.r, a * rad * 0.72).addScaledVector(B.f, b * rad * 0.72);
      K.box(lc, lw, legH, lw, B, { side: wood, front: wood }, slot, 0.03);
    }
    if (legH > 1) {
      const brace = bracePanel(A);
      const bw = rad * 1.44;
      for (const [rr, ff, turn] of [[0, 1, false], [0, -1, false], [1, 0, true], [-1, 0, true]]) {
        const bc = new THREE.Vector3().copy(c).addScaledVector(B.r, rr * rad * 0.72).addScaledVector(B.f, ff * rad * 0.72);
        K.card(bc, bw, legH * 0.92, B, brace, slot, { turn });
      }
    }
    const t0 = new THREE.Vector3().copy(c).setY(c.y + legH);
    // the floor of the tank, then the staves
    K.cyl(t0, rad * 1.05, 0.12, B, wood, slot, { seg: 16, ink: 0.04 });
    const st = stavesPanel(A, pal, t.named ? name : null, 2 * Math.PI * rad, tankH);
    K.cyl(new THREE.Vector3().copy(t0).setY(t0.y + 0.12), rad, tankH, B, st, slot, { seg: 18, ink: 0.05 });
    const roofY = t0.y + 0.12 + tankH;
    const coneH = c.y + h - roofY;
    if (witch) {
      const brim = new THREE.Vector3().copy(c).setY(roofY);
      K.lathe(brim, [[rad * 1.55, 0], [rad * 1.55, 0.1], [rad * 0.95, 0.16]], B, brimPanel(A), slot, { seg: 20, ink: 0.04 });
      const lean = new THREE.Vector3().copy(B.r).multiplyScalar(rad * 0.7).addScaledVector(B.f, -rad * 0.2);
      K.lathe(new THREE.Vector3().copy(brim).setY(roofY + 0.12), [[rad * 0.92, 0], [rad * 0.62, coneH * 0.35], [rad * 0.34, coneH * 0.65], [0.02, coneH - 0.12]], B, hatPanel(A), slot, { seg: 18, ink: 0.05, lean });
    } else {
      K.lathe(new THREE.Vector3().copy(c).setY(roofY), [[rad * 1.12, 0], [0.02, Math.max(0.3, coneH)]], B, conePanel(A, pal), slot, { seg: 16, ink: 0.05 });
    }
    if (t.crow) K.card(new THREE.Vector3().copy(c).addScaledVector(B.f, rad * 0.9).setY(roofY + 0.08), 0.7, 0.7, B, crowPanel(A), -1);
  },

  /** a chimney stack in brick, pots on its cap; smoke if it is a works */
  chimney(K, A, t) {
    const { h, s, c, B, pal, slot } = t;
    const w = Math.min(s * 0.55, 1.3);
    const capH = Math.min(0.25, h * 0.1);
    const brick = brickPanel(A, pal);
    const bodyH = h - capH;
    const n = Math.max(1, Math.round(bodyH / 2));
    for (let k = 0; k < n; k++) {
      const cc = new THREE.Vector3().copy(c).setY(c.y + (k * bodyH) / n);
      K.box(cc, w, bodyH / n, w, B, { side: brick, front: brick }, slot, 0);
    }
    K.hbox(c, w + 0.1, bodyH + 0.05, w + 0.1, B);
    const cap = new THREE.Vector3().copy(c).setY(c.y + bodyH);
    const sw = swatch(A, "stone", STONE);
    K.box(cap, w + 0.18, capH, w + 0.18, B, { side: sw, front: sw, top: swatch(A, "soot", INK) }, slot, 0.03);
    const pots = w > 0.8 ? 2 : 1;
    for (let i = 0; i < pots; i++) {
      const pc = new THREE.Vector3().copy(cap).addScaledVector(B.r, (i - (pots - 1) / 2) * w * 0.45).setY(cap.y + capH);
      K.cyl(pc, w * 0.14, Math.min(0.4, h * 0.12), B, swatch(A, "pot", mix(BRICK, PUMPKIN, 0.3)), slot, { seg: 8, ink: 0.025 });
    }
    // a works chimney: a curl of painted smoke over its pots (crossed cards, like the crows)
    if (t.smoke) smokeWisp(K, A, new THREE.Vector3().copy(cap).setY(cap.y + capH + 0.2), Math.max(1.4, w * 2.2), B);
  },

  /** a billboard on legs, the file's name on its face */
  billboard(K, A, t) {
    const { h, s, c, B, pal, slot, name, lines } = t;
    const legH = h * 0.38;
    const bh = Math.min(h - legH - 0.2, Math.max(1.0, s * 0.62));
    const bw = s;
    const legY = c.y + h - bh - 0.1;
    const wood = woodPanel(A);
    for (const a of [-0.36, 0.36]) {
      const lc = new THREE.Vector3().copy(c).addScaledVector(B.r, a * bw).addScaledVector(B.f, -0.2);
      K.box(lc, 0.14, legY - c.y + bh * 0.5, 0.14, B, { side: wood, front: wood }, slot, 0.03);
    }
    if (legY - c.y > 1.2) K.card(new THREE.Vector3().copy(c).addScaledVector(B.f, -0.2), bw * 0.72, (legY - c.y) * 0.9, B, bracePanel(A), slot);
    // the catwalk, then the board
    const cw = new THREE.Vector3().copy(c).setY(legY - 0.1);
    K.box(cw, bw + 0.2, 0.08, 0.6, B, { side: wood, top: wood, front: wood }, slot, 0.025);
    const face = boardPanel(A, pal, name, lines, bw, bh, hashStr(name));
    const bc = new THREE.Vector3().copy(c).setY(legY);
    K.box(bc, bw, bh, 0.22, B, { front: face, back: boardBack(A), side: wood, top: wood }, slot, 0.05);
    if (t.crow) K.card(new THREE.Vector3().copy(c).addScaledVector(B.r, bw * 0.3).setY(legY + bh), 0.7, 0.7, B, crowPanel(A), -1);
  },

  /** a tin shed with a pent roof */
  shed(K, A, t) {
    const { h, s, c, B, pal, slot } = t;
    const w = s * 0.9, d = s * 0.8;
    const capH = Math.min(0.2, h * 0.12);
    const bodyH = h - capH;
    const cols = Math.max(1, Math.round(w / 2));
    const front = tinPanel(A, pal, "front"), side = tinPanel(A, pal, "side");
    for (let j = 0; j < cols; j++) {
      const cc = new THREE.Vector3().copy(c).addScaledVector(B.r, (j - (cols - 1) / 2) * (w / cols));
      K.box(cc, w / cols, bodyH, d, B, { front: j === 0 ? front : side, back: side, left: j === 0 ? side : null, right: j === cols - 1 ? side : null }, slot, 0);
    }
    K.hbox(c, w + 0.1, bodyH + 0.05, d + 0.1, B);
    const cap = capPanel(A, pal);
    K.box(new THREE.Vector3().copy(c).setY(c.y + bodyH), w + 0.3, capH, d + 0.35, B, { side: cap, front: cap, top: cap }, slot, 0.03);
    if (t.board) {
      // a little sign on the roof edge
      const face = boardPanel(A, pal, t.name, t.lines, w * 0.9, Math.min(0.7, w * 0.3), hashStr(t.name));
      K.box(new THREE.Vector3().copy(c).addScaledVector(B.f, d / 2 - 0.05).setY(c.y + h), w * 0.9, Math.min(0.7, w * 0.3), 0.08, B, { front: face, back: boardBack(A), side: woodPanel(A) }, slot, 0.03);
    }
  },

  /** an air-conditioner, a vent box: the smallest files */
  vent(K, A, t) {
    const { h, s, c, B, pal, slot } = t;
    const w = s * 0.8, d = s * 0.6;
    const vp = ventPanel(A, pal);
    const m = swatch(A, "metal", METAL);
    K.box(c, w, h, d, B, { front: vp, back: vp, side: m, top: m }, slot, 0.04);
  },

  /** a lattice mast with a beacon, and a crow on its crossbar */
  mast(K, A, t) {
    const { h, s, c, B, pal, slot } = t;
    const lat = latticePanel(A, pal);
    const w = Math.min(s * 0.8, 2.2);
    K.card(c, w, h, B, lat, slot);
    K.card(c, w, h, B, lat, slot, { turn: true });
    const hutH = Math.min(1.8, h * 0.16);
    const hp = hutPanel(A, pal, "side");
    K.box(new THREE.Vector3().copy(c).addScaledVector(B.f, s * 0.3), s * 0.5, hutH, s * 0.35, B, { front: hp, side: hp, top: capPanel(A, pal) }, slot, 0.04);
    K.card(new THREE.Vector3().copy(c).addScaledVector(B.r, w * 0.22).setY(c.y + h * (6.6 / 8)), 1.1, 1.1, B, crowPanel(A), -1);
  },

  /** a lantern tower: a stone shaft, an open lantern stage, a pyramid roof and a weather vane (no clock) */
  lantern(K, A, t) {
    const { h, s, c, B, pal, slot } = t;
    const w = s * 0.7, cw = s * 0.82;
    const shaftH = h * 0.58, stageH = Math.min(cw, h * 0.24);
    const wall = hutPanel(A, pal, "win");
    const n = Math.max(1, Math.round(shaftH / 2.3));
    for (let k = 0; k < n; k++) K.box(new THREE.Vector3().copy(c).setY(c.y + (k * shaftH) / n), w, shaftH / n, w, B, { front: k ? wall : hutPanel(A, pal, "door"), side: wall }, slot, 0);
    K.hbox(c, w + 0.1, shaftH, w + 0.1, B);
    const lp = lanternPanel(A, pal);
    const st = new THREE.Vector3().copy(c).setY(c.y + shaftH);
    K.box(st, cw, stageH, cw, B, { front: lp, side: lp, top: capPanel(A, pal) }, slot, 0.05);
    const ry = st.y + stageH, top = c.y + h;
    K.lathe(new THREE.Vector3().copy(c).setY(ry), [[cw * 0.8, 0], [0.03, top - ry]], B, conePanel(A, pal), slot, { seg: 4, ink: 0.05 });
    // the vane: a rod, and a crow turning in the wind
    K.cyl(new THREE.Vector3().copy(c).setY(top - 0.05), 0.04, Math.max(0.6, cw * 0.4), B, swatch(A, "ink", INK), -1, { seg: 5, ink: 0 });
    K.card(new THREE.Vector3().copy(c).setY(top + Math.max(0.6, cw * 0.4) - 0.1), Math.max(0.6, cw * 0.36), Math.max(0.6, cw * 0.36), B, crowPanel(A), -1);
  },

  /** a belfry: a stone shaft, an open bell stage, a dome */
  belfry(K, A, t) {
    const { h, s, c, B, pal, slot } = t;
    const w = s * 0.72;
    const shaftH = h * 0.5, stageH = Math.min(w * 1.1, h * 0.3);
    const wall = hutPanel(A, pal, "side");
    K.box(c, w, shaftH, w, B, { front: hutPanel(A, pal, "door"), side: wall }, slot, 0.05);
    const bp = belfryPanel(A, pal);
    const st = new THREE.Vector3().copy(c).setY(c.y + shaftH);
    K.box(st, w, stageH, w, B, { front: bp, side: bp }, slot, 0.05);
    const dy = st.y + stageH, dh = c.y + h - dy;
    const prof = [];
    for (let i = 0; i <= 6; i++) {
      const a = (i / 6) * (Math.PI / 2);
      prof.push([Math.max(0.03, Math.cos(a) * w * 0.62), Math.sin(a) * dh * 0.8]);
    }
    prof.push([0.03, dh]);
    K.lathe(new THREE.Vector3().copy(c).setY(dy), prof, B, conePanel(A, pal), slot, { seg: 14, ink: 0.05 });
  },

  /** a little domed pavilion */
  dome(K, A, t) {
    const { h, s, c, B, pal, slot } = t;
    const rad = s * 0.4;
    const drumH = h * 0.55;
    K.cyl(c, rad, drumH, B, hutPanel(A, pal, "win"), slot, { seg: 12, ink: 0.05 });
    const dh = h - drumH;
    const prof = [[rad * 1.1, 0], [rad * 1.1, 0.08]];
    for (let i = 1; i <= 6; i++) {
      const a = (i / 6) * (Math.PI / 2);
      prof.push([Math.max(0.03, Math.cos(a) * rad * 1.02), 0.08 + Math.sin(a) * (dh - 0.08) * 0.85]);
    }
    prof.push([0.02, dh]);
    K.lathe(new THREE.Vector3().copy(c).setY(c.y + drumH), prof, B, conePanel(A, pal), slot, { seg: 14, ink: 0.05 });
  },

  /** a server cabinet (node) */
  server(K, A, t) {
    const { h, s, c, B, pal, slot } = t;
    const rk = rackPanel(A, pal);
    const m = swatch(A, "dark", mix(DEEP, INK, 0.3));
    K.box(c, s * 0.62, h, s * 0.6, B, { front: rk, back: rk, side: m, top: m }, slot, 0.04);
  },

  /** a satellite dish on a plinth (browser) */
  dish(K, A, t) {
    const { h, s, c, B, pal, slot } = t;
    const m = swatch(A, "metal", METAL);
    K.box(c, s * 0.5, h * 0.3, s * 0.5, B, { front: ventPanel(A, pal), side: m, top: m }, slot, 0.03);
    const dp = dishPanel(A);
    const top = new THREE.Vector3().copy(c).setY(c.y + h * 0.3);
    K.card(top, Math.min(s, h * 1.1), Math.min(s, h * 1.1), B, dp, slot);
    K.card(top, Math.min(s, h * 1.1), Math.min(s, h * 1.1), B, dp, slot, { turn: true });
  },

  /** a gravestone (cancelled files) */
  tomb(K, A, t) {
    const { h, s, c, B, slot } = t;
    const tp = tombPanel(A);
    const w = Math.min(s * 0.7, h * 0.8);
    K.card(c, w, Math.min(h, w * 1.3), B, tp, slot);
    K.card(new THREE.Vector3().copy(c).addScaledVector(B.f, -0.12), w, Math.min(h, w * 1.3), B, tp, slot);
  },
};

/** a curl of smoke, painted: soft lilac-grey billows rising and leaning, inked like everything else */
function smokePanel(A) {
  return A.panel("smoke-wisp", 2, 3, (p) => {
    const r = rng(77);
    const fill = mix(WALLS[4], PAPER, 0.5), shade = mix(WALLS[4], PAPER, 0.25);
    // billows from the stack's mouth (bottom middle) up and to the right, each a little larger
    let x = 0.9, y = 0.35, s = 0.3;
    for (let i = 0; i < 5; i++) {
      p.ell(x, y, s * 1.15, s, i % 2 ? shade : fill, 1);
      x += 0.12 + r() * 0.1;
      y += s * 1.25;
      s *= 1.12;
    }
    // a last thin tail, fading out of the top
    p.ell(x + 0.05, Math.min(y, 2.75), s * 0.7, s * 0.45, fill, 0.6);
  });
}
/** a curl of smoke standing on the point c, about `h` tall: two crossed painted cards */
function smokeWisp(K, A, c, h, B) {
  const sp = smokePanel(A);
  const w = h * (2 / 3);
  K.card(c, w, h, B, sp, -1);
  K.card(c, w, h, B, sp, -1, { turn: true });
}

// ───────────────────────── rooftop languages ─────────────────────────
/** which structure each file becomes, per building; i is the file's rank (largest first) */
const LANG = {
  root: { pal: "gate", pick: (t, i) => (i === 0 ? ["billboard"] : ["hut"]) },
  core: { pal: "civic", pick: (t, i) => (i === 0 ? ["lantern"] : i === 1 ? ["belfry"] : t.h > 4 ? ["dome"] : t.h > 2.4 ? ["hut"] : t.h > 1.4 ? ["chimney"] : ["vent"]) },
  // the station's signal gear, by rank: a witch-hatted tank, a mast, a glazed signal box, a shed
  adapters: { pal: "station", pick: (t, i) => [["tank", { witch: true }], ["mast"], ["hut", { glassTop: true }], ["shed"]][i] ?? ["hut"] },
  helpers: {
    pal: (i) => ["shops", "shops2", "shops3"][i % 3],
    pick: (t, i) => (i === 0 ? ["billboard"] : t.fresh ? ["shed"] : t.h > 4.4 ? [i % 2 ? "tank" : "hut"] : t.h > 2.6 ? [["chimney", "shed", "hut", "chimney"][i % 4]] : t.h > 1.3 ? [["chimney", "vent", "chimney", "shed"][i % 4]] : ["vent"]),
  },
  defaults: { pal: "registry", pick: (t, i) => (i === 0 ? ["hut"] : ["vent"]) },
  cancel: { pal: "closed", pick: (t, i) => (i === 0 ? ["shed"] : ["tomb"]) },
  platform: { pal: "wings", pick: (t) => (t.name.startsWith("browser") ? ["dish"] : t.name.startsWith("node") ? ["server"] : ["vent"]) },
  env: { pal: "kiosk", pick: () => ["vent"] },
  // the district's folders, by what they are
  lab: { pal: "lab", pick: (t, i) => (t.h > 9 ? ["mast"] : t.h > 4.5 ? ["tank"] : t.h > 2.2 ? ["hut"] : ["vent"]) },
  clinic: { pal: "lab", pick: (t, i) => (t.h > 9 ? ["lantern"] : t.h > 4 ? ["tank"] : t.h > 2 ? ["hut"] : ["vent"]) },
  factory: { pal: "factory", pick: (t, i) => (i < 2 || t.h > 5 ? ["chimney", { smoke: true }] : t.h > 2.5 ? ["tank"] : ["vent"]) },
  cafe: { pal: "cafe", pick: (t, i) => (i === 0 ? ["billboard"] : t.h > 7 ? ["mast"] : t.h > 2.6 ? ["dish"] : ["vent"]) },
  apartment: { pal: "apartment", pick: (t, i) => (i === 0 ? ["tank", { witch: true }] : t.h > 4.5 ? ["tank"] : t.h > 2.2 ? ["hut"] : ["chimney"]) },
  library: { pal: "library", pick: (t, i) => (i === 0 ? ["belfry"] : t.h > 5 ? ["dome"] : t.h > 2.4 ? ["hut"] : ["chimney"]) },
  archive: { pal: "archive", pick: (t, i) => (i === 0 ? ["lantern"] : t.h > 3 ? ["hut"] : ["vent"]) },
  showroom: { pal: "print", pick: (t, i) => (i === 0 ? ["billboard"] : t.h > 3 ? ["hut"] : ["vent"]) },
  toyshop: { pal: "toy", pick: (t, i) => (i === 0 ? ["tank", { witch: true }] : t.h > 3 ? ["shed"] : ["vent"]) },
  printshop: { pal: "print", pick: (t, i) => (i === 0 ? ["chimney"] : ["shed"]) },
  // unnamed buildings: the city's own clutter
  filler: {
    pal: (i) => ["apartment", "shops", "lab", "print", "shops3"][i % 5],
    pick: (t, i) => (i === 0 ? (t.h > 3 ? ["tank", { witch: t.r.chance(0.2) }] : ["hut"]) : t.h > 3.5 ? [t.r.pick(["hut", "tank", "chimney"])] : t.h > 1.6 ? [t.r.pick(["chimney", "shed", "hut", "vent"])] : ["vent"]),
  },
};

/**
 * Place and build one folder's structures on a roof rectangle. Rows run along the front face
 * (B.f is out of it); the largest files stand at the back, the smallest at the front, so the
 * roofline steps down to the street. Returns the towers placed.
 *   o: { files: [[name, lines, fresh?]], x0, x1, z0, z1, y, B, lang, slot0, reserve: [{x,z,r}] }
 */
export function roofScape(K, A, o) {
  const { files, B, y, lang } = o;
  const L = LANG[lang] ?? LANG.lab;
  const inset = o.inset ?? 1.2;
  // local axes: a along B.r, c from the front edge inward
  const cx = (o.x0 + o.x1) / 2, cz = (o.z0 + o.z1) / 2;
  const halfR = Math.abs(B.r.x) * (o.x1 - o.x0) / 2 + Math.abs(B.r.z) * (o.z1 - o.z0) / 2;
  const halfF = Math.abs(B.f.x) * (o.x1 - o.x0) / 2 + Math.abs(B.f.z) * (o.z1 - o.z0) / 2;
  const toWorld = (a, c) => new THREE.Vector3(cx, y, cz).addScaledVector(B.r, a - halfR).addScaledVector(B.f, halfF - c);
  const aMax = halfR * 2 - inset, cMax = halfF * 2 - inset;
  const plazaA = o.plaza ? THREE.MathUtils.clamp(new THREE.Vector3().subVectors(o.plaza, new THREE.Vector3(cx, 0, cz)).dot(B.r) + halfR, 0, halfR * 2) : 0;
  const fromHigh = plazaA > halfR;
  // rank by size among the existing files; the agent's new files come last in rank
  let rank = 0;
  const items = files.map(([name, lines, fresh]) => ({ name, lines, fresh: !!fresh, i: fresh ? 99 : rank++, ...towerSize(lines) }));
  const fresh = items.filter((t) => t.fresh);
  const rest = items.filter((t) => !t.fresh);
  // a roof shows its biggest files; the rest fold into one witch-hatted tank, sized by their lines
  // and labelled with their count. `total` ({ count, lines }) counts files a capped list leaves out.
  const cap = Math.max(1, o.cap ?? Infinity);
  const listed = rest.reduce((a, t) => a + t.lines, 0);
  const extraN = o.total ? Math.max(0, (o.total.count ?? 0) - rest.length) : 0;
  const extraL = o.total ? Math.max(0, (o.total.lines ?? 0) - listed) : 0;
  if (rest.length > cap || extraN > 0) {
    const keepN = Math.max(0, Math.min(rest.length, cap - 1));
    const folded = rest.splice(keepN);
    const fold = { fold: folded.map((t) => t.name), foldN: folded.length + extraN, lines: folded.reduce((a, t) => a + t.lines, 0) + extraL, fresh: false, i: keepN };
    Object.assign(fold, { name: `+${fold.foldN}`, ...towerSize(fold.lines) });
    const at = rest.findIndex((t) => t.s < fold.s);
    rest.splice(at < 0 ? rest.length : at, 0, fold);
  }
  // the cluster: about three times the structures' own area, as deep as the roof allows,
  // never so narrow that the four biggest cannot stand in one row; nearer the plaza end
  const cell = (t) => (t.s + 0.8) ** 2;
  const total = rest.reduce((a, t) => a + cell(t), 0);
  const zoneArea = Math.min(aMax * cMax, total * (o.spread ?? 3.2));
  const zoneC = Math.min(cMax - inset, Math.max(Math.min(8, cMax - inset), Math.sqrt(zoneArea)));
  const firstRow = rest.slice(0, 4).reduce((a, t) => a + t.s + 0.8, 0);
  const front = inset + (fresh.length ? 3 : 0.4) + (o.frontKeep ?? 0);
  const depth = cMax - front;
  const fill = (zA) => {
    const rows = [];
    let row = { items: [], w: 0, d: 0 };
    for (const t of rest) {
      if (row.w + t.s > zA && row.items.length) {
        rows.push(row);
        row = { items: [], w: 0, d: 0 };
      }
      row.items.push(t);
      row.w += t.s + 0.8;
      row.d = Math.max(row.d, t.s);
    }
    if (row.items.length) rows.push(row);
    return rows;
  };
  // a block, not a queue: widen it only as far as it takes to fit every file
  let zoneA = Math.min(aMax - inset, Math.max(Math.min(zoneArea / zoneC, zoneC * 2.2), firstRow));
  let rows = fill(zoneA);
  while (rows.reduce((a, rw) => a + rw.d + 0.6, 0) > depth && zoneA < aMax - inset) rows = fill((zoneA = Math.min(aMax - inset, zoneA * 1.2)));
  const slack = aMax - inset - zoneA;
  const zoneA0 = inset + slack * 0.25;
  // rows spread evenly through the zone's depth, back to front; items spread along each row
  let used = 0, nRows = 0;
  for (const rw of rows) {
    if (used + rw.d > depth) break;
    used += rw.d + 0.6;
    nRows++;
  }
  const zc = Math.min(depth, Math.max(used, zoneC));
  const gapC = nRows ? (zc - used + 0.6 * nRows) / (nRows + 1) : 0;
  const placed = [];
  const jr = rng(hashStr(lang + "j" + files.length));
  let c = front + (depth - zc) * 0.5 + zc;
  for (const rw of rows.slice(0, nRows)) {
    c -= gapC;
    const cc = c - rw.d / 2;
    c -= rw.d;
    const extra = Math.max(0, zoneA - (rw.w - 0.8));
    const step = extra / (rw.items.length + 1);
    let a = zoneA0 + step;
    for (const t of rw.items) {
      const local = a + t.s / 2;
      const aa = fromHigh ? 2 * halfR - local : local;
      const p = toWorld(aa, cc + (rw.d - t.s) * (jr() - 0.5) * 0.8);
      if (!(o.reserve ?? []).some((q) => Math.hypot(q.x - p.x, q.z - p.z) < q.r + t.s / 2)) placed.push({ ...t, c: p });
      a += t.s + 0.8 + step;
    }
  }
  // new files go at the front, at the plaza end of the cluster, where the camera will look for them
  let fa = zoneA0 + 0.5;
  for (const t of fresh) {
    const local = fa + t.s / 2;
    placed.push({ ...t, c: toWorld(fromHigh ? 2 * halfR - local : local, inset + (o.frontKeep ?? 0) + t.s / 2 + 0.6) });
    fa += t.s + 1.0;
  }
  // files the roof had no room for go into the fold (or the smallest structure becomes one): none is lost
  const stood = new Set(placed.map((t) => t.name));
  const left = rest.filter((t) => !stood.has(t.name));
  if (left.length) {
    const host = placed.find((t) => t.fold) ?? placed.filter((t) => !t.fresh).sort((a, b) => a.lines - b.lines)[0];
    if (host) {
      if (!host.fold) Object.assign(host, { fold: [host.name], foldN: 1 });
      for (const t of left) {
        host.fold.push(...(t.fold ?? [t.name]));
        host.foldN += t.foldN ?? 1;
        host.lines += t.lines;
      }
      host.name = `+${host.foldN}`;
    }
  }
  // build; small structures past the first few can wait (o.defer): a merged roof draws them only up close
  const r = rng(hashStr(lang + files.length));
  placed.forEach((t, k) => {
    const palId = typeof L.pal === "function" ? L.pal(t.i) : L.pal;
    Object.assign(t, { B, pal: PAL[palId] ?? PAL.lab, r, slot: o.slot ? o.slot(t) : (o.slot0 ?? 0) + k, named: t.i < (o.named ?? 2) || !!t.fold });
    if (t.i === 0) t.crow = true;
    const [type, opts] = t.fold ? ["tank", { witch: true }] : L.pick(t, t.i);
    t.type = type;
    t.opts = opts ?? {};
    if (opts?.smoke) t.smoke = true;
    if (type === "shed" && t.i < 3) t.board = t.s > 1.6 && t.named;
    if (t.fresh) return;
    const build = () => (S[type] ?? S.hut)(K, A, t, t.opts);
    if (o.defer && !t.fold && t.i >= 3 && t.h < 3.4) o.defer(build);
    else if (o.far) o.far(build);
    else build();
  });
  return placed;
}

// ───────────────────────── the roof itself: deck, parapet, coping ─────────────────────────
function deckPanel(A, key, W, D, style) {
  return A.panel(`deck:${key}`, W, D, (p) => {
    const r = rng(hashStr(key));
    const base = style === "civic" ? mix(STONE, WALLS[1], 0.35) : TAR;
    p.rect(-0.2, -0.2, W + 0.2, D + 0.2, base, 0);
    const segs = [];
    if (style === "civic") {
      for (let y = 0; y < D; y += 1.2) segs.push([0, y, W, y]);
      for (let x = 0; x < W; x += 1.2) segs.push([x, 0, x, D]);
    } else for (let y = 0; y < D; y += 0.9) segs.push([0, y, W, y + r.range(-0.05, 0.05)]);
    p.strokes(segs, 1.6, INK, 0.35);
    p.grain(r, 0, 0, W, D);
    // patches, puddles with the moon in them, drains, leaves, chalk
    for (let i = 0; i < W * D * 0.01; i++) {
      const x = r.range(0, W - 2), y = r.range(0, D - 1.5);
      p.rect(x, y, x + r.range(0.8, 2.2), y + r.range(0.6, 1.4), mix(base, r.pick([WALLS[1], INK, WALLS[4]]), 0.35), 0.4);
    }
    for (let i = 0; i < W * D * 0.006; i++) {
      const x = r.range(1, W - 1), y = r.range(1, D - 1), rx = r.range(0.5, 1.4);
      p.ell(x, y, rx, rx * 0.5, mix(WALLS[2], WALLS[0], 0.45), 0.4);
      p.ell(x + rx * 0.3, y + 0.05, rx * 0.16, rx * 0.12, mix(PAPER, BLOOD, 0.35), 0);
    }
    for (let i = 0; i < W * D * 0.02; i++) p.ell(r.range(0, W), r.range(0, D), 0.07, 0.04, r.pick([PUMPKIN, BRICK, CANDLE, mix(PUMPKIN, INK, 0.4)]), 0, r.range(0, 3));
    for (let x = 3; x < W - 1; x += r.range(14, 24)) {
      p.ell(x, D - 0.6, 0.18, 0.18, INK, 0.5);
      p.strokes([[x - 0.12, D - 0.6, x + 0.12, D - 0.6], [x, D - 0.72, x, D - 0.48]], 1, METAL, 0.6);
    }
    if (W * D > 120) {
      // a chalk pumpkin someone drew up here
      const x = r.range(3, W - 3), y = r.range(2, D - 2);
      p.c.save();
      p.c.globalAlpha = 0.55;
      p.ell(x, y, 0.9, 0.7, null, 0);
      p.c.lineWidth = p.px(2.4);
      p.c.strokeStyle = PAPER;
      p.c.stroke();
      for (const s of [-1, 1]) p.poly([[x + s * 0.4, y + 0.1], [x + s * 0.15, y + 0.1], [x + s * 0.28, y + 0.32]], PAPER, 0);
      p.c.beginPath();
      p.c.moveTo(x - 0.45, y - 0.25);
      p.c.quadraticCurveTo(x, y - 0.55, x + 0.45, y - 0.25);
      p.c.stroke();
      p.c.restore();
    }
  }, { k: 8, base: style === "civic" ? mix(STONE, WALLS[1], 0.35) : TAR });
}

function parapetPanel(A, pal) {
  return A.panel(`parapet:${pal.id}`, 4, 0.7, (p) => {
    const r = rng(hashStr(pal.id + "p"));
    E.wall(p, 0, 0, 4, 0.7, mix(pal.wall, INK, 0.2), pal.tex === "stone" ? "stone" : "brick", r);
    p.wash(0, 0, 4, 0.35, 0.4, "up");
    for (let i = 0; i < 3; i++) p.ell(r.range(0, 4), 0.05, r.range(0.2, 0.5), 0.08, mix(LEAF, INK, 0.3), 0);
    if (r.chance(0.5)) R.bat(p, r.range(0.5, 3.5), 0.4, 0.12, PUMPKIN, 0.2);
  }, { k: 20, base: mix(pal.wall, INK, 0.2) });
}

function copingPanel(A, pal) {
  return A.panel(`coping:${pal.id}`, 2, 0.3, (p) => {
    const col = mix(pal.trim, pal.wall, 0.35);
    p.rect(-0.1, -0.1, 2.1, 0.4, col, 0);
    p.strokes([[0.66, 0, 0.66, 0.3], [1.33, 0, 1.33, 0.3]], 1.3, INK, 0.45);
    p.rect(-0.1, 0, 2.1, 0.06, mix(col, INK, 0.3), 0);
  }, { k: 24, base: mix(pal.trim, pal.wall, 0.35) });
}

/** deck, parapet faces and coping round a roof rectangle */
function roofEdge(K, A, key, rc, y, wallTop, pal, deckStyle) {
  const W = rc.x1 - rc.x0, D = rc.z1 - rc.z0;
  const deck = deckPanel(A, key, W, D, deckStyle);
  K.flat(new THREE.Vector3(rc.x0, y + 0.03, rc.z1), new THREE.Vector3(W, 0, 0), new THREE.Vector3(0, 0, -D), deck, -1);
  const ph = wallTop - y;
  if (ph < 0.15) return;
  const pp = parapetPanel(A, pal), cp = copingPanel(A, pal);
  const t = 0.32;
  const edges = [
    [new THREE.Vector3(rc.x0 + t, y, rc.z0 + t), new THREE.Vector3(rc.x1 - t, y, rc.z0 + t), new THREE.Vector3(0, 0, 1)],
    [new THREE.Vector3(rc.x1 - t, y, rc.z1 - t), new THREE.Vector3(rc.x0 + t, y, rc.z1 - t), new THREE.Vector3(0, 0, -1)],
    [new THREE.Vector3(rc.x0 + t, y, rc.z1 - t), new THREE.Vector3(rc.x0 + t, y, rc.z0 + t), new THREE.Vector3(1, 0, 0)],
    [new THREE.Vector3(rc.x1 - t, y, rc.z0 + t), new THREE.Vector3(rc.x1 - t, y, rc.z1 - t), new THREE.Vector3(-1, 0, 0)],
  ];
  for (const [a, b, n] of edges) {
    const len = a.distanceTo(b);
    const dir = new THREE.Vector3().subVectors(b, a).normalize();
    const segs = Math.max(1, Math.round(len / 4));
    for (let i = 0; i < segs; i++) {
      const o = a.clone().addScaledVector(dir, (i * len) / segs);
      K.quad(o, dir.clone().multiplyScalar(len / segs), new THREE.Vector3(0, ph, 0), n, pp, -1);
    }
    // the coping along the top
    const cB = { r: dir, f: n.clone().negate() };
    for (let i = 0; i < segs; i++) {
      const o = a.clone().addScaledVector(dir, ((i + 0.5) * len) / segs).addScaledVector(n, -t / 2).setY(wallTop);
      K.box(o, len / segs + 0.02, 0.14, t + 0.12, cB, { front: cp, side: cp, top: cp }, -1, 0);
    }
  }
}

// ───────────────────────── things left about on a roof ─────────────────────────
function skylightPanel(A) {
  return A.panel("skylight", 2, 1.4, (p) => {
    p.rect(-0.1, -0.1, 2.1, 1.5, METAL, 0);
    for (let i = 0; i < 3; i++) {
      p.rect(0.12 + i * 0.6, 0.12, 0.66 + i * 0.6, 1.28, WIN_LIT, 0.8);
      p.glowRect("win", 0.12 + i * 0.6, 0.12, 0.66 + i * 0.6, 1.28, 0.9);
      p.line([[0.2 + i * 0.6, 0.3], [0.45 + i * 0.6, 1.1]], 2, PAPER, 0.4);
    }
    R.cobweb(p, 0.02, 1.38, 1, 0.4, rng(3));
  }, { k: 40, base: METAL });
}
function cratePanel(A) {
  return A.panel("crate", 1, 1, (p) => {
    p.rect(-0.1, -0.1, 1.1, 1.1, WOOD_LT, 0);
    p.rect(0.04, 0.04, 0.96, 0.96, null, 0.8);
    p.strokes([[0.04, 0.04, 0.96, 0.96], [0.04, 0.33, 0.96, 0.33], [0.04, 0.66, 0.96, 0.66]], 2.2, WOOD_DK);
    p.text("FRAGILE", 0.5, 0.5, 0.11, { font: "body", color: BLOOD, rot: 0.6 });
  }, { k: 40, base: WOOD_LT });
}
function brewPanel(A) {
  return A.panel("brew", 1, 1, (p) => {
    p.rect(-0.1, -0.1, 1.1, 1.1, mix(TEAL, CANDLE, 0.35), 0);
    const r = rng(8);
    for (let i = 0; i < 9; i++) p.ell(r.range(0.15, 0.85), r.range(0.15, 0.85), r.range(0.04, 0.1), r.range(0.04, 0.1), mix(TEAL, PAPER, 0.5), 0.5);
    p.glowRect("sign", -0.1, -0.1, 1.1, 1.1, 0.7);
  }, { k: 32, base: mix(TEAL, CANDLE, 0.35) });
}
function firePanel(A) {
  return A.panel("fire", 1, 0.5, (p) => {
    p.rect(-0.1, -0.1, 1.1, 0.6, INK, 0);
    for (let i = 0; i < 5; i++) p.poly([[0.1 + i * 0.2, 0], [0.2 + i * 0.2, 0], [0.15 + i * 0.2, 0.3 + (i % 2) * 0.12]], i % 2 ? CANDLE : PUMPKIN, 0);
    p.glowRect("candle", -0.1, -0.1, 1.1, 0.6, 0.8);
  }, { k: 32, base: INK });
}

/** skylights, crates, a cauldron on its fire, a pumpkin or two: on the deck, clear of the structures */
function deckProps(K, A, placed, rc, y, B, keep, seed) {
  const r = rng(seed);
  const W = rc.x1 - rc.x0, D = rc.z1 - rc.z0;
  const n = Math.min(10, Math.round((W * D) / 120));
  const taken = [...placed.map((t) => ({ x: t.c.x, z: t.c.z, r: t.s * 0.75 + 0.6 })), ...keep];
  const metal = swatch(A, "metal", METAL);
  let cauldron = false;
  for (let i = 0, tries = 0; i < n && tries < 80; tries++) {
    const x = r.range(rc.x0 + 2, rc.x1 - 2), z = r.range(rc.z0 + 2, rc.z1 - 2);
    if (taken.some((q) => Math.hypot(q.x - x, q.z - z) < q.r + 1.6)) continue;
    taken.push({ x, z, r: 1.4 });
    i++;
    const c = new THREE.Vector3(x, y + 0.03, z);
    const kind = !cauldron && r.chance(0.5) ? "cauldron" : r.pick(["skylight", "skylight", "crates", "pumpkins"]);
    if (kind === "cauldron") {
      cauldron = true;
      const pot = swatch(A, "pot-iron", mix(INK, DEEP, 0.4));
      K.card(c, 1.0, 0.45, B, firePanel(A), -1);
      K.card(c, 1.0, 0.45, B, firePanel(A), -1, { turn: true });
      const prof = [];
      for (let k = 0; k <= 6; k++) {
        const a = -Math.PI / 2 + (k / 6) * (Math.PI * 0.62);
        prof.push([Math.max(0.05, Math.cos(a) * 0.62), 0.3 + 0.55 + Math.sin(a) * 0.55]);
      }
      K.lathe(c, prof, B, pot, -1, { seg: 12, ink: 0.04 });
      K.lathe(new THREE.Vector3(x, prof[prof.length - 1][1] + c.y - 0.06, z), [[prof[prof.length - 1][0] - 0.02, 0], [0.02, 0.02]], B, brewPanel(A), -1, { seg: 12, ink: 0 });
    } else if (kind === "skylight") {
      K.box(c, 2, 0.5, 1.4, B, { side: metal, front: metal, top: skylightPanel(A) }, -1, 0.04);
    } else if (kind === "crates") {
      const cp = cratePanel(A);
      K.box(c, 1, 1, 1, B, { side: cp, front: cp, top: cp }, -1, 0.04);
      K.box(c.clone().addScaledVector(B.r, 1.05), 0.8, 0.8, 0.8, B, { side: cp, front: cp, top: cp }, -1, 0.04);
      K.box(c.clone().addScaledVector(B.r, 0.4).setY(c.y + 1), 0.7, 0.7, 0.7, B, { side: cp, front: cp, top: cp }, -1, 0.04);
    } else {
      K.card(c, 0.9, 0.8, B, pumpkinPanel(A), -1);
      K.card(c.clone().addScaledVector(B.r, 0.8).addScaledVector(B.f, 0.3), 0.7, 0.62, B, pumpkinPanel(A), -1);
    }
  }
}

// ───────────────────────── the import wires' pole ─────────────────────────
function polePanel(A) {
  return A.panel("pole", 0.6, 4, (p) => {
    p.rect(-0.1, -0.1, 0.7, 4.1, WOOD, 0);
    p.strokes([[0.15, 0, 0.18, 4], [0.42, 0, 0.4, 4]], 1.2, INK, 0.35);
    p.grain(rng(2), 0, 0, 0.6, 4);
    // posters stapled on, one about a lost cat
    p.rect(0.04, 1.4, 0.56, 2.0, PAPER, 0.7);
    p.text("LOST", 0.3, 1.86, 0.13, { color: BLOOD });
    R.blackCat(p, 0.3, 1.45, 0.3);
    p.rect(0.08, 0.6, 0.52, 0.95, PUMPKIN, 0.6);
    p.rect(-0.1, 3.0, 0.7, 3.1, METAL, 0.6);
  }, { k: 40, base: WOOD });
}

/** The Blender ink hull is one mesh per building: drop the pieces that only outline roof props. */
function stripRoofInk(node, y) {
  node.traverse((o) => {
    if (!o.isMesh || o.material?.name !== "InkOutline" || !o.geometry.index) return;
    const g = o.geometry, pos = g.attributes.position, idx = g.index;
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
    for (let i = 0; i < idx.count; i += 3) join(idx.getX(i), idx.getX(i + 1)), join(idx.getX(i), idx.getX(i + 2));
    o.updateWorldMatrix(true, false);
    const minY = new Map(), v = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      const r = find(i);
      const wy = v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld).y;
      minY.set(r, Math.min(minY.get(r) ?? Infinity, wy));
    }
    const keep = [];
    for (let i = 0; i < idx.count; i += 3) {
      const a = idx.getX(i);
      if (minY.get(find(a)) < y - 0.25) keep.push(a, idx.getX(i + 1), idx.getX(i + 2));
    }
    if (keep.length === idx.count) return;
    const ng = g.clone();
    ng.setIndex(keep);
    o.geometry = ng;
  });
}

// ───────────────────────── the parts on the Blender roofs ─────────────────────────
/**
 * Where each Blender building's composed parts stand on its roof, in its facade frame (u along
 * frame.right, c into the building): the civic hall's lantern tower and stepped wings, the station's
 * rose gable and track-bay vaults, the arcade's row of little shop houses. `frontKeep` keeps a strip
 * along the front clear of files.
 */
export function heroRoofParts(lang, frame, box) {
  const u0 = frame.uMin, u1 = frame.uMax, W = u1 - u0, mid = (u0 + u1) / 2, D = frame.depth;
  if (lang === "core") {
    return { frontKeep: 0, parts: [
      { kind: "lanternTower", a: mid, c: Math.min(D - 4, 8.5), w: 5, d: 5, h: 13 },
      { kind: "steps", a: u0 + 5.4, c: 5, w: 9.6, d: 9.6 },
      { kind: "steps", a: u1 - 5.4, c: 5, w: 9.6, d: 9.6 },
    ] };
  }
  if (lang === "adapters") {
    const parts = [{ kind: "roseGable", a: mid - 2, c: 1.9, w: 10, d: 3.6 }];
    for (let i = 0; i < 3; i++) parts.push({ kind: "vault", a: u0 + W * (0.6 + i * 0.12), c: (6 + D - 1.5) / 2, c0: 6, c1: D - 1.5, w: 9.5, d: D - 7.5, line: i });
    return { frontKeep: 0, parts };
  }
  if (lang === "helpers") {
    // a row of little shop houses along the front edge, each its own width, height and depth
    const parts = [];
    const r = rng(hashStr("helpers-row"));
    for (let a = u0 + 1.2; a < u1 - 4; ) {
      const w = r.range(4.5, 8.5), d = r.range(3.2, 7.5), h = r.range(2.6, 8.5);
      if (a + w > u1 - 1) break;
      parts.push({ kind: "storefront", a: a + w / 2, c: 0.35 + d / 2, w, d, h, v: parts.length });
      a += w + (r.chance(0.3) ? r.range(1.5, 4) : 0.1);
    }
    return { frontKeep: 8, parts };
  }
  return { frontKeep: 0, parts: [] };
}

// ───────────────────────── building one lib/ roof ─────────────────────────
/**
 * @param bld    { key, lang?, node, box }: key is the folder path (file keys are `${key}/${name}`),
 *               lang the slot's rooftop language (root, core, …): the look, fixed per building
 * @param folder { label, files }
 * @param frame  facadeFrame of the building's main face (the roof faces its way)
 * @param plaza  a point the wires' pole turns toward
 * @param fresh  [[name, lines]] files the agent will write; hidden until they grow
 */
export function buildRooftop(bld, folder, frame, plaza, fresh = []) {
  const key = bld.key;
  const lang = bld.lang ?? key;
  const group = new THREE.Group();
  group.name = `roof:${lang}`;
  const { box } = bld;
  // the roof: the Blender "Roof" plane, its height and extent; the walls' top is the parapet
  let roofBox = null, wallTop = box.max.y;
  const hide = [];
  bld.node.traverse((o) => {
    if (!o.isMesh) return;
    const n = o.material?.name ?? "";
    const b = new THREE.Box3().setFromObject(o);
    if (n === "Roof") roofBox = b;
    if (/^Wall/.test(n)) wallTop = b.max.y;
    if (/AirCon|Metal|Tank/.test(n)) hide.push([o, b]);
  });
  const y = roofBox ? roofBox.max.y : box.max.y;
  if (!roofBox) wallTop = y + 0.6;
  // the old roof furniture makes way for the files, and its ink with it
  for (const [o, b] of hide) if (b.min.y >= y - 0.25) o.visible = false;
  stripRoofInk(bld.node, y);
  const rc = roofBox ? { x0: roofBox.min.x + 0.25, x1: roofBox.max.x - 0.25, z0: roofBox.min.z + 0.25, z1: roofBox.max.z - 0.25 } : { x0: box.min.x + 0.6, x1: box.max.x - 0.6, z0: box.min.z + 0.6, z1: box.max.z - 0.6 };

  const B = { r: frame.right.clone(), f: frame.out.clone() };
  const L = LANG[lang] ?? LANG.lab;
  const pal = PAL[typeof L.pal === "function" ? L.pal(0) : L.pal];
  const A = new E.Atlas({ k: K_STRUCT });
  const K = new Kit();

  // the wires' pole, on the roof corner nearest the street axis (x = 0)
  const px = THREE.MathUtils.clamp(0, box.min.x + 1.2, box.max.x - 1.2);
  const pz = THREE.MathUtils.clamp(plaza.z, box.min.z + 1.2, box.max.z - 1.2);
  const poleH = 6;
  const yaw = Math.atan2(plaza.x - px, plaza.z - pz) + Math.PI / 2;

  const files = [...fresh.map(([n, l]) => [n, l, true]), ...folder.files];
  // the composed parts that stand on this roof (dressing.js builds them): the files keep clear
  const hp = heroRoofParts(lang, frame, box);
  const keep = hp.parts.map((q) => ({ ...frame.toWorld(q.a, 0, q.c), r: Math.max(q.w, q.d) / 2 + 0.8 }));
  const total = { count: folder.fileCount ?? folder.files.length, lines: folder.lines ?? null };
  if (total.lines == null) total.lines = folder.files.reduce((a, [, l]) => a + l, 0);
  const placed = roofScape(K, A, { files, ...rc, y, B, lang, plaza, reserve: [{ x: px, z: pz, r: 1.4 }, ...keep], named: 3, inset: 1.0, frontKeep: hp.frontKeep, cap: 40, total });
  roofEdge(K, A, lang, rc, y, wallTop, pal, lang === "core" || lang === "root" ? "civic" : "tar");

  // the pole: wood, a crossarm, insulators, a crow, a lantern
  const pc = new THREE.Vector3(px, y, pz);
  const PB = { r: new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw)), f: new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw)) };
  const pp = polePanel(A), wood = woodPanel(A);
  K.box(pc, 0.32, poleH, 0.32, PB, { front: pp, side: pp, top: wood }, -1, 0.05);
  const armY = y + poleH - 0.4;
  K.box(new THREE.Vector3(px, armY - 0.11, pz), 2.6, 0.22, 0.22, PB, { front: wood, side: wood, top: wood }, -1, 0.04);
  for (const s of [-1.1, -0.55, 0.55, 1.1]) {
    const ic = new THREE.Vector3(px, armY + 0.11, pz).addScaledVector(PB.r, s);
    K.cyl(ic, 0.07, 0.18, PB, swatch(A, "insulator", mix(TEAL, PAPER, 0.4)), -1, { seg: 6, ink: 0.02 });
  }
  K.card(new THREE.Vector3(px, armY + 0.11, pz).addScaledVector(PB.r, 0.85), 0.8, 0.8, { r: B.r, f: B.f }, crowPanel(A), -1);
  const anchor = new THREE.Vector3(px, y + 5.6, pz);

  // a string of jack-o'-lantern bulbs from the pole to the tallest structure
  const tallest = placed.filter((t) => !t.fresh).sort((a, b) => b.h - a.h)[0];
  const lanterns = [];
  if (tallest) {
    const a = new THREE.Vector3(px, armY - 0.3, pz);
    const b = tallest.c.clone().setY(y + Math.min(tallest.h * 0.6, 4.5));
    const dist = a.distanceTo(b);
    if (dist > 3 && dist < 60) {
      const pts = [];
      for (let i = 0; i <= 20; i++) {
        const t = i / 20;
        pts.push(new THREE.Vector3().lerpVectors(a, b, t).setY(THREE.MathUtils.lerp(a.y, b.y, t) - Math.min(2.5, dist * 0.08) * 4 * t * (1 - t)));
      }
      const curve = new THREE.CatmullRomCurve3(pts);
      K.geo(new THREE.TubeGeometry(curve, 40, 0.035, 4), swatch(A, "ink", INK), -1);
      const skin = lanternSkin(A);
      const n = Math.max(3, Math.round(dist / 1.6));
      for (let i = 1; i < n; i++) {
        const q = curve.getPoint(i / n);
        const g = new THREE.SphereGeometry(0.2, 8, 6);
        g.scale(1.15, 0.85, 1.15);
        g.translate(q.x, q.y - 0.22, q.z);
        K.geo(g, skin, -1);
        lanterns.push(q);
      }
    }
  }
  deckProps(K, A, placed, rc, y, B, [{ x: px, z: pz, r: 2 }], E.hashStr(lang));
  // a cat on the parapet and a pumpkin, on the corner opposite the pole
  const cornerA = new THREE.Vector3((rc.x0 + rc.x1) / 2, wallTop + 0.14, (rc.z0 + rc.z1) / 2).addScaledVector(B.f, (Math.abs(B.f.x) * (rc.x1 - rc.x0) + Math.abs(B.f.z) * (rc.z1 - rc.z0)) / 2 - 0.15);
  const along = (Math.abs(B.r.x) * (rc.x1 - rc.x0) + Math.abs(B.r.z) * (rc.z1 - rc.z0)) / 2;
  const sideSign = new THREE.Vector3(px, 0, pz).sub(cornerA).dot(B.r) > 0 ? -1 : 1;
  K.card(cornerA.clone().addScaledVector(B.r, sideSign * (along - 2.0)), 0.8, 0.8, B, catPanel(A), -1);
  K.card(cornerA.clone().addScaledVector(B.r, sideSign * (along - 3.2)), 0.9, 0.8, B, pumpkinPanel(A), -1);

  // paint, then build
  A.build();
  const map = E.texture(A.canvas), mask = E.texture(A.mask, { data: true });
  // (its canvases go once on the GPU; a lost context paints the atlas again)
  E.freeOnUpload([map, mask], { free: () => (A.canvas = A.mask = null), repaint: () => (A.build(), [A.canvas, A.mask]) });
  const slots = placed.length;
  const filesKeys = placed.map((t) => (t.fold ? t.fold.map((n) => `${key}/${n}`) : `${key}/${t.name}`));
  const mat = E.paintedMaterial({ map, mask, slots, files: filesKeys, alphaTest: 0.5, side: THREE.DoubleSide, name: `Roof:${lang}` });
  const { geo, hull } = K.build();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = `roof:${lang}:painted`;
  const ink = new THREE.Mesh(hull, inkMat);
  ink.name = `roof:${lang}:ink`;
  group.add(mesh, ink);

  // towers: the contract city.js and the shots rely on
  const towers = new Map();
  for (const t of placed) {
    let m;
    if (t.fresh) {
      // a new file's structure grows on its own, from a small atlas of its own
      const FA = new E.Atlas({ k: K_STRUCT });
      const FK2 = new Kit();
      (S[t.type] ?? S.shed)(FK2, FA, { ...t, c: new THREE.Vector3(0, -t.h / 2, 0), board: true }, t.opts);
      FA.build();
      const fm = E.paintedMaterial({ map: E.texture(FA.canvas), mask: E.texture(FA.mask, { data: true }), slots, files: filesKeys, alphaTest: 0.5, side: THREE.DoubleSide, name: `Roof:${lang}:fresh` });
      const built = FK2.build();
      m = new THREE.Mesh(built.geo, fm);
      m.add(new THREE.Mesh(built.hull, inkMat));
      m.visible = false;
    } else {
      m = new THREE.Mesh(new THREE.BoxGeometry(t.s, t.h, t.s));
      m.visible = false;
    }
    m.position.set(t.c.x, y + t.h / 2, t.c.z);
    m.userData = { name: t.name, lines: t.lines, h: t.h, fresh: t.fresh, base: y, type: t.type };
    group.add(m);
    const tb = new THREE.Box3().setFromCenterAndSize(new THREE.Vector3(t.c.x, y + t.h / 2, t.c.z), new THREE.Vector3(t.s, t.h, t.s));
    // a fold stands for each of its files
    for (const name of t.fold ?? [t.name]) towers.set(name, { name, mesh: m, box: tb, h: t.h, file: `${key}/${name}`, band: { slot: t.slot, u: mat.userData.u }, lit: 0, grow: t.fresh ? 0 : 1, fold: t.fold ? t.name : null });
  }
  group.traverse((o) => (o.userData.building = key));
  // face: the main facade's frame (links.js keeps wires off the camera's side of an open building)
  return { key, lang, group, towers, anchor, armYaw: yaw, lanterns, mat, face: { origin: frame.origin.clone(), out: frame.out.clone() } };
}

/** Light the structures of files in context; grow new files from the roof. */
export function updateRooftop(roof, state, dt) {
  const k = 1 - Math.exp(-dt * 5);
  // only the structures that are lit, or whose file is in context, or grow: a big roof holds hundreds
  const live = (roof.live ??= new Set([...roof.towers.values()].filter((t) => t.mesh.userData.fresh)));
  const pre = `${roof.key}/`;
  for (const key in state.files ?? {}) {
    if (!state.files[key] || !key.startsWith(pre)) continue;
    const t = roof.towers.get(key.slice(pre.length));
    if (t) live.add(t);
  }
  for (const t of live) {
    const key = t.file;
    const on = state.files?.[key] ? 1 : 0;
    t.lit = THREE.MathUtils.lerp(t.lit, on, k);
    if (!on && t.lit < 0.002) t.lit = 0;
    E.fileLevel.set(key, t.lit);
    if (t.mesh.userData.fresh) {
      const want = state.newFiles?.[key] ? 1 : 0;
      t.grow = THREE.MathUtils.lerp(t.grow, want, 1 - Math.exp(-dt * 3));
      // a new file: it grows, overshoots a little, and settles
      t.mesh.scale.set(1, Math.max(0.001, t.grow), 1);
      t.mesh.position.y = t.mesh.userData.base + (t.mesh.userData.h * t.grow) / 2;
      t.mesh.visible = t.grow > 0.01;
      if (want) E.fileLevel.set(key, Math.max(t.lit, 0.6 + 0.4 * t.grow));
    } else if (!on && t.lit === 0) live.delete(t);
  }
}

// ───────────────────────── composed massing: the parts a distinctive building is made of ─────────────
/*
 * Porticos, pediments, domes, lantern towers and gables, sawtooth sheds and their stacks, greenhouses,
 * skybridges, platform canopies, train-shed vaults, a kiosk, roll shutters and boards, little shop
 * fronts. Each part is painted geometry in a Kit over an Atlas, with its ink hull, so a whole set of
 * parts is one draw (and one for the ink).
 *
 * Coordinates: a facade frame F = { o, r, f }: o on the ground at the face, r to the right as you face
 * it, f out of the face. Local (a, y, c): a along r, y up, c into the building (c < 0 stands in front).
 */
const _e1 = new THREE.Vector3(), _e2 = new THREE.Vector3(), _fn = new THREE.Vector3();
export const atF = (F, a, y, c) => new THREE.Vector3().copy(F.o).addScaledVector(F.r, a).addScaledVector(F.f, -c).setY((F.o.y ?? 0) + y);

function tri(K, P, Q, Rr, uv, reg, slot, want) {
  _fn.crossVectors(_e1.subVectors(Q, P), _e2.subVectors(Rr, P));
  const flip = _fn.dot(want) < 0;
  const b = K.n;
  K.v(P, want, uv[0][0], uv[0][1], reg, slot);
  K.v(Q, want, uv[1][0], uv[1][1], reg, slot);
  K.v(Rr, want, uv[2][0], uv[2][1], reg, slot);
  K.I.push(b, flip ? b + 2 : b + 1, flip ? b + 1 : b + 2);
}
function htri(K, P, Q, Rr, want) {
  _fn.crossVectors(_e1.subVectors(Q, P), _e2.subVectors(Rr, P));
  const flip = _fn.dot(want) < 0;
  const b = K.HP.length / 3;
  for (const p of [P, Q, Rr]) K.HP.push(p.x, p.y, p.z), K.HBC.push(K.code);
  K.HI.push(b, flip ? b + 2 : b + 1, flip ? b + 1 : b + 2);
}
const n2 = (v) => {
  const l = Math.hypot(v[0], v[1]) || 1;
  return [v[0] / l, v[1] / l];
};
/** a convex counter-clockwise polygon grown outward by d (mitred) */
function grow2(poly, d) {
  const n = poly.length;
  return poly.map((p, i) => {
    const a = poly[(i - 1 + n) % n], b = poly[(i + 1) % n];
    const m1 = n2([p[1] - a[1], -(p[0] - a[0])]), m2 = n2([b[1] - p[1], -(b[0] - p[0])]);
    const m = n2([m1[0] + m2[0], m1[1] + m2[1]]);
    const k = d / Math.max(0.35, m[0] * m1[0] + m[1] * m1[1]);
    return [p[0] + m[0] * k, p[1] + m[1] * k];
  });
}
/**
 * A prism: the convex counter-clockwise profile `poly` ([[x, y]] in the plane U, V from o) swept `len`
 * along W. regs: { cap, back, side: region | (edge index) => region | null }; segs splits the sides
 * along the sweep so their panels keep their shape.
 */
function prism(K, { o, U, V, W }, poly, len, regs, slot, { ink = 0.05, segs = 1, caps = true } = {}) {
  const P = (p, t) => new THREE.Vector3().copy(o).addScaledVector(U, p[0]).addScaledVector(V, p[1]).addScaledVector(W, t);
  const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const uvOf = (p) => [(p[0] - x0) / Math.max(1e-6, x1 - x0), (p[1] - y0) / Math.max(1e-6, y1 - y0)];
  const back = W.clone(), front = W.clone().negate();
  const n = poly.length;
  if (caps) {
    for (let i = 1; i < n - 1; i++) {
      if (regs.cap) tri(K, P(poly[0], 0), P(poly[i], 0), P(poly[i + 1], 0), [uvOf(poly[0]), uvOf(poly[i]), uvOf(poly[i + 1])], regs.cap, slot, front);
      const rb = regs.back ?? regs.cap;
      if (rb) tri(K, P(poly[0], len), P(poly[i], len), P(poly[i + 1], len), [uvOf(poly[0]), uvOf(poly[i]), uvOf(poly[i + 1])].map(([u, v]) => [1 - u, v]), rb, slot, back);
    }
  }
  for (let i = 0; i < n; i++) {
    const p = poly[i], q = poly[(i + 1) % n];
    const reg = typeof regs.side === "function" ? regs.side(i, p, q) : regs.side;
    if (!reg) continue;
    const m = n2([q[1] - p[1], -(q[0] - p[0])]);
    const nrm = new THREE.Vector3().addScaledVector(U, m[0]).addScaledVector(V, m[1]).normalize();
    // the panel stands upright: v runs from the lower end of the edge to the upper
    const [lo, hi] = p[1] <= q[1] ? [p, q] : [q, p];
    for (let s = 0; s < segs; s++) {
      const t0 = (s * len) / segs, t1 = ((s + 1) * len) / segs;
      const A0 = P(lo, t0), B0 = P(lo, t1), C0 = P(hi, t1), D0 = P(hi, t0);
      tri(K, A0, B0, C0, [[0, 0], [1, 0], [1, 1]], reg, slot, nrm);
      tri(K, A0, C0, D0, [[0, 0], [1, 1], [0, 1]], reg, slot, nrm);
    }
  }
  if (ink > 0) {
    const g = grow2(poly, ink);
    for (let i = 1; i < n - 1; i++) {
      htri(K, P(g[0], -ink), P(g[i], -ink), P(g[i + 1], -ink), front);
      htri(K, P(g[0], len + ink), P(g[i], len + ink), P(g[i + 1], len + ink), back);
    }
    for (let i = 0; i < n; i++) {
      const p = g[i], q = g[(i + 1) % n];
      const m = n2([q[1] - p[1], -(q[0] - p[0])]);
      const nrm = new THREE.Vector3().addScaledVector(U, m[0]).addScaledVector(V, m[1]);
      const A0 = P(p, -ink), B0 = P(q, -ink), C0 = P(q, len + ink), D0 = P(p, len + ink);
      htri(K, A0, B0, C0, nrm);
      htri(K, A0, C0, D0, nrm);
    }
  }
}

// ── the parts' panels ──
function glassPanel(A, kind) {
  const cont = { green: ["plant", "pumpkin", "plant", "tubes"], works: ["lamp", "boxes", "plain", "candles"], bridge: ["lamp", "ghost", "plain", "cat"], hall: ["lamp", "screens", "plain", "pumpkin"] }[kind] ?? ["lamp"];
  return A.panel(`glass:${kind}`, 3, 2.4, (p) => {
    const r = rng(hashStr("glass" + kind));
    p.rect(-0.1, -0.1, 3.1, 2.5, mix(DEEP, INK, 0.35), 0);
    for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
      E.win(p, 0.12 + i * 1.44, 0.12 + j * 1.14, 1.32, 1.0, { lit: true, content: cont[(i + j * 2) % cont.length], trim: kind === "green" ? mix(TEAL, PAPER, 0.35) : METAL, sill: false, mullion: false, f: 0.05 }, r);
    }
  }, { k: 36, base: mix(DEEP, INK, 0.35) });
}
function roofGlassPanel(A) {
  return A.panel("roofglass", 2, 2, (p) => {
    p.rect(-0.1, -0.1, 2.1, 2.1, mix(TEAL, PAPER, 0.25), 0);
    p.glowRect("win", -0.1, -0.1, 2.1, 2.1, 0.55);
    p.strokes([[0.66, 0, 0.66, 2], [1.33, 0, 1.33, 2], [0, 1, 2, 1]], 3, METAL);
    p.strokes([[0.2, 0.3, 0.5, 0.8], [1.0, 1.2, 1.25, 1.6]], 2, PAPER, 0.5);
  }, { k: 28, base: mix(TEAL, PAPER, 0.25) });
}
function tinRoofPanel(A, col = METAL) {
  return A.panel(`tinroof:${col}`, 2, 2, (p) => {
    p.rect(-0.1, -0.1, 2.1, 2.1, col, 0);
    const segs = [];
    for (let x = 0; x < 2; x += 0.14) segs.push([x, 0, x, 2]);
    p.strokes(segs, 1, INK, 0.3);
    p.c.fillStyle = rgba(BRICK, 0.3);
    p.c.fillRect(0.4, 0.3, 0.12, 1.1);
    p.c.fillRect(1.3, 0.9, 0.08, 0.8);
  }, { k: 24, base: col });
}
function stonePanel(A, pal) {
  return A.panel(`stone:${pal.id}`, 3, 3, (p) => {
    E.wall(p, 0, 0, 3, 3, pal.wall, pal.tex === "brick" ? "brick" : "stone", rng(hashStr(pal.id + "st")));
  }, { k: 20, base: pal.wall });
}
function stackPanel(A, pal) {
  const col = pal.brick ?? BRICK;
  return A.panel(`stack:${pal.id}`, 4, 16, (p) => {
    const r = rng(hashStr(pal.id + "stack"));
    E.wall(p, 0, 0, 4, 16, col, "brick", r);
    for (const y of [3, 9, 14.6]) p.rect(-0.1, y, 4.1, y + 0.3, mix(INK, DEEP, 0.3), 0.8);
    p.rect(-0.1, 15.4, 4.1, 16.1, INK, 0);
    p.wash(0, 15.4, 4, 13.6, 0.5, "down");
    p.ell(1.2, 6, 0.12, 0.12, CANDLE, 0.4);
    p.glowEll("win", 1.2, 6, 0.16, 0.16, 1);
  }, { k: 12, base: col });
}
function columnPanel(A) {
  return A.panel("column", 1, 3, (p) => {
    const col = mix(PAPER, STONE, 0.35);
    p.rect(-0.1, -0.1, 1.1, 3.1, col, 0);
    p.strokes([0.12, 0.3, 0.5, 0.7, 0.88].map((x) => [x, 0, x, 3]), 1.6, INK, 0.3);
    p.wash(0, 3, 1, 2.4, 0.25, "down");
  }, { k: 28, base: mix(PAPER, STONE, 0.35) });
}
function friezePanel(A, pal) {
  return A.panel(`frieze:${pal.id}`, 4, 0.9, (p) => {
    const col = mix(pal.wall, PAPER, 0.35);
    p.rect(-0.1, -0.1, 4.1, 1, col, 0);
    p.rect(-0.1, 0.62, 4.1, 0.9, mix(col, PAPER, 0.3), 0.8);
    for (let x = 0.1; x < 4; x += 0.24) p.rect(x, 0.5, x + 0.12, 0.62, mix(col, INK, 0.25), 0);
    for (let x = 0.5; x < 4; x += 1.3) R.bat(p, x, 0.28, 0.16, INK, 0.1);
  }, { k: 32, base: mix(pal.wall, PAPER, 0.35) });
}
function tympanumPanel(A, pal) {
  return A.panel(`tympanum:${pal.id}`, 4, 1.6, (p) => {
    const col = mix(pal.wall, PAPER, 0.3);
    p.rect(-0.1, -0.1, 4.1, 1.7, col, 0);
    p.rect(-0.1, -0.1, 4.1, 0.16, mix(col, PAPER, 0.35), 0.6);
    // an oculus with a candle behind it, a garland of bats either side
    p.ell(2, 0.62, 0.34, 0.34, mix(col, INK, 0.2), 1);
    p.ell(2, 0.62, 0.25, 0.25, WIN_LIT, 0.8);
    p.glowEll("win", 2, 0.62, 0.25, 0.25, 1);
    p.strokes([[1.75, 0.62, 2.25, 0.62], [2, 0.37, 2, 0.87]], 2.2, INK);
    for (const s of [-1, 1]) {
      R.bat(p, 2 + s * 0.9, 0.42, 0.2, INK, s * 0.2);
      R.pumpkin(p, 2 + s * 1.45, 0.16, 0.22, rng(3));
    }
  }, { k: 32, base: mix(pal.wall, PAPER, 0.3) });
}
function drumPanel(A, pal) {
  return A.panel(`drum:${pal.id}`, 8, 3, (p) => {
    const r = rng(hashStr(pal.id + "drum"));
    E.wall(p, 0, 0, 8, 3, mix(pal.wall, PAPER, 0.2), "stone", r);
    for (let i = 0; i < 4; i++) E.win(p, 0.55 + i * 2, 0.45, 0.9, 2.0, { lit: true, content: r.pick(["books", "candles", "lamp"]), arch: true, trim: PAPER }, r);
    p.rect(-0.1, 2.75, 8.1, 3.1, mix(pal.wall, PAPER, 0.45), 0.8);
  }, { k: 20, base: pal.wall });
}
function lunettePanel(A, col) {
  return A.panel(`lunette:${col}`, 4, 2, (p) => {
    p.rect(-0.1, -0.1, 4.1, 2.1, mix(DEEP, INK, 0.3), 0);
    p.rect(0.05, 0.05, 3.95, 1.95, WIN_LIT, 0.6);
    p.glowRect("win", 0.05, 0.05, 3.95, 1.95, 0.9);
    const segs = [];
    for (let i = 1; i < 8; i++) segs.push([2, 0, 2 + Math.cos((i * Math.PI) / 8) * 2.2, Math.sin((i * Math.PI) / 8) * 2.2]);
    p.strokes(segs, 3, METAL);
    p.rect(-0.1, -0.1, 4.1, 0.38, col, 1);
    p.ell(2, 0.9, 0.36, 0.36, col, 1);
    R.bat(p, 1.1, 1.2, 0.2, INK, -0.2);
  }, { k: 28, base: mix(DEEP, INK, 0.3) });
}
/** a gable's round window: a jack-o'-lantern face glowing in it (no clock: CONTRACTS 2g) */
function roseGablePanel(A, pal) {
  return A.panel(`rosegable:${pal.id}`, 4, 2, (p) => {
    const r = rng(51);
    E.wall(p, 0, 0, 4, 2, mix(pal.wall, PAPER, 0.15), "stone", r);
    p.ell(2, 0.78, 0.6, 0.6, mix(pal.wall, PAPER, 0.4), 1);
    p.ell(2, 0.78, 0.5, 0.5, mix(PUMPKIN, CANDLE, 0.35), 1);
    p.glowEll("candle", 2, 0.78, 0.5, 0.5, 0.9);
    // the carved face: two eyes and a grin, in shadow
    p.poly([[1.76, 0.9], [1.9, 0.9], [1.83, 1.04]], mix(DEEP, INK, 0.4), 0);
    p.poly([[2.1, 0.9], [2.24, 0.9], [2.17, 1.04]], mix(DEEP, INK, 0.4), 0);
    p.poly([[1.72, 0.66], [1.82, 0.58], [1.92, 0.66], [2.0, 0.56], [2.08, 0.66], [2.18, 0.58], [2.28, 0.66], [2.2, 0.5], [1.8, 0.5]], mix(DEEP, INK, 0.4), 0);
    p.line([[1.5, 0.78], [2.5, 0.78]], 1.2, mix(pal.wall, INK, 0.4), 0.5);
    R.bat(p, 2.9, 0.5, 0.16, INK, 0.2);
  }, { k: 40, base: mix(pal.wall, PAPER, 0.15) });
}
function valancePanel(A, col) {
  return A.panel(`valance:${col}`, 2, 0.6, (p) => {
    p.path((c) => {
      c.moveTo(0, 0.6);
      c.lineTo(2, 0.6);
      c.lineTo(2, 0.3);
      for (let i = 8; i > 0; i--) {
        const x = (i * 2) / 8;
        c.lineTo(x - 0.125, 0.06);
        c.lineTo(x - 0.25, 0.3);
      }
      c.closePath();
    }, col, 1);
    p.rect(0, 0.46, 2, 0.6, mix(col, INK, 0.3), 0.6);
  }, { k: 40 });
}
function awningPanel(A, col) {
  return A.panel(`awning:${col}`, 2, 1, (p) => {
    for (let i = 0; i < 5; i++) p.rect(i * 0.4, -0.1, i * 0.4 + 0.4, 1.1, i % 2 ? PAPER : col, 0);
    p.wash(0, 1, 2, 0.6, 0.25, "down");
  }, { k: 32, base: col });
}
function kioskPanel(A) {
  return A.panel("kiosk", 4, 2.8, (p) => {
    const r = rng(61);
    p.rect(-0.1, -0.1, 4.1, 2.9, BLOOD, 0);
    p.rect(-0.1, -0.1, 4.1, 0.9, dk(BLOOD, 0.75), 0.8);
    E.win(p, 0.25, 1.05, 3.5, 1.4, { lit: true, content: "candles", trim: PAPER, sill: false, panes: [3, 1] }, r);
    for (let i = 0; i < 5; i++) p.rect(0.3 + i * 0.7, 0.15, 0.8 + i * 0.7, 0.7, i % 2 ? PAPER : CANDLE, 0.6);
    R.pumpkin(p, 3.5, 0.9, 0.34, r);
  }, { k: 36, base: BLOOD });
}
function shopfrontPanel(A, v) {
  const col = [PUMPKIN, TEAL, BLOOD, PLUM, CANDLE, WALLS[0]][v % 6];
  return A.panel(`shopfront:${v}`, 3, 3, (p) => {
    const r = rng(71 + v);
    const wallC = [WALLS[3], mix(PUMPKIN, WALLS[3], 0.55), mix(TEAL, WALLS[4], 0.4), WALLS[0], mix(WALLS[1], PAPER, 0.25), mix(BLOOD, WALLS[3], 0.5)][v % 6];
    E.wall(p, 0, 0, 3, 3, wallC, v % 2 ? "siding" : "brick", r);
    E.win(p, 0.3, 0.9, 1.5, 1.4, { lit: true, content: ["bottles", "pumpkin", "candles", "books", "witch", "skull"][v % 6], trim: mix(col, PAPER, 0.4), sill: false, panes: [2, 1] }, r);
    E.door(p, 2.05, 0.02, 0.7, 1.9, mix(WOOD, col, 0.3), { lamp: false, trim: mix(col, PAPER, 0.4) });
    p.rect(0.1, 2.45, 2.9, 2.85, v % 2 ? DEEP : PAPER, 1);
    for (let i = 0; i < 3; i++) R.bat(p, 0.6 + i * 0.9, 2.65, 0.12, v % 2 ? CANDLE : INK, 0.2 * (i - 1));
  }, { k: 36, base: col });
}
function plankPanel(A) {
  return A.panel("plank", 2, 0.3, (p) => {
    p.rect(-0.1, -0.1, 2.1, 0.4, mix(WOOD_LT, PAPER, 0.1), 0);
    p.strokes([[0, 0.1, 2, 0.12], [0, 0.2, 2, 0.19]], 1, INK, 0.3);
    for (const x of [0.1, 1.9]) p.ell(x, 0.15, 0.03, 0.03, INK, 0);
  }, { k: 40, base: mix(WOOD_LT, PAPER, 0.1) });
}
function shutterBoxPanel(A) {
  return A.panel("shutterbox", 2, 0.6, (p) => {
    p.rect(-0.1, -0.1, 2.1, 0.7, mix(WALLS[4], INK, 0.15), 0);
    p.strokes([[0, 0.15, 2, 0.15], [0, 0.45, 2, 0.45]], 1.2, INK, 0.4);
    p.c.fillStyle = rgba(BRICK, 0.35);
    p.c.fillRect(0.3, 0.1, 0.4, 0.3);
  }, { k: 32, base: mix(WALLS[4], INK, 0.15) });
}

/**
 * The parts, written into a Kit and Atlas (a roofBatch's, or a parts mesh of one building's own).
 * `slot` lights their windows (-1: with the material's own life).
 */
export function partsKit(K, A, { slot = -1 } = {}) {
  const UP_ = new THREE.Vector3(0, 1, 0);
  const frameOf = (F) => ({ o: F.o, r: F.r, f: F.f });
  const P = {
    K, A,
    /** a painted box: c its bottom centre, w along F.r, d along F.f */
    box(F, a, c, y, w, h, d, regs, ink = 0.05) {
      K.box(atF(F, a, y, c), w, h, d, { r: F.r, f: F.f }, regs, regs.slot ?? slot, ink);
    },
    /** a column of panels: a box split into storeys and bays so each panel keeps its shape */
    tiled(F, a, c, y, w, h, d, reg, { top = null, pw = 3, ph = 2.4, front = reg, ink = 0.05 } = {}) {
      const nx = Math.max(1, Math.round(w / pw)), ny = Math.max(1, Math.round(h / ph)), nz = Math.max(1, Math.round(d / pw));
      for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
          const ca = a - w / 2 + (i + 0.5) * (w / nx);
          K.box(atF(F, ca, y + (j * h) / ny, c), w / nx, h / ny, d, { r: F.r, f: F.f }, { front, back: reg, left: null, right: null }, slot, 0);
        }
        for (let i = 0; i < nz; i++) {
          const cc = c - d / 2 + (i + 0.5) * (d / nz);
          K.box(atF(F, a, y + (j * h) / ny, cc), w, h / ny, d / nz, { r: F.r, f: F.f }, { front: null, back: null, left: reg, right: reg }, slot, 0);
        }
      }
      if (top) K.box(atF(F, a, y + h - 0.02, c), w, 0.02, d, { r: F.r, f: F.f }, { top }, slot, 0);
      if (ink > 0) K.hbox(atF(F, a, y, c), w + 2 * ink, h + ink, d + 2 * ink, { r: F.r, f: F.f });
    },
    /** a triangular gable: base w at height y, h tall, d deep from c */
    gable(F, a, c, y, w, h, d, cap, roofReg, ink = 0.05) {
      const o = atF(F, a, y, c);
      prism(K, { o, U: F.r, V: UP_, W: F.f.clone().negate() }, [[-w / 2, 0], [w / 2, 0], [0, h]], d, { cap, back: stonePanel(A, PAL.civic), side: (i) => (i === 0 ? null : roofReg) }, slot, { ink, segs: Math.max(1, Math.round(d / 3)) });
    },
    /** a gable on the roof edge: a stone pediment with a round lantern window in it */
    roseGable(F, a, c, y, { w = 10, h = 3.8, d = 3.6, pal = PAL.station } = {}) {
      P.gable(F, a, c, y, w, h, d, roseGablePanel(A, pal), capPanel(A, pal));
    },
    /** a portico: steps, columns, an entablature and a pediment, standing in front of the face at a */
    portico(F, a, { w = 8, d = 3, colH = 5, cols = 4, pal = PAL.civic, y = 0, c0 = 0 } = {}) {
      const stone = stonePanel(A, pal), step = swatch(A, "step", mix(STONE, PAPER, 0.2));
      for (let i = 0; i < 3; i++) P.box(F, a, c0 - (d + 0.9 - i * 0.3) / 2, y + i * 0.18, w + 1.6 - i * 0.4, 0.18, d + 0.9 - i * 0.3, { front: step, side: step, top: step }, 0.03);
      const base = y + 0.54;
      const colP = columnPanel(A);
      for (let i = 0; i < cols; i++) {
        const ca = a - w / 2 + 0.5 + (i * (w - 1)) / Math.max(1, cols - 1);
        for (const cc of [c0 - d + 0.5]) {
          K.box(atF(F, ca, base, cc), 0.62, 0.22, 0.62, { r: F.r, f: F.f }, { front: step, side: step, top: step }, slot, 0.03);
          K.cyl(atF(F, ca, base + 0.22, cc), 0.24, colH, { r: F.r, f: F.f }, colP, slot, { seg: 10, ink: 0.04 });
          K.box(atF(F, ca, base + 0.22 + colH, cc), 0.66, 0.2, 0.66, { r: F.r, f: F.f }, { front: step, side: step, top: step }, slot, 0.03);
        }
      }
      const ey = base + 0.42 + colH;
      const fr = friezePanel(A, pal);
      P.box(F, a, c0 - d / 2, ey, w + 0.4, 0.9, d + 0.2, { front: fr, side: fr, back: fr, top: stone });
      P.gable(F, a, c0 - d - 0.1, ey + 0.9, w + 0.6, Math.min(2.2, w * 0.24), d + 0.3, tympanumPanel(A, pal), capPanel(A, pal));
      return ey + 0.9 + Math.min(2.2, w * 0.24);
    },
    /** a drum and dome, with a little lantern on top */
    dome(F, a, c, y, { rad = 4, drumH = 3, pal = PAL.library } = {}) {
      const ctr = atF(F, a, y, c), B = { r: F.r, f: F.f };
      K.cyl(ctr, rad, drumH, B, drumPanel(A, pal), slot, { seg: 20, ink: 0.06 });
      K.cyl(new THREE.Vector3().copy(ctr).setY(ctr.y + drumH), rad + 0.25, 0.35, B, swatch(A, "cornice", mix(pal.wall, PAPER, 0.45)), slot, { seg: 20, ink: 0.04 });
      const prof = [];
      for (let i = 0; i <= 8; i++) {
        const t = (i / 8) * (Math.PI / 2);
        prof.push([Math.max(0.05, Math.cos(t) * rad), Math.sin(t) * rad * 0.95]);
      }
      const dy = ctr.y + drumH + 0.35;
      K.lathe(new THREE.Vector3().copy(ctr).setY(dy), prof, B, conePanel(A, PAL.library), slot, { seg: 20, ink: 0.06 });
      const ly = dy + rad * 0.95 - 0.1;
      K.cyl(new THREE.Vector3().copy(ctr).setY(ly), rad * 0.16, rad * 0.3, B, glassPanel(A, "works"), slot, { seg: 8, ink: 0.04 });
      K.lathe(new THREE.Vector3().copy(ctr).setY(ly + rad * 0.3), [[rad * 0.22, 0], [0.03, rad * 0.32]], B, conePanel(A, PAL.library), slot, { seg: 8, ink: 0.04 });
      return ly + rad * 0.62;
    },
    /** a sawtooth shed roof over a0..a1 × c0..c1 at height y: north lights facing the street (F.f) */
    sawtooth(F, { a0, a1, c0, c1, y, rise = 2.4, tooth = 4.5 }) {
      const n = Math.max(1, Math.round((c1 - c0) / tooth));
      const td = (c1 - c0) / n;
      const glass = glassPanel(A, "works"), tin = tinRoofPanel(A), gab = stonePanel(A, PAL.factory);
      for (let i = 0; i < n; i++) {
        const o = atF(F, a0, y, c0 + i * td);
        // profile in (depth, up): the glazing stands at the front edge, the roof slopes back
        prism(K, { o, U: F.f.clone().negate(), V: UP_, W: F.r }, [[0, 0], [td, 0], [0, rise]], a1 - a0, { cap: gab, back: gab, side: (k) => (k === 0 ? null : k === 1 ? tin : glass) }, slot, { ink: 0.05, segs: Math.max(1, Math.round((a1 - a0) / 3)) });
      }
    },
    /** a works stack: a tapering brick chimney, iron bands, smoke */
    stack(F, a, c, y, { rad = 1.2, h = 30, pal = PAL.factory, smoke = true } = {}) {
      const ctr = atF(F, a, y, c), B = { r: F.r, f: F.f };
      K.lathe(ctr, [[rad * 1.25, 0], [rad * 1.12, h * 0.1], [rad, h * 0.25], [rad * 0.78, h]], B, stackPanel(A, pal), slot, { seg: 14, ink: 0.06 });
      K.lathe(new THREE.Vector3().copy(ctr).setY(ctr.y + h), [[rad * 0.95, 0], [rad * 0.95, 0.5], [rad * 0.7, 0.55]], B, swatch(A, "soot", INK), slot, { seg: 14, ink: 0.04 });
      if (smoke) smokeWisp(K, A, new THREE.Vector3().copy(ctr).setY(ctr.y + h + 0.5), rad * 3.2, B);
    },
    /** a glasshouse: a low brick base, glass walls, a pitched glass roof */
    greenhouse(F, a, c, y, { w = 10, d = 6, h = 3.4 } = {}) {
      const base = brickPanel(A, PAL.factory), glass = glassPanel(A, "green"), rg = roofGlassPanel(A);
      P.box(F, a, c, y, w, 0.6, d, { front: base, side: base, back: base });
      P.tiled(F, a, c, y + 0.6, w, h - 0.6, d, glass, { pw: 3, ph: 2.6, ink: 0.04 });
      const o = atF(F, a - w / 2, y + h, c - d / 2);
      prism(K, { o, U: F.f.clone().negate(), V: UP_, W: F.r }, [[0, 0], [d, 0], [d / 2, d * 0.32]], w, { cap: rg, side: (k) => (k === 0 ? null : rg) }, slot, { ink: 0.04, segs: Math.max(1, Math.round(w / 2.5)) });
    },
    /** a glazed bridge between two points at height y (its ends), w wide, h tall */
    skybridge(p0, p1, { w = 2.6, h = 3 } = {}) {
      const dir = new THREE.Vector3().subVectors(p1, p0).setY(0);
      const len = dir.length();
      dir.normalize();
      const B = { r: dir, f: new THREE.Vector3(dir.z, 0, -dir.x) };
      const mid = new THREE.Vector3().addVectors(p0, p1).multiplyScalar(0.5);
      const glass = glassPanel(A, "bridge"), cap = capPanel(A, PAL.station);
      const n = Math.max(1, Math.round(len / 3));
      for (let i = 0; i < n; i++) {
        const cc = new THREE.Vector3().copy(p0).addScaledVector(dir, ((i + 0.5) * len) / n);
        K.box(cc, len / n, h, w, B, { front: glass, back: glass }, slot, 0);
      }
      K.hbox(mid, len + 0.1, h + 0.1, w + 0.1, B);
      K.box(new THREE.Vector3().copy(mid).setY(mid.y - 0.3), len + 0.4, 0.3, w + 0.3, B, { front: cap, side: cap, back: cap, top: cap }, slot, 0.04);
      K.box(new THREE.Vector3().copy(mid).setY(mid.y + h), len + 0.4, 0.35, w + 0.4, B, { front: cap, side: cap, back: cap, top: cap }, slot, 0.04);
    },
    /** a cantilevered platform canopy: a slab on brackets, a scalloped valance */
    canopy(F, a0, a1, y, { d = 2.6, col = mix(TEAL, INK, 0.25), pal = PAL.station } = {}) {
      const w = a1 - a0, a = (a0 + a1) / 2;
      const cap = capPanel(A, pal), wood = woodPanel(A), val = valancePanel(A, col);
      P.box(F, a, -d / 2, y, w, 0.22, d, { front: cap, side: cap, back: cap, top: cap }, 0.04);
      const nv = Math.max(1, Math.round(w / 2));
      for (let i = 0; i < nv; i++) K.card(atF(F, a0 + (i + 0.5) * (w / nv), y - 0.55, -d - 0.02), w / nv, 0.6, { r: F.r, f: F.f }, val, slot);
      for (let x = a0 + 0.6; x < a1; x += Math.max(3, w / Math.max(1, Math.round(w / 4.5)))) {
        P.box(F, x, -d * 0.45, y - 0.9, 0.12, 0.9, d * 0.9, { front: wood, side: wood }, 0.02);
        // gas lamps hang under every other bracket
        K.cyl(atF(F, x, y - 1.25, -d * 0.7), 0.13, 0.32, { r: F.r, f: F.f }, lanternSkin(A), slot, { seg: 6, ink: 0.02 });
      }
    },
    /** a train-shed vault over a track bay, its glazed lunette (in the line's colour) to the street */
    vault(F, a, c0, c1, y, { w = 8, col = PUMPKIN } = {}) {
      const r = w / 2, poly = [];
      for (let i = 0; i <= 8; i++) poly.push([Math.cos((i * Math.PI) / 8) * r, Math.sin((i * Math.PI) / 8) * r * 0.8]);
      const o = atF(F, a, y, c0);
      const glassR = roofGlassPanel(A), tinR = tinRoofPanel(A, mix(TEAL, DEEP, 0.4)), lun = lunettePanel(A, col);
      prism(K, { o, U: F.r, V: UP_, W: F.f.clone().negate() }, poly, c1 - c0, { cap: lun, back: lun, side: (k) => (k === 8 ? null : k === 3 || k === 4 ? glassR : tinR) }, slot, { ink: 0.05, segs: Math.max(1, Math.round((c1 - c0) / 3)) });
    },
    /** a little kiosk booth with a striped awning, standing in front of the face */
    kiosk(F, a, { w = 4.6, d = 1.8, h = 3.2 } = {}) {
      const kp = kioskPanel(A), side = swatch(A, "kioskside", dk(BLOOD, 0.8)), cap = capPanel(A, PAL.kiosk);
      P.box(F, a, -d / 2, 0, w, h, d, { front: kp, side, back: side });
      P.box(F, a, -d / 2, h, w + 0.3, 0.22, d + 0.3, { front: cap, side: cap, top: cap }, 0.04);
      // the awning slopes out over the counter
      const aw = awningPanel(A, PUMPKIN);
      const o = atF(F, a - w / 2 - 0.1, h - 0.1, -d);
      K.quad(o, F.r.clone().multiplyScalar(w + 0.2), F.f.clone().multiplyScalar(1.2).setY(-0.7), F.f.clone().multiplyScalar(0.7).setY(1.2).normalize(), aw, slot);
      P.box(F, a, -d - 0.35, 1.0, w, 0.1, 0.7, { front: swatch(A, "counter", WOOD), side: swatch(A, "counter", WOOD), top: swatch(A, "counter", WOOD) }, 0.03);
      K.card(atF(F, a + w / 2 - 0.4, 1.1, -d - 0.4), 0.7, 0.62, { r: F.r, f: F.f }, pumpkinPanel(A), slot);
      K.card(atF(F, a - w / 2 + 0.5, h + 0.22, -d / 2), 0.7, 0.7, { r: F.r, f: F.f }, crowPanel(A), slot);
    },
    /** a roll-shutter housing over an opening, a0..a1 at height y */
    shutterBox(F, a0, a1, y) {
      const sb = shutterBoxPanel(A);
      P.box(F, (a0 + a1) / 2, -0.25, y, a1 - a0 + 0.2, 0.5, 0.5, { front: sb, side: sb, top: sb }, 0.03);
    },
    /** planks nailed across a window x, y, w, h (face metres from a0), slightly in front */
    boards(F, a0, x, y, w, h, r) {
      const pk = plankPanel(A);
      for (const [ya, yb] of [[0.25, 0.7], [0.72, 0.3]]) {
        const y0 = y + h * ya, y1 = y + h * yb;
        const ca = a0 + x + w / 2, cy = (y0 + y1) / 2;
        const ang = Math.atan2(y1 - y0, w + 0.24);
        const len = Math.hypot(w + 0.24, y1 - y0);
        const o = atF(F, ca, cy, -0.42 - r() * 0.05);
        const U = new THREE.Vector3().copy(F.r).multiplyScalar(Math.cos(ang)).setY(Math.sin(ang));
        const V = new THREE.Vector3(-F.r.x * Math.sin(ang), Math.cos(ang), -F.r.z * Math.sin(ang));
        K.quad(new THREE.Vector3().copy(o).addScaledVector(U, -len / 2).addScaledVector(V, -0.13), U.clone().multiplyScalar(len), V.clone().multiplyScalar(0.26), F.f, pk, slot);
      }
    },
    /** a little shop front, its own height and depth, standing proud of the face (or on the roof edge) */
    storefront(F, a, c, y, w, h, d, v) {
      const sf = shopfrontPanel(A, v), side = stonePanel(A, [PAL.shops, PAL.shops2, PAL.shops3][v % 3]);
      P.tiled(F, a, c, y, w, h, d, side, { front: sf, pw: 3, ph: 3, ink: 0.05 });
      const cap = capPanel(A, [PAL.shops, PAL.shops2, PAL.shops3][v % 3]);
      const roof = v % 3;
      if (roof === 0) P.gable(F, a, c - d / 2, y + h, w + 0.3, Math.min(2.2, w * 0.35), d, side, cap);
      else P.box(F, a, c, y + h, w + 0.3, 0.25, d + 0.3, { front: cap, side: cap, top: cap }, 0.04);
      if (roof === 2) K.card(atF(F, a + w * 0.25, y + h + 0.25, c - d / 2 + 0.2), 0.8, 0.8, { r: F.r, f: F.f }, catPanel(A), slot);
    },
    /** the civic tower: a shaft, an open lantern stage, a pyramid roof, a weather vane */
    lanternTower(F, a, c, y, { w = 4.4, h = 12, pal = PAL.civic } = {}) {
      S.lantern(K, A, { h, s: w / 0.7, c: atF(F, a, y, c), B: { r: F.r, f: F.f }, pal, slot, r: rng(5) });
    },
    /** a plain painted wing in a palette: walls of windows, a cap */
    wing(F, a, c, y, w, h, d, pal, kind = "win") {
      const wall = hutPanel(A, pal, kind), cap = capPanel(A, pal);
      P.tiled(F, a, c, y, w, h, d, wall, { pw: 2, ph: 2.4, ink: 0.05 });
      P.box(F, a, c, y + h, w + 0.2, 0.25, d + 0.2, { front: cap, side: cap, top: cap }, 0.03);
    },
  };
  return P;
}

/** A building's own parts mesh (for parts the cutaway clips): build, then finish() → { group, mats } */
export function partsMesh(name, { level = null, alive = null, k = 30 } = {}) {
  const A = new E.Atlas({ k });
  const K = new Kit();
  const parts = partsKit(K, A);
  return {
    parts,
    get empty() {
      return !K.n;
    },
    finish() {
      if (!K.n) return null;
      A.build();
      const mat = E.paintedMaterial({ map: E.texture(A.canvas), mask: E.texture(A.mask, { data: true }), level, alive, alphaTest: 0.5, side: THREE.DoubleSide, name: `Parts:${name}` });
      E.freeOnUpload([mat.map, mat.userData.u.uPMask.value], { free: () => (A.canvas = A.mask = null), repaint: () => (A.build(), [A.canvas, A.mask]) });
      const ink = new THREE.MeshBasicMaterial({ color: INK, side: THREE.BackSide });
      ink.name = `PartsInk:${name}`;
      const { geo, hull } = K.build();
      const m = new THREE.Mesh(geo, mat);
      m.name = `parts:${name}`;
      const h = new THREE.Mesh(hull, ink);
      h.name = `parts:${name}:ink`;
      m.castShadow = m.receiveShadow = true;
      const g = new THREE.Group();
      g.name = `parts:${name}`;
      g.add(m, h);
      return { group: g, mats: [mat, ink] };
    },
  };
}

// ───────────────────────── the district's roofs ─────────────────────────
/**
 * One painted roof mesh for many buildings (a chunk of the district): call add() per building,
 * then finish(). A folder's roof (`path` given) gets a slot per structure: it lights while its
 * file is in context, and the ones lit by chance light only while the building is alive
 * (`~life:<path>` in E.fileLevel, written by city.js).
 *
 * `coded`: every vertex carries the building code set with code() (exterior-paint.js BSTATE), so
 * one building's parts can hide, rise or lift inside the merged mesh. Its small structures are
 * written last: `userData.major` (on the painted and the ink geometry) is where they start, so a
 * far chunk draws only the big ones (setDrawRange). front() paints a building's facade into the
 * same atlas (the far look; its own full painting stands in front of it up close).
 */
export function roofBatch({ k = 22, maxSlots = 4096, coded = false } = {}) {
  const A = new E.Atlas({ k });
  const K = new Kit();
  K.coded = coded;
  // the far look: every structure and part one painted box (its own first panel), and the fronts
  const KF = new Kit();
  KF.coded = coded;
  /** run a builder into the full kit, and give the far kit one box round what it added */
  const far = (fn) => {
    const n0 = K.n;
    fn();
    const n1 = K.n;
    if (n1 <= n0) return;
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let i = n0 * 3; i < n1 * 3; i += 3) {
      const x = K.P[i], y = K.P[i + 1], z = K.P[i + 2];
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      if (z < z0) z0 = z;
      if (z > z1) z1 = z;
    }
    if (y1 - y0 < 0.6 || (x1 - x0) * (z1 - z0) < 0.5) return; // too small to stand out far off
    const reg = K.G[n0], uv = [0.2, 0.1, 0.8, 0.9];
    KF.code = K.BC[n0];
    KF.box(new THREE.Vector3((x0 + x1) / 2, y0, (z0 + z1) / 2), (x1 - x0) * 0.8, y1 - y0, (z1 - z0) * 0.8, FAR_B, { front: [reg, uv], back: [reg, uv], left: [reg, uv], right: [reg, uv], top: [reg, uv] }, K.S[n0], 0);
  };
  E.fileLevel.set("~lit", 1);
  E.fileLevel.set("~dark", 0);
  const keys = ["~lit", "~dark"];
  const minor = [];
  let n = 0;
  const batch = {
    A, K,
    /** the building code (BSTATE index × 4 + part) the next vertices carry */
    code(c) {
      K.code = c;
    },
    add({ files, x0, x1, z0, z1, y, out, lang, seed, named = 1, path = null, reserve = [], cap = Infinity, total = null }) {
      const f = out.clone().normalize();
      const B = { r: new THREE.Vector3().crossVectors(f.clone().negate(), UP), f };
      const rr = rng(seed ?? n++);
      const slot = (t) => {
        const lit = rr.chance(0.22);
        if (!path || keys.length >= maxSlots) return lit ? 0 : 1;
        const own = (t.fold ?? [t.name]).map((nm) => `${path}/${nm}`);
        keys.push(lit ? [...own, `~life:${path}`] : own.length === 1 ? own[0] : own);
        return keys.length - 1;
      };
      const code = K.code;
      const defer = coded ? (fn) => minor.push(() => {
        const was = K.code;
        K.code = code;
        fn();
        K.code = was;
      }) : null;
      return roofScape(K, A, { files, x0, x1, z0, z1, y, B, lang, inset: 1.0, named, slot, reserve, cap, total, defer, far: coded ? far : null });
    },
    /** parts written through this run also get their far box */
    far,
    /**
     * A facade painted into this atlas: W × H metres, standing on the ground at `o` (its middle),
     * `right` along it, `out` its normal. `paint(p, it)` paints the region at build (an Ext painter
     * placed on it); later paintings go straight into atlas.canvas at it.px, it.py.
     */
    front({ key, W, H, o, right, out, paint, k: kf = 4, path = null }) {
      const it = A.panel(`front:${key}`, W, H, paint, { k: kf });
      const slot = path ? batch.lifeSlot(path) : -1;
      const p0 = new THREE.Vector3().copy(o).addScaledVector(right, -W / 2).addScaledVector(out, 0.03);
      p0.y = 0;
      K.quad(p0, right.clone().multiplyScalar(W), new THREE.Vector3(0, H, 0), out, it, slot);
      KF.code = K.code;
      KF.quad(p0, right.clone().multiplyScalar(W), new THREE.Vector3(0, H, 0), out, it, slot);
      return it;
    },
    /** composed parts, written into this batch (partsKit) */
    parts: null,
    /** a slot that lights with a folder's life (`~life:<path>`), for its parts' windows */
    lifeSlot(path) {
      const key = `~life:${path}`;
      const i = keys.indexOf(key);
      if (i >= 0) return i;
      if (keys.length >= maxSlots) return 0;
      keys.push(key);
      return keys.length - 1;
    },
    /** a wires' pole on a roof corner, turned toward `toward`; returns { anchor, armYaw } for links.js */
    pole({ x, z, y, toward, h = 5 }) {
      const { anchor, armYaw } = poleAt({ x, z, y, toward, h });
      const PB = { r: new THREE.Vector3(Math.cos(armYaw), 0, -Math.sin(armYaw)), f: new THREE.Vector3(Math.sin(armYaw), 0, Math.cos(armYaw)) };
      const pp = polePanel(A), wood = woodPanel(A);
      K.box(new THREE.Vector3(x, y, z), 0.32, h, 0.32, PB, { front: pp, side: pp, top: wood }, -1, 0.05);
      const armY = y + h - 0.4;
      K.box(new THREE.Vector3(x, armY - 0.11, z), 2.6, 0.22, 0.22, PB, { front: wood, side: wood, top: wood }, -1, 0.04);
      for (const s of [-1.1, -0.55, 0.55, 1.1]) {
        const ic = new THREE.Vector3(x, armY + 0.11, z).addScaledVector(PB.r, s);
        K.cyl(ic, 0.07, 0.18, PB, swatch(A, "insulator", mix(TEAL, PAPER, 0.4)), -1, { seg: 6, ink: 0.02 });
      }
      return { anchor, armYaw };
    },
    finish(name = "district") {
      if (!K.n) return null;
      const major = { I: K.I.length, HI: K.HI.length };
      for (const fn of minor.splice(0)) fn();
      A.build();
      const map = E.texture(A.canvas), mask = E.texture(A.mask, { data: true });
      const mat = E.paintedMaterial({ map, mask, slots: keys.length, files: keys, alphaTest: 0.5, side: THREE.DoubleSide, name: `Roof:${name}`, bstate: coded });
      const { geo, hull } = K.build();
      geo.userData.major = major.I;
      hull.userData.major = major.HI;
      const farGeo = coded && KF.n ? KF.build().geo : null;
      // (the geometry has its own arrays now: the kits' working copies go)
      for (const kit of [K, KF]) for (const k of ["P", "N", "L", "G", "S", "I", "HP", "HI", "BC", "HBC"]) kit[k] = [];
      minor.length = 0;
      const g = new THREE.Group();
      g.name = `roofs:${name}`;
      const m = new THREE.Mesh(geo, mat);
      m.name = `roofs:${name}:painted`;
      const ink = new THREE.Mesh(hull, coded ? E.bstateInk() : inkMat);
      ink.name = `roofs:${name}:ink`;
      g.add(m, ink);
      let farMesh = null;
      if (farGeo) {
        farMesh = new THREE.Mesh(farGeo, mat);
        farMesh.name = `roofs:${name}:far`;
        farMesh.visible = false;
        g.add(farMesh);
      }
      Object.assign(g.userData, { painted: m, ink, far: farMesh, atlas: A, map, mask, mat });
      return g;
    },
  };
  batch.parts = partsKit(K, A);
  /** parts whose windows light with a folder's life */
  batch.partsFor = (path) => partsKit(K, A, { slot: batch.lifeSlot(path) });
  return batch;
}

const FAR_B = { r: new THREE.Vector3(1, 0, 0), f: new THREE.Vector3(0, 0, 1) };

/** Where a roof pole's wires attach, and which way its arm turns (the same before it is built). */
export function poleAt({ x, z, y, toward, h = 5 }) {
  const armYaw = Math.atan2(toward.x - x, toward.z - z) + Math.PI / 2;
  return { anchor: new THREE.Vector3(x, y + h - 0.4, z), armYaw };
}
