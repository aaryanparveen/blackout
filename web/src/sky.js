import * as THREE from "three";

/*
 * The sky: dusk gradient, and at compaction a midnight with a red moon, stars and bats.
 * The dome is drawn first at the far plane and travels with the camera, so the moon is a
 * direction, not a place: a telephoto lens makes it fill the frame behind the buildings.
 */

// low over the end of the street, so a long lens stacks it huge behind the far rooftops
export const MOON_DIR = new THREE.Vector3(0.02, Math.tan(THREE.MathUtils.degToRad(5.5)), -1).normalize();

/*
 * Moon phases (features/moons.js): one small pale moon per compaction so far, a quarter of the red
 * moon's size, in an arc high above and to the left of where the red moon stands at midnight: far
 * outside the moon shot's telephoto frame and the FORGOTTEN lettering that assembles across it, and
 * above the roofline seen from the street.
 * Slot 0 is the newest, each older one a step further along the arc.
 *   setPaleMoons(sky, [{ slot, lit, a }])   slot: a position on the arc (fractional while sliding),
 *                                            lit: the share of the disc lit (0..1), a: fade (0..1)
 */
export const PALE_MAX = 12;
const PALE_SIZE = THREE.MathUtils.degToRad(0.4); // the red moon is 1.6°
const D2R = Math.PI / 180;

/** The direction of a slot on the pale moons' arc (degrees: left of and above the red moon). */
export function paleDir(slot, out = new THREE.Vector3()) {
  // the red moon stands at azimuth +1.1°, elevation 5.5°; the moon shot frames about ±5° by ±3° round
  // azimuth 0, elevation 4°. The arc is high above and left of that frame, above the roofline as seen
  // from the plaza (the near rooftops reach about 22° there), and climbs away from it
  const az = (-6 - 1.6 * slot) * D2R;
  const el = (24 + 1.5 * slot) * D2R;
  return out.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).normalize();
}

/** Show the pale moons; anything past PALE_MAX is left out (the oldest go first). */
export function setPaleMoons(sky, moons) {
  const u = sky.material.uniforms;
  for (let i = 0; i < PALE_MAX; i++) {
    const m = moons[i];
    if (!m) {
      u.uPaleA.value[i] = 0;
      continue;
    }
    paleDir(m.slot, _pd);
    u.uPale.value[i].set(_pd.x, _pd.y, _pd.z, THREE.MathUtils.clamp(m.lit, 0, 1));
    u.uPaleA.value[i] = THREE.MathUtils.clamp(m.a ?? 1, 0, 1);
  }
}
const _pd = new THREE.Vector3();

const vert = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_Position = p.xyww;
  }`;

const frag = /* glsl */ `
  uniform vec3 uTop, uHorizon, uNightTop, uNightHorizon, uMoonDir;
  uniform float uNight, uMoon, uMoonSize, uTime;
  #define PALE_MAX ${PALE_MAX}
  uniform vec4 uPale[PALE_MAX]; // the pale moons: xyz their direction, w the share lit (0 new .. 1 full)
  uniform float uPaleA[PALE_MAX]; // each one's fade in (0..1)
  uniform float uPaleSize, uPaleCos; // their angular radius (radians), and the cosine just past it
  varying vec3 vDir;

  float hash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
  float noise(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
  }

  void main() {
    vec3 d = normalize(vDir);
    float h = clamp(d.y * 1.6 + 0.12, 0.0, 1.0);
    vec3 dusk = mix(uHorizon, uTop, smoothstep(0.0, 1.0, h));
    vec3 night = mix(uNightHorizon, uNightTop, smoothstep(0.0, 0.7, h));
    vec3 col = mix(dusk, night, uNight);

    // the red moon
    float c = dot(d, normalize(uMoonDir));
    float ang = acos(clamp(c, -1.0, 1.0));
    float disc = 1.0 - smoothstep(uMoonSize - 0.0012, uMoonSize, ang);
    float n = noise(d * 70.0) * 0.6 + noise(d * 160.0) * 0.4;
    vec3 moonCol = mix(vec3(0.55, 0.02, 0.04), vec3(1.0, 0.16, 0.08), smoothstep(0.25, 0.8, n));
    // a darker limb so it reads as a sphere, not a sticker
    moonCol *= mix(0.55, 1.05, smoothstep(uMoonSize, 0.0, ang * 1.05));
    float halo = exp(-max(ang - uMoonSize, 0.0) * 14.0) * 0.5 + exp(-max(ang - uMoonSize, 0.0) * 70.0) * 0.55;
    col = mix(col, moonCol * 1.25, disc * uMoon);
    col += vec3(0.75, 0.05, 0.04) * halo * uMoon * (1.0 - disc);

    // the pale moons: one per compaction so far (features/moons.js), in an arc beside the red one.
    // Each is lit in the share of the rules its summary kept: full kept everything, new lost it all
    for (int i = 0; i < PALE_MAX; i++) {
      float a = uPaleA[i];
      if (a < 0.002) continue;
      vec3 md = uPale[i].xyz;
      if (dot(d, md) < uPaleCos) continue;
      vec3 rt = normalize(cross(md, vec3(0.0, 1.0, 0.0)));
      vec3 up = cross(rt, md);
      vec2 q = vec2(dot(d, rt), dot(d, up)) / uPaleSize; // in moon radii, lit from the right
      float r = length(q);
      float aa = max(fwidth(r) * 1.25, 0.02);
      float inside = 1.0 - smoothstep(1.0 - aa, 1.0, r);
      // the terminator: x = k sqrt(1 - y^2) lights exactly the share w of the disc
      float k = 1.0 - 2.0 * uPale[i].w;
      float xs = k * sqrt(max(0.0, 1.0 - q.y * q.y));
      float lit = smoothstep(xs - aa, xs + aa, q.x);
      float m = noise(d * 900.0 + float(i) * 7.0) * 0.6 + noise(d * 2200.0) * 0.4;
      vec3 bone = mix(vec3(0.80, 0.74, 0.70), vec3(0.97, 0.92, 0.84), smoothstep(0.3, 0.7, m));
      vec3 shade = mix(col, vec3(0.13, 0.08, 0.17), 0.75); // the dark side, a shade off the sky
      vec3 paint = mix(shade, bone, lit);
      // an ink rim, like everything else drawn in the city
      float rim = smoothstep(0.86 - aa, 0.86, r);
      paint = mix(paint, vec3(0.043, 0.024, 0.063), rim);
      float glow = exp(-max(r - 1.0, 0.0) * 5.0) * (1.0 - inside) * 0.16 * uPale[i].w;
      col = mix(col, paint, inside * a);
      col += vec3(0.9, 0.82, 0.74) * glow * a;
    }

    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }`;

export function makeSky() {
  const uniforms = {
    // dusk sits close to the red-moon night: ember horizon under a deep maroon sky
    uTop: { value: new THREE.Color("#2a0a1f") },
    uHorizon: { value: new THREE.Color("#a3301a") },
    uNightTop: { value: new THREE.Color("#04030b") },
    uNightHorizon: { value: new THREE.Color("#2b0716") },
    uMoonDir: { value: MOON_DIR.clone() },
    uNight: { value: 0 },
    uMoon: { value: 0 },
    uMoonSize: { value: THREE.MathUtils.degToRad(1.6) },
    uTime: { value: 0 },
    uPale: { value: Array.from({ length: PALE_MAX }, () => new THREE.Vector4(0, 0, -1, 1)) },
    uPaleA: { value: new Array(PALE_MAX).fill(0) },
    uPaleSize: { value: PALE_SIZE },
    uPaleCos: { value: Math.cos(PALE_SIZE * 1.6) },
  };
  const mat = new THREE.ShaderMaterial({ uniforms, vertexShader: vert, fragmentShader: frag, side: THREE.BackSide, depthWrite: false, depthTest: false });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(10, 48, 24), mat);
  mesh.renderOrder = -10;
  mesh.frustumCulled = false;
  return mesh;
}

/** A colony of bats wheeling in front of the moon. */
export function makeBats(count = 26) {
  const s = new THREE.Shape();
  // one silhouette: scalloped wings, small body, ears
  s.moveTo(0, 0.18);
  s.lineTo(0.08, 0.34);
  s.lineTo(0.12, 0.2);
  s.quadraticCurveTo(0.55, 0.42, 1.0, 0.22);
  s.quadraticCurveTo(0.86, 0.06, 0.78, -0.02);
  s.quadraticCurveTo(0.66, 0.08, 0.56, -0.04);
  s.quadraticCurveTo(0.44, 0.06, 0.34, -0.06);
  s.quadraticCurveTo(0.2, 0.02, 0.0, -0.2);
  s.quadraticCurveTo(-0.2, 0.02, -0.34, -0.06);
  s.quadraticCurveTo(-0.44, 0.06, -0.56, -0.04);
  s.quadraticCurveTo(-0.66, 0.08, -0.78, -0.02);
  s.quadraticCurveTo(-0.86, 0.06, -1.0, 0.22);
  s.quadraticCurveTo(-0.55, 0.42, -0.12, 0.2);
  s.lineTo(-0.08, 0.34);
  s.lineTo(0, 0.18);
  const geo = new THREE.ShapeGeometry(s, 6);
  const mat = new THREE.MeshBasicMaterial({ color: 0x07030a, side: THREE.DoubleSide, transparent: true, opacity: 1 });
  const bats = new THREE.InstancedMesh(geo, mat, count);
  bats.frustumCulled = false;
  bats.userData.seeds = Array.from({ length: count }, (_, i) => ({
    r: 18 + Math.random() * 40,
    h: 34 + Math.random() * 38,
    sp: 0.25 + Math.random() * 0.35,
    ph: Math.random() * Math.PI * 2,
    flap: 9 + Math.random() * 5,
    size: 1.1 + Math.random() * 1.4,
    i,
  }));
  return bats;
}

const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), sc = new THREE.Vector3();
export function updateBats(bats, time, amount, camera) {
  bats.visible = amount > 0.02;
  if (!bats.visible) return;
  bats.material.opacity = amount;
  // the colony circles a point down the street, in line with the moon
  const centre = new THREE.Vector3(10, 0, -150);
  for (const s of bats.userData.seeds) {
    const a = time * s.sp + s.ph;
    p.set(centre.x + Math.cos(a) * s.r, s.h + Math.sin(a * 1.7) * 4, centre.z + Math.sin(a) * s.r * 0.6);
    const face = Math.atan2(camera.position.x - p.x, camera.position.z - p.z);
    e.set(0, face, Math.sin(a * 2) * 0.3);
    q.setFromEuler(e);
    const f = Math.abs(Math.sin(time * s.flap + s.i));
    sc.set(s.size * (0.55 + 0.45 * f), s.size * (0.45 + 0.75 * f), 1);
    m4.compose(p, q, sc);
    bats.setMatrixAt(s.i, m4);
  }
  bats.instanceMatrix.needsUpdate = true;
}
