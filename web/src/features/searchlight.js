import * as THREE from "three";
import { ramp } from "../materials.js";
import "./searchlight.css";

/*
 * C7 searchlight search. In Explore, `/` pins a small paper card in the picture's top corner (over
 * the sky; it hides no building) and a searchlight rises out of a rooftop. As you type, the beam
 * swings across the city to the building that best matches: its rules (ids and words), what it is
 * (the audit, the note, the summary, its signs), its file names, its path. The card says what
 * matched. Enter flies there and opens it (ctx.focus); ↑ ↓ step through the next best; Esc closes.
 *
 * The lamp stands on the roof of the tallest Blender building near the middle of the city, on a
 * clear patch of roof; it is down and dark whenever nobody is searching.
 */

const D = THREE.MathUtils.degToRad;
const MAST = 9; // the lamp's mast above the roof, before the rig's scale

const beamVert = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  varying float vAlong;
  varying float vFacing;
  void main() {
    vAlong = position.y; // 0 at the lamp, 1 at the far end
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vec3 n = normalize(normalMatrix * normal);
    vFacing = abs(dot(n, normalize(-mv.xyz)));
    gl_Position = projectionMatrix * mv;
    #include <logdepthbuf_vertex>
  }`;
const beamFrag = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_fragment>
  uniform vec3 uColor;
  uniform float uOpacity;
  varying float vAlong;
  varying float vFacing;
  void main() {
    #include <logdepthbuf_fragment>
    float core = pow(vFacing, 1.6);
    float a = uOpacity * core * mix(1.0, 0.35, vAlong) * smoothstep(0.0, 0.03, vAlong);
    gl_FragColor = vec4(uColor * a, a);
    #include <colorspace_fragment>
  }`;

/** a soft disc of light: the pool where the beam lands */
const poolTexture = (() => {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d");
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.55, "rgba(255,255,255,0.55)");
  grad.addColorStop(0.8, "rgba(255,255,255,0.12)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
})();

const norm = (s) => String(s ?? "").toLowerCase();

/** Everything a building can be found by, weighted: [{ text, weight, label }]. */
function fieldsOf(b, rules) {
  const out = [];
  out.push({ text: b.path, weight: 6, label: ["folder", b.path] });
  const n = b.notes ?? {};
  if (n.what) out.push({ text: n.what, weight: 3, label: ["what it is", null] });
  if (n.summary && n.summary !== n.what) out.push({ text: n.summary, weight: 2.5, label: ["summary", null] });
  for (const s of [n.sign, n.tagline, ...(n.signs ?? [])]) if (s) out.push({ text: s, weight: 3.5, label: ["sign", s] });
  for (const [name] of n.exports ?? []) out.push({ text: name, weight: 3.5, label: ["export", name] });
  for (const r of rules) {
    out.push({ text: String(r.id), weight: 0, id: true, label: ["rule", String(r.id)] });
    out.push({ text: r.text, weight: 5, label: ["rule", String(r.id)] });
  }
  for (const [name] of b.folder?.files ?? []) out.push({ text: name, weight: 4, label: ["file", name] });
  return out;
}

export function create(ctx) {
  const { scene, city, canvas, camera } = ctx;

  // ── the card ──
  const card = document.createElement("div");
  card.className = "sl";
  card.setAttribute("role", "search");
  card.hidden = true;
  const input = document.createElement("input");
  input.className = "sl__input";
  input.type = "search";
  input.placeholder = "Search the city";
  input.setAttribute("aria-label", "Search the city: rules, what folders are, file names, paths");
  input.setAttribute("aria-keyshortcuts", "/");
  input.autocomplete = "off";
  input.spellcheck = false;
  const hit = document.createElement("p");
  hit.className = "sl__hit";
  hit.setAttribute("aria-live", "polite");
  card.append(input, hit);
  (canvas.parentElement ?? document.body).append(card);

  // ── the lamp and its beam ──
  const rig = new THREE.Group();
  rig.name = "Feature_Searchlight";
  rig.visible = false;
  scene.add(rig);
  const iron = new THREE.MeshToonMaterial({ color: new THREE.Color("#2a1b3d"), gradientMap: ramp });
  const brass = new THREE.MeshToonMaterial({ color: new THREE.Color("#d9772b"), gradientMap: ramp });
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.1, 0.5, 10), iron);
  base.position.y = MAST + 0.25;
  const yoke = new THREE.Group();
  yoke.position.y = MAST + 0.5;
  for (const s of [-1, 1]) {
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.5, 0.3), iron);
    arm.position.set(s * 0.82, 0.75, 0);
    yoke.add(arm);
  }
  const head = new THREE.Group(); // pitches; the yoke yaws
  head.position.y = 1.25;
  yoke.add(head);
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.66, 0.56, 1.5, 16), iron);
  barrel.rotation.x = Math.PI / 2;
  const rimRing = new THREE.Mesh(new THREE.TorusGeometry(0.66, 0.07, 6, 20), brass);
  rimRing.position.z = 0.75;
  const lensMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.2, 0.15, 0.12) });
  const lens = new THREE.Mesh(new THREE.CircleGeometry(0.6, 20), lensMat);
  lens.position.z = 0.76;
  head.add(barrel, rimRing, lens);
  rig.add(base, yoke);
  // a lattice mast, so the beam comes down onto the city instead of grazing the roofs
  for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, Math.hypot(MAST, 0.9), 5), iron);
    leg.position.set(x * 0.95, MAST / 2, z * 0.95);
    leg.rotation.set(z * 0.08, 0, -x * 0.08);
    rig.add(leg);
  }
  for (let y = 1.6; y < MAST; y += 2.2) {
    const w = 1.4 - (y / MAST) * 0.5;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(w, 0.05, 4, 4), iron);
    ring.rotation.set(Math.PI / 2, 0, Math.PI / 4);
    ring.position.y = y;
    rig.add(ring);
  }
  rig.traverse((o) => o.isMesh && (o.castShadow = true));

  const beamGeo = new THREE.CylinderGeometry(1, 0.25, 1, 28, 1, true);
  beamGeo.translate(0, 0.5, 0); // y: 0 at the lamp, 1 at the far end; flared at the far end
  const beamMat = new THREE.ShaderMaterial({
    vertexShader: beamVert, fragmentShader: beamFrag,
    uniforms: { uColor: { value: new THREE.Color(1.25, 1.0, 0.62) }, uOpacity: { value: 0 } },
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    blendEquationAlpha: THREE.AddEquation, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
  });
  beamMat.name = "SearchBeam";
  const beam = new THREE.Mesh(beamGeo, beamMat);
  beam.name = "Feature_SearchBeam";
  beam.frustumCulled = false;
  beam.renderOrder = 6;
  scene.add(beam);
  beam.visible = false;
  const pool = new THREE.Mesh(new THREE.CircleGeometry(1, 32), new THREE.MeshBasicMaterial({ map: poolTexture, color: new THREE.Color(1.3, 1.0, 0.62), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 }));
  pool.visible = false;
  scene.add(pool);

  const st = { open: false, up: 0, beam: 0, dir: new THREE.Vector3(0, 1, 0), len: 60, goal: null, results: [], at: 0, path: null, linger: 0 };
  let station = null;

  /** The lamp's roof: the tallest Blender building near the middle, on its flattest clear patch. */
  function place() {
    const heroes = city.list.filter((b) => b.kind === "hero" && b.box && b.node?.visible !== false);
    if (!heroes.length) return null;
    const mid = new THREE.Vector3();
    for (const b of city.list) if (b.box) mid.add(b.box.getCenter(new THREE.Vector3()));
    mid.divideScalar(Math.max(1, city.list.filter((b) => b.box).length));
    const score = (b) => b.box.max.y - 0.06 * Math.hypot(...b.box.getCenter(new THREE.Vector3()).sub(mid).toArray().filter((_, i) => i !== 1));
    const b = heroes.sort((x, y) => score(y) - score(x))[0];
    const meshes = [];
    b.node.traverse((o) => o.isMesh && meshes.push(o));
    const ray = new THREE.Raycaster();
    const c = b.box.getCenter(new THREE.Vector3()), s = b.box.getSize(new THREE.Vector3());
    let best = null;
    for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) {
      const x = c.x + (i / 5) * s.x * 0.7, z = c.z + (j / 5) * s.z * 0.7;
      ray.set(new THREE.Vector3(x, b.box.max.y + 40, z), new THREE.Vector3(0, -1, 0));
      const h = ray.intersectObjects(meshes, false)[0];
      if (!h) continue;
      (best ??= []).push({ p: h.point.clone(), d: Math.abs(i) + Math.abs(j) });
    }
    // the broad roof (the commonest height, not a tower, a sign or a ledge), nearest the middle
    let p = new THREE.Vector3(c.x, b.box.max.y, c.z);
    if (best?.length) {
      const ys = best.map((x) => x.p.y).sort((m, n) => m - n);
      const roof = ys[Math.floor(ys.length / 2)];
      p = best.filter((x) => Math.abs(x.p.y - roof) < 0.4).sort((m, n) => m.d - n.d)[0].p;
    }
    rig.position.copy(p);
    rig.scale.setScalar(1.35);
    return { building: b.path, top: p };
  }

  // ── matching ──
  function rulesOf(path) {
    const live = ctx.ix?.byFolder?.get(path);
    if (live?.length) return live;
    return city.buildings.get(path)?.rules ?? [];
  }

  function search(q) {
    const tokens = norm(q).split(/\s+/).filter(Boolean);
    if (!tokens.length) return [];
    const out = [];
    for (const b of city.list) {
      if (!b.path || !b.box) continue;
      const fields = fieldsOf(b, rulesOf(b.path));
      let score = 0, why = null, whyScore = -1;
      let all = true;
      for (const t of tokens) {
        let best = 0, bestField = null;
        for (const f of fields) {
          const text = norm(f.text);
          let s = 0;
          if (f.id) s = text === t ? 12 : 0;
          else if (text === t) s = f.weight * 1.6;
          else if (text.split(/[\s/._\-:,()"“”]+/).some((w) => w.startsWith(t))) s = f.weight * 1.25;
          else if (t.length >= 3 && text.includes(t)) s = f.weight;
          if (s > best) (best = s), (bestField = f);
        }
        if (!best) {
          all = false;
          break;
        }
        score += best;
        if (best > whyScore) (whyScore = best), (why = bestField);
      }
      if (!all) continue;
      score += (b.notes?.weight ?? b.folder?.weight ?? 0) * 0.5;
      out.push({ path: b.path, score, why });
    }
    return out.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path)).slice(0, 6);
  }

  function say(r, i, n) {
    hit.replaceChildren();
    if (!input.value.trim()) return;
    if (!r) {
      hit.textContent = "Nothing in the city matches.";
      return;
    }
    const [kind, what] = r.why?.label ?? ["folder", null];
    const code = document.createElement("code");
    code.textContent = r.path;
    hit.append(code, ` · ${kind}${what && kind !== "folder" ? ` ${what}` : ""}`);
    if (n > 1) hit.append(`  (${i + 1}/${n})`);
    const k = document.createElement("kbd");
    k.textContent = "Enter";
    hit.append(" ", k);
  }

  /** Where the beam lands on a building: its facade, a little above the middle, on the wall itself. */
  function landing(path) {
    const b = city.buildings.get(path);
    if (!b?.box) return null;
    const f = b.grid?.face ?? b.frame;
    // its roof, a little toward the street: the pool of light lands where the city is seen from
    const c = b.box.getCenter(new THREE.Vector3());
    const target = f ? f.toWorld((f.uMin + f.uMax) / 2, b.box.max.y, Math.min(4, (b.frame?.depth ?? 8) * 0.3)) : c.setY(b.box.max.y);
    const from = station?.top.clone().add(new THREE.Vector3(0, (MAST + 1.8) * 1.35, 0)) ?? target.clone().add(new THREE.Vector3(0, 40, 0));
    const meshes = [];
    scene.traverse((o) => o.isMesh && o.userData.building === path && o.visible && meshes.push(o));
    const ray = new THREE.Raycaster(from, target.clone().sub(from).normalize());
    const h = ray.intersectObjects(meshes, false)[0];
    const end = h ? h.point : target;
    const n = h?.face ? h.face.normal.clone().transformDirection(h.object.matrixWorld) : f?.out?.clone() ?? new THREE.Vector3(0, 1, 0);
    return { end, normal: n };
  }

  function aim(i) {
    st.at = i;
    const r = st.results[i] ?? null;
    say(r, i, st.results.length);
    st.path = r?.path ?? null;
    st.goal = r ? landing(r.path) : null;
  }

  function open() {
    if (st.open) return input.focus();
    station ??= place();
    if (!station) return;
    st.open = true;
    card.hidden = false;
    input.value = "";
    hit.replaceChildren();
    st.results = [];
    st.goal = null;
    st.path = null;
    st.linger = 0;
    requestAnimationFrame(() => input.focus());
  }

  function close({ keep = false } = {}) {
    if (!st.open) return;
    st.open = false;
    card.hidden = true;
    if (!keep) st.goal = null;
    st.linger = keep ? 1.6 : 0;
    if (document.activeElement === input) input.blur();
  }

  addEventListener("keydown", (e) => {
    if (e.key !== "/" || ctx.tab !== "explore" || e.ctrlKey || e.metaKey || e.altKey) return;
    const a = document.activeElement;
    if (a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))) return;
    e.preventDefault();
    open();
  });
  input.addEventListener("keydown", (e) => {
    e.stopPropagation(); // main.js's Esc (overview) and the graph's / stay out of it
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "Enter") {
      e.preventDefault();
      const path = st.path;
      close({ keep: !!path });
      if (path) ctx.focus(path);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (st.results.length > 1) aim((st.at + (e.key === "ArrowDown" ? 1 : st.results.length - 1)) % st.results.length);
    }
  });
  let timer = 0;
  input.addEventListener("input", () => {
    clearTimeout(timer);
    // a beat after the last key: the beam swings once per word, not once per letter
    timer = setTimeout(() => {
      st.results = search(input.value);
      aim(0);
    }, 140);
  });
  input.addEventListener("blur", () => setTimeout(() => document.activeElement !== input && st.open && close({ keep: false }), 120));

  const up = new THREE.Vector3(0, 1, 0);
  const lamp = new THREE.Vector3();
  const want = new THREE.Vector3();

  return {
    onTab(name) {
      if (name !== "explore") {
        close();
        st.linger = 0;
      }
    },
    update(state, dt, time) {
      const active = st.open || st.linger > 0;
      if (st.linger > 0) st.linger = Math.max(0, st.linger - dt);
      if (ctx.tab !== "explore" && st.up < 0.002) return;
      // the lamp rises out of the roof while anyone searches, and sinks when they stop
      st.up += ((active && ctx.tab === "explore" ? 1 : 0) - st.up) * (1 - Math.exp(-dt * (active ? 5 : 3)));
      rig.visible = st.up > 0.01 && !!station;
      if (!rig.visible) {
        beam.visible = pool.visible = false;
        return;
      }
      rig.scale.setScalar(1.35 * Math.max(0.001, st.up));
      lens.updateMatrixWorld(true);
      head.getWorldPosition(lamp);

      // where it points: at the match, or idly sweeping the sky
      if (st.goal && active) want.copy(st.goal.end).sub(lamp).normalize();
      else want.set(Math.sin(time * 0.45) * 0.55, 0.78, -0.35 + Math.cos(time * 0.31) * 0.3).normalize();
      // a searchlight swings: fast in the middle of the move, settling at the end
      const k = 1 - Math.exp(-dt * 3.2);
      st.dir.lerp(want, k).normalize();
      const goalLen = st.goal && active ? st.goal.end.distanceTo(lamp) : 260;
      st.len += (goalLen - st.len) * k;

      // the yoke turns, the barrel tilts
      const yaw = Math.atan2(st.dir.x, st.dir.z);
      yoke.rotation.y = yaw;
      head.rotation.x = -Math.asin(THREE.MathUtils.clamp(st.dir.y, -1, 1));

      const on = active ? 1 : 0;
      st.beam += (on - st.beam) * (1 - Math.exp(-dt * (on ? 4 : 3)));
      beam.visible = st.beam > 0.01;
      lensMat.color.setRGB(0.2 + 1.6 * st.beam, 0.15 + 1.25 * st.beam, 0.12 + 0.75 * st.beam);
      if (beam.visible) {
        const spread = Math.tan(D(st.goal && active ? 1.9 : 3.0)) * st.len + 0.5;
        beam.position.copy(lamp).addScaledVector(st.dir, 0.9 * rig.scale.x);
        beam.quaternion.setFromUnitVectors(up, st.dir);
        beam.scale.set(spread, st.len, spread);
        beamMat.uniforms.uOpacity.value = 0.42 * st.beam;
      }
      // the pool of light where it lands, once the swing has (nearly) arrived
      const landed = st.goal && active ? Math.max(0, 1 - st.dir.angleTo(want) / D(4)) : 0;
      pool.visible = landed > 0.01 && st.beam > 0.01;
      if (pool.visible) {
        const r = Math.tan(D(1.9)) * st.len + 0.5;
        pool.position.copy(st.goal.end).addScaledVector(st.goal.normal, 0.08);
        pool.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), st.goal.normal);
        pool.scale.setScalar(r * 1.1);
        pool.material.opacity = 0.85 * landed * st.beam;
      }
    },
  };
}
