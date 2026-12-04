import * as THREE from "three";
import { mergeGeometries, mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";

/** A bedsheet ghost in the same ink-outlined toon style as the city. */
export function makeGhost() {
  const g = new THREE.Group();

  // lathe profile: round head, flaring sheet
  const pts = [];
  for (let i = 0; i <= 16; i++) {
    const a = (i / 16) * Math.PI * 0.5;
    pts.push(new THREE.Vector2(Math.sin(a) * 0.62, 1.55 + Math.cos(a) * 0.62)); // head dome
  }
  pts.push(new THREE.Vector2(0.7, 1.1), new THREE.Vector2(0.82, 0.55), new THREE.Vector2(0.98, 0.0));
  const geo = new THREE.LatheGeometry(pts, 40);

  // wavy hem
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    if (v.y < 0.6) {
      const ang = Math.atan2(v.z, v.x);
      const w = (0.6 - v.y) / 0.6;
      v.y += Math.sin(ang * 7) * 0.13 * w;
      pos.setXYZ(i, v.x, v.y, v.z);
    }
  }
  geo.computeVertexNormals();

  const ramp = new THREE.DataTexture(new Uint8Array([120, 200, 255]), 3, 1, THREE.RedFormat);
  ramp.minFilter = ramp.magFilter = THREE.NearestFilter;
  ramp.needsUpdate = true;
  const sheet = new THREE.MeshToonMaterial({
    color: 0xf3ead9,
    gradientMap: ramp,
    emissive: 0x6b5a8a,
    emissiveIntensity: 0.55,
    side: THREE.DoubleSide,
  });
  const body = new THREE.Mesh(geo, sheet);
  const hull = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0x0b0610, side: THREE.BackSide }));
  hull.scale.setScalar(1.07);
  hull.position.y = -0.03;

  const eyeMat = new THREE.MeshBasicMaterial({ color: 0x0b0610 });
  const eyeGeo = new THREE.SphereGeometry(0.1, 12, 10);
  const eyeL = new THREE.Mesh(eyeGeo, eyeMat);
  const eyeR = eyeL.clone();
  eyeL.scale.set(1, 1.5, 0.6);
  eyeR.scale.set(1, 1.5, 0.6);
  eyeL.position.set(-0.22, 1.62, 0.56);
  eyeR.position.set(0.22, 1.62, 0.56);
  const mouth = new THREE.Mesh(new THREE.SphereGeometry(0.12, 12, 10), eyeMat);
  mouth.scale.set(1, 1.3, 0.5);
  mouth.position.set(0, 1.3, 0.6);

  g.add(hull, body, eyeL, eyeR, mouth);
  g.traverse((o) => (o.frustumCulled = false));
  return g;
}

/**
 * The street's Kiro ghosts (features/streetlife.js): a soft rounded sheet, a big round head, a
 * scalloped hem and two tall oval eyes, Kiro's mascot in the city's ink-and-toon style. Unlike the
 * broken-rule ghost above (a bedsheet with a mouth), these are many and instanced, so this returns
 * geometry only, facing +z, its hem at y = 0:
 *   { body, hull, eyes, height, hemY, eyeY }
 *   body  the sheet (a lathe, open at the hem: draw it double-sided)
 *   hull  the same sheet pushed out along smoothed normals, for a back-face ink outline
 *   eyes  both eyes in one geometry
 */
export function makeKiroGhostGeometry({ ink = 0.035 } = {}) {
  const pts = [];
  const R = 0.45, cy = 0.82; // the head: a dome on the body
  for (let i = 0; i <= 14; i++) {
    const a = (i / 14) * Math.PI * 0.5;
    pts.push(new THREE.Vector2(Math.max(1e-3, Math.sin(a) * R), cy + Math.cos(a) * R));
  }
  pts.push(new THREE.Vector2(0.465, 0.62), new THREE.Vector2(0.49, 0.4), new THREE.Vector2(0.525, 0.18), new THREE.Vector2(0.56, 0.0));
  const body = new THREE.LatheGeometry(pts, 36);
  // the scalloped hem: five soft lobes
  const pos = body.attributes.position;
  const v = new THREE.Vector3();
  const hemY = 0.36;
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    if (v.y >= hemY) continue;
    const ang = Math.atan2(v.z, v.x);
    const w = (hemY - v.y) / hemY;
    v.y += (Math.cos(ang * 5) * 0.5 + 0.5) * 0.11 * w * w;
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  body.computeVertexNormals();
  // the ink hull: one smooth surface (the lathe's seam merged) pushed out along its normals
  const p = body.clone();
  p.deleteAttribute("uv");
  p.deleteAttribute("normal");
  const hull = mergeVertices(p, 1e-4);
  hull.computeVertexNormals();
  const hp = hull.attributes.position, hn = hull.attributes.normal;
  for (let i = 0; i < hp.count; i++) hp.setXYZ(i, hp.getX(i) + hn.getX(i) * ink, hp.getY(i) + hn.getY(i) * ink, hp.getZ(i) + hn.getZ(i) * ink);
  // the eyes: tall ovals sitting on the front of the head
  const eyeY = cy + 0.05;
  const eye = (x) => {
    const g = new THREE.SphereGeometry(0.07, 12, 10);
    g.scale(0.78, 1.5, 0.45);
    const z = Math.sqrt(Math.max(0, R * R - x * x - (eyeY - cy) ** 2)) - 0.012;
    g.translate(x, eyeY, z);
    g.deleteAttribute("uv");
    return g;
  };
  const eyes = mergeGeometries([eye(-0.14), eye(0.14)]);
  return { body, hull, eyes, height: cy + R, hemY, eyeY };
}
