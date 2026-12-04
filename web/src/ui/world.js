import * as THREE from "three";
import { PATHS, SHORT } from "./data.js";

/*
 * The live 3D city seen from the UI: buildings by folder path, picking under the pointer, and
 * the hover/selection highlight.
 *
 * CONTRACTS.md: `city.buildings` is a Map keyed by folder path and every mesh of a building has
 * `userData.building = path`. Until city.js gets there, buildings are an object of short keys and
 * district buildings live in `city.district`; meshes are tagged here and buildings with no meshes
 * of their own are picked by their boxes.
 */

/*
 * Hover lifts a building with a faint warm tint. The selected building is left exactly as it is:
 * its cutaway and rooms must read cleanly, so no tint, no footprint and no overlay on it (its
 * details live in the band). A tinted clone shares its source's clipping planes live (a getter), so
 * a building hovered before its cutaway was built still opens.
 */
const HOVER = new THREE.Color(0x2e1607); // a warm lift, like a window catching the dusk
const FOOT = 0xff8a3d;

const shown = (o) => {
  for (let p = o; p; p = p.parent) if (!p.visible) return false;
  return true;
};

export class World {
  constructor(city, scene) {
    this.city = city;
    this.scene = scene;
    this.ray = new THREE.Raycaster();
    this.clones = new WeakMap(); // source material → highlight clone, per tint
    this.lifted = new Map(); //     mesh → { orig, clone }
    this.foot = null;
    this.refresh();
  }

  /** Path-keyed buildings once city.js keys them by path (then the city state uses paths too). */
  get byPath() {
    return this.city.buildings instanceof Map;
  }

  /** Re-read the buildings and the meshes that belong to them (after the ledger rebuilds rooms). */
  refresh() {
    const B = this.city.buildings;
    this.map = new Map();
    if (B instanceof Map) for (const [path, b] of B) this.map.set(path, b);
    else {
      for (const [k, b] of Object.entries(B)) this.map.set(PATHS[k] ?? k, b);
      for (const d of this.city.district ?? []) if (d.path && !this.map.has(d.path)) this.map.set(d.path, d);
    }
    // meshes tagged with their building; tag the old hero buildings ourselves
    if (!this.byPath) {
      for (const [path, b] of this.map) {
        for (const g of [b.node, b.roof?.group, b.interior?.group]) g?.traverse((o) => o.isMesh && (o.userData.building ??= path));
      }
    }
    this.meshes = [];
    const owners = new Set();
    this.scene.traverse((o) => {
      // only folders: other things tag themselves too (the street clock is "clock")
      if (o.isMesh && this.map.has(o.userData.building)) {
        this.meshes.push(o);
        owners.add(o.userData.building);
      }
    });
    // buildings with no meshes of their own (the old district): picked by their boxes
    this.boxOnly = [...this.map].filter(([p, b]) => !owners.has(p) && b.box);
    this.count = this.meshes.length;
  }

  get(path) {
    return this.map.get(path) ?? null;
  }

  /** The key the city state uses for a folder: the path, or the old short key. */
  key(path) {
    return this.byPath ? path : SHORT[path] ?? path;
  }

  /** The building under a point in NDC, or null (sky, ground, props). */
  pick(ndc, camera) {
    if (this.scene.children.length && this.count === 0) this.refresh();
    this.ray.setFromCamera(ndc, camera);
    let best = null, bestD = Infinity;
    for (const h of this.ray.intersectObjects(this.meshes, false)) {
      if (!shown(h.object)) continue;
      best = h.object.userData.building;
      bestD = h.distance;
      break;
    }
    const p = new THREE.Vector3();
    for (const [path, b] of this.boxOnly) {
      if (!this.ray.ray.intersectBox(b.box, p)) continue;
      const d = p.distanceTo(this.ray.ray.origin);
      if (d < bestD) (best = path), (bestD = d);
    }
    return best;
  }

  /** Lift the hovered building a little; leave the selected one (and its open rooms) untouched. */
  highlight(hover, selected) {
    const want = new Map();
    const mark = (path, tint) => {
      if (!path) return;
      for (const m of this.meshes) if (m.userData.building === path && !want.has(m)) want.set(m, tint);
    };
    if (hover && hover !== selected) mark(hover, HOVER);
    // put back what is no longer lit (only if nobody else changed the material meanwhile)
    for (const [m, rec] of this.lifted) {
      if (want.get(m) === rec.tint) continue;
      if (m.material === rec.clone) m.material = rec.orig;
      this.lifted.delete(m);
    }
    for (const [m, tint] of want) {
      if (this.lifted.has(m)) continue;
      const orig = m.material;
      const clone = Array.isArray(orig) ? orig.map((x) => this.lift(x, tint)) : this.lift(orig, tint);
      if (clone === orig) continue;
      m.material = clone;
      this.lifted.set(m, { orig, clone, tint });
    }
    // a hovered building without meshes of its own gets a footprint on the ground (never the selected one)
    const box = hover && hover !== selected ? this.boxOnly.find(([p]) => p === hover)?.[1].box : null;
    this.footprint(box);
  }

  lift(src, tint) {
    if (!src?.emissive || src.transparent) return src;
    let per = this.clones.get(src);
    if (!per) this.clones.set(src, (per = new Map()));
    if (per.has(tint)) return per.get(tint);
    const c = src.clone();
    c.emissive = src.emissive.clone().add(tint);
    // keep what clone() does not: any shader patch and its defines; the cutaway planes are read live
    // from the source, so a clone made before the building was opened still clips with it
    if (src.defines) c.defines = { ...src.defines };
    c.userData = src.userData;
    Object.defineProperty(c, "clippingPlanes", { get: () => src.clippingPlanes, set() {}, configurable: true });
    Object.defineProperty(c, "clipIntersection", { get: () => src.clipIntersection, set() {}, configurable: true });
    if (Object.hasOwn(src, "onBeforeCompile")) c.onBeforeCompile = src.onBeforeCompile;
    if (Object.hasOwn(src, "customProgramCacheKey")) c.customProgramCacheKey = src.customProgramCacheKey;
    c.name = src.name;
    per.set(tint, c);
    return c;
  }

  footprint(box) {
    if (!box) {
      if (this.foot) this.foot.visible = false;
      return;
    }
    if (!this.foot) {
      const g = new THREE.BufferGeometry().setFromPoints([0, 1, 2, 3].map(() => new THREE.Vector3()));
      this.foot = new THREE.LineLoop(g, new THREE.LineBasicMaterial({ color: FOOT }));
      this.foot.renderOrder = 5;
      this.scene.add(this.foot);
    }
    const y = box.min.y + 0.25, a = box.min, b = box.max;
    const pos = this.foot.geometry.attributes.position;
    [[a.x, a.z], [b.x, a.z], [b.x, b.z], [a.x, b.z]].forEach(([x, z], i) => pos.setXYZ(i, x, y, z));
    pos.needsUpdate = true;
    this.foot.geometry.computeBoundingSphere();
    this.foot.visible = true;
  }
}
