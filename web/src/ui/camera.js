import * as THREE from "three";
import { forward } from "../director.js";

/*
 * Explore's camera: fly to a shot, then a free camera (drag to orbit, right-drag to pan, wheel to
 * zoom). Uses the director's own `flyTo` / `enableOrbit` / `disableOrbit` (CONTRACTS.md) when it
 * has them. Until then it degrades: a slowed `go()` for the flight, and an orbit that edits the
 * director's framing state (target, yaw, pitch, frameH) directly.
 */

const D2R = THREE.MathUtils.DEG2RAD;
export const FLY = 1.3; // seconds

export class ExploreCamera {
  constructor({ director, cast, canvas, reduced }) {
    this.director = director;
    this.cast = cast;
    this.canvas = canvas;
    this.reduced = reduced;
    this.on = false;
    this.fallback = null;
  }

  get native() {
    return typeof this.director.enableOrbit === "function";
  }

  /** Take the camera for Explore: the story's foreground cast leaves (it belongs to the Story). */
  enter() {
    this.on = true;
    if (!this.director.flyTo && this.cast) {
      this.director.cast = null;
      for (const m of this.cast.members) m.node.visible = false;
    }
  }

  leave() {
    this.on = false;
    this.disableOrbit();
    if (this.cast) this.director.cast = this.cast;
  }

  fly(shot) {
    const d = this.director;
    const target = new THREE.Vector3().fromArray(shot.target);
    if (d.flyTo) {
      const arrived = d.flyTo(shot, { duration: FLY });
      if (!d.orbit) d.enableOrbit(target);
      return arrived;
    }
    if (this.reduced) d.cut(shot);
    else {
      d.go(shot);
      if (d.move) d.move.dur = FLY; // the story's cuts are 0.12-0.25 s; a flight is slower
    }
    this.enableOrbit(target);
  }

  enableOrbit(target) {
    if (this.native) return this.director.enableOrbit(target);
    (this.fallback ??= new FallbackOrbit(this.director, this.canvas)).enable();
  }

  disableOrbit() {
    if (this.native) return this.director.disableOrbit?.();
    this.fallback?.disable();
  }
}

/** Drag orbits, right-drag pans, wheel zooms, by editing the director's framing state. */
class FallbackOrbit {
  constructor(director, canvas) {
    this.d = director;
    this.canvas = canvas;
    this.on = false;
    this.drag = null;
    canvas.addEventListener("pointerdown", (e) => this.down(e));
    addEventListener("pointermove", (e) => this.move(e));
    addEventListener("pointerup", () => (this.drag = null));
    canvas.addEventListener("wheel", (e) => this.wheel(e), { passive: false });
    canvas.addEventListener("contextmenu", (e) => this.on && e.preventDefault());
  }
  enable() {
    this.on = true;
  }
  disable() {
    this.on = false;
    this.drag = null;
  }
  /** A free camera wants a normal lens and no near-plane cut; take it at the first touch. */
  free() {
    const d = this.d, s = d.s;
    if (d.move) return false;
    if (s.fov < 24) s.fov = 32;
    s.clip = Infinity;
    s.near = Math.max(0.25, d.distance() * 0.02);
    d.hold = null;
    return true;
  }
  down(e) {
    if (!this.on || (e.button !== 0 && e.button !== 2)) return;
    this.drag = { x: e.clientX, y: e.clientY, pan: e.button === 2 || e.shiftKey, started: false };
  }
  move(e) {
    const g = this.drag;
    if (!g || !this.on) return;
    const dx = e.clientX - g.x, dy = e.clientY - g.y;
    if (!g.started && Math.hypot(dx, dy) < 4) return;
    if (!g.started && !this.free()) return;
    g.started = true;
    g.x = e.clientX;
    g.y = e.clientY;
    const s = this.d.s;
    if (g.pan) {
      const m = s.frameH / this.canvas.clientHeight;
      const y = s.yaw * D2R;
      const right = new THREE.Vector3(Math.cos(y), 0, Math.sin(y));
      const ahead = new THREE.Vector3(Math.sin(y), 0, -Math.cos(y));
      s.target.addScaledVector(right, -dx * m).addScaledVector(ahead, dy * m * 1.4);
    } else {
      s.yaw += dx * 0.28;
      s.pitch = THREE.MathUtils.clamp(s.pitch - dy * 0.22, -82, 6);
    }
    this.clamp();
  }
  wheel(e) {
    if (!this.on) return;
    e.preventDefault();
    if (!this.free()) return;
    const s = this.d.s;
    s.frameH = THREE.MathUtils.clamp(s.frameH * Math.exp(e.deltaY * 0.0011), 5, 420);
    s.near = Math.max(0.25, this.d.distance() * 0.02);
    this.clamp();
  }
  clamp() {
    const s = this.d.s, b = this.d.bounds;
    if (b) {
      s.target.x = THREE.MathUtils.clamp(s.target.x, b.min.x, b.max.x);
      s.target.z = THREE.MathUtils.clamp(s.target.z, b.min.z, b.max.z);
    }
    s.target.y = THREE.MathUtils.clamp(s.target.y, 0, 60);
    // never below the street
    const cam = s.target.clone().addScaledVector(forward(s.yaw, s.pitch), -this.d.distance());
    if (cam.y < 1.5) s.pitch = Math.min(s.pitch, -Math.asin(Math.min(1, (1.5 - s.target.y) / this.d.distance())) / D2R);
  }
}
