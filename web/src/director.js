import * as THREE from "three";
import { View, blendCast } from "./foreground.js";

/*
 * The camera, after the reference clip.
 *
 * A shot is described by what it frames, not where the camera stands:
 *   target     the point in focus
 *   yaw/pitch  where the lens points (yaw 0 looks down the street, toward -Z); never any roll
 *   frameH     how many metres of the world fill the frame height at the target
 *   fov        the lens
 *   clip       keep only what is within `clip` metres in front of the target (flat elevations)
 *   push       how much the framing tightens over a hold (default 2%; 0 for anamorphic shots)
 *   glide      optional: seconds for the move into this shot, in place of a quick move (0: a clean cut)
 *   cast       the foreground cast's arrangement for this shot (see foreground.js)
 * The camera distance follows: d = frameH / (2 tan(fov / 2)).
 *
 * Story (`cut`, `go`): a cut is one eased move of 0.6-0.9 s; target, angle, framing and lens
 * travel on a single curve while the foreground cast slides from its old arrangement to the new
 * one in the same frames, its two poles pinned to the same screen x. A hold is still: the camera
 * does not move, the lens tightens by about 2% over two seconds.
 *
 * Explore: the cast is parked (it belongs to the Story).
 *   flyTo(shot, { duration = 1.2 }) → Promise   a smooth curve that rises over the roofs between
 *       far buildings and comes down onto the shot. Over the roofs the lens opens and the whole
 *       city is drawn; down among the buildings only the slab of pavement before the subject is
 *       drawn, so it never shows a building from inside, and it never goes under the street.
 *   enableOrbit(target) / disableOrbit()   drag turns around the target; right-drag, shift-drag
 *       or two fingers pan; the wheel or a pinch dollies. Damped a little; clamped above the
 *       street, inside the city, between 8 and 420 m. A flat elevation keeps its look until
 *       the first touch, which opens the lens to a normal one, holding the framing.
 *   wasDrag   true when the last press on the canvas turned into a drag: check it in a click
 *       handler to tell a click on a building from the end of an orbit.
 *   orbiting, busy   state, for the UI.
 */

const D2R = THREE.MathUtils.DEG2RAD;
export const ease = {
  inOut: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  smooth: (t) => t * t * t * (t * (t * 6 - 15) + 10), // zero velocity and acceleration at both ends
};

export const FLAT = 12; // fov (deg) below which a shot is flat
const PUSH = 0.02; // framing tightens this much over HOLD seconds
const HOLD = 2.2;
const TAU = 5; // the push slows on long holds: it never exceeds ~1.55x PUSH
const FQ = 30; // the lens at the ends of a flight proper (a flat end is reached by a lens change)
const ORBIT = { fov: 34, minDist: 8, maxDist: 420, minPitch: -85, maxPitch: -4, damp: 10, drag: 6 };

const distOf = (s) => s.frameH / (2 * Math.tan((s.fov * D2R) / 2));
/** the near plane: just before the target for clipped (flat) shots, close to the lens otherwise */
const nearOf = (s) => (Number.isFinite(s.clip) ? Math.max(0.5, distOf(s) - s.clip) : Math.max(0.25, distOf(s) * 0.02));

function makeState(s = {}) {
  const st = {
    target: new THREE.Vector3().fromArray(s.target ?? [0, 0, 0]),
    yaw: s.yaw ?? 0,
    pitch: s.pitch ?? 0,
    frameH: s.frameH ?? 20,
    fov: s.fov ?? 40,
    clip: s.clip ?? Infinity,
  };
  st.near = nearOf(st);
  return st;
}
const copyState = (s) => ({ ...s, target: s.target.clone() });
const lerp = THREE.MathUtils.lerp;
const clamp = THREE.MathUtils.clamp;
const lerpAngle = (a, b, t) => a + (((b - a + 540) % 360) - 180) * t;
const logLerp = (a, b, t) => Math.exp(lerp(Math.log(a), Math.log(b), t));
const fovLerp = (a, b, t) => {
  const ua = Math.tan((a * D2R) / 2), ub = Math.tan((b * D2R) / 2);
  return (2 * Math.atan(logLerp(ua, ub, t))) / D2R;
};
/**
 * The farthest the near plane may sit without cutting the street at the bottom of the frame:
 * the view depth at which the frame's bottom edge meets the ground. A cut street reads as a void.
 */
function groundCap(camY, fov, pitch) {
  const half = (fov * D2R) / 2, down = half - pitch * D2R;
  if (down <= 0.01) return Infinity;
  return (Math.max(0.3, camY) * Math.cos(half)) / Math.sin(Math.min(down, Math.PI / 2));
}
const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** frame-rate independent approach of `a` toward `b` */
const damp = (a, b, rate, dt) => lerp(a, b, 1 - Math.exp(-rate * dt));

export function forward(yaw, pitch) {
  const y = yaw * D2R, p = clamp(pitch, -89, 89) * D2R;
  return new THREE.Vector3(Math.sin(y) * Math.cos(p), Math.sin(p), -Math.cos(y) * Math.cos(p));
}

export class Director {
  /**
   * @param camera  the PerspectiveCamera it drives
   * @param cast    the foreground cast (foreground.js), or null
   * @param o       { reducedMotion, element: the canvas for orbit input (default #stage) }
   */
  constructor(camera, cast, { reducedMotion = false, element = null } = {}) {
    this.camera = camera;
    this.cast = cast;
    this.reduced = reducedMotion;
    this.s = makeState();
    this.move = null;
    this.hold = null;
    this.shot = null;
    this.onShot = null;
    this.time = 0;
    this.orbit = null;
    /** true when the last pointer press on the canvas turned into a drag (check it in a click handler) */
    this.wasDrag = false;
    /** the ground box Explore may roam (shots.js sets it from the city) */
    this.bounds = new THREE.Box3(new THREE.Vector3(-260, 0, -330), new THREE.Vector3(260, 60, 160));
    if (element) this.attach(element);
  }

  distance(s = this.s) {
    return distOf(s);
  }
  get busy() {
    return !!this.move;
  }
  get flat() {
    return this.s.fov < FLAT * 1.6;
  }
  get orbiting() {
    return !!this.orbit;
  }

  // ───────────── story ─────────────

  /** Jump straight to a shot, cast and all. */
  cut(shot) {
    this.disableOrbit();
    this.move?.resolve?.();
    this.endMove();
    this.s = makeState(shot);
    this.shot = shot;
    this.hold = null;
    this.apply();
    this.cast?.place(new View(this.camera), this.cast.arrange(shot, new View(this.camera), distOf(this.s)));
    this.startHold();
    this.onShot?.(shot);
  }

  /** Move to a story shot: one eased 0.6-0.9 s move; the cast re-arranges in the same frames. */
  go(shot) {
    if (this.shot === shot && !this.orbit) return;
    // a shot that asks for no glide at all is a clean cut (the film hides it behind a ghost at the lens)
    if (shot.glide === 0) return this.cut(shot);
    this.disableOrbit();
    this.move?.resolve?.();
    this.apply();
    // start from exactly what is on screen now, including any push of the hold
    const from = copyState(this.s);
    from.fov = this.camera.fov;
    from.frameH = 2 * distOf(this.s) * Math.tan((from.fov * D2R) / 2);
    from.near = this.camera.near;
    const to = makeState(shot);
    const sameFrame = from.target.distanceTo(to.target) < 0.5 && Math.abs(from.yaw - to.yaw) < 1 && Math.abs(from.pitch - to.pitch) < 1;
    const lens = Math.abs(Math.log(Math.tan((from.fov * D2R) / 2) / Math.tan((to.fov * D2R) / 2)));
    const turn = Math.min(1, (Math.abs(((to.yaw - from.yaw + 540) % 360) - 180) + Math.abs(to.pitch - from.pitch)) / 90);
    // a pure lens change on one framing is the KIRO reveal: slow and even. Anything else is a cut
    // that takes long enough to follow: more for a big change of lens or angle.
    const slow = sameFrame;
    // a shot may ask for a long glide instead (the film's prologue: features/story-film.js)
    const dur = shot.glide ?? (slow ? 2.6 : clamp(0.6 + 0.07 * lens + 0.12 * turn, 0.6, 0.9));
    const key = this.keyCamera(shot, this.camera.aspect);
    const cast = this.cast && {
      from: this.cast.capture(new View(this.camera)),
      to: this.cast.arrange(shot, new View(key.cam), key.dist),
    };
    // what each end keeps in front of its target (a flat shot keeps only a pavement's depth)
    from.keep = distOf(from) - from.near;
    to.keep = distOf(to) - to.near;
    // never below the lower of the two camera heights on the way (no frames from under the street)
    const minY = Math.max(0.3, Math.min(this.camera.position.y, key.cam.position.y));
    this.endMove();
    this.move = { kind: "cut", from, to, t: 0, dur: dur * (this.reduced ? 1.4 : 1), ease: ease.inOut, slow, cast, minY, occ: this.occluding(from.target, to.target) };
    this.shot = shot;
    this.hold = null;
    this.onShot?.(shot);
  }

  startHold() {
    const shot = this.shot;
    const still = this.reduced || this.cast?.parked || shot?.explore;
    this.hold = { start: this.time, push: still ? 0 : shot?.push ?? PUSH };
  }

  /** After a resize: take the current story shot again, as it is now framed. */
  refit() {
    if (this.orbit || this.cast?.parked || this.move || !this.shot) return this.apply();
    this.cut(this.shot);
  }

  // ───────────── explore ─────────────

  /**
   * Fly to a shot along a smooth arc (Explore). The cast leaves the stage. Resolves on arrival.
   * @param shot  e.g. buildingShot(b) or overviewShot() from shots.js
   * @param o     { duration: seconds, default 1.2 }
   */
  flyTo(shot, { duration = 1.2 } = {}) {
    this.move?.resolve?.();
    this.cast?.park();
    this.apply();
    const cam = this.camera;
    const to = makeState(shot);
    const key = this.keyCamera(shot, cam.aspect);
    const P0 = cam.position.clone(), P1 = key.cam.position.clone();
    const T0 = this.s.target.clone(), T1 = to.target.clone();
    const roof = this.bounds.max.y;
    // A flat (telephoto) end is reached by a lens change on its own line of sight: the camera
    // stands close in front of the facade with a normal lens, then pulls back while the lens
    // lengthens, the framing held, until the elevation is flat. On the way out it is the reverse.
    // Between those, the flight proper: one smooth curve that climbs to a point high above the
    // middle of the flight on the camera's side (so it rises over the roofs and sees the city),
    // then comes down in front of the next facade.
    const ltQ = Math.log(Math.tan((FQ * D2R) / 2));
    const lt0 = Math.log(Math.tan((cam.fov * D2R) / 2)), lt1 = Math.log(Math.tan((to.fov * D2R) / 2));
    const flat0 = cam.fov < 15, flat1 = to.fov < 15;
    const frameH0 = 2 * P0.distanceTo(T0) * Math.tan((cam.fov * D2R) / 2);
    const dir0 = P0.clone().sub(T0).normalize(), dir1 = P1.clone().sub(T1).normalize();
    const Q0 = flat0 ? T0.clone().addScaledVector(dir0, frameH0 / (2 * Math.tan((FQ * D2R) / 2))) : P0.clone();
    const Q1 = flat1 ? T1.clone().addScaledVector(dir1, to.frameH / (2 * Math.tan((FQ * D2R) / 2))) : P1.clone();
    const M = T0.clone().add(T1).multiplyScalar(0.5);
    const span = Math.hypot(T1.x - T0.x, T1.z - T0.z);
    const level = (P, T) => new THREE.Vector3(P.x - T.x, 0, P.z - T.z).normalize();
    const back = level(Q0, T0).add(level(Q1, T1));
    if (back.lengthSq() < 0.05) back.set(T0.z - T1.z, 0, T1.x - T0.x); // opposite views: watch from the side
    back.normalize();
    const peak = Math.max(roof + 24, span * 0.35 + 30, Math.min(Q0.y, Q1.y));
    const C1 = M.clone().addScaledVector(back, peak * 0.9);
    C1.y = Math.max((peak - 0.57 * (Q0.y + Q1.y) / 2) / 0.43, (Q0.y + Q1.y) / 2); // the curve tops out near `peak`
    const reach1 = Q1.distanceTo(T1);
    const C2 = Q1.clone().addScaledVector(level(Q1, T1), 0.6 * reach1);
    C2.y = Q1.y + 0.5 * Math.max(0, peak - Q1.y);
    // the flight's lens opens toward a normal one over the roofs
    const la = flat0 ? ltQ : lt0, lb = flat1 ? ltQ : lt1;
    const ltMax = Math.max(Math.log(Math.tan(18 * D2R)), la, lb);
    const open = span < 2 ? 0 : Math.max(0, ltMax - (la + lb) / 2);
    // down among the buildings the near plane keeps only the open street before each end's
    // subject (an elevation's `approach`), and at touchdown the shot's own pavement slab
    const keepA = Math.max(P0.distanceTo(T0) - cam.near, this.shot?.approach ?? 0);
    const keep1 = distOf(to) - to.near;
    const keepB = Math.max(keep1, shot.approach ?? 0);
    // how the time splits: lens change out, flight, lens change in
    const z0 = flat0 ? 0.2 : 0, z1 = flat1 ? 0.26 : 0;
    this.endMove();
    const occ = this.occluding(T0, T1);
    return new Promise((resolve) => {
      this.move = {
        kind: "fly", t: 0, dur: Math.max(0.2, duration) * (this.reduced ? 1.3 : 1), occ,
        P0, P1, Q0, Q1, C1, C2, T0, T1, dir0, dir1, frameH0, frameH1: to.frameH,
        lt0, lt1, ltQ, la, lb, open, ltMax, roof, keepA, keepB, keep1, z0, z1, to, resolve,
      };
      this.shot = shot;
      this.hold = null;
      this.onShot?.(shot);
    });
  }

  /**
   * Orbit around `target` (a Vector3 or [x, y, z]; default: what the camera looks at). The camera
   * stays where it is and turns to the new target; the first drag widens a telephoto lens to a
   * normal one, holding the framing.
   */
  enableOrbit(target, { element } = {}) {
    this.attach(element ?? this.element ?? document.getElementById("stage"));
    this.cast?.park();
    const T = target ? (Array.isArray(target) ? new THREE.Vector3().fromArray(target) : new THREE.Vector3().copy(target)) : this.s.target.clone();
    this.orbit = { goal: null, keep: 1, widened: false, boxes: (this.occluders?.() ?? []).map((o) => o.box) };
    this.resetOrbit(T);
    if (this.element) this.element.style.touchAction = "none";
  }

  /** Orbit from where the camera is now, around T; a telephoto keeps its flat look until touched. */
  resetOrbit(T) {
    const o = this.orbit;
    this.aimAt(T);
    o.widened = this.s.fov >= 24;
    o.keep = Math.max(0.5, o.goal.dist - this.s.near); // the near plane stays where it is
  }

  disableOrbit() {
    if (!this.orbit) return;
    this.orbit = null;
    if (this.element) this.element.style.touchAction = "";
  }

  /** Orbit goals that keep the camera where it is, looking at T. */
  aimAt(T) {
    const P = this.camera.position;
    const v = T.clone().sub(P);
    const dist = Math.max(ORBIT.minDist, v.length());
    v.normalize();
    this.orbit.goal = {
      target: T.clone(),
      yaw: THREE.MathUtils.radToDeg(Math.atan2(v.x, -v.z)),
      pitch: THREE.MathUtils.radToDeg(Math.asin(clamp(v.y, -1, 1))),
      dist,
      fov: this.s.fov,
    };
  }

  /**
   * The first touch of the controls: a telephoto lens opens to a normal one, framing held. When
   * the camera is looking at a building, the orbit then turns around the whole building.
   */
  widen() {
    const o = this.orbit;
    if (!o || o.widened) return;
    o.widened = true;
    const g = o.goal;
    const frameH = 2 * g.dist * Math.tan((g.fov * D2R) / 2);
    g.fov = ORBIT.fov;
    g.dist = clamp(frameH / (2 * Math.tan((ORBIT.fov * D2R) / 2)), ORBIT.minDist, ORBIT.maxDist);
    const box = o.boxes.find((b) => b.clone().expandByScalar(3).containsPoint(g.target));
    if (box) {
      const c = box.getCenter(new THREE.Vector3());
      g.target.set(c.x, Math.min(c.y, g.target.y), c.z);
      g.dist = Math.max(g.dist, 0.7 * box.getSize(new THREE.Vector3()).length() + 10);
    }
  }

  /** The user's hand on the controls: a flight in progress stops where it is, a telephoto widens. */
  takeOver() {
    if (!this.orbit) return;
    if (this.move?.kind === "fly") {
      this.move.resolve();
      this.endMove();
      this.startHold();
      this.resetOrbit(this.s.target.clone());
    }
    this.widen();
  }

  /**
   * Keyboard flying (features/fly-keys.js): slide the orbit's target by `v` (world units), the
   * camera keeping its angle. `zoom` scales its distance (rising past the target's ceiling) and
   * `tilt` (degrees) levels it (sinking toward the street once the target is on it). Damped like a
   * drag, and clamped to the city by orbitStep. False when not orbiting.
   */
  nudge(v, { zoom = 1, tilt = 0 } = {}) {
    if (!this.orbit) return false;
    this.takeOver();
    const g = this.orbit.goal;
    g.target.add(v);
    if (zoom !== 1) g.dist = clamp(g.dist * zoom, ORBIT.minDist, ORBIT.maxDist);
    if (tilt) g.pitch = clamp(g.pitch + tilt, ORBIT.minPitch, ORBIT.maxPitch);
    return true;
  }

  /** Pointer input for orbiting, on the canvas. Also tracks `wasDrag` for click handlers. */
  attach(el) {
    if (!el || this.element === el) return;
    this.element = el;
    const pts = new Map();
    let moved = 0, pinch = null;
    const goal = () => this.orbit?.goal;
    const startInput = () => this.takeOver();
    const pan = (dx, dy) => {
      const g = goal();
      const perPx = (2 * g.dist * Math.tan((g.fov * D2R) / 2)) / Math.max(1, el.clientHeight);
      const f = forward(g.yaw, 0), r = new THREE.Vector3(-f.z, 0, f.x);
      const along = perPx / Math.max(0.35, Math.sin(-g.pitch * D2R));
      g.target.addScaledVector(r, -dx * perPx).addScaledVector(f, dy * along);
    };
    const dolly = (k) => {
      const g = goal();
      g.dist = clamp(g.dist * k, ORBIT.minDist, ORBIT.maxDist);
    };
    const span = () => {
      const [a, b] = [...pts.values()];
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) };
    };
    el.addEventListener("pointerdown", (e) => {
      if (pts.size === 0) {
        this.wasDrag = false;
        moved = 0;
      }
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      pinch = pts.size === 2 ? span() : null;
      if (this.orbit) el.setPointerCapture?.(e.pointerId);
    });
    el.addEventListener("pointermove", (e) => {
      const p = pts.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      p.x = e.clientX;
      p.y = e.clientY;
      moved += Math.hypot(dx, dy);
      if (moved > ORBIT.drag) this.wasDrag = true;
      if (!this.orbit || !this.wasDrag) return;
      startInput();
      const g = goal();
      if (pts.size >= 2) {
        const now = span();
        if (pinch) {
          pan(now.x - pinch.x, now.y - pinch.y);
          if (now.d > 1 && pinch.d > 1) dolly(pinch.d / now.d);
        }
        pinch = now;
      } else if (e.buttons & 2 || e.buttons & 4 || e.shiftKey || e.ctrlKey || e.metaKey) {
        pan(dx, dy);
      } else {
        g.yaw -= dx * 0.28;
        g.pitch -= dy * 0.2;
      }
    });
    const up = (e) => {
      pts.delete(e.pointerId);
      pinch = pts.size === 2 ? span() : null;
      if (el.hasPointerCapture?.(e.pointerId)) el.releasePointerCapture(e.pointerId);
    };
    // released anywhere (a press that left the canvas still ends)
    addEventListener("pointerup", up);
    addEventListener("pointercancel", up);
    el.addEventListener("wheel", (e) => {
      if (!this.orbit) return;
      e.preventDefault();
      startInput();
      dolly(Math.exp(clamp(e.deltaY, -120, 120) * 0.0016));
    }, { passive: false });
    el.addEventListener("contextmenu", (e) => this.orbit && e.preventDefault());
  }

  // ───────────── every frame ─────────────

  update(dt) {
    this.time += dt;
    const m = this.move;
    if (m?.kind === "fly") return this.fly(m, dt);
    if (m) return this.cutStep(m, dt);
    if (this.orbit) return this.orbitStep(dt);
    this.apply();
  }

  cutStep(m, dt) {
    m.t = Math.min(1, m.t + dt / m.dur);
    const e = m.ease(m.t);
    const a = m.from, b = m.to;
    this.s.target.lerpVectors(a.target, b.target, e);
    this.s.yaw = lerpAngle(a.yaw, b.yaw, e);
    this.s.pitch = lerp(a.pitch, b.pitch, e);
    this.s.frameH = logLerp(a.frameH, b.frameH, e);
    this.s.fov = fovLerp(a.fov, b.fov, e);
    this.s.clip = b.clip;
    const recs = m.cast && (m.t >= 1 ? m.cast.to : blendCast(m.cast.from, m.cast.to, e));
    // the near plane keeps a slab in front of the target that eases from one end's to the
    // other's, the thinner slab winning for most of the move, so a far camera never flies
    // through the buildings between. The KIRO reveal eases its near plane as a share of the
    // distance, as it always has. Either way the cast is never cut.
    const d = distOf(this.s);
    const w = b.keep > a.keep ? e * e * e : 1 - (1 - e) ** 3;
    let near = m.slow ? d * lerp(a.near / distOf(a), b.near / distOf(b), ease.inOut(m.t)) : d - logLerp(a.keep, b.keep, w);
    if (recs) for (const r of Object.values(recs)) if (r.show) near = Math.min(near, r.z - 0.6);
    // mid-move, never cut the street at the bottom of the frame
    if (!m.slow) near = Math.min(near, 0.92 * groundCap(this.s.target.y - Math.sin(this.s.pitch * D2R) * d, this.s.fov, this.s.pitch));
    this.s.near = m.t >= 1 ? b.near : Math.max(0.2, near);
    this.apply();
    if (recs) this.cast.place(new View(this.camera), recs);
    this.unslice(m);
    if (m.t >= 1) {
      this.endMove();
      this.startHold();
    }
  }

  /** The buildings a move might slice: all but the ones its two ends look at. */
  occluding(T0, T1) {
    const list = this.occluders?.() ?? [];
    const near = (box) => box.clone().expandByScalar(4);
    return list.filter((o) => o.meshes.length && !near(o.box).containsPoint(T0) && !near(o.box).containsPoint(T1));
  }

  /** Hide any building the near plane cuts through this frame (its inside would show), and give
   * back any it no longer cuts. */
  unslice(m) {
    if (!m?.occ?.length) return;
    const cam = this.camera, C = cam.position, near = cam.near;
    const f = new THREE.Vector3();
    cam.getWorldDirection(f);
    for (const o of m.occ) {
      const { min, max } = o.box;
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < 8; i++) {
        const d = ((i & 1 ? max.x : min.x) - C.x) * f.x + ((i & 2 ? max.y : min.y) - C.y) * f.y + ((i & 4 ? max.z : min.z) - C.z) * f.z;
        lo = Math.min(lo, d);
        hi = Math.max(hi, d);
      }
      const cut = near > 1 && lo < near && hi > near;
      if (cut === !!o.hidden) continue;
      o.hidden = cut;
      for (const mesh of o.meshes) {
        if (cut) {
          (o.was ??= new Map()).set(mesh, mesh.visible);
          mesh.visible = false;
        } else if (o.was?.has(mesh)) mesh.visible = o.was.get(mesh);
      }
    }
  }

  /** Finish whatever move is running: everything it hid comes back. */
  endMove() {
    const m = this.move;
    if (!m) return;
    for (const o of m.occ ?? []) {
      if (!o.hidden) continue;
      for (const mesh of o.meshes) if (o.was?.has(mesh)) mesh.visible = o.was.get(mesh);
      o.hidden = false;
    }
    this.move = null;
  }

  fly(m, dt) {
    m.t = Math.min(1, m.t + dt / m.dur);
    if (m.t >= 1) {
      this.s = m.to;
      this.endMove();
      this.startHold();
      this.apply();
      if (this.orbit) this.resetOrbit(this.s.target.clone());
      m.resolve();
      return;
    }
    const tanOf = (lt) => Math.exp(lt);
    let P, T, lt, near;
    if (m.t < m.z0) {
      // out: from the flat elevation, the lens shortens as the camera comes in on its own axis
      const k = ease.smooth(m.t / m.z0);
      lt = lerp(m.lt0, m.ltQ, k);
      T = m.T0.clone();
      const d = m.frameH0 / (2 * tanOf(lt));
      P = T.clone().addScaledVector(m.dir0, d);
      near = d - m.keepA;
    } else if (m.t > 1 - m.z1) {
      // in: the camera pulls back on the shot's axis while the lens lengthens, framing held
      const k = ease.smooth((m.t - (1 - m.z1)) / m.z1);
      lt = lerp(m.ltQ, m.lt1, k);
      T = m.T1.clone();
      const d = m.frameH1 / (2 * tanOf(lt));
      P = T.clone().addScaledVector(m.dir1, d);
      near = d - lerp(m.keepB, m.keep1, k * k);
    } else {
      const e = ease.smooth((m.t - m.z0) / (1 - m.z0 - m.z1));
      const u = 1 - e;
      P = m.Q0.clone().multiplyScalar(u * u * u).addScaledVector(m.C1, 3 * u * u * e).addScaledVector(m.C2, 3 * u * e * e).addScaledVector(m.Q1, e * e * e);
      P.y = Math.max(P.y, 1);
      T = new THREE.Vector3().lerpVectors(m.T0, m.T1, e);
      // Over the roofs the lens opens and the whole city is drawn. Down among the buildings only
      // the open street before the nearer end's subject is, so the camera never shows a building
      // from inside.
      const over = smoothstep(m.roof - 6, m.roof + 14, P.y) * Math.sin(Math.PI * e);
      lt = Math.min(lerp(m.la, m.lb, e) + m.open * over, m.ltMax);
      const v = T.clone().sub(P).normalize();
      const ref = e < 0.5 ? m.T0 : m.T1;
      const nearLow = ref.clone().sub(P).dot(v) - (e < 0.5 ? m.keepA : m.keepB);
      near = lerp(nearLow, 0.25, over);
    }
    const v = T.clone().sub(P);
    const dist = Math.max(0.5, v.length());
    v.normalize();
    const fov = (2 * Math.atan(tanOf(lt))) / D2R;
    if (!Number.isFinite(fov) || !Number.isFinite(P.x + P.y + P.z) || !Number.isFinite(T.x + T.y + T.z)) {
      // a degenerate flight (bounds not settled yet at boot, a zero-length leg): land on the shot
      // rather than hand NaN to the lens and the cutaway's clipping planes
      m.t = 1;
      return this.fly(m, 0);
    }
    Object.assign(this.s, {
      target: T,
      yaw: THREE.MathUtils.radToDeg(Math.atan2(v.x, -v.z)),
      pitch: THREE.MathUtils.radToDeg(Math.asin(clamp(v.y, -1, 1))),
      fov,
      frameH: 2 * dist * Math.tan((fov * D2R) / 2),
      clip: Infinity,
      near: Math.max(0.25, dist * 0.02, near),
    });
    this.apply();
    this.unslice(m);
  }

  orbitStep(dt) {
    const o = this.orbit, g = o.goal, s = this.s;
    // inside the city, above the street, between sensible distances; a flat elevation the user
    // has not touched yet stays exactly as it is
    if (o.widened) this.clampOrbit(g);
    const r = ORBIT.damp;
    s.target.lerp(g.target, 1 - Math.exp(-r * dt));
    s.yaw = lerpAngle(s.yaw, g.yaw, 1 - Math.exp(-r * dt));
    s.pitch = damp(s.pitch, g.pitch, r, dt);
    s.fov = damp(s.fov, g.fov, r * 0.6, dt);
    const d = Math.exp(damp(Math.log(this.distance()), Math.log(g.dist), r, dt));
    s.frameH = 2 * d * Math.tan((s.fov * D2R) / 2);
    s.clip = Infinity;
    // a flat elevation's slab of pavement opens out into the whole street as the lens widens
    o.keep = o.widened ? damp(o.keep, d, 5, dt) : Math.min(o.keep, d);
    s.near = Math.max(0.25, d * 0.02, d - o.keep);
    this.apply();
  }

  clampOrbit(g) {
    g.target.x = clamp(g.target.x, this.bounds.min.x, this.bounds.max.x);
    g.target.z = clamp(g.target.z, this.bounds.min.z, this.bounds.max.z);
    g.target.y = clamp(g.target.y, 0, 40);
    g.dist = clamp(g.dist, ORBIT.minDist, ORBIT.maxDist);
    const maxPitch = -THREE.MathUtils.radToDeg(Math.asin(clamp((2 - g.target.y) / g.dist, -1, 1)));
    g.pitch = clamp(g.pitch, ORBIT.minPitch, Math.min(ORBIT.maxPitch, maxPitch));
    // the camera itself stays over the city: pull it in along its line of sight if it would leave
    const room = this.bounds.clone().expandByVector(new THREE.Vector3(40, 0, 40));
    for (let i = 0; i < 40; i++) {
      const c = g.target.clone().addScaledVector(forward(g.yaw, g.pitch), -g.dist);
      if ((c.x > room.min.x && c.x < room.max.x && c.z > room.min.z && c.z < room.max.z) || g.dist <= ORBIT.minDist) break;
      g.dist = Math.max(ORBIT.minDist, g.dist * 0.94);
    }
    // and never inside a building: over one, it rises above the roof (it looks down more steeply)
    for (let i = 0; i < 4; i++) {
      const c = g.target.clone().addScaledVector(forward(g.yaw, g.pitch), -g.dist);
      const box = this.orbit.boxes.find((b) => c.x > b.min.x - 1.5 && c.x < b.max.x + 1.5 && c.z > b.min.z - 1.5 && c.z < b.max.z + 1.5 && c.y < b.max.y + 2);
      if (!box) break;
      const rise = box.max.y + 2.5 - g.target.y;
      if (rise >= g.dist * 0.97) g.dist = Math.min(ORBIT.maxDist, rise / 0.9);
      g.pitch = Math.max(ORBIT.minPitch, Math.min(g.pitch, -THREE.MathUtils.radToDeg(Math.asin(clamp(rise / g.dist, -1, 1)))));
    }
  }

  /** How far the hold's push has tightened the framing (0 at the start of the hold). */
  pushed() {
    const h = this.hold;
    if (!h || !h.push) return 0;
    const t = this.time - h.start;
    return (h.push * (1 - Math.exp(-t / TAU))) / (1 - Math.exp(-HOLD / TAU));
  }

  apply() {
    const s = this.s, cam = this.camera;
    const d = this.distance();
    const f = forward(s.yaw, s.pitch);
    cam.position.copy(s.target).addScaledVector(f, -d);
    if (this.move?.minY) cam.position.y = Math.max(cam.position.y, this.move.minY);
    if (this.orbit) cam.position.y = Math.max(cam.position.y, 1.5);
    cam.up.set(0, 1, 0);
    cam.lookAt(cam.position.clone().add(f)); // yaw and pitch only: never any roll
    // the push is a slow zoom from a still camera: the cast, which stands still in the world,
    // stays composed exactly where the cut left it
    const k = this.move || this.orbit ? 0 : this.pushed();
    cam.fov = (2 * Math.atan(Math.tan((s.fov * D2R) / 2) * (1 - k))) / D2R;
    cam.near = s.near;
    cam.far = d + 1400;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld(true);
  }

  /** A throwaway camera at a shot's final viewpoint (for anamorphic placement and the cast). */
  keyCamera(shot, aspect) {
    const st = makeState(shot);
    const d = distOf(st);
    const cam = new THREE.PerspectiveCamera(st.fov, aspect, st.near, d + 1400);
    cam.position.copy(st.target).addScaledVector(forward(st.yaw, st.pitch), -d);
    cam.lookAt(st.target);
    cam.updateMatrixWorld(true);
    cam.updateProjectionMatrix();
    return { cam, dist: d };
  }
}

/** A flat, front-on elevation of a facade frame, centred on a point of it. */
export function elevation(frame, { u = 0, v, frameH, w = 0, fov = 3.4, clip = 3.2, name, cast } = {}) {
  const t = frame.toWorld(u, v ?? frame.height * 0.45, w);
  return {
    name,
    target: t.toArray(),
    yaw: frame.yaw,
    pitch: 0,
    frameH: frameH ?? frame.height * 1.3,
    fov,
    clip,
    // the cast stands at the front of the kept slab, so nothing on the pavement hides it
    cast: { flat: true, gap: clip - 0.8, ...cast },
  };
}

/** A shot described from the camera: where it stands, where it looks, the lens, and the distance to its subject. */
export function eye(pos, yaw, pitch, fov, { dist = 20, ...rest } = {}) {
  const f = forward(yaw, pitch);
  return {
    target: [pos[0] + f.x * dist, pos[1] + f.y * dist, pos[2] + f.z * dist],
    yaw,
    pitch,
    fov,
    frameH: 2 * dist * Math.tan((fov * D2R) / 2),
    ...rest,
  };
}
