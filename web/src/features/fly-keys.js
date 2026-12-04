/*
 * Fly with the keyboard: the orbit camera (Explore, History, the Story once a click has handed
 * it over) slides over the city. Walking (first-person.js, F) has its own WASD and takes the keys
 * first while it is on.
 *
 *   W S / ↑ ↓   forward, back along the camera's heading on the ground
 *   A D / ← →   left, right
 *   Space E     rise
 *   Shift Q     sink
 *
 * The camera's angle and distance stay as they are; the speed follows the distance, so a street
 * and the whole city both take a few seconds to cross. It accelerates and glides to a stop, and
 * stays wherever it stops. The director clamps the target to the city (Director.nudge, orbitStep).
 * Arrow keys only fly when nothing on the page has focus (the History rail, the tabs and the
 * search list use them).
 */
import * as THREE from "three";

const MOVE = { KeyW: [0, 1], KeyS: [0, -1], KeyA: [-1, 0], KeyD: [1, 0] };
const ARROW = { ArrowUp: [0, 1], ArrowDown: [0, -1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
const LIFT = { KeyE: 1, KeyQ: -1, Space: 1, ShiftLeft: -1, ShiftRight: -1 };
const TABS = new Set(["explore", "history", "story"]);
const SPEED = 0.85; // ground speed, in camera distances a second
const CLIMB = 0.45; // vertical speed, likewise
const ACCEL = 7, GLIDE = 5; // how fast the speed reaches the keys' and dies away without them
const CEILING = 40; // the orbit target's height range (Director.clampOrbit)

const typing = (t) => !!t?.closest?.("input, select, textarea, [contenteditable=''], [contenteditable='true']");
// arrows belong to whatever has focus, unless that is just the page or the picture
const free = (t) => !t || t === document.body || t === document.documentElement || t.tagName === "CANVAS";

export function create(ctx) {
  const { director, loop } = ctx;
  if (!director?.nudge) return null;

  const keys = new Set();
  const vel = new THREE.Vector3(); // right, up, ahead (m/s)
  const want = new THREE.Vector3();
  const f = new THREE.Vector3(), r = new THREE.Vector3(), step = new THREE.Vector3();

  const walking = () => !!document.body.dataset.walk;
  const live = () => TABS.has(ctx.tab) && !!director.orbit && !walking();
  const stop = () => {
    keys.clear();
    vel.set(0, 0, 0);
    loop?.busy?.("fly", false);
  };

  addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || typing(e.target)) return;
    const arrow = ARROW[e.code];
    // Space only flies where it isn't already taken: not over a focused button or link, and not in
    // the Story, where it plays and pauses the film
    const space = e.code === "Space";
    if (space && (!free(e.target) || ctx.tab === "story")) return;
    if (!MOVE[e.code] && !LIFT[e.code] && !(arrow && free(e.target))) return;
    if (!live()) return;
    if (arrow || space) e.preventDefault();
    keys.add(e.code);
    loop?.busy?.("fly", true);
  });
  addEventListener("keyup", (e) => {
    keys.delete(e.code);
  });
  addEventListener("blur", stop);
  addEventListener("focusin", (e) => typing(e.target) && keys.clear());
  document.addEventListener("visibilitychange", () => document.hidden && stop());

  return {
    update(_state, dt) {
      if (!keys.size && vel.lengthSq() < 1e-4) return;
      if (!live()) return stop();
      const g = director.orbit.goal;
      const dist = Math.max(8, g.dist);
      const k = 1;
      want.set(0, 0, 0);
      for (const c of keys) {
        const m = MOVE[c] ?? ARROW[c];
        if (m) (want.x += m[0]), (want.z += m[1]);
        if (LIFT[c]) want.y += LIFT[c];
      }
      const flat = Math.hypot(want.x, want.z);
      if (flat > 1) (want.x /= flat), (want.z /= flat);
      want.x *= SPEED * dist * k;
      want.z *= SPEED * dist * k;
      want.y *= CLIMB * dist * k;
      // speed up toward the keys, glide to a stop without them (frame-rate independent)
      vel.lerp(want, 1 - Math.exp(-(keys.size ? ACCEL : GLIDE) * dt));
      if (!keys.size && vel.lengthSq() < 1e-4) {
        vel.set(0, 0, 0);
        loop?.busy?.("fly", false);
        return;
      }
      // the camera's heading on the ground, and its right hand (as Director's pan)
      const yaw = THREE.MathUtils.degToRad(g.yaw);
      f.set(Math.sin(yaw), 0, -Math.cos(yaw));
      r.set(-f.z, 0, f.x);
      step.copy(f).multiplyScalar(vel.z * dt).addScaledVector(r, vel.x * dt);
      // up and down move the target while it has room. Past the top the camera backs away up its
      // line of sight; on the street it swings down around the target toward eye level (closing in
      // instead would push it into the building it looks at)
      const how = {};
      const dy = vel.y * dt, y = g.target.y + dy;
      const over = y > CEILING ? y - CEILING : y < 0 ? y : 0;
      step.y = dy - over;
      if (over > 0) {
        const rise = Math.max(0.3, Math.sin(THREE.MathUtils.degToRad(-g.pitch)));
        how.zoom = (dist + over / rise) / dist;
      } else if (over < 0) {
        const h = dist * Math.sin(THREE.MathUtils.degToRad(-g.pitch)) + over; // the camera's new height over the target
        how.tilt = -g.pitch - THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(h / dist, 0, 1)));
      }
      director.nudge(step, how);
    },
    onTab(name) {
      if (!TABS.has(name)) stop();
    },
  };
}
