/*
 * The street clock is the context meter (feature-clock.js), and it answers a click. In Explore or the
 * Story, the pointer over the clock lifts it (and nothing behind it).
 *
 * In Explore a click flies to the flat elevation of its dial and reads the live context in the band,
 * `band.clock(read)`:
 *
 *   read = {
 *     meter,        // % of the context window in use, or null while the ledger carries no meter
 *     threshold,    // % at which Kiro compacts: midnight on the dial
 *     time,         // what the hands say: "11:52 pm"
 *     atRisk,       // [{ id, folder, text, band: "lost" | "weak", risk, reasons }] from the forecast
 *                   //   (ctx.risk, blackout/src/forecast.mjs; a heuristic), likeliest first
 *     last,         // the last compaction: { at, kept, weak, lost, restored }, or null
 *     compactions,  // how many so far
 *     session,      // "live" | "demo" | "scripted"
 *     updatedAt,    // the ledger's
 *   }
 *
 * Esc, the band's Back, or a click on a building leaves the clock. While the read is up it follows the
 * ledger as it changes.
 *
 * In the Story the band is the subtitles, so a click pauses the Story on the clock's own shot and pins
 * the scripted session's read as one of the Story's paper notes (features/story-notes.js). Play goes
 * back to the script where it paused.
 *
 * main.js's picking only knows folders, so a click on the clock would also open the building behind
 * it: this module listens on the canvas in the capture phase, before main.js, room-zoom and the rest,
 * and marks the press as a drag (director.wasDrag), which their click handlers stay out of. While the
 * pointer is on the clock it keeps hover moves to itself and clears main.js's hover once.
 */
import { clockShot } from "../feature-clock.js";
import { story } from "../demo.js";
import { storyNotes } from "./story-notes.js";

const and = (ids) => (ids.length < 2 ? ids.join("") : `${ids.slice(0, -1).join(", ")} and ${ids.at(-1)}`);

export function create(ctx) {
  const { THREE, canvas, camera, director, city } = ctx;
  const clock = city?.clock;
  if (!clock?.hit || !canvas || !director?.flyTo) return null;

  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  let over = false, down = null, open = null, warned = false, faking = false, last = null;

  const live = () => ctx.tab === "explore" || ctx.tab === "story";
  const shown = (o) => {
    for (let x = o; x; x = x.parent) if (!x.visible) return false;
    return true;
  };

  /** Is the clock the nearest thing under the pointer (a building in front of it wins)? */
  function onClock(e) {
    const r = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    ray.near = camera.near; // a flat shot's near plane cuts away what stands before the subject
    ray.far = camera.far;
    const d = clock.hit(ray);
    if (d == null) return false;
    const meshes = ctx.world?.meshes ?? [];
    const b = ray.intersectObjects(meshes, false).find((h) => shown(h.object));
    return !b || b.distance >= d;
  }

  function hover(on) {
    if (on === over) return;
    over = on;
    clock.setHover(on);
    canvas.style.cursor = on ? "pointer" : ctx.tab === "story" ? "" : ctx.hover ? "pointer" : "grab";
  }

  function read() {
    const l = ctx.ledger;
    const comps = Array.isArray(l?.compactions) ? l.compactions : [];
    const atRisk = (ctx.risk?.rules ?? [])
      .filter((r) => r.band === "lost" || r.band === "weak")
      .sort((a, b) => b.risk - a.risk)
      .map(({ id, folder, text, band, risk, reasons }) => ({ id, folder, text, band, risk, reasons }));
    return {
      meter: Number.isFinite(l?.meter) ? l.meter : null,
      threshold: clock.threshold,
      time: clock.timeText(),
      atRisk,
      last: ctx.ix?.last ?? comps.at(-1) ?? null,
      compactions: comps.length,
      session: l?.scripted ? "scripted" : l?.demo ? "demo" : "live",
      updatedAt: l?.updatedAt ?? null,
    };
  }

  /** The Story's read, from the script's state, as a note: short, and in the Story's own words. */
  function storyRead(s) {
    const meter = Number.isFinite(s?.meter) ? s.meter : 0;
    const ids = (st) => Object.entries(s?.rules ?? {}).filter(([, v]) => v === st).map(([k]) => k).sort();
    const parts = [`${meter}% used, ${clock.timeText()}. Kiro compacts at ${clock.threshold}%.`];
    if (s?.blackout) parts.push("It is compacting now.");
    else if (s?.day >= 1) {
      const lost = ids("lost"), weak = ids("weak"), back = ids("restored");
      parts.push("One compaction so far.");
      if (lost.length) parts.push(`${and(lost)} dropped.`);
      if (back.length) parts.push(`${and(back)} put back.`);
      if (weak.length) parts.push(`${and(weak)} weakened.`);
    } else if (s?.atRisk?.length) parts.push(`At risk now: ${and(s.atRisk)}.`);
    parts.push("Play to go on.");
    return { at: "tl", head: "CONTEXT", label: `${meter}%`, text: parts.join(" ") };
  }

  function showRead() {
    if (typeof ctx.band?.clock === "function") ctx.band.clock({ ...read(), onClose: () => ctx.overview() });
    else if (!warned) {
      warned = true;
      console.info("clock-click: band.clock(read) is not there yet; the clock flies but the band keeps its text");
    }
  }

  function select() {
    if (ctx.tab === "story") {
      // the Story stays the Story: pause on the clock's own shot, its read pinned as a note
      story.player?.lookAside(ctx.shots.clock);
      storyNotes.pin(storyRead(last));
      hover(false);
      return;
    }
    if (ctx.selected) ctx.overview(); // close the open building first
    const shot = { ...clockShot(clock, Math.max(camera.aspect, 0.6)), id: "clock:explore", explore: true, approach: 14, push: 0 };
    open = shot;
    director.flyTo(shot, { duration: 1.3 });
    if (!director.orbit) director.enableOrbit(new THREE.Vector3().fromArray(shot.target));
    hover(false);
    showRead();
  }

  // capture phase: ahead of main.js's picking and every feature's bubbling listener
  canvas.addEventListener("pointermove", (e) => {
    if (!live() || e.buttons) return;
    const on = onClock(e);
    hover(on);
    if (!on) return;
    // the clock is in front: no building behind it lights up, and no room is outlined
    e.stopImmediatePropagation();
    if (ctx.hover && ctx.tab === "explore") {
      // main.js clears its hover on a pointerleave; ours is not a real one
      faking = true;
      canvas.dispatchEvent(new PointerEvent("pointerleave"));
      faking = false;
    }
  }, { capture: true });
  canvas.addEventListener("pointerleave", () => faking || hover(false));
  canvas.addEventListener("pointerdown", (e) => (down = { x: e.clientX, y: e.clientY, b: e.button }), { capture: true });
  canvas.addEventListener("pointerup", (e) => {
    const d = down;
    down = null;
    if (!live() || !d || d.b !== 0 || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5 || director.wasDrag) return;
    if (!onClock(e)) return;
    director.wasDrag = true; // main.js and room-zoom treat the press as a drag and stay out
    select();
  }, { capture: true });
  addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !open || ctx.tab !== "explore" || ctx.selected) return;
    e.stopImmediatePropagation();
    open = null;
    ctx.overview();
  }, { capture: true });

  return {
    update(state) {
      if (ctx.tab === "story") last = state;
      // a flight to a building or the overview leaves the clock
      if (open && (director.shot !== open || ctx.selected || ctx.tab !== "explore")) open = null;
    },
    onLedger() {
      if (open && !ctx.hover) showRead();
    },
    /** For main.js's restBand (a proposed hook): while the clock is open, the band at rest is its read. */
    restBand(view) {
      if (!open || view !== "explore" || ctx.selected) return false;
      showRead();
      return true;
    },
    onTab(name) {
      if (name !== "explore") open = null;
      if (name !== "explore" && name !== "story") hover(false);
    },
  };
}
