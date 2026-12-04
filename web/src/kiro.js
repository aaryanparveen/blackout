import * as THREE from "three";
import { placeAnamorphic } from "./anamorph.js";

/*
 * KIRO: the four letters modelled in Blender, each re-pivoted on its own centre, then
 * floated by placeAnamorphic at different depths and heights so they line up into one word
 * from the title shot's key camera only. From anywhere else they are a scatter.
 *
 *   buildKiro(city, root)              -> city.kiro: [{ node, width, height, mesh, s0, c }]
 *   placeKiro(city, keyCam, dist)      -> lay them out for the title shot's key camera
 *   updateKiro(city, state, dt, time)  -> scale them in and out by state.kiro
 */

const LETTERS = ["Text.012", "Text.011", "Text.010", "Text.009"]; // K I R O

const nameOf = (o) => o.userData.name ?? o.name;

export function buildKiro(city, root) {
  const find = (n) => {
    const hit = city?.byName?.get(n);
    if (hit) return hit;
    let found = null;
    root.traverse((o) => {
      if (!found && nameOf(o) === n) found = o;
    });
    return found;
  };
  return LETTERS.map((n) => {
    const mesh = find(n);
    const pivot = new THREE.Group();
    root.add(pivot);
    const q0 = mesh.quaternion.clone();
    const s0 = mesh.scale.clone();
    mesh.position.set(0, 0, 0);
    mesh.quaternion.copy(q0);
    mesh.scale.copy(s0);
    pivot.add(mesh);
    pivot.updateMatrixWorld(true);
    const bb = new THREE.Box3().setFromObject(mesh);
    const c = bb.getCenter(new THREE.Vector3());
    mesh.position.sub(c);
    const size = bb.getSize(new THREE.Vector3());
    return { node: pivot, width: size.x, height: size.y, mesh, s0, c };
  });
}

/**
 * @param city    the city (uses city.kiro)
 * @param keyCam  PerspectiveCamera at the title shot's final viewpoint, aspect set
 * @param dist    distance from keyCam to the shot's target, metres
 */
export function placeKiro(city, keyCam, dist) {
  const narrow = Math.min(1, keyCam.aspect / 1.5);
  placeAnamorphic(city.kiro, keyCam, { rowY: 0.4, height: 4.2 * narrow, gap: 0.16, depths: [15, -7, 7, -13], refDist: dist });
}

export function updateKiro(city, state, dt, time) {
  const st = city.state;
  st.kiro = THREE.MathUtils.lerp(st.kiro, state.kiro ? 1 : 0, 1 - Math.exp(-dt * 3));
  for (const l of city.kiro) {
    l.node.visible = st.kiro > 0.02;
    l.mesh.scale.copy(l.s0).multiplyScalar(st.kiro);
    l.mesh.position.copy(l.c).multiplyScalar(-st.kiro);
  }
}
