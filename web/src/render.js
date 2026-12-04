import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { Pass, FullScreenQuad } from "three/addons/postprocessing/Pass.js";

/*
 * The look: toon cast shadows, ink lines on everything, and bloom that glows without washing.
 *
 *   import { createPipeline } from "./render.js";       // import before any material compiles
 *   const pipeline = createPipeline({ renderer, scene, camera });
 *   pipeline.setSize(w, h);                             // on every resize (CSS pixels)
 *   pipeline.attach(city);                              // once the city is loaded
 *   pipeline.render(dt, director);                      // every frame, instead of composer.render()
 *
 * createPipeline({ renderer, scene, camera, bloom?, ink?, shadows? }) → {
 *   render(dt, director)  fit the shadows to the shot, then draw the frame
 *   update(dt, director)  just the fitting (render() calls it); director is optional
 *   setSize(w, h)         CSS size of the canvas box
 *   attach(city)          flag casters/receivers in the scene, hand city.sun and city.moonLight to
 *                         the shadow rigs (lights are only re-aimed, never moved: city.js owns them)
 *   enableShadows(root)   (re)flag casters and receivers; later meshes are picked up every second
 *   view = "final" | "ink" | "normals"   debug views
 *   composer, passes: { scene, prep, edges, bloom, ink, output }, settings: { bloom, ink, shadows }, rigs
 * }
 *
 * Shadows: one 4096 map for the sun, one 2048 map for the red moon (each used only while its
 * light is on). The light's ortho camera is fitted to the slice of the view around
 * director.s.target (sized from frameH), its size quantised and its centre snapped to whole
 * texels, so both a 3° telephoto and a 70° wide shot get crisp edges. The fit changes only on a
 * cut: it snaps to the destination framing when the swing starts and holds still through the
 * swing and the hold (the slow KIRO lens change holds one box covering both ends). A map is
 * redrawn only when its fit changes or a caster moves, so a still hold costs no shadow pass.
 * Toon materials turn the shadow into a hard band of cool purple light (see TOON_SHADOW_TINT), and
 * surfaces already turned away from the light ignore cast shadows (no acne, no double bands).
 *
 * Depth: a reversed float depth buffer where the GPU has EXT_clip_control (main.js), which keeps
 * early depth rejection; else the logarithmic one. The ink decodes either.
 *
 * Resolution: the scene and its passes render at a scale of the canvas's pixels, set from the frame
 * time (down when frames run long, back up when there is room; lower floors for far views). The
 * output pass draws it up to the canvas.
 *
 * Ink: a screen-space pass after the scene render reads the depth buffer:
 *   silhouettes: a neighbour lies behind the plane through this pixel (second differences of 1/w,
 *                exact on planes at any slope, measured in pixel footprints, so a 3° lens and a
 *                70° lens get the same lines); the line sits on the near side, never on the sky
 *   creases:     normals rebuilt from depth differ by more than ~38° across a continuous surface
 * Lines are ~1.75 px at 1440 px wide, fade with the scene fog, and are composited after bloom.
 * Glowing things (unlit MeshBasic materials that are not ink, additive glow) mark themselves in the
 * alpha channel: no line is drawn on them; a glowing object in front of something gets its outline
 * on the outside, like a hull.
 */

// ───────────── settings ─────────────
const INK = new THREE.Color(0x0b0610);
// in a cast shadow the sun (or moon) turns into a dim violet light, and the warm dusk fill of the
// hemisphere cools, so the shadow reads as one cool purple band, never black
const TOON_SHADOW_TINT = "vec3( 0.30, 0.24, 0.56 )";
const TOON_SHADOW_FILL = "vec3( 0.62, 0.72, 1.05 )";
const DEFAULTS = {
  bloom: { strength: 0.55, radius: 0.22, threshold: 0.95 },
  ink: {
    width: 1.75, //        line weight in px at a 1440 px wide frame
    silhouette: 2.5, //    depth step, in pixel footprints, that counts as an edge
    creaseAngle: 38, //    degrees between normals that counts as a crease
    opacity: 1,
  },
  shadows: { sunSize: 2048, moonSize: 2048, maxBox: 230, minBox: 14, back: 240 }, // (a 4096 sun map was 64 MB; the fit keeps 2048 crisp)
};

// ───────────── toon shadow band (global: every lit material, compiled after this import) ─────────────
const SHADOW_LINE =
  /directLight\.color \*= \( directLight\.visible && receiveShadow \) \? getShadow\( directionalShadowMap\[ i \](.*?) : 1\.0;/;
// keep three's original, so a hot-reloaded copy of this module patches it once, not twice
const HEMI_LINE = "irradiance += getHemisphereLightIrradiance( hemisphereLights[ i ], geometryNormal );";
const ORIGINAL = Symbol.for("render.js:lights_fragment_begin");
THREE.ShaderChunk[ORIGINAL] ??= THREE.ShaderChunk.lights_fragment_begin;
if (SHADOW_LINE.test(THREE.ShaderChunk[ORIGINAL]) && THREE.ShaderChunk[ORIGINAL].includes(HEMI_LINE)) {
  THREE.ShaderChunk.lights_fragment_begin =
    "float inkShade = 1.0; // the deepest cast shadow on this fragment, for the fill below\n" +
    THREE.ShaderChunk[ORIGINAL].replace(
      SHADOW_LINE,
      (_, args) => `{
		float inkShadow = ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ]${args} : 1.0;
		#ifdef TOON
		// a hard band; surfaces facing away from the light are already in the form-shadow band
		inkShadow = mix( 1.0, smoothstep( 0.3, 0.7, inkShadow ), smoothstep( -0.06, 0.03, dot( geometryNormal, directLight.direction ) ) );
		directLight.color = mix( ${TOON_SHADOW_TINT} * dot( directLight.color, vec3( 0.2126, 0.7152, 0.0722 ) ), directLight.color, inkShadow );
		inkShade = min( inkShade, inkShadow );
		#else
		directLight.color *= inkShadow;
		#endif
		}`
    ).replace(HEMI_LINE, `irradiance += getHemisphereLightIrradiance( hemisphereLights[ i ], geometryNormal ) * mix( ${TOON_SHADOW_FILL}, vec3( 1.0 ), inkShade );`);
} else {
  console.warn("render.js: lights_fragment_begin changed; toon shadow band not applied");
}

// ───────────── shadow casters and receivers ─────────────
const LIT = (m) => m && (m.isMeshToonMaterial || m.isMeshLambertMaterial || m.isMeshStandardMaterial || m.isMeshPhongMaterial);
const isInk = (m) => !m.map && !m.vertexColors && m.color && Math.abs(m.color.r - INK.r) + Math.abs(m.color.g - INK.g) + Math.abs(m.color.b - INK.b) < 0.02;
const THIN = /^(Wire)$/; // Blender power lines: too thin to cast a clean shadow

/**
 * Flag shadow casters and receivers under `root`: lit opaque meshes cast and receive; unlit
 * (glow, ink hulls, interiors, signs that light up), transparent and shader materials do neither.
 * Also marks glowing materials for the ink pass. Anything in `exclude` (and below it) is skipped.
 */
export function enableShadows(root, { exclude = [] } = {}) {
  const skip = new Set(exclude.filter(Boolean));
  const casters = [];
  const walk = (o, off) => {
    if (skip.has(o)) off = true;
    if (o.isMesh) {
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      const lit = !off && mats.every((m) => LIT(m) && !m.transparent);
      o.castShadow = lit && !mats.some((m) => THIN.test(m.name));
      o.receiveShadow = lit;
      if (o.castShadow) casters.push(o);
      for (const m of mats) markGlow(m);
    }
    for (const c of o.children) walk(c, off);
  };
  walk(root, false);
  return casters;
}

/** A number that changes when any caster moves, scales, appears or disappears. */
function castersSignature(casters) {
  let sig = casters.length;
  for (let i = 0; i < casters.length; i++) {
    const o = casters[i];
    let shown = o.visible;
    for (let p = o.parent; shown && p; p = p.parent) shown = p.visible;
    if (!shown) continue;
    const e = o.matrixWorld.elements;
    sig += (i + 1) * (e[12] * 1.31 + e[13] * 1.73 + e[14] * 2.11 + e[0] * 3.07 + e[2] * 3.37 + e[5] * 3.91 + e[10] * 4.33 + 1);
  }
  return sig;
}

// glow marks itself with alpha < 1 in the scene buffer: no ink is drawn on it
const marked = new WeakSet();
function markGlow(m) {
  if (!m || marked.has(m)) return;
  marked.add(m);
  if (!m.isMeshBasicMaterial || isInk(m)) return;
  if (m.transparent) {
    if (m.blending !== THREE.AdditiveBlending) return;
    // the same additive colour, but it also erases alpha where it glows (current on the wires)
    Object.assign(m, {
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneFactor,
      blendEquationAlpha: THREE.AddEquation, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
  } else {
    if (m.blending !== THREE.NormalBlending) return;
    // opaque: write alpha 0.9 straight through (blending ONE/ZERO keeps it opaque and sorted as opaque)
    Object.assign(m, {
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.ZeroFactor,
      blendEquationAlpha: THREE.AddEquation, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.ZeroFactor,
      opacity: 0.9,
    });
  }
  m.needsUpdate = true;
}

// ───────────── shadow rig: a directional light's ortho camera fitted to the shot ─────────────
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _c = new THREE.Vector3();
const _qInv = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _basis = new THREE.OrthographicCamera();
const _corner = new THREE.Vector3();
const quantise = (h) => Math.pow(2, Math.ceil(Math.log2(h) * 8) / 8);
const _camTo = new THREE.PerspectiveCamera(), _camFrom = new THREE.PerspectiveCamera(), _focus = new THREE.Vector3();

/** A camera standing where a director state ({ target, yaw, pitch, frameH, fov }) puts it. */
function stateCamera(st, aspect, cam) {
  const y = THREE.MathUtils.degToRad(st.yaw), p = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(st.pitch, -89, 89));
  const f = _w.set(Math.sin(y) * Math.cos(p), Math.sin(p), -Math.cos(y) * Math.cos(p));
  const d = st.frameH / (2 * Math.tan(THREE.MathUtils.degToRad(st.fov) / 2));
  cam.fov = st.fov;
  cam.aspect = aspect;
  cam.near = st.near ?? Math.max(0.3, d * 0.02);
  cam.position.copy(st.target).addScaledVector(f, -d);
  cam.up.set(0, 1, 0);
  cam.lookAt(_v.copy(cam.position).add(f));
  cam.updateMatrixWorld(true);
  return cam;
}

/** The part of a view that gets shadows: from a little before its subject to a little past it. */
function sliceOf(cam, { target, frameH }) {
  const d = cam.position.distanceTo(target);
  return { cam, zn: Math.max(cam.near, d - 2.5 * frameH - 5), zf: d + 1.5 * frameH + 30 };
}

class ShadowRig {
  constructor(light, size, opts, reversed = false) {
    this.light = light;
    this.reversed = reversed;
    light.shadow.camera._reversedDepth = reversed;
    this.opts = opts;
    this.eye = new THREE.Vector3();
    this.q = new THREE.Quaternion();
    this.on = true;
    this.fitted = false;
    this.fitDir = new THREE.Vector3();
    light.castShadow = true;
    const sh = light.shadow;
    sh.mapSize.set(size, size);
    sh.radius = 0; // hardware 2×2 PCF only: one clean bilinear step, hardened by the toon band
    sh.bias = 0;
    sh.normalBias = 0.02;
    sh.autoUpdate = false; // redrawn only when the fit changes or a caster moves (see update())
    sh.needsUpdate = true; // allocate the map on the first frame even if the light is off
    const rig = this;
    // our own fit replaces the light-position-based camera; the light's direction is untouched
    sh.updateMatrices = function () {
      const cam = this.camera;
      cam.position.copy(rig.eye);
      cam.quaternion.copy(rig.q);
      cam.updateMatrixWorld(true);
      _m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      this._frustum.setFromProjectionMatrix(_m, cam.coordinateSystem, cam.reversedDepth);
      // (a reversed depth's projection already gives z in 0..1: no bias on z)
      if (rig.reversed) this.matrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 1, 0, 0, 0, 0, 1).multiply(_m);
      else this.matrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(_m);
    };
  }

  /** The light's direction (from its target to it, as city.js aims it). */
  direction(out) {
    const light = this.light;
    light.updateMatrixWorld();
    light.target.updateMatrixWorld();
    return out.setFromMatrixPosition(light.matrixWorld).sub(_v.setFromMatrixPosition(light.target.matrixWorld)).normalize();
  }

  /** Fit to the union of frustum slices [{ cam, zn, zf }] (view depths), keeping `focus` in. */
  fit(views, focus) {
    const light = this.light, cam = light.shadow.camera, o = this.opts;
    this.direction(_w);
    _basis.position.set(0, 0, 0);
    _basis.up.set(0, 1, 0);
    if (Math.abs(_w.y) > 0.999) _basis.up.set(0, 0, 1);
    _basis.lookAt(_c.copy(_w).negate());
    this.q.copy(_basis.quaternion);
    _qInv.copy(this.q).invert();

    // light-space box of the frustum slices
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const { cam: camera, zn, zf } of views) {
      const t = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
      for (const z of [zn, zf]) {
        const hy = z * t, hx = hy * camera.aspect;
        for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
          _corner.set(sx * hx, sy * hy, -z).applyMatrix4(camera.matrixWorld).applyQuaternion(_qInv);
          x0 = Math.min(x0, _corner.x); x1 = Math.max(x1, _corner.x);
          y0 = Math.min(y0, _corner.y); y1 = Math.max(y1, _corner.y);
          z0 = Math.min(z0, _corner.z); z1 = Math.max(z1, _corner.z);
        }
      }
    }
    const f = _c.copy(focus).applyQuaternion(_qInv);
    const fitAxis = (a0, a1, fa) => {
      const raw = (a1 - a0) / 2;
      const h = quantise(THREE.MathUtils.clamp(raw, o.minBox / 2, o.maxBox / 2));
      // too big for one map: keep the part around the subject
      const c = raw > h ? THREE.MathUtils.clamp(fa, a0 + h, a1 - h) : (a0 + a1) / 2;
      return [c, h];
    };
    let [cx, hx] = fitAxis(x0, x1, f.x);
    let [cy, hy] = fitAxis(y0, y1, f.y);
    const size = this.light.shadow.mapSize.x;
    const tx = (2 * hx) / size, ty = (2 * hy) / size;
    cx = Math.round(cx / tx) * tx; // whole texels: a still shot keeps still shadow edges
    cy = Math.round(cy / ty) * ty;
    const top = z1 + o.back;
    this.eye.set(cx, cy, top).applyQuaternion(this.q);
    cam.left = -hx; cam.right = hx; cam.bottom = -hy; cam.top = hy;
    cam.near = 0.5;
    cam.far = top - z0 + 20;
    cam.updateProjectionMatrix();
    const texel = Math.max(tx, ty);
    light.shadow.normalBias = texel * 0.9;
    light.shadow.bias = -(texel * 0.4) / (cam.far - cam.near);
    this.texel = texel;
    this.box = [2 * hx, 2 * hy];
  }

  /** Only a light that is on uses its map; the pipeline asks for a redraw when anything changed. */
  setOn(on) {
    this.on = on;
    this.light.shadow.autoUpdate = false;
    if (on) this.light.shadow.needsUpdate = true;
    this.light.shadow.intensity = on ? 1 : 0;
  }
}

// ───────────── ink passes ─────────────
const VERT = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const DEPTH_COMMON = /* glsl */ `
  uniform sampler2D tDepth;
  uniform vec2 uTexel;
  uniform float uLogFar;   // log2(far + 1): three's logarithmic depth
  uniform vec4 uProj;      // P[0][0], P[1][1], P[2][0], P[2][1]
  uniform int uDepthMode;  // 0 logarithmic; 1 a projection's (reversed, float: EXT_clip_control)
  uniform vec2 uDepthK;    // window depth to NDC z: scale, offset
  uniform vec2 uProjZ;     // P[2][2], P[3][2]
  uniform float uSkyD;     // the depth the sky is cleared to
  varying vec2 vUv;
  #define SKY_AT(d) (abs((d) - uSkyD) < 5e-7)
  float viewW(float d) {
    if (uDepthMode == 0) return exp2(d * uLogFar) - 1.0;
    return uProjZ.y / (d * uDepthK.x + uDepthK.y + uProjZ.x);
  }
  vec3 viewRay(vec2 uv) { vec2 n = uv * 2.0 - 1.0; return vec3((n.x + uProj.z) / uProj.x, (n.y + uProj.w) / uProj.y, -1.0); }
`;

/**
 * view-space normals rebuilt from depth (the better-fitting side at every pixel) + the glow flag:
 * w 0 plain, 0.75 glow (alpha <= 0.95 in the scene buffer), 1 mist (alpha <= 0.8: scenery sunk in
 * fog, exterior-paint.js MIST; no line on it, nor round it)
 */
const PREP_FRAG = /* glsl */ `
  ${DEPTH_COMMON}
  uniform sampler2D tColor;
  float iw(vec2 uv) { float d = texture2D(tDepth, uv).r; return SKY_AT(d) ? 0.0 : 1.0 / viewW(d); }
  void main() {
    float a = texture2D(tColor, vUv).a;
    float glow = step(a, 0.95) * mix(0.75, 1.0, step(a, 0.8));
    float d = texture2D(tDepth, vUv).r;
    if (SKY_AT(d)) { gl_FragColor = vec4(0.0, 0.0, 0.0, glow); return; }
    vec2 dx = vec2(uTexel.x, 0.0), dy = vec2(0.0, uTexel.y);
    float c = 1.0 / viewW(d);
    float l = iw(vUv - dx), l2 = iw(vUv - 2.0 * dx), r = iw(vUv + dx), r2 = iw(vUv + 2.0 * dx);
    float b = iw(vUv - dy), b2 = iw(vUv - 2.0 * dy), t = iw(vUv + dy), t2 = iw(vUv + 2.0 * dy);
    vec3 P = viewRay(vUv) / c;
    // 1/w is linear across a plane on screen: pick the side that extrapolates back to this pixel
    vec3 ex = abs(2.0 * l - l2 - c) < abs(2.0 * r - r2 - c) ? P - viewRay(vUv - dx) / max(l, 1e-9) : viewRay(vUv + dx) / max(r, 1e-9) - P;
    vec3 ey = abs(2.0 * b - b2 - c) < abs(2.0 * t - t2 - c) ? P - viewRay(vUv - dy) / max(b, 1e-9) : viewRay(vUv + dy) / max(t, 1e-9) - P;
    gl_FragColor = vec4(normalize(cross(ex, ey)), glow);
  }`;

/** the line mask: r = ink coverage, g = fog factor at the line */
const EDGE_FRAG = /* glsl */ `
  ${DEPTH_COMMON}
  uniform sampler2D tPrep;
  uniform float uPxAng;    // view-space size of one pixel at depth 1
  uniform float uR, uRc;   // silhouette / crease reach in px
  uniform float uSil, uCos;
  uniform vec2 uFog;
  // this pixel
  float wc, ic, planeC;
  vec3 rc, Nc;
  // (explicit level-0 reads: no derivatives, so the reach test below can skip whole pairs)
  float iwAt(vec2 uv) { float d = textureLod(tDepth, uv, 0.0).r; return SKY_AT(d) ? -1.0 : 1.0 / viewW(d); }
  // ink this pixel gets from the neighbour at offset o (1/w = iwn), with 1/w = iwo opposite it
  float side(vec2 o, float len, float iwn, float iwo) {
    float covS = clamp(uR + 0.5 - len, 0.0, 1.0);
    if (covS <= 0.0) return 0.0;
    if (iwn < 0.0) return covS; // the sky behind: a silhouette
    // the plane through the opposite neighbour and this pixel, extended to this neighbour
    float pred = iwo < 0.0 ? ic : 2.0 * ic - iwo;
    float foot = uPxAng * len;
    float behind = (pred - iwn) / (ic * foot); // in pixel footprints; > 0: the neighbour is behind
    if (behind > uSil) return iwn < ic ? covS : 0.0;
    vec2 uv = vUv + o * uTexel;
    // a glow in front: outline it outside (not mist: it melts into what is behind it)
    if (-behind > uSil) { float gw = textureLod(tPrep, uv, 0.0).w; return gw > 0.5 && gw < 0.9 ? covS : 0.0; }
    float covC = clamp(uRc + 0.5 - len, 0.0, 1.0);
    if (covC < 0.05) return 0.0;
    // crease: one continuous surface whose normal turns
    vec4 pn = textureLod(tPrep, uv, 0.0);
    if (pn.w > 0.5) return 0.0;
    float wn = 1.0 / iwn;
    vec3 rn = viewRay(uv), Pn = rn * wn;
    float dN = dot(Nc, rn), dC = dot(pn.xyz, rc);
    float gapN = dN < -0.05 ? abs(wn - planeC / dN) : 1e9;
    float gapC = dC < -0.05 ? abs(wc - dot(pn.xyz, Pn) / dC) : 1e9;
    if (min(gapN, gapC) > uSil * foot * wc) return 0.0;
    return (1.0 - smoothstep(uCos - 0.08, uCos + 0.08, dot(Nc, pn.xyz))) * covC;
  }
  // offsets come in opposite pairs, each the other's plane reference: no arrays, no dynamic indexing;
  // a pair beyond the line's reach (under 2% cover) is not read at all (thin lines, lower resolutions)
  #define PAIR(X, Y) { vec2 o = vec2(X, Y); float len = length(o); if (len < uR + 0.48) { \\
    float a = iwAt(vUv + o * uTexel), b = iwAt(vUv - o * uTexel); \\
    ink = max(ink, max(side(o, len, a, b), side(-o, len, b, a))); } }
  void main() {
    float dc = texture2D(tDepth, vUv).r;
    vec4 pc = texture2D(tPrep, vUv);
    if (SKY_AT(dc) || pc.w > 0.5) { gl_FragColor = vec4(0.0); return; } // never on the sky or on glow
    wc = viewW(dc);
    ic = 1.0 / wc;
    rc = viewRay(vUv);
    Nc = pc.xyz;
    planeC = dot(Nc, rc * wc);
    float ink = 0.0;
    PAIR(1.0, 0.0) PAIR(0.0, 1.0) PAIR(1.0, 1.0) PAIR(1.0, -1.0)
    PAIR(2.0, 0.0) PAIR(0.0, 2.0) PAIR(2.0, 1.0) PAIR(2.0, -1.0) PAIR(1.0, 2.0) PAIR(1.0, -2.0)
    gl_FragColor = vec4(ink, smoothstep(uFog.x, uFog.y, wc), 0.0, 1.0);
  }`;

/** after bloom: lay the ink over the glow, fogged like the surface it sits on */
const INK_FRAG = /* glsl */ `
  uniform sampler2D tDiffuse, tInk, tPrep;
  uniform vec3 uInk, uFogColor;
  uniform float uOpacity;
  uniform int uView;
  varying vec2 vUv;
  void main() {
    vec4 c = texture2D(tDiffuse, vUv);
    vec2 e = texture2D(tInk, vUv).rg;
    vec3 ink = mix(uInk, uFogColor, e.y);
    vec3 col = mix(c.rgb, ink, e.x * uOpacity);
    if (uView == 1) col = vec3(1.0 - e.x);
    if (uView == 2) col = texture2D(tPrep, vUv).xyz * 0.5 + 0.5;
    gl_FragColor = vec4(col, 1.0);
  }`;

class InkPrepPass extends Pass {
  constructor(camera, uniforms) {
    super();
    this.camera = camera;
    this.needsSwap = false;
    this.target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.target.texture.name = "ink.normals";
    this.uniforms = uniforms;
    this.quad = new FullScreenQuad(new THREE.ShaderMaterial({
      uniforms: { ...uniforms, tColor: { value: null } }, vertexShader: VERT, fragmentShader: PREP_FRAG, depthTest: false, depthWrite: false,
    }));
  }
  setSize(w, h) {
    this.target.setSize(w, h);
    this.uniforms.uTexel.value.set(1 / w, 1 / h);
    this.uniforms.uHeight.value = h;
    this.uniforms.uWidth.value = w;
  }
  render(renderer, writeBuffer, readBuffer) {
    const cam = this.camera, u = this.uniforms, e = cam.projectionMatrix.elements;
    u.tDepth.value = readBuffer.depthTexture;
    u.uLogFar.value = Math.log2(cam.far + 1);
    u.uProj.value.set(e[0], e[5], e[8], e[9]);
    u.uProjZ.value.set(e[10], e[14]);
    u.uPxAng.value = 2 / (e[5] * u.uHeight.value);
    this.quad.material.uniforms.tColor.value = readBuffer.texture;
    renderer.setRenderTarget(this.target);
    this.quad.render(renderer);
  }
  dispose() {
    this.target.dispose();
    this.quad.dispose();
  }
}

class InkEdgePass extends Pass {
  constructor(uniforms, prep) {
    super();
    this.needsSwap = false;
    this.target = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.target.texture.name = "ink.lines";
    this.quad = new FullScreenQuad(new THREE.ShaderMaterial({
      uniforms: Object.assign(uniforms, { tPrep: { value: prep.target.texture } }), vertexShader: VERT, fragmentShader: EDGE_FRAG, depthTest: false, depthWrite: false,
    }));
  }
  setSize(w, h) {
    this.target.setSize(w, h);
  }
  render(renderer) {
    renderer.setRenderTarget(this.target);
    this.quad.render(renderer);
  }
  dispose() {
    this.target.dispose();
    this.quad.dispose();
  }
}

class InkCompositePass extends Pass {
  constructor(edges, prep) {
    super();
    this.uniforms = {
      tDiffuse: { value: null }, tInk: { value: edges.target.texture }, tPrep: { value: prep.target.texture },
      uInk: { value: INK.clone() }, uFogColor: { value: new THREE.Color() }, uOpacity: { value: 1 }, uView: { value: 0 },
    };
    this.quad = new FullScreenQuad(new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: VERT, fragmentShader: INK_FRAG, depthTest: false, depthWrite: false }));
  }
  render(renderer, writeBuffer, readBuffer) {
    this.uniforms.tDiffuse.value = readBuffer.texture;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.quad.render(renderer);
  }
  dispose() {
    this.quad.dispose();
  }
}

// ───────────── the pipeline ─────────────
export function createPipeline({ renderer, scene, camera, bloom = {}, ink = {}, shadows = {} }) {
  const settings = {
    bloom: { ...DEFAULTS.bloom, ...bloom },
    ink: { ...DEFAULTS.ink, ...ink },
    shadows: { ...DEFAULTS.shadows, ...shadows },
  };
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  // the scene buffers carry a depth texture, which the ink pass reads (float with a reversed depth)
  const reversed = renderer.state.buffers.depth.getReversed?.() ?? false;
  const logDepth = !!renderer.capabilities.logarithmicDepthBuffer;
  const size = renderer.getSize(new THREE.Vector2());
  const pr = renderer.getPixelRatio();
  const rt = new THREE.WebGLRenderTarget(Math.max(1, size.x * pr), Math.max(1, size.y * pr), {
    type: THREE.HalfFloatType,
    depthTexture: new THREE.DepthTexture(1, 1, reversed ? THREE.FloatType : THREE.UnsignedIntType),
  });
  rt.texture.name = "scene";
  const composer = new EffectComposer(renderer, rt);

  const shared = {
    tDepth: { value: null }, uTexel: { value: new THREE.Vector2() }, uLogFar: { value: 1 }, uProj: { value: new THREE.Vector4(1, 1, 0, 0) },
    uPxAng: { value: 0.001 }, uHeight: { value: 1 }, uWidth: { value: 1 },
    uDepthMode: { value: logDepth ? 0 : 1 }, uDepthK: { value: new THREE.Vector2(reversed ? 1 : 2, reversed ? 0 : -1) }, uProjZ: { value: new THREE.Vector2() }, uSkyD: { value: reversed ? 0 : 1 },
    uR: { value: 2 }, uRc: { value: 1.4 }, uSil: { value: 2.5 }, uCos: { value: 0.8 }, uFog: { value: new THREE.Vector2(1e6, 2e6) },
  };
  const passes = {};
  passes.scene = new RenderPass(scene, camera);
  passes.prep = new InkPrepPass(camera, shared);
  passes.edges = new InkEdgePass(shared, passes.prep);
  passes.bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), settings.bloom.strength, settings.bloom.radius, settings.bloom.threshold);
  passes.ink = new InkCompositePass(passes.edges, passes.prep);
  passes.output = new OutputPass();
  for (const p of [passes.scene, passes.prep, passes.edges, passes.bloom, passes.ink, passes.output]) composer.addPass(p);

  const rigs = [];
  let sun = null, moon = null, root = null, exclude = [], frame = 0, fitKey = null, fitAspect = 0;
  let casters = [], castersSig = NaN;

  // ── dynamic resolution: from the real frame interval; far views may go lower than near ones ──
  let lastW = size.x, lastH = size.y;
  const STEPS = [1, 0.85, 0.72, 0.6, 0.5];
  const res = { scale: 1, ema: 0, gpu: 0, last: 0, changed: 0, auto: true, bad: [] };
  // the GPU's own time for a frame (EXT_disjoint_timer_query_webgl2, read a few frames late): a frame
  // slow on the CPU is not made faster by fewer pixels, so the scale drops only when the GPU is the cause
  const gl = renderer.getContext();
  const tq = gl.getExtension?.("EXT_disjoint_timer_query_webgl2") ?? null;
  const queries = [];
  let open = null;
  function gpuBegin() {
    if (!tq || open || queries.length > 4) return;
    open = gl.createQuery();
    gl.beginQuery(tq.TIME_ELAPSED_EXT, open);
  }
  function gpuEnd() {
    if (open) {
      gl.endQuery(tq.TIME_ELAPSED_EXT);
      queries.push(open);
      open = null;
    }
    while (queries.length && gl.getQueryParameter(queries[0], gl.QUERY_RESULT_AVAILABLE)) {
      const q = queries.shift();
      if (!gl.getParameter(tq.GPU_DISJOINT_EXT)) {
        const ms = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6;
        res.gpu = res.gpu ? res.gpu * 0.9 + ms * 0.1 : ms;
      }
      gl.deleteQuery(q);
    }
  }
  function setScale(s) {
    if (s === res.scale) return;
    res.scale = s;
    res.changed = performance.now();
    composer.setPixelRatio(renderer.getPixelRatio() * s);
    composer.setSize(lastW, lastH);
    applyInkSettings();
  }
  function adapt(director) {
    const now = performance.now();
    const ft = res.last ? now - res.last : 0;
    res.last = now;
    // (a gap of over a quarter second is a pause or a hidden tab, not a slow frame)
    if (!ft || ft > 250) return;
    // (a hitch, a shader compile or a texture upload, counts as a long frame, not as ten)
    const fc = Math.min(ft, 40);
    res.ema = res.ema ? res.ema * 0.92 + fc * 0.08 : fc;
    if (!res.auto || now - res.changed < 1200) return;
    const far = (director?.distance?.() ?? 0) > 180;
    const floor = far ? 0.5 : 0.72;
    const i = STEPS.indexOf(res.scale);
    // down when frames run long (under ~38 fps); back up when they keep pace with the display (a 60 Hz
    // display caps them at 16.7 ms), but not into a step that was too slow in the last 20 s
    const gpuBound = !tq || res.gpu > res.ema * 0.55;
    if (res.ema > 26 && gpuBound && STEPS[i + 1] >= floor) {
      res.bad[i] = now;
      setScale(STEPS[i + 1]);
    } else if (i > 0 && res.ema < 17.8 && now - (res.bad[i - 1] ?? -1e9) > 8000) setScale(STEPS[i - 1]);
    else if (i > 0 && STEPS[i] < floor) setScale(STEPS[i - 1]); // a near view: not as low as a far one
  }

  function applyInkSettings() {
    const s = settings.ink;
    const w = shared.uWidth.value;
    shared.uR.value = Math.max(1, (s.width * w) / 1440);
    shared.uRc.value = Math.max(0.75, shared.uR.value * 0.7);
    shared.uSil.value = s.silhouette;
    shared.uCos.value = Math.cos(THREE.MathUtils.degToRad(s.creaseAngle));
    passes.ink.uniforms.uOpacity.value = s.opacity;
    const b = settings.bloom;
    passes.bloom.strength = b.strength;
    passes.bloom.radius = b.radius;
    passes.bloom.threshold = b.threshold;
  }

  const api = {
    composer, passes, settings, rigs,

    setSize(w, h) {
      lastW = w;
      lastH = h;
      composer.setPixelRatio(renderer.getPixelRatio() * res.scale);
      composer.setSize(w, h);
      applyInkSettings();
    },

    /** the render scale (0.5..1 of the canvas's pixels) and the frame time it is set from */
    get resolution() {
      return { scale: res.scale, frameMs: +res.ema.toFixed(1), gpuMs: +res.gpu.toFixed(1), auto: res.auto };
    },
    /** fix the scale (a number), or hand it back to the frame time (null) */
    set resolution(v) {
      res.auto = v == null;
      if (v != null) setScale(THREE.MathUtils.clamp(+v, 0.4, 1));
    },

    enableShadows(r = root) {
      if (r) casters = enableShadows(r, { exclude });
    },

    /** Take over the city's lights and flag what casts and receives. */
    attach(city) {
      root = city.root.parent ?? city.root;
      // floating lettering and the ghost cast nothing; the sky, bats and interiors are unlit anyway
      exclude = [city.sky, city.bats, city.ghost, ...(city.kiro ?? []).map((l) => l.node), ...(city.forgotten ?? []).map((l) => l.node)];
      const all = city.buildings instanceof Map ? city.buildings.values() : Object.values(city.buildings ?? {}); // a Map by path, or the old object
      for (const b of all) if (b.interior) exclude.push(b.interior.group);
      api.enableShadows(root);
      rigs.length = 0;
      // a 4096 map where the GPU has room for it (64 MB of depth), 2048 elsewhere
      const sunSize = renderer.capabilities.maxTextureSize >= 8192 ? settings.shadows.sunSize : Math.min(2048, settings.shadows.sunSize);
      sun = city.sun ? new ShadowRig(city.sun, sunSize, settings.shadows, reversed) : null;
      moon = city.moonLight ? new ShadowRig(city.moonLight, settings.shadows.moonSize, settings.shadows, reversed) : null;
      if (sun) rigs.push(sun);
      if (moon) rigs.push(moon);
      fitKey = null;
    },

    /** Debug views: "final", "ink" (the line mask) or "normals" (rebuilt from depth). */
    set view(v) {
      passes.ink.uniforms.uView.value = { ink: 1, normals: 2 }[v] ?? 0;
    },

    /** Fit the shadows to the shot; keep the ink in step with the camera and the fog. */
    update(dt, director) {
      frame++;
      if (root && frame % 30 === 0) api.enableShadows(root); // meshes built later (rooms, new files, props)
      if (scene.fog) {
        shared.uFog.value.set(scene.fog.near, scene.fog.far);
        passes.ink.uniforms.uFogColor.value.copy(scene.fog.color);
      } else shared.uFog.value.set(1e6, 2e6);
      if (!rigs.length) return;
      camera.updateMatrixWorld();

      // The shadow box changes only on a cut. A cut (0.12-0.25 s) snaps it straight to the
      // destination framing and holds it there through the swing and the hold that follows; the
      // slow lens change of the KIRO reveal holds one box covering both of its ends. Without a
      // director, it follows the camera every frame.
      const move = director?.move ?? null;
      const key = director ? move ?? director.shot : null;
      let views = null, focus = null;
      const want = (rig) => !director || key !== fitKey || camera.aspect !== fitAspect || !rig.fitted || rig.direction(_c).distanceToSquared(rig.fitDir) > 1e-8;
      if (rigs.some((rig) => rig.on && want(rig))) {
        if (move) {
          views = [sliceOf(stateCamera(move.to, camera.aspect, _camTo), move.to)];
          if (move.slow) views.push(sliceOf(stateCamera(move.from, camera.aspect, _camFrom), move.from));
          focus = move.to.target;
        } else {
          const s = director?.s;
          focus = s?.target ?? _focus.set(0, 0, -20).applyMatrix4(camera.matrixWorld);
          views = [sliceOf(camera, { target: focus, frameH: s?.frameH ?? 30 })];
        }
      }
      for (const rig of rigs) {
        const on = rig.light.intensity > 0.15; // the sun at full night (0.05) casts nothing worth a map
        if (on !== rig.on) {
          rig.setOn(on);
          rig.fitted = false;
        }
        if (on && views && want(rig)) {
          rig.fit(views, focus);
          rig.fitted = true;
          rig.direction(rig.fitDir);
          rig.light.shadow.needsUpdate = true;
        }
      }
      fitKey = key;
      fitAspect = camera.aspect;
      // a still shot of a still city keeps last frame's shadow maps: redraw only when a caster moved
      scene.updateMatrixWorld();
      const sig = castersSignature(casters);
      if (sig !== castersSig) for (const rig of rigs) if (rig.on) rig.light.shadow.needsUpdate = true;
      castersSig = sig;
    },

    render(dt, director) {
      api.update(dt, director);
      adapt(director);
      gpuBegin();
      composer.render(dt);
      gpuEnd();
    },

    dispose() {
      composer.dispose();
      for (const p of Object.values(passes)) p.dispose?.();
      rt.dispose();
    },
  };
  applyInkSettings();
  if (import.meta.env?.DEV) window.__render = api; // dev only: poke settings from the console
  return api;
}
