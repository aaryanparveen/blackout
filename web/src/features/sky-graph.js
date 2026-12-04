/*
 * The code's graph, as a constellation directly above the city: always there in Explore and History,
 * the same graph the Graph tab draws. A star for every folder, hanging over its own building, coloured
 * by its part of the repo as on the Graph tab and sized by how much code it holds; a line for each of
 * the heaviest imports, so the city's wiring is drawn again across the sky.
 *
 * A click on a star opens the Graph tab on that folder.
 *
 * Three draw calls for the stars (point clouds in three sizes), one for the lines, so it costs the
 * same for axios's 29 folders as for n8n's 1,935. Rebuilt when the city or its imports change. The
 * Story's film draws the graph in its own moment, so it is not shown there.
 */

const MAX_LINES = 420;
const soft = (x) => Math.sign(x) * Math.sqrt(Math.abs(x));

export function create(ctx) {
  const { THREE, scene, camera, renderer, canvas } = ctx;
  const group = new THREE.Group();
  group.name = "SkyGraph";
  group.visible = false;
  scene.add(group);

  const css = getComputedStyle(document.documentElement);
  const tone = (i) => new THREE.Color((css.getPropertyValue(`--tone-${i}`) || "#e8c46c").trim());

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
  // three sizes of star: small folders, middling, big (a point cloud has one size)
  const starMats = [0.7, 1, 1.5].map(() => new THREE.PointsMaterial({ size: 12, sizeAttenuation: true, map: dot, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
  const lineMat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });

  let stars = [], lines = null, points = [], key = null;

  function build() {
    const data = ctx.data, city = ctx.city;
    if (!data?.folders || !city?.buildings) return;
    for (const st of stars) {
      group.remove(st);
      st.geometry.dispose();
    }
    if (lines) {
      group.remove(lines);
      lines.geometry.dispose();
    }
    stars = [];
    lines = null;
    points = [];
    // over each building, all at one height: well above the tallest roof
    const placed = [];
    let top = 0, x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const f of data.folders.values()) {
      const b = city.buildings.get?.(f.path);
      if (!b?.box || b.box.isEmpty()) continue;
      const q = b.box.getCenter(new THREE.Vector3());
      top = Math.max(top, b.box.max.y);
      x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); z0 = Math.min(z0, q.z); z1 = Math.max(z1, q.z);
      placed.push({ f, q });
    }
    if (!placed.length) return;
    const extent = Math.max(60, Math.hypot(x1 - x0, z1 - z0));
    const H = top + Math.min(300, Math.max(100, extent * 0.3)); // well clear of the roofs and the wires
    const base = Math.min(42, Math.max(16, extent / 16));
    const classes = [[], [], []];
    const at = new Map(), posOf = [], tintOf = [];
    placed.forEach(({ f, q }, i) => {
      const files = f.fileCount ?? 1, k = files < 8 ? 0 : files < 40 ? 1 : 2;
      // a little lift by size, so the big stars stand out over the small
      const p = [q.x, H + k * base * 0.25, q.z], c = tone(f.tone ?? 0).multiplyScalar(1.5);
      classes[k].push({ p, c });
      at.set(f.path, i);
      posOf.push(p);
      tintOf.push(c);
      points.push({ path: f.path, p: new THREE.Vector3(...p), r: base * [0.7, 1, 1.5][k] * 0.6 });
    });
    classes.forEach((list, k) => {
      if (!list.length) return;
      const pos = new Float32Array(list.length * 3), col = new Float32Array(list.length * 3);
      list.forEach(({ p, c }, i) => {
        pos.set(p, i * 3);
        col.set([c.r, c.g, c.b], i * 3);
      });
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      g.setAttribute("color", new THREE.BufferAttribute(col, 3));
      starMats[k].size = base * [0.7, 1, 1.5][k];
      const st = new THREE.Points(g, starMats[k]);
      st.frustumCulled = false;
      st.renderOrder = 2;
      stars.push(st);
      group.add(st);
    });
    // the heaviest imports, each a line in the colours of its two ends
    const links = (data.links ?? []).filter(([a, b]) => at.has(a) && at.has(b)).sort((p, q) => q[2] - p[2]).slice(0, MAX_LINES);
    const max = Math.max(1, ...links.map((l) => l[2]));
    const lp = new Float32Array(links.length * 6), lc = new Float32Array(links.length * 6);
    links.forEach(([a, b, k], j) => {
      const ia = at.get(a), ib = at.get(b), w = 0.45 + 0.55 * (Math.log1p(k) / Math.log1p(max));
      lp.set(posOf[ia], j * 6);
      lp.set(posOf[ib], j * 6 + 3);
      const A = tintOf[ia], B = tintOf[ib];
      lc.set([A.r * w, A.g * w, A.b * w, B.r * w, B.g * w, B.b * w], j * 6);
    });
    const lg = new THREE.BufferGeometry();
    lg.setAttribute("position", new THREE.BufferAttribute(lp, 3));
    lg.setAttribute("color", new THREE.BufferAttribute(lc, 3));
    lines = new THREE.LineSegments(lg, lineMat);
    lines.frustumCulled = false;
    lines.renderOrder = 1;
    group.add(lines);
  }

  // ── a click on the constellation opens the Graph tab ──
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), hitP = new THREE.Vector3();
  /** The folder whose star is under the pointer, or null (only a star: the city below stays clickable). */
  function pick(e) {
    if (!group.visible || !points.length) return null;
    const r = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    let best = null, bestD = Infinity;
    for (const pt of points) {
      const d = ray.ray.distanceToPoint(pt.p);
      if (d < pt.r && d < bestD) {
        best = pt.path;
        bestD = d;
      }
    }
    return best;
  }
  const clickable = () => ctx.tab === "explore" || ctx.tab === "history";
  let down = null, cursorSet = false;
  canvas.addEventListener("pointerdown", (e) => (down = { x: e.clientX, y: e.clientY }));
  canvas.addEventListener("pointerup", (e) => {
    const d = down;
    down = null;
    if (!d || !clickable() || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5) return;
    const hit = pick(e);
    if (hit == null) return;
    e.stopImmediatePropagation();
    ctx.setTab("graph");
    if (hit) requestAnimationFrame(() => ctx.graph?.select?.(hit));
  }, true);
  let lastMove = 0;
  canvas.addEventListener("pointermove", (e) => {
    if (!clickable() || e.buttons || performance.now() - lastMove < 60) return;
    lastMove = performance.now();
    const over = pick(e) != null;
    if (over) {
      canvas.style.cursor = "pointer";
      cursorSet = true;
    } else if (cursorSet) {
      canvas.style.cursor = "";
      cursorSet = false;
    }
  });

  return {
    update(state, dt, time) {
      // Explore and History; the Story's film draws the graph in its own moment (features/story-film.js)
      const on = ctx.tab === "explore" || ctx.tab === "history";
      group.visible = on;
      if (!on) return;
      const k = `${ctx.data?.folders?.size}|${ctx.data?.links?.length}|${ctx.data?.links?.[0]?.join?.()}`;
      if (k !== key || !stars.length) {
        key = k;
        build();
      }
      // a little brighter at night, as stars are
      for (const m of starMats) m.opacity = Math.min(1, 0.85 + 0.3 * (ctx.city?.state?.night ?? 0));
    },
  };
}
