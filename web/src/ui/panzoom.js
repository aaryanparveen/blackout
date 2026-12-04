/*
 * Pan and zoom for an SVG sheet (the Map and the Graph): drag to pan, wheel or pinch-free
 * buttons to zoom about the pointer. A press that does not move is left alone, so clicks on
 * what is drawn still work. `view` is { k, x, y }: screen = world * k + (x, y).
 */
export class PanZoom {
  constructor(svg, { min = 0.2, max = 12, onChange }) {
    this.svg = svg;
    this.min = min;
    this.max = max;
    this.onChange = onChange;
    this.view = { k: 1, x: 0, y: 0 };
    this.touched = false; // the user moved the view: a resize keeps it
    this.drag = null;
    svg.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 && e.button !== 1) return;
      this.drag = { x: e.clientX, y: e.clientY, id: e.pointerId, moved: false };
    });
    svg.addEventListener("pointermove", (e) => {
      const d = this.drag;
      if (!d || d.id !== e.pointerId) return;
      const dx = e.clientX - d.x, dy = e.clientY - d.y;
      if (!d.moved && Math.hypot(dx, dy) < 4) return;
      if (!d.moved) {
        svg.setPointerCapture(e.pointerId);
        svg.classList.add("is-panning");
      }
      d.moved = true;
      d.x = e.clientX;
      d.y = e.clientY;
      this.set({ ...this.view, x: this.view.x + dx, y: this.view.y + dy }, true);
    });
    const end = (e) => {
      const d = this.drag;
      if (!d || d.id !== e.pointerId) return;
      this.drag = null;
      // swallow the click that ends a pan
      if (d.moved) svg.addEventListener("click", (c) => c.stopPropagation(), { capture: true, once: true });
      svg.classList.remove("is-panning");
    };
    svg.addEventListener("pointerup", end);
    svg.addEventListener("pointercancel", end);
    svg.addEventListener("wheel", (e) => {
      e.preventDefault();
      const r = svg.getBoundingClientRect();
      this.zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top);
    }, { passive: false });
  }

  get moving() {
    return !!this.drag?.moved;
  }

  set(v, user = false) {
    this.view = v;
    if (user) this.touched = true;
    this.onChange?.(v);
  }

  zoomAt(f, sx, sy) {
    const { k, x, y } = this.view;
    const k2 = Math.min(this.max, Math.max(this.min, k * f));
    const g = k2 / k;
    this.set({ k: k2, x: sx - (sx - x) * g, y: sy - (sy - y) * g }, true);
  }

  /** Zoom by a factor about the centre (for the +/- buttons). */
  zoomBy(f) {
    const r = this.svg.getBoundingClientRect();
    this.zoomAt(f, r.width / 2, r.height / 2);
  }

  /** Fit a world box { x0, y0, x1, y1 } into the sheet, leaving `pad` px (or { l, r, t, b }). */
  fit(box, pad = 24) {
    const r = this.svg.getBoundingClientRect();
    const p = typeof pad === "number" ? { l: pad, r: pad, t: pad, b: pad } : pad;
    const w = Math.max(1, r.width - p.l - p.r), h = Math.max(1, r.height - p.t - p.b);
    const k = Math.min(w / (box.x1 - box.x0), h / (box.y1 - box.y0));
    this.min = Math.min(this.min, k * 0.6);
    this.set({ k, x: p.l + (w - (box.x1 - box.x0) * k) / 2 - box.x0 * k, y: p.t + (h - (box.y1 - box.y0) * k) / 2 - box.y0 * k });
    this.touched = false;
  }

  toScreen(x, y) {
    const { k, x: tx, y: ty } = this.view;
    return [x * k + tx, y * k + ty];
  }
}

const NS = "http://www.w3.org/2000/svg";
/** s("rect", { x: 1 }, ...children) */
export function s(tag, attrs, ...kids) {
  const n = document.createElementNS(NS, tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) n.append(k.nodeType ? k : document.createTextNode(String(k)));
  return n;
}
