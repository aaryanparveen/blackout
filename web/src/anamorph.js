import * as THREE from "three";

/*
 * Anamorphic lettering. Each letter is placed on the ray through its slot in a key camera's
 * image, at its own depth, and scaled by that depth, so the letters only form one straight
 * word from that single viewpoint. From anywhere else they are a scatter of shapes floating
 * at different distances and heights.
 *
 * @param letters  [{ node, width, height, q0? }] width/height in world units at scale 1,
 *                 node facing +Z with its origin at the glyph centre
 * @param cam      a PerspectiveCamera at the key viewpoint
 * @param o        { rowY: NDC y of the row, height: letter height in world units at the
 *                   reference distance, gap: fraction of height between letters,
 *                   depths: distance of each letter from the reference plane, toward the
 *                   camera (+) or away (-), refDist: distance of the reference plane }
 */
export function placeAnamorphic(letters, cam, o) {
  cam.updateMatrixWorld(true);
  const tanY = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
  const refH = o.height;
  const unit = refH / letters[0].height; // world scale that makes the first letter refH tall
  const widths = letters.map((l) => l.width * unit);
  const gap = refH * (o.gap ?? 0.12);
  const total = widths.reduce((a, b) => a + b, 0) + gap * (letters.length - 1);
  let cursor = -total / 2;
  const camQ = cam.getWorldQuaternion(new THREE.Quaternion());
  letters.forEach((l, i) => {
    const cx = cursor + widths[i] / 2;
    cursor += widths[i] + gap;
    // direction in camera space through (cx, rowY) on the reference plane
    const yRef = o.rowY * tanY * o.refDist;
    const dirCam = new THREE.Vector3(cx / o.refDist, yRef / o.refDist, -1);
    const t = o.refDist - o.depths[i]; // distance along the view axis
    const pCam = dirCam.multiplyScalar(t);
    const world = pCam.applyMatrix4(cam.matrixWorld);
    l.node.position.copy(world);
    l.node.quaternion.copy(camQ).multiply(l.q0 ?? new THREE.Quaternion());
    l.node.scale.setScalar(unit * (t / o.refDist) * (l.baseScale ?? 1));
    l.node.updateMatrixWorld(true);
  });
}
