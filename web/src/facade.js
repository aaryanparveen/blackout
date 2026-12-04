import * as THREE from "three";

/**
 * A local frame on one face of a building's bounding box.
 *   u: along the facade, to the right as you face it from outside
 *   v: up
 *   w: into the building
 */
export function facadeFrame(box, side, focus) {
  const o = { "+x": [1, 0, 0], "-x": [-1, 0, 0], "+z": [0, 0, 1], "-z": [0, 0, -1] }[side];
  const out = new THREE.Vector3(...o);
  const up = new THREE.Vector3(0, 1, 0);
  const right = new THREE.Vector3().crossVectors(out.clone().negate(), up);
  const origin = new THREE.Vector3(
    side === "+x" ? box.max.x : side === "-x" ? box.min.x : THREE.MathUtils.clamp(focus.x, box.min.x, box.max.x),
    0,
    side === "+z" ? box.max.z : side === "-z" ? box.min.z : THREE.MathUtils.clamp(focus.z, box.min.z, box.max.z)
  );
  const us = [box.min, box.max].flatMap((a) => [box.min, box.max].map((b) => new THREE.Vector3(a.x, 0, b.z).sub(origin).dot(right)));
  const depth = side.endsWith("x") ? box.max.x - box.min.x : box.max.z - box.min.z;
  const frame = {
    side, out, up, right, origin,
    uMin: Math.min(...us), uMax: Math.max(...us),
    depth, height: box.max.y,
    yaw: { "+x": -90, "-x": 90, "+z": 0, "-z": 180 }[side], // camera yaw that looks straight at the facade
    toWorld(u, v, w) {
      return origin.clone().addScaledVector(right, u).addScaledVector(up, v).addScaledVector(out, -w);
    },
    /** Matrix whose local x = right, y = up, z = out, origin on the facade at ground level. */
    matrix() {
      return new THREE.Matrix4().makeBasis(right, up, out).setPosition(origin);
    },
  };
  return frame;
}
