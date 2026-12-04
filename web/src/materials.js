import * as THREE from "three";

/* Shared material layer: flat three-tone toon shading and the ink colour, as in the reference. */

export const INK = new THREE.Color(0x0b0610);

export const ramp = (() => {
  const t = new THREE.DataTexture(new Uint8Array([90, 170, 255]), 3, 1, THREE.RedFormat);
  t.minFilter = t.magFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
})();

/** Toon material; `brick` redraws the Blender paving pattern (it was procedural) in world space. */
export function toon(color, { brick, emissive } = {}) {
  const m = new THREE.MeshToonMaterial({ color, gradientMap: ramp });
  if (emissive) m.emissive = new THREE.Color(emissive);
  if (!brick) return m;
  const [c1, c2, mortar] = brick.map((c) => new THREE.Color(c[0], c[1], c[2]));
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { uC1: { value: c1 }, uC2: { value: c2 }, uMortar: { value: mortar } });
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWorldPos;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWorldPos;\nuniform vec3 uC1; uniform vec3 uC2; uniform vec3 uMortar;")
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        vec2 cell = vWorldPos.xz / 1.6; vec2 id = floor(cell); vec2 f = abs(fract(cell) - 0.5);
        float pick = fract(sin(dot(id, vec2(12.9898, 78.233))) * 43758.5453);
        diffuseColor.rgb = mix(mix(uC1, uC2, step(0.5, pick)), uMortar, step(0.455, max(f.x, f.y)));`
      );
  };
  m.customProgramCacheKey = () => "toon-brick";
  return m;
}

/** Unlit colour, for anything that glows or sits inside a lit room. */
export const flat = (color, extra = {}) => new THREE.MeshBasicMaterial({ color, ...extra });

/** Inverted-hull outline for a procedural box-like mesh, matching the Blender ink. */
export function inked(mesh, width = 0.08) {
  const geo = mesh.geometry;
  geo.computeBoundingBox();
  const size = geo.boundingBox.getSize(new THREE.Vector3());
  const hull = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: INK, side: THREE.BackSide }));
  hull.scale.set(1 + (2 * width) / Math.max(size.x, 1e-3), 1 + (2 * width) / Math.max(size.y, 1e-3), 1 + (2 * width) / Math.max(size.z, 1e-3));
  mesh.add(hull);
  return mesh;
}
