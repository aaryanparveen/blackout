import * as THREE from "three";
import { mergeGeometries, mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { ramp, INK } from "../materials.js";
import { SHARED, haloGeometry, haloMaterial, poolMaterial, poolQuad, poolCurb, poolGeometry, foldChunk } from "./street-glow.js";

/*
 * Street lamps (a helper module, no `create`; features/streetlife.js drives it). Painted like the
 * lamp on the foreground utility pole: its metal, its dark caps and rust bands, and its warm light,
 * hung in a lantern that glows from every side, so the light reads from a worm's-eye, from eye level,
 * from above and in a flat elevation alike. Two mounts: a post at the curb with an arm over the road,
 * and a bracket on a wall where a building stands on the road with no pavement before it.
 *
 * Every lamp's light is world-sized and drawn by the scene (street-glow.js): the lantern's glass (lit,
 * so bloom takes it), a halo around it and a painted pool on the pavement, curb and road below. No
 * real lights. Per mount, five instanced meshes: body (toon; it takes the city's shadows but casts
 * none), ink hull, glass, pool, halo. They share one matrix buffer and two per-lamp attributes:
 *   aLevel  how lit (0..1): the flicker and the blackout's wave, written every frame
 *   aShow   0 while the lamp would stand in front of an opened cutaway
 * Only the lamps in view are packed into those buffers (cells of 48 m against the frustum and the
 * fog), by level of detail (LOD below): the whole lamp near, a low-poly one further, a single batched
 * point of light far off; only the ~140 largest lamps on screen get a pool and a halo. A 1,000-building
 * city's overview costs under a millisecond.
 *
 *   const lamps = new Lamps(city)          lamps.build(network.lamps)   (again when the streets grow)
 *   lamps.group                            add to the scene
 *   lamps.list                             every lamp: [{ x, y, z, ax, az, kind, line, seed, hx, hy, hz, level, show }]
 *   lamps.cull(camera, far, halfH) → the lamps drawn as lamps in view (cheap while the camera holds)
 *   lamps.commit(night)                    upload their level and show, tint for the night
 *   lamps.setFar(lamp, level)              a far lamp's point (lamps.farVisible: those in view)
 */

export const LAMP_ON = new THREE.Color(1.0, 0.78, 0.45).multiplyScalar(1.4); // the foreground pole's lamp
const LAMP_NIGHT = new THREE.Color(1.0, 0.52, 0.3).multiplyScalar(1.45); // under the red moon
const GLASS_OFF = new THREE.Color(0.16, 0.1, 0.12);
const POOL_ON = new THREE.Color(1.0, 0.52, 0.14);
const POOL_NIGHT = new THREE.Color(1.0, 0.34, 0.14);

/** The Blender colour of a named object's material (the foreground pole is painted with these). */
function paintOf(city, obj, fallback) {
  let c = null;
  city.byName?.get(obj)?.traverse((o) => {
    if (!c && o.isMesh && o.material?.color) c = o.material.color.clone();
  });
  return c ?? new THREE.Color(fallback);
}

// ───────────── the models: vertex-coloured, merged ─────────────
function colored(g, color) {
  const n = g.attributes.position.count;
  const c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) color.toArray(c, i * 3);
  g.setAttribute("color", new THREE.BufferAttribute(c, 3));
  g.deleteAttribute("uv");
  return g.index ? g.toNonIndexed() : g;
}
const box = (w, h, d, x, y, z, c) => colored(new THREE.BoxGeometry(w, h, d).translate(x, y, z), c);
const cyl = (r0, r1, h, x, y, z, c, seg = 10) => colored(new THREE.CylinderGeometry(r0, r1, h, seg).translate(x, y, z), c);
/** a bar from (y0, z0) to (y1, z1) in the plane x = 0 */
const bar = (t, y0, z0, y1, z1, c) => {
  const len = Math.hypot(y1 - y0, z1 - z0);
  const g = new THREE.BoxGeometry(t, t, len);
  g.rotateX(-Math.atan2(y1 - y0, z1 - z0));
  g.translate(0, (y0 + y1) / 2, (z0 + z1) / 2);
  return colored(g, c);
};

/**
 * A lantern whose glass is centred on (0, cy, cz): its frame into `parts`, its glass into `glass`.
 * `armY`: the height of the arm it hangs from; its hook runs from the cap's finial up into the arm.
 */
function lantern(parts, glass, cy, cz, P, s = 1.25, armY = cy + 0.6 * s + 0.18) {
  const hook0 = cy + 0.5 * s, hookH = Math.max(0.06, armY - hook0);
  parts.push(box(0.045 * s, hookH, 0.045 * s, 0, hook0 + hookH / 2, cz, P.dark)); // hook, into the arm
  const cap = new THREE.CylinderGeometry(0.025 * s, 0.3 * s, 0.24 * s, 4).rotateY(Math.PI / 4).translate(0, cy + 0.36 * s, cz);
  parts.push(colored(cap, P.dark));
  parts.push(cyl(0.035 * s, 0.035 * s, 0.1 * s, 0, cy + 0.52 * s, cz, P.rust, 6)); // the finial on the cap
  parts.push(box(0.4 * s, 0.05 * s, 0.4 * s, 0, cy + 0.245 * s, cz, P.dark));
  for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) parts.push(box(0.045 * s, 0.46 * s, 0.045 * s, x * 0.165 * s, cy, cz + z * 0.165 * s, P.dark));
  parts.push(box(0.36 * s, 0.05 * s, 0.36 * s, 0, cy - 0.235 * s, cz, P.dark));
  parts.push(cyl(0.065 * s, 0.0, 0.14 * s, 0, cy - 0.33 * s, cz, P.dark, 6));
  glass.push(colored(new THREE.BoxGeometry(0.31 * s, 0.42 * s, 0.31 * s).translate(0, cy, cz), new THREE.Color(1, 1, 1)));
}

/** An inverted hull: the model pushed out along its smoothed normals. */
function hullOf(g, w) {
  const p = g.clone();
  for (const k of Object.keys(p.attributes)) if (k !== "position") p.deleteAttribute(k);
  const m = mergeVertices(p, 1e-3);
  m.computeVertexNormals();
  const pos = m.attributes.position, nrm = m.attributes.normal;
  for (let i = 0; i < pos.count; i++) pos.setXYZ(i, pos.getX(i) + nrm.getX(i) * w, pos.getY(i) + nrm.getY(i) * w, pos.getZ(i) + nrm.getZ(i) * w);
  m.deleteAttribute("normal");
  return m;
}

/**
 * The two mounts, in a lamp's own frame: its foot at the origin (on the pavement for a post, on the
 * road at the wall for a bracket), +z the way the arm reaches (over the road), y up.
 */
function models(P, paveY) {
  const out = {};
  {
    // a post at the curb: plinth, shaft with rust bands, an arm with a scroll brace, the lantern hung over the road
    const parts = [], glass = [];
    const L = { y: 4.25, z: 1.2 };
    parts.push(cyl(0.2, 0.25, 0.46, 0, 0.23, 0, P.dark, 10), cyl(0.15, 0.2, 0.14, 0, 0.53, 0, P.dark, 10));
    parts.push(cyl(0.062, 0.085, 4.5, 0, 0.6 + 2.25, 0, P.metal, 10));
    parts.push(cyl(0.1, 0.1, 0.14, 0, 1.55, 0, P.rust, 10), cyl(0.095, 0.095, 0.12, 0, 4.62, 0, P.rust, 10));
    parts.push(cyl(0.0, 0.085, 0.32, 0, 5.26, 0, P.dark, 8));
    parts.push(box(0.075, 0.075, 1.32, 0, 4.98, 0.6, P.metal));
    parts.push(bar(0.05, 4.35, 0.04, 4.94, 0.72, P.metal));
    parts.push(cyl(0.05, 0.05, 0.1, 0, 4.98, 1.27, P.dark, 6));
    lantern(parts, glass, L.y, L.z, P, 1.25, 4.98);
    // the light on the ground: the pavement behind the curb (0.55 m toward the road from the foot), the
    // curb's face, and the road, all measured from the point under the lantern
    const pool = { pos: [], off: [], idx: [] }, R = 3.0, curb = 0.55, roadY = -(paveY - 0.03) + 0.03;
    poolQuad(pool, -R, R, Math.max(L.z - R, curb - 2.0), curb, 0.03, 0, L.z);
    poolCurb(pool, -R, R, curb + 0.002, roadY, 0.02, 0, L.z);
    poolQuad(pool, -R, R, curb, L.z + R, roadY, 0, L.z);
    // seen from afar: the same silhouette in a tenth of the triangles (no hull: the ink pass outlines it)
    const lo = [
      cyl(0.17, 0.23, 0.6, 0, 0.3, 0, P.dark, 6), cyl(0.07, 0.08, 4.5, 0, 2.85, 0, P.metal, 5),
      box(0.08, 0.08, 1.32, 0, 4.98, 0.6, P.metal),
      colored(new THREE.CylinderGeometry(0.03, 0.375, 0.3, 4).rotateY(Math.PI / 4).translate(0, L.y + 0.45, L.z), P.dark),
      box(0.06, 4.98 - (L.y + 0.58), 0.06, 0, (4.98 + L.y + 0.58) / 2, L.z, P.dark), // the hook: cap to arm
      box(0.45, 0.07, 0.45, 0, L.y - 0.3, L.z, P.dark),
    ];
    out.post = { parts, glass, lo, lantern: new THREE.Vector3(0, L.y, L.z), pool, R };
  }
  {
    // a bracket on a wall: a plate, an arm and a brace, the lantern hung off the wall
    const parts = [], glass = [];
    const L = { y: 3.95, z: 0.95 };
    parts.push(box(0.16, 0.66, 0.07, 0, 4.5, 0.035, P.dark));
    parts.push(box(0.07, 0.07, 1.05, 0, 4.68, 0.52, P.metal));
    parts.push(bar(0.045, 4.2, 0.06, 4.66, 0.62, P.metal));
    lantern(parts, glass, L.y, L.z, P, 1.25, 4.68);
    const pool = { pos: [], off: [], idx: [] }, R = 3.0;
    poolQuad(pool, -R, R, 0.05, L.z + R, 0.03, 0, L.z);
    const lo = [
      box(0.16, 0.66, 0.07, 0, 4.5, 0.035, P.dark), box(0.08, 0.08, 1.05, 0, 4.68, 0.52, P.metal),
      colored(new THREE.CylinderGeometry(0.03, 0.375, 0.3, 4).rotateY(Math.PI / 4).translate(0, L.y + 0.45, L.z), P.dark),
      box(0.06, 4.68 - (L.y + 0.58), 0.06, 0, (4.68 + L.y + 0.58) / 2, L.z, P.dark), // the hook: cap to arm
      box(0.45, 0.07, 0.45, 0, L.y - 0.3, L.z, P.dark),
    ];
    out.wall = { parts, glass, lo, lantern: new THREE.Vector3(0, L.y, L.z), pool, R };
  }
  for (const m of Object.values(out)) {
    m.body = mergeGeometries(m.parts);
    m.glassGeo = mergeGeometries(m.glass);
    m.hull = hullOf(mergeGeometries([m.body, m.glassGeo]), 0.03);
    m.poolGeo = poolGeometry(m.pool);
    m.loBody = mergeGeometries(m.lo);
    delete m.lo;
    delete m.parts;
    delete m.glass;
  }
  return out;
}

// ───────────── materials ─────────────
const FOLD_PAD = 1.7; // a lamp reaches about this far from its foot: fold it before the near plane cuts it

function bodyMaterial() {
  const m = new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: ramp, vertexColors: true });
  m.name = "StreetLamp";
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uNear = SHARED.uNear;
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nuniform float uNear;\nattribute float aShow;")
      .replace("#include <project_vertex>", `#include <project_vertex>\n${foldChunk(FOLD_PAD)}`);
  };
  m.customProgramCacheKey = () => "streetlife-lamp-body";
  return m;
}

/** a lamp never casts a shadow: the city's shadow maps redraw only on a cut, and lamps come and go with
 * the packing (and they cost the shadow pass nothing this way). render.js flags casters every second;
 * this property ignores it. */
const noShadow = (m) => Object.defineProperty(m, "castShadow", { get: () => false, set() {}, configurable: true });

/** far lamps: one batched point each, a warm dot of light a few pixels wide */
function farMaterial(color) {
  return new THREE.ShaderMaterial({
    name: "StreetLampFar",
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), uColor: { value: color }, uHalfH: { value: 360 }, uSize: { value: 0.6 } },
    vertexShader: /* glsl */ `
      #include <common>
      #include <fog_pars_vertex>
      #include <logdepthbuf_pars_vertex>
      uniform float uHalfH, uSize;
      attribute float aLevel;
      varying float vLevel;
      void main() {
        vLevel = aLevel;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        gl_PointSize = clamp(uSize * projectionMatrix[1][1] * uHalfH / max(-mvPosition.z, 1e-3), 1.5, 5.0);
        if (aLevel < 0.004) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        #include <logdepthbuf_vertex>
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <fog_pars_fragment>
      #include <logdepthbuf_pars_fragment>
      uniform vec3 uColor;
      varying float vLevel;
      void main() {
        #include <logdepthbuf_fragment>
        vec2 c = gl_PointCoord * 2.0 - 1.0;
        float r = dot(c, c);
        if (r > 1.0) discard;
        float a = (1.0 - r) * vLevel;
        #ifdef USE_FOG
        a *= 1.0 - smoothstep(fogNear, fogFar, vFogDepth);
        #endif
        gl_FragColor = vec4(min(uColor * a, vec3(1.0, 0.8, 0.5)), 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: true,
  });
}

function inkMaterial() {
  const m = new THREE.MeshBasicMaterial({ color: INK, side: THREE.BackSide });
  m.name = "StreetLampInk";
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uNear = SHARED.uNear;
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nuniform float uNear;\nattribute float aShow;")
      .replace("#include <project_vertex>", `#include <project_vertex>\n${foldChunk(FOLD_PAD)}`);
  };
  m.customProgramCacheKey = () => "streetlife-lamp-ink";
  return m;
}

/** the lantern's glass: dark when off, the foreground lamp's warm light when on (bright enough to bloom) */
function glassMaterial(on) {
  const m = new THREE.MeshBasicMaterial({ color: 0xffffff });
  m.name = "StreetLampGlass";
  const u = { uOn: { value: on }, uOff: { value: GLASS_OFF.clone() } };
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uNear = SHARED.uNear;
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nuniform float uNear;\nattribute float aShow;\nattribute float aLevel;\nvarying float vLevel;\nvarying float vBig;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvLevel = aLevel;")
      .replace(
        "#include <project_vertex>",
        `#include <project_vertex>
        ${foldChunk(FOLD_PAD)}
        {
          // how much of the frame the lantern fills: up close its glass stays under bloom's threshold
          float d = max(-(modelViewMatrix * instanceMatrix * vec4(0.0, 4.0, 1.0, 1.0)).z, 1e-3);
          vBig = smoothstep(0.035, 0.09, 0.3 * projectionMatrix[1][1] / d);
        }`
      );
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform vec3 uOn;\nuniform vec3 uOff;\nvarying float vLevel;\nvarying float vBig;")
      .replace(
        "#include <color_fragment>",
        "#include <color_fragment>\ndiffuseColor.rgb = mix(uOff, uOn, clamp(vLevel, 0.0, 1.2));\ndiffuseColor.rgb = mix(diffuseColor.rgb, min(diffuseColor.rgb, vec3(0.93, 0.8, 0.55)), vBig);"
      );
  };
  m.customProgramCacheKey = () => "streetlife-lamp-glass";
  return m;
}

// ───────────── the lamps ─────────────
const hash = (x, z) => {
  const s = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
  return s - Math.floor(s);
};

const CELL = 48; // lamps are culled in cells of this size
/**
 * Level of detail, by how tall a lamp's 5 m post stands on the screen (CSS px), so a telephoto
 * elevation and a wide street get the same lamps at the same size:
 *   full   ≥ 56 px   the whole lamp and its ink hull
 *   mid    ≥ 8 px    a low-poly lamp and its glass (the screen's ink pass outlines it)
 *   far    smaller   one batched point of light
 * Pools and halos, the additive part, go to the largest `pools` lamps on screen, whatever their tier,
 * fading out between 20 and 12 px.
 */
export const LOD = { full: 56, mid: 8, poolOut: 12, poolIn: 20, pools: 140 };
const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export class Lamps {
  constructor(city, { paveY = 0.4 } = {}) {
    this.city = city;
    this.group = new THREE.Group();
    this.group.name = "streetlife:lamps";
    const P = {
      metal: paintOf(city, "Pole_Foreground_Metal", 0x5b5566),
      dark: paintOf(city, "Pole_Foreground_PoleDark", 0x2a2233),
      rust: paintOf(city, "Pole_Foreground_Rust", 0x7a3a20),
    };
    this.models = models(P, paveY);
    this.on = LAMP_ON.clone();
    this.poolColor = POOL_ON.clone();
    this.mats = {
      body: bodyMaterial(),
      ink: inkMaterial(),
      glass: glassMaterial(this.on),
      pool: poolMaterial({ color: POOL_ON, strength: 0.3, radius: 3.0, name: "StreetLampPool" }),
      halo: haloMaterial({ size: 1.25, color: LAMP_ON, strength: 0.55, pull: 0.12, pad: FOLD_PAD, show: true, name: "StreetLampHalo" }),
      far: farMaterial(this.on),
    };
    this.mats.halo.uniforms.uColor.value = this.on; // the halo follows the glass's tint
    this.mats.pool.uniforms.uColor.value = this.poolColor;
    this.haloGeo = haloGeometry();
    this.list = []; // every lamp
    this.visible = []; // the lamps drawn as lamps this frame (near and mid tiers)
    this.farVisible = []; // the far points in view
    this.variants = {};
    this.far = null;
    this.cells = [];
    this.frustum = new THREE.Frustum();
    this.pm = new THREE.Matrix4();
    this.fwd = new THREE.Vector3();
    this.camSig = null;
    this.stats = { full: 0, mid: 0, far: 0, pools: 0 };
  }

  /** (Re)build every lamp from a network's lamp spots. */
  build(spots) {
    for (const v of Object.values(this.variants)) {
      for (const m of [...v.near.meshes, ...v.mid.meshes, ...v.glow.meshes]) {
        this.group.remove(m);
        m.geometry.dispose();
        m.dispose();
      }
    }
    if (this.far) {
      this.group.remove(this.far);
      this.far.geometry.dispose();
    }
    this.variants = {};
    this.list = [];
    this.visible = [];
    this.camSig = null;
    const byKind = {};
    for (const s of spots) (byKind[s.kind] ??= []).push(s);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1), p = new THREE.Vector3();
    const attr = (n, size, fill = 0) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(n * size).fill(fill), size);
      a.setUsage(THREE.DynamicDrawUsage);
      return a;
    };
    const geo = (g, attrs) => {
      const c = g.clone();
      for (const [k, a] of Object.entries(attrs)) c.setAttribute(k, a);
      return c;
    };
    for (const [kind, list] of Object.entries(byKind)) {
      const M = this.models[kind];
      if (!M) continue;
      const n = list.length;
      const mk = (g, mat, name, buf) => {
        const mesh = new THREE.InstancedMesh(g, mat, n);
        mesh.instanceMatrix = buf.matrix; // one matrix buffer per tier, shared by its meshes
        mesh.count = 0;
        mesh.frustumCulled = false; // culled here, by cell
        mesh.name = `streetlife:lamp:${kind}:${name}`;
        noShadow(mesh);
        this.group.add(mesh);
        return mesh;
      };
      // the near tier: the whole lamp
      const near = { matrix: attr(n, 16), level: attr(n, 1, 1), show: attr(n, 1, 1) };
      near.body = mk(geo(M.body, { aShow: near.show }), this.mats.body, "body", near);
      near.ink = mk(geo(M.hull, { aShow: near.show }), this.mats.ink, "ink", near);
      near.glass = mk(geo(M.glassGeo, { aShow: near.show, aLevel: near.level }), this.mats.glass, "glass", near);
      near.meshes = [near.body, near.ink, near.glass];
      // the middle tier: the low-poly lamp and its glass
      const mid = { matrix: attr(n, 16), level: attr(n, 1, 1), show: attr(n, 1, 1) };
      mid.body = mk(geo(M.loBody, { aShow: mid.show }), this.mats.body, "lo", mid);
      mid.glass = mk(geo(M.glassGeo, { aShow: mid.show, aLevel: mid.level }), this.mats.glass, "loGlass", mid);
      mid.meshes = [mid.body, mid.glass];
      // the light: pools and halos of the largest lamps on screen; `level` here is the lamp's light
      // faded by its size and the budget
      const glow = { matrix: attr(n, 16), level: attr(n, 1, 0), show: attr(n, 1, 1) };
      glow.pool = mk(geo(M.poolGeo, { aLevel: glow.level }), this.mats.pool, "pool", glow);
      glow.halo = mk(geo(this.haloGeo, { aShow: glow.show, aLevel: glow.level }), this.mats.halo, "halo", glow);
      glow.pool.renderOrder = 1;
      glow.halo.renderOrder = 2;
      glow.meshes = [glow.pool, glow.halo];
      for (const s of list) {
        q.setFromAxisAngle(up, Math.atan2(s.ax, s.az));
        m4.compose(p.set(s.x, s.y, s.z), q, one);
        const h = p.copy(M.lantern).applyMatrix4(m4);
        const seed = hash(s.x, s.z);
        this.list.push({
          ...s, kind, seed, hx: h.x, hy: h.y, hz: h.z, m: m4.elements.slice(), tier: -1, slot: -1, gslot: -1, glowLod: 0, farLevel: 1,
          // about one lamp in seven sputters; the rest burn steady
          sputter: seed < 0.15, level: 1, show: 1, variant: kind,
        });
      }
      this.variants[kind] = { near, mid, glow };
    }
    // the far tier: every lamp's lantern as one point, written once; a lamp's point is lit only while
    // it is far (its level is all that changes, and only when its tier or its light does)
    const N = Math.max(1, this.list.length);
    const g = new THREE.BufferGeometry();
    const pos = new THREE.BufferAttribute(new Float32Array(N * 3), 3), lev = new THREE.BufferAttribute(new Float32Array(N), 1);
    lev.setUsage(THREE.DynamicDrawUsage);
    this.list.forEach((l, i) => {
      l.index = i;
      pos.setXYZ(i, l.hx, l.hy, l.hz);
    });
    g.setAttribute("position", pos);
    g.setAttribute("aLevel", lev);
    g.setDrawRange(0, this.list.length);
    this.far = new THREE.Points(g, this.mats.far);
    this.far.name = "streetlife:lamp:far";
    this.far.frustumCulled = false;
    this.far.renderOrder = 2;
    this.group.add(this.far);
    // cells for culling
    const cells = new Map();
    for (const l of this.list) {
      const k = `${Math.floor(l.x / CELL)},${Math.floor(l.z / CELL)}`;
      let c = cells.get(k);
      if (!c) cells.set(k, (c = { box: new THREE.Box3(), lamps: [] }));
      c.lamps.push(l);
      c.box.expandByPoint(p.set(l.x, l.y - 0.5, l.z)).expandByPoint(p.set(l.hx, l.hy + 1.2, l.hz));
    }
    this.cells = [...cells.values()];
    for (const c of this.cells) {
      c.box.expandByScalar(3.2); // the pool of light reaches past the lamps
      c.centre = c.box.getCenter(new THREE.Vector3());
      c.radius = c.box.getSize(new THREE.Vector3()).length() / 2;
    }
    return this.list.length;
  }

  /**
   * Pack the lamps in view (frustum and fog) into their tiers. Cheap while the camera holds still.
   *   halfH   half the frame's height: { css, device } pixels
   * Returns every lamp in view.
   */
  cull(camera, far = Infinity, halfH = { css: 360, device: 360 }) {
    camera.updateMatrixWorld();
    const e = camera.matrixWorld.elements, pe = camera.projectionMatrix.elements;
    const sig = `${e[12].toFixed(2)},${e[13].toFixed(2)},${e[14].toFixed(2)},${e[8].toFixed(4)},${e[9].toFixed(4)},${e[10].toFixed(4)},${pe[5].toFixed(4)},${pe[0].toFixed(4)},${Math.round(far)},${halfH.css}`;
    if (sig === this.camSig) return this.visible;
    this.camSig = sig;
    this.mats.far.uniforms.uHalfH.value = halfH.device;
    this.frustum.setFromProjectionMatrix(this.pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const C = camera.position, F = camera.getWorldDirection(this.fwd);
    const k = 5 * pe[5] * halfH.css; // a post's height on screen, times its view depth
    const meshed = [], distant = [];
    const fl = this.far.geometry.attributes.aLevel;
    for (const c of this.cells) {
      if (C.distanceTo(c.centre) - c.radius > far) continue;
      if (!this.frustum.intersectsBox(c.box)) continue;
      for (const l of c.lamps) {
        const depth = (l.x - C.x) * F.x + (l.hy - 2 - C.y) * F.y + (l.z - C.z) * F.z;
        l.px = depth > 0.1 ? k / depth : Infinity;
        const tier = l.px >= LOD.full ? 0 : l.px >= LOD.mid ? 1 : 2;
        // its point: lit while it is far, dark while it is drawn as a lamp
        if (tier !== l.tier) {
          const v = tier === 2 ? l.farLevel ?? 1 : 0;
          if (fl.array[l.index] !== v) (fl.array[l.index] = v), (fl.needsUpdate = true);
        }
        l.tier = tier;
        l.gslot = -1;
        (tier === 2 ? distant : meshed).push(l);
      }
    }
    for (const v of Object.values(this.variants)) v.near.count = v.mid.count = v.glow.count = 0;
    let full = 0;
    for (const l of meshed) {
      if (l.tier === 0) full++;
      const t = this.variants[l.variant][l.tier === 0 ? "near" : "mid"], s = (l.slot = t.count++);
      t.matrix.array.set(l.m, s * 16);
      t.level.array[s] = l.level;
      t.show.array[s] = l.show;
    }
    // the light, largest lamps first, to the budget: the additive overdraw stays bounded
    const lit = meshed.length > LOD.pools ? meshed.filter((l) => l.px >= LOD.poolOut).sort((a, b) => b.px - a.px).slice(0, LOD.pools) : meshed.filter((l) => l.px >= LOD.poolOut);
    for (const l of lit) {
      l.glowLod = smoothstep(LOD.poolOut, LOD.poolIn, l.px);
      const t = this.variants[l.variant].glow, s = (l.gslot = t.count++);
      t.matrix.array.set(l.m, s * 16);
      t.level.array[s] = l.level * l.glowLod;
      t.show.array[s] = l.show;
    }
    for (const v of Object.values(this.variants)) {
      for (const t of [v.near, v.mid, v.glow]) {
        for (const m of t.meshes) m.count = t.count;
        for (const a of [t.matrix, t.level, t.show]) a.needsUpdate = true;
      }
    }
    this.visible = meshed; // the lamps drawn as lamps: the frame works out their light
    this.farVisible = distant; // the far points in view
    this.stats = { full, mid: meshed.length - full, far: distant.length, lit: lit.length };
    return meshed;
  }

  /** A far lamp's point light (0..1): the blackout's wave reaches the points too. */
  setFar(l, v) {
    l.farLevel = v;
    if (l.tier !== 2) return;
    const fl = this.far.geometry.attributes.aLevel;
    if (Math.abs(fl.array[l.index] - v) > 1e-3) (fl.array[l.index] = v), (fl.needsUpdate = true);
  }

  /** Upload the levels and shows the frame wrote into the lamps in view; tint for the night. */
  commit(night) {
    this.on.copy(LAMP_ON).lerp(LAMP_NIGHT, night);
    this.poolColor.copy(POOL_ON).lerp(POOL_NIGHT, night);
    const put = (a, s, v) => {
      if (Math.abs(a.array[s] - v) > 1e-3) (a.array[s] = v), (a.needsUpdate = true);
    };
    for (const l of this.visible) {
      const t = this.variants[l.variant][l.tier === 0 ? "near" : "mid"];
      put(t.level, l.slot, l.level);
      put(t.show, l.slot, l.show);
      if (l.gslot >= 0) {
        const g = this.variants[l.variant].glow;
        put(g.level, l.gslot, l.level * l.glowLod);
        put(g.show, l.gslot, l.show);
      }
    }
  }
}
