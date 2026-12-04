import { PanZoom, s } from "./panzoom.js";
import { el, stateTag } from "./band.js";
import { STATES, STATE_ORDER, plural, fmt } from "./data.js";

/*
 * The Map: 2D code cartography, drawn like a printed fire-insurance or tourist map. North is up
 * the main street (-z in the 3D city), one map metre is one city metre. Every footprint, street
 * and block comes from the same plan the 3D district is built from (layout.js planDistrict);
 * the eight hand-modelled buildings use their real boxes.
 *
 *   footprints   one per folder, tinted by its district (data.js); hatched when nothing in the session touches it
 *   heavy rule   a folder with files in the agent's context
 *   red lines    import routes between folders, wider with more imports
 *   pins         the folder's rules, filled by their state
 */

const PIN_H = 15;

const rectOfBox = (b) => ({ x0: b.min.x, x1: b.max.x, z0: b.min.z, z1: b.max.z });
const center = (r) => [(r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2];

/**
 * What a footprint is called on the sheet: a hand-modelled building on the main street by its whole
 * path; any other by its path inside its district, a deep one by its last two parts.
 */
function labelOf(f, main) {
  if (f.hero && f.district === main && f.path.split("/").length <= 3) return f.path;
  const inner = f.path.startsWith(`${f.district}/`) ? f.path.slice(f.district.length + 1) : f.path;
  const parts = inner.split("/");
  return parts.length > 3 ? `…/${parts.slice(-2).join("/")}` : inner;
}

const PINS = 4; // pins on one roof; more are counted, not drawn

/** Route widths: a small city's routes are bold lines, a big one's stay thin enough to read through. */
const routeW = (n, crowded) => (crowded ? Math.min(4, 0.8 + 0.45 * Math.log2(1 + n)) : 1 + 1.1 * Math.log2(1 + n));

/** Estimated width of a label in px (the body face runs ~0.56 em per character). */
const textW = (t, size) => t.length * size * 0.56;

export class CityMap {
  constructor(root, { data, world, city, onPick, onHover }) {
    this.root = root;
    this.data = data;
    this.world = world;
    this.city = city;
    this.onPick = onPick;
    this.onHover = onHover;
    this.ix = null;
    this.selected = null;
    this.built = false;
  }

  setLedger(ix) {
    this.ix = ix;
    if (this.built) this.draw();
  }

  select(path) {
    this.selected = path;
    if (!this.built) return;
    this.root.querySelectorAll(".fp.is-sel").forEach((n) => n.classList.remove("is-sel"));
    if (path) this.fp.get(path)?.g.classList.add("is-sel");
    this.markRoutes(null);
  }

  // ───────────── geometry ─────────────

  geometry() {
    const hero = new Map();
    for (const [path, b] of this.world.map) {
      const f = this.data.folders.get(path);
      const isHero = (b.kind ?? (f?.slot || path.startsWith("lib") ? "hero" : "district")) === "hero";
      if (!isHero || !b.box) continue;
      hero.set(path, rectOfBox(b.box));
    }
    // the district publishes its plan (district.js); there is no second layout to fall back on
    const plan = this.city.plan ?? this.city.layout ?? null;
    const rects = new Map();
    for (const f of this.data.folders.values()) {
      const r = hero.get(f.path) ?? plan?.buildings?.[f.path]?.rect ?? (this.world.get(f.path)?.box && rectOfBox(this.world.get(f.path).box));
      if (r) rects.set(f.path, r);
    }
    return { plan, rects };
  }

  // ───────────── drawing ─────────────

  build() {
    this.built = true;
    this.geo = this.geometry();
    this.svg = s("svg", { class: "map__sheet", role: "group", "aria-label": "Map of the codebase. Each building is a folder; select one to fly to it." });
    this.world_ = s("g", { class: "map__world" });
    this.labels = s("g", { class: "map__labels", "aria-hidden": "true" });
    this.fixed = s("g", { class: "map__fixed", "aria-hidden": "true" });
    this.svg.append(
      s("defs", null,
        s("pattern", { id: "hatch", width: 6, height: 6, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" },
          s("line", { x1: 0, y1: 0, x2: 0, y2: 6, stroke: "#1a1020", "stroke-width": 1.1, "stroke-opacity": 0.32 }))),
      this.world_, this.labels, this.fixed);
    this.root.replaceChildren(this.svg, this.chrome());
    this.pz = new PanZoom(this.svg, { min: 0.3, max: 14, onChange: () => this.place() });
    this.draw();
  }

  /** The sheet's furniture: title, legend, zoom buttons (HTML, so the text stays crisp). */
  chrome() {
    const repo = this.data.repo;
    const sw = (cls, label, title) => el("li", title ? { title } : null, el(`span.sw.${cls}`, { "aria-hidden": "true" }), el("span.map-legend__k", null, label));
    const { list, other } = this.data.districts;
    const pin = (st) => el("li", null, el(`span.pin.pin--${st}`, { "aria-hidden": "true" }), STATES[st].label);
    const zoom = (label, f, icon) => {
      const b = el("button.map__zoom", { type: "button", "aria-label": label, onclick: f });
      b.insertAdjacentHTML("afterbegin", icon);
      return b;
    };
    return el("div.map__chrome", null,
      el("div.cartouche", null,
        el("p.cartouche__title", null, repo.name ?? "The codebase"),
        el("p.cartouche__sub", null, [repo.commit && `commit ${repo.commit}`, repo.date].filter(Boolean).join(" · ")),
        el("p.cartouche__sub", null, `${plural(this.data.folders.size, "folder")}, one building each`)),
      el("div.map-legend", { role: "group", "aria-label": "Legend" },
        el("ul", null,
          // the districts, from the folders themselves: none is named in code
          list.map((d) => sw(`sw--t${d.tone}`, d.label, `${d.label}: ${plural(d.folders, "folder")}`)),
          other ? sw(`sw--t${other.tone}`, other.label, `${plural(other.folders, "folder")} in smaller districts`) : null,
          sw("sw--unused", "Untouched this session"), sw("sw--ctx", "Files in the agent's context"),
          el("li", null, el("span.sw.sw--route", { "aria-hidden": "true" }), "Import route; wider, more imports")),
        el("ul.map-legend__pins", null, STATE_ORDER.slice().reverse().map(pin))),
      el("div.map__zooms", null,
        zoom("Zoom in", () => this.pz.zoomBy(1.4), '<svg viewBox="0 0 16 16"><path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>'),
        zoom("Zoom out", () => this.pz.zoomBy(1 / 1.4), '<svg viewBox="0 0 16 16"><path d="M3 8h10" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>'),
        zoom("Fit the whole map", () => this.fit(), '<svg viewBox="0 0 16 16"><path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>')));
  }

  draw() {
    const { plan, rects } = this.geo;
    const W = this.world_;
    W.replaceChildren();
    this.fp = new Map();

    // blocks, streets, the plaza
    const blocks = s("g", { class: "m-blocks" });
    for (const b of plan?.blocks ?? []) {
      const r = b.rect;
      blocks.append(s("rect", { x: r.x0, y: r.z0, width: r.x1 - r.x0, height: r.z1 - r.z0, class: `m-block m-block--${b.quarter}` }));
    }
    const streets = s("g", { class: "m-streets" });
    this.streetList = [];
    for (const st of plan?.streets ?? []) {
      const [ax, az] = st.from, [bx, bz] = st.to;
      const alongX = Math.abs(bx - ax) >= Math.abs(bz - az);
      const h = st.width / 2;
      const r = alongX ? { x0: Math.min(ax, bx), x1: Math.max(ax, bx), z0: az - h, z1: az + h } : { x0: ax - h, x1: ax + h, z0: Math.min(az, bz), z1: Math.max(az, bz) };
      streets.append(s("rect", { x: r.x0, y: r.z0, width: r.x1 - r.x0, height: r.z1 - r.z0, class: `m-street m-street--${st.kind}` }));
      this.streetList.push({ name: st.name, r, alongX });
    }
    const plaza = plan?.reserved?.find((x) => x.name === "plaza")?.rect;
    if (plaza) streets.append(s("rect", { x: plaza.x0, y: Math.max(plaza.z0, -6), width: plaza.x1 - plaza.x0, height: plaza.z1 - Math.max(plaza.z0, -6), class: "m-plaza" }));

    // unnamed neighbours: just their outlines
    const fillers = s("g", { class: "m-fillers" });
    for (const f of plan?.fillers ?? []) {
      const r = f.rect;
      fillers.append(s("rect", { x: r.x0, y: r.z0, width: r.x1 - r.x0, height: r.z1 - r.z0, class: "m-filler" }));
    }

    // district names, large and faint, as on a printed map; not the main street's, which names itself
    const quarters = s("g", { class: "m-quarters" });
    const named = new Map(this.data.districts.list.filter((d) => d.heroes * 2 < d.folders).map((d) => [d.key, { x: 0, z: 0, n: 0 }]));
    for (const [path, r] of rects) {
      const a = named.get(this.data.folders.get(path).district);
      if (!a) continue;
      const [cx, cz] = center(r);
      a.x += cx;
      a.z += cz;
      a.n++;
    }
    for (const [key, a] of named) if (a.n) quarters.append(s("text", { x: a.x / a.n, y: a.z / a.n, class: "m-quarter" }, key.split("/").pop().toUpperCase()));

    // folders
    const fps = s("g", { class: "m-fps" });
    const main = this.data.districts.list[0]?.heroes ? this.data.districts.list[0].key : null;
    for (const [path, r] of rects) {
      const f = this.data.folders.get(path);
      const rules = this.ix?.byFolder.get(path) ?? [];
      const ctx = this.ix?.context.get(path)?.length ?? 0;
      const used = rules.length || ctx;
      const g = s("g", {
        class: `fp fp--t${f.tone}${used ? "" : " fp--unused"}${ctx ? " fp--ctx" : ""}${path === this.selected ? " is-sel" : ""}`,
        tabindex: 0, role: "button",
        "aria-label": `${path}: ${plural(f.fileCount, "file")}, ${plural(rules.length, "rule")}`,
        onpointerenter: () => this.hover(path), onpointerleave: () => this.hover(null),
        onfocus: () => this.hover(path), onblur: () => this.hover(null),
        onclick: () => this.onPick(path),
        onkeydown: (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), this.onPick(path)),
      },
      s("rect", { x: r.x0, y: r.z0, width: r.x1 - r.x0, height: r.z1 - r.z0, class: "fp__fill" }),
      used ? null : s("rect", { x: r.x0, y: r.z0, width: r.x1 - r.x0, height: r.z1 - r.z0, class: "fp__hatch", fill: "url(#hatch)" }),
      s("rect", { x: r.x0, y: r.z0, width: r.x1 - r.x0, height: r.z1 - r.z0, class: "fp__edge" }));
      fps.append(g);
      this.fp.set(path, { g, r, rules, hero: f.hero, label: labelOf(f, main) });
    }

    // import routes: a gentle arc between the two footprints' centres. The busiest always show (in a
    // big city, a few dozen, faintly); a folder's own routes are drawn when it is pointed at or open
    const routes = s("g", { class: "m-routes" });
    this.crowded = rects.size > 200;
    const top = [...this.data.links].sort((x, y) => y[2] - x[2]).slice(0, this.crowded ? 36 : 16);
    this.major = top.map((link) => ({ a: link[0], b: link[1], n: link[2], path: this.route(link, `m-route${this.crowded ? " m-route--faint" : ""}`) })).filter((r) => r.path);
    routes.append(...this.major.map((r) => r.path));
    this.routesOn = s("g", { class: "m-routes-on" });
    routes.append(this.routesOn);
    this.routesFor = undefined;

    W.append(blocks, streets, fillers, quarters, fps, routes);
    this.labelNodes();
    this.markRoutes(null);
    if (!this.pz.touched) this.fit();
    else this.place();
  }

  /** Labels and pins live in screen space: they keep their size while the sheet zooms. */
  labelNodes() {
    const L = this.labels;
    L.replaceChildren();
    for (const st of this.streetList) {
      st.node = s("text", { class: "m-streetname" }, st.name.toUpperCase());
      L.append(st.node);
    }
    const plaza = this.geo.plan?.reserved?.find((x) => x.name === "plaza")?.rect;
    if (plaza) {
      this.plaza = { r: { ...plaza, z0: Math.max(plaza.z0, -6) }, node: s("text", { class: "m-plazaname" }, "PLAZA") };
      L.append(this.plaza.node);
    }
    for (const [path, fp] of this.fp) {
      fp.text = s("text", { class: "m-label" }, fp.label);
      L.append(fp.text);
      if (!fp.rules.length) continue;
      // the most telling states first; past PINS, a count beside the last pin
      fp.pins = s("g", { class: "m-pins" });
      const sorted = fp.rules.slice().sort((a, b) => STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state));
      sorted.slice(0, PINS).forEach((r, i) => fp.pins.append(pinNode(r.state, -i * 11)));
      if (sorted.length > PINS) fp.pins.append(s("text", { class: "m-pins__more", x: -(PINS - 1) * 11 - 8, y: -7 }, `+${sorted.length - PINS}`));
      fp.pinCount = Math.min(PINS, sorted.length) + (sorted.length > PINS ? 2 : 0);
      L.append(fp.pins);
    }
  }

  place() {
    if (!this.pz) return;
    const { k, x, y } = this.pz.view;
    this.world_.setAttribute("transform", `translate(${x} ${y}) scale(${k})`);
    const P = (wx, wz) => [wx * k + x, wz * k + y];
    const vw = this.svg.clientWidth, vh = this.svg.clientHeight;

    // labels are placed greedily, biggest buildings first, wherever they do not collide:
    // inside the footprint if it fits, otherwise just below, above or beside it. Taken space is kept
    // in a coarse grid, and a footprint too small to see or off the sheet gets no label, so a city of
    // thousands of folders places as fast as one of thirty.
    const CELL = 64, grid = new Map();
    const cells = (r, fn) => {
      for (let gx = Math.floor(r.x0 / CELL); gx <= Math.floor(r.x1 / CELL); gx++) {
        for (let gy = Math.floor(r.y0 / CELL); gy <= Math.floor(r.y1 / CELL); gy++) if (fn(`${gx},${gy}`)) return true;
      }
      return false;
    };
    const take = (r) => cells(r, (c) => void (grid.get(c) ?? grid.set(c, []).get(c)).push(r));
    // the title, the legend and the zoom buttons sit on the sheet: no name goes under them
    const sheet = this.svg.getBoundingClientRect();
    for (const n of this.root.querySelectorAll(".cartouche, .map-legend, .map__zooms")) {
      const b = n.getBoundingClientRect();
      if (b.width) take({ x0: b.left - sheet.left - 4, x1: b.right - sheet.left + 4, y0: b.top - sheet.top - 4, y1: b.bottom - sheet.top + 4 });
    }
    const free = (r) => r.x0 > 4 && r.y0 > 4 && r.x1 < vw - 4 && r.y1 < vh - 4
      && !cells(r, (c) => grid.get(c)?.some((t) => r.x0 < t.x1 && r.x1 > t.x0 && r.y0 < t.y1 && r.y1 > t.y0));
    const box = (cx, cy, w, h) => ({ x0: cx - w / 2, x1: cx + w / 2, y0: cy - h / 2, y1: cy + h / 2 });

    const fps = [...this.fp.values()].map((fp) => {
      const [x0, z0] = P(fp.r.x0, fp.r.z0), [x1, z1] = P(fp.r.x1, fp.r.z1);
      return { fp, x0, z0, x1, z1 };
    });
    // pins first: they mark the roof corner and must stay readable
    for (const { fp, x1, z0 } of fps) {
      if (!fp.pins) continue;
      fp.pins.setAttribute("transform", `translate(${x1 - 7} ${z0 + PIN_H - 3})`);
      take({ x0: x1 - 12 - (fp.pinCount - 1) * 11, x1: x1 - 2, y0: z0 - 3, y1: z0 + PIN_H - 2 });
    }
    const onSheet = ({ x0, z0, x1, z1 }) => x1 > 0 && x0 < vw && z1 > 0 && z0 < vh && (x1 - x0) * (z1 - z0) >= 9;
    fps.sort((a, b) => (b.fp.hero - a.fp.hero) || (b.x1 - b.x0) * (b.z1 - b.z0) - (a.x1 - a.x0) * (a.z1 - a.z0));
    // in a crowded sheet a small footprint is named only inside itself, so names do not cover neighbours
    const crowded = fps.length > 200;
    let placed = 0;
    for (const { fp, x0, z0, x1, z1 } of fps) {
      if (placed >= 220 || !onSheet({ x0, z0, x1, z1 })) {
        fp.text.style.display = "none";
        continue;
      }
      const w = x1 - x0, h = z1 - z0, tw = textW(fp.label, 11) + 6, th = 15;
      const cx = (x0 + x1) / 2, cy = (z0 + z1) / 2;
      const tries = [];
      if (w >= tw + 2 && h >= th) tries.push([box(cx, cy, tw, th), `translate(${cx} ${cy})`]);
      if (h >= tw + 2 && w >= th) tries.push([box(cx, cy, th, tw), `translate(${cx} ${cy}) rotate(-90)`]);
      if (!crowded || placed < 40 || w * h >= 900) tries.push(
        [box(cx, z1 + 2 + th / 2, tw, th), `translate(${cx} ${z1 + 2 + th / 2})`],
        [box(cx, z0 - 2 - th / 2, tw, th), `translate(${cx} ${z0 - 2 - th / 2})`],
        [box(x1 + 3 + tw / 2, cy, tw, th), `translate(${x1 + 3 + tw / 2} ${cy})`],
        [box(x0 - 3 - tw / 2, cy, tw, th), `translate(${x0 - 3 - tw / 2} ${cy})`]);
      const hit = tries.find(([r]) => free(r));
      fp.text.style.display = hit ? "" : "none";
      if (!hit) continue;
      placed++;
      take(hit[0]);
      fp.text.setAttribute("transform", hit[1]);
    }
    // street names last, only where the street is wide enough to hold them and nothing collides
    for (const st of this.streetList) {
      const [cx, cz] = P((st.r.x0 + st.r.x1) / 2, (st.r.z0 + st.r.z1) / 2);
      const len = (st.alongX ? st.r.x1 - st.r.x0 : st.r.z1 - st.r.z0) * k;
      const wide = (st.alongX ? st.r.z1 - st.r.z0 : st.r.x1 - st.r.x0) * k;
      const tw = textW(st.name, 8.5) * 1.25 + 8;
      const r = st.alongX ? box(cx, cz, tw, 10) : box(cx, cz, 10, tw);
      const show = wide >= 8 && len > tw + 20 && free(r);
      if (show) take(r);
      st.node.setAttribute("transform", `translate(${cx} ${cz}) rotate(${st.alongX ? 0 : -90})`);
      st.node.style.display = show ? "" : "none";
    }
    if (this.plaza) {
      const [cx, cz] = P((this.plaza.r.x0 + this.plaza.r.x1) / 2, (this.plaza.r.z0 + this.plaza.r.z1) / 2);
      this.plaza.node.setAttribute("transform", `translate(${cx} ${cz})`);
    }
    this.drawFixed();
  }

  /** Scale bar and north arrow, bottom right. */
  drawFixed() {
    const r = this.svg.getBoundingClientRect();
    const k = this.pz.view.k;
    const nice = [5, 10, 20, 25, 50, 100, 200, 250, 500];
    const m = nice.find((n) => n * k >= 90) ?? 500;
    const w = m * k;
    const x0 = r.width - w - 128, y0 = r.height - 30;
    const seg = w / 4;
    this.fixed.replaceChildren(
      s("g", { class: "m-scale", transform: `translate(${x0} ${y0})` },
        ...[0, 1, 2, 3].map((i) => s("rect", { x: i * seg, y: 0, width: seg, height: 5, class: i % 2 ? "m-scale__w" : "m-scale__b" })),
        s("rect", { x: 0, y: 0, width: w, height: 5, class: "m-scale__frame" }),
        s("text", { x: 0, y: -6, class: "m-scale__t" }, "0"),
        s("text", { x: w, y: -6, class: "m-scale__t", "text-anchor": "end" }, `${fmt(m)} m`)),
      s("g", { class: "m-north", transform: `translate(${r.width - 104} ${r.height - 40})` },
        s("path", { d: "M0,-15 L6,6 L0,2 L-6,6 Z", class: "m-north__arrow" }),
        s("text", { x: 0, y: -19, class: "m-north__t", "text-anchor": "middle" }, "N")));
  }

  fit() {
    const xs = [], zs = [];
    for (const r of this.geo.rects.values()) xs.push(r.x0, r.x1), zs.push(r.z0, r.z1);
    for (const b of this.geo.plan?.blocks ?? []) if (b.quarter !== "far") xs.push(b.rect.x0, b.rect.x1), zs.push(b.rect.z0, b.rect.z1);
    if (!xs.length) return;
    const box = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...zs), y1: Math.max(...zs) };
    // the legend sits bottom left and the title top left: keep the drawing clear of them
    const narrow = this.svg.getBoundingClientRect().width < 760;
    this.pz.fit(box, narrow ? 16 : { l: 250, r: 40, t: 28, b: 28 });
  }

  /** Re-fit on resize unless the reader has moved the sheet. */
  resize() {
    if (!this.built) return;
    if (!this.pz.touched) this.fit();
    else this.place();
  }

  hover(path) {
    this.markRoutes(path);
    this.fp.get(this.hovered)?.g.classList.remove("is-hover");
    this.fp.get(path)?.g.classList.add("is-hover");
    this.hovered = path;
    this.onHover(path);
  }

  /** One import route as an arc between two footprints, or null when either is not on the sheet. */
  route([a, b, n], cls) {
    const ra = this.geo.rects.get(a), rb = this.geo.rects.get(b);
    if (!ra || !rb) return null;
    const [ax, az] = center(ra), [bx, bz] = center(rb);
    const mx = (ax + bx) / 2, mz = (az + bz) / 2, dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz) || 1;
    const bend = Math.min(30, len * 0.18);
    return s("path", {
      d: `M${ax},${az} Q${mx - (dz / len) * bend},${mz + (dx / len) * bend} ${bx},${bz}`,
      class: cls, "stroke-width": routeW(n, this.crowded).toFixed(2), "vector-effect": "non-scaling-stroke",
    });
  }

  /** The routes of the building under the pointer (or the selected one) stand out; the rest recede. */
  markRoutes(path) {
    const on = path ?? this.selected;
    this.svg.classList.toggle("has-hover", !!on);
    for (const r of this.major ?? []) r.path.classList.toggle("is-on", !!on && (r.a === on || r.b === on));
    if (on === this.routesFor || !this.routesOn) return;
    this.routesFor = on;
    // its own routes, busiest first (at most 80), drawn on demand
    const mine = on ? this.data.linksOf(on).filter((l) => !this.major.some((r) => (r.a === on && r.b === l.path) || (r.b === on && r.a === l.path))).slice(0, this.crowded ? 24 : 80) : [];
    this.routesOn.replaceChildren(...mine.map((l) => this.route([on, l.path, l.n], "m-route m-route--minor is-on")).filter(Boolean));
  }

  show() {
    if (!this.built) this.build();
    else this.resize();
  }

  /** The codebase changed (a new city.json): plan, footprints, routes and the cartouche drawn again. */
  refresh() {
    if (!this.built) return; // show() builds from the current data
    this.geo = this.geometry();
    this.root.replaceChildren(this.svg, this.chrome());
    this.routesFor = undefined;
    this.draw();
    this.select(this.selected && this.data.folders.has(this.selected) ? this.selected : null);
  }
}

/** A map pin: its tip on the roof corner, its head filled by the rule's state. */
function pinNode(state, dx) {
  const g = s("g", { class: `m-pin m-pin--${state}`, transform: `translate(${dx} 0)` });
  g.append(s("path", { d: "M0,0 C-1.2,-3.6 -4.6,-6 -4.6,-9.6 A4.6,4.6 0 1 1 4.6,-9.6 C4.6,-6 1.2,-3.6 0,0 Z", class: "m-pin__body" }));
  if (state === "weak") g.append(s("path", { d: "M0,-14.2 A4.6,4.6 0 0 0 0,-5 Z", class: "m-pin__half" }));
  if (state === "broken") g.append(s("path", { d: "M-2,-11.6 L2,-7.6 M2,-11.6 L-2,-7.6", class: "m-pin__x" }));
  return g;
}

export { stateTag };
