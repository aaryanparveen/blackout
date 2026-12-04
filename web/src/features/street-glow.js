import * as THREE from "three";

/*
 * Glow for the street life (a helper module, no `create`): halos and pools of light that hold at every
 * lens. They are sized in the world, never on the screen, so a 3° telephoto elevation and a 78°
 * worm's-eye see the same lamp with the same glow, in perspective. Every shader here writes the
 * logarithmic depth the renderer uses (main.js), so the glow sorts against the city the same way
 * at every near and far plane a shot picks.
 *
 *   SHARED.uNear   the camera's near plane, set once a frame: anything standing within reach of it is
 *                  folded away whole (a flat shot's near plane would otherwise slice a lamp or a ghost
 *                  and show its inside)
 *   haloMaterial({ local, size, color, strength, pull, pad, show })   a camera-facing disc of light at
 *       `local` in each instance's frame, `size` metres in radius (times the instance's scale), drawn
 *       on an InstancedMesh of haloGeometry(); per instance `aLevel` (0..1) and, with `show`, `aShow`.
 *       Bounded: it fades when it would fill much of the frame or stands near the lens, and what it
 *       adds to a pixel is capped (no glare in a close-up)
 *   poolMaterial({ color, strength, radius })   painted light on the ground: three flat bands with
 *       brushed edges; the geometry carries `aOff`, the ground offset from the light's foot
 *   foldChunk(pad, show)   the vertex code that folds an instance away near the camera (or when hidden)
 */

export const SHARED = { uNear: { value: 0.3 }, uTime: { value: 0 } };

export function haloGeometry() {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
}

/** Vertex code: fold the whole instance to a point outside the frame when it is hidden or near the lens. */
export const foldChunk = (pad = 1.6, show = true) => /* glsl */ `
  {
    vec4 fo = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    if (-fo.z < uNear + ${pad.toFixed(2)}${show ? " || aShow < 0.5" : ""}) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }`;

const fogUniforms = () => THREE.UniformsUtils.clone(THREE.UniformsLib.fog);

export function haloMaterial({ local = new THREE.Vector3(), size = 1, color = new THREE.Color(1, 0.8, 0.5), strength = 0.5, pull = 0.6, pad = 1.6, show = false, name = "Halo" } = {}) {
  const m = new THREE.ShaderMaterial({
    name,
    uniforms: {
      ...fogUniforms(),
      uNear: SHARED.uNear,
      uLocal: { value: local.clone() },
      uSize: { value: size },
      uPull: { value: pull },
      uColor: { value: color.clone() },
      uStrength: { value: strength },
    },
    defines: show ? { USE_SHOW: "" } : {},
    vertexShader: /* glsl */ `
      #include <common>
      #include <fog_pars_vertex>
      #include <logdepthbuf_pars_vertex>
      uniform float uNear, uSize, uPull;
      uniform vec3 uLocal;
      attribute float aLevel;
      #ifdef USE_SHOW
      attribute float aShow;
      #endif
      varying vec2 vUv;
      varying float vLevel;
      void main() {
        vUv = position.xy;
        vLevel = aLevel;
        // world-sized: the instance's scale and its parents' (a foreground pole is scaled per shot)
        float s = length((modelMatrix * instanceMatrix)[0].xyz);
        vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(uLocal, 1.0);
        float depth = -mvPosition.z;
        // a little toward the lens, so the light it stands in front of does not cut it in half, but
        // never past the near plane
        mvPosition.z += min(uPull * s, max(0.0, depth - uNear - 0.05) * 0.5);
        mvPosition.xy += position.xy * uSize * s;
        gl_Position = projectionMatrix * mvPosition;
        // bounded up close: a halo that would fill much of the frame (or stands within a few metres
        // of the lens) fades, so a close-up never turns into a white glare
        float px = uSize * s * projectionMatrix[1][1] / max(depth, 1e-3); // its radius, in half-frames
        vLevel *= (1.0 - smoothstep(0.2, 0.45, px)) * smoothstep(2.5, 8.0, depth);
        bool hide = vLevel < 0.004 || depth < uNear + ${pad.toFixed(2)};
        #ifdef USE_SHOW
        hide = hide || aShow < 0.5;
        #endif
        if (hide) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        #include <logdepthbuf_vertex>
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <fog_pars_fragment>
      #include <logdepthbuf_pars_fragment>
      uniform vec3 uColor;
      uniform float uStrength;
      varying vec2 vUv;
      varying float vLevel;
      void main() {
        #include <logdepthbuf_fragment>
        float r = length(vUv);
        if (r >= 1.0) discard;
        float core = 1.0 - smoothstep(0.0, 0.42, r);
        float body = 1.0 - smoothstep(0.3, 1.0, r);
        float a = (0.8 * core * core + 0.3 * body * body) * vLevel * uStrength;
        #ifdef USE_FOG
        a *= 1.0 - smoothstep(fogNear, fogFar, vFogDepth);
        #endif
        // what it adds is capped, so a halo alone never pushes a pixel far past bloom's threshold
        gl_FragColor = vec4(min(uColor * a, vec3(0.4)), 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: true,
  });
  return m;
}

export function poolMaterial({ color = new THREE.Color(1, 0.7, 0.38), strength = 0.3, radius = 3.4, name = "Pool" } = {}) {
  return new THREE.ShaderMaterial({
    name,
    uniforms: { ...fogUniforms(), uColor: { value: color.clone() }, uStrength: { value: strength }, uR: { value: radius } },
    vertexShader: /* glsl */ `
      #include <common>
      #include <fog_pars_vertex>
      #include <logdepthbuf_pars_vertex>
      attribute vec2 aOff;
      attribute float aLevel;
      varying vec2 vOff;
      varying float vLevel;
      void main() {
        vOff = aOff;
        vLevel = aLevel;
        vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        if (aLevel < 0.004) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        #include <logdepthbuf_vertex>
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <fog_pars_fragment>
      #include <logdepthbuf_pars_fragment>
      uniform vec3 uColor;
      uniform float uStrength, uR;
      varying vec2 vOff;
      varying float vLevel;
      void main() {
        #include <logdepthbuf_fragment>
        float r = length(vOff) / uR;
        if (r >= 1.0) discard;
        // painted: two flat bands of light, a bright core and a wide dim ring, their edges brushed
        float ang = atan(vOff.y, vOff.x);
        float brush = 0.02 * sin(ang * 7.0) + 0.014 * sin(ang * 13.0 + 1.7);
        float ring = 1.0 - smoothstep(0.93 + brush, 0.97 + brush, r);
        float core = 1.0 - smoothstep(0.5 + brush, 0.54 + brush, r);
        float a = (0.42 * ring + 0.58 * core) * (1.0 - 0.35 * r * r) * vLevel * uStrength;
        #ifdef USE_FOG
        a *= 1.0 - smoothstep(fogNear, fogFar, vFogDepth);
        #endif
        gl_FragColor = vec4(min(uColor * a, vec3(0.35)), 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: true,
  });
}

/**
 * A flat pool: a quad at height y over [x0, x1] × [z0, z1] (local), its aOff measured from (cx, cz).
 * Returned as plain arrays to merge.
 */
export function poolQuad(out, x0, x1, z0, z1, y, cx, cz) {
  const base = out.pos.length / 3;
  for (const [x, z] of [[x0, z1], [x1, z1], [x1, z0], [x0, z0]]) {
    out.pos.push(x, y, z);
    out.off.push(x - cx, z - cz);
  }
  out.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

/** The curb's face, lit too: a vertical quad at z = zc from y0 to y1, facing +z. */
export function poolCurb(out, x0, x1, zc, y0, y1, cx, cz) {
  const base = out.pos.length / 3;
  for (const [x, y] of [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]) {
    out.pos.push(x, y, zc);
    out.off.push(x - cx, zc - cz);
  }
  out.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

export function poolGeometry(out) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(out.pos, 3));
  g.setAttribute("aOff", new THREE.Float32BufferAttribute(out.off, 2));
  g.setIndex(out.idx);
  g.computeBoundingSphere();
  return g;
}
