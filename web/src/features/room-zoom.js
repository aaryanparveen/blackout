/*
 * Look closer (CONTRACTS 2g): in an opened building, the room under the pointer is outlined in
 * candlelight; a click flies the camera in to frame that room, and the band reads it (a notice:
 * band.rule(id); the lobby: the building; a workroom: band.room(...) when the band has it, else the
 * building). Esc goes back to the whole building, and so does a click on the building outside its
 * rooms (main.js's own building click).
 *
 * A click on a room must not also be main.js's building click (which would fly back out): this
 * module's canvas pointerup listener is registered before main.js's (features are created first),
 * and marks the press as a drag (director.wasDrag), which main.js's click handler ignores.
 */
import * as THREE from "three";
import { elevation } from "../director.js";
import { buildingShot } from "../shots.js";

const CANDLE = new THREE.Color("#ffc861");
const RIM = 0.07; // the outline's width, metres

/** a rectangular outline w × h (metres), its inner edge on the room's opening */
function outline(w, h) {
  const s = new THREE.Shape();
  const W = w / 2 + RIM, H = h / 2 + RIM;
  s.moveTo(-W, -H).lineTo(W, -H).lineTo(W, H).lineTo(-W, H).closePath();
  const hole = new THREE.Path();
  hole.moveTo(-w / 2, -h / 2).lineTo(-w / 2, h / 2).lineTo(w / 2, h / 2).lineTo(w / 2, -h / 2).closePath();
  s.holes.push(hole);
  return new THREE.ShapeGeometry(s);
}

export function create(ctx) {
  const { canvas, camera, director, city } = ctx;
  if (!canvas || !camera || !director?.flyTo || !city) return null;
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const mat = new THREE.MeshBasicMaterial({ color: CANDLE, transparent: true, opacity: 0, depthWrite: false });
  const ring = new THREE.Mesh(new THREE.BufferGeometry(), mat);
  ring.renderOrder = 4;
  ring.matrixAutoUpdate = false;
  ring.visible = false;
  let hover = null; // { b, room }: the room under the pointer
  let zoom = null; //  { b, room }: the room the camera flew to
  let pointer = null, down = null, ringFor = null;

  /** the building whose cutaway is open in Explore, or null */
  function opened() {
    if (ctx.tab !== "explore" || !ctx.selected) return null;
    const b = city.buildings.get(ctx.selected);
    return b?.interior && !b.interior.disposed && b.cut > 0.6 ? b : null;
  }

  /** the room under a pointer event in the opened building */
  function roomAt(e) {
    const b = opened();
    if (!b) return null;
    const r = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const walls = b.interior.rooms.map((x) => x.nodes[0]).filter(Boolean);
    const hit = ray.intersectObjects(walls, false)[0];
    const room = hit && b.interior.rooms.find((x) => x.nodes[0] === hit.object);
    return room && room.mat ? { b, room } : null;
  }

  /** the band reads the room */
  function read({ b, room }) {
    const band = ctx.band;
    if (!band) return;
    if (room.kind === "rule" && room.rule?.id && typeof band.rule === "function") return band.rule(room.rule.id);
    if (room.kind === "file" && typeof band.room === "function") {
      return band.room({ path: b.path, file: room.key, name: room.name, lines: room.lines, inContext: !!city.ledgerFiles?.[room.key] });
    }
    band.building?.(b.path, { selected: true });
  }

  /** fly in to frame one room, its opening filling most of the picture */
  function closer(hit) {
    const { b, room } = hit;
    const face = b.layout?.face ?? b.frame;
    const aspect = Math.max(camera.aspect, 0.6);
    const w = 2 * room.hw, h = room.H;
    const frameH = Math.max(h * 1.45, (w + 1.4) / aspect);
    const whole = buildingShot(b); // the building's own framing: how much pavement it keeps
    const shot = elevation(face, { u: room.cx, v: room.cy, frameH, clip: whole.clip, name: `${b.path} · room` });
    Object.assign(shot, { id: `room:${b.path}:${room.index}`, approach: whole.approach, push: 0, explore: true });
    director.flyTo(shot, { duration: ctx.reduced ? 0.01 : 1.0 });
    if (!director.orbit) director.enableOrbit?.(new THREE.Vector3().fromArray(shot.target));
    zoom = hit;
    hover = null;
    read(hit);
  }

  /** back to the whole building (main.js's focus: its shot and its band) */
  function back() {
    const path = zoom?.b.path;
    zoom = null;
    if (path && city.buildings.get(path)) ctx.focus(path);
  }

  canvas.addEventListener("pointermove", (e) => {
    pointer = e.buttons ? null : e;
  });
  canvas.addEventListener("pointerleave", () => {
    pointer = null;
    hover = null;
  });
  canvas.addEventListener("pointerdown", (e) => (down = { x: e.clientX, y: e.clientY, b: e.button }));
  // registered before main.js's click handler: a click on a room is ours
  canvas.addEventListener("pointerup", (e) => {
    const d = down;
    down = null;
    if (!d || d.b !== 0 || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5 || director.wasDrag) return;
    const hit = roomAt(e);
    if (!hit) {
      zoom = null; // main.js takes it: another building, or this one again (back to the whole of it)
      return;
    }
    director.wasDrag = true; // main.js's click handler treats the press as a drag and stays out
    if (zoom && zoom.room === hit.room) return;
    closer(hit);
  });
  addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "Escape" || !zoom || ctx.tab !== "explore") return;
      // ours before main.js's Escape (which would leave the building for the whole city)
      e.stopImmediatePropagation();
      e.preventDefault();
      back();
    },
    { capture: true }
  );

  return {
    update(state, dt, time) {
      const b = opened();
      if (!b || (zoom && zoom.b !== b)) zoom = null;
      if (pointer && !zoom) hover = roomAt(pointer);
      if (!b) hover = null;
      pointer = null;
      // the outline: on the room under the pointer, never on the one the camera is in
      const want = hover && !zoom && hover.room.it === b?.interior ? hover : null;
      if (want && ringFor !== want.room) {
        const { room } = want;
        ring.geometry.dispose();
        ring.geometry = outline(2 * room.hw + 0.3, room.H + 0.2);
        ring.matrix.makeTranslation(room.cx, room.y0 + room.H / 2, 0.08);
        want.b.interior.group.add(ring);
        ringFor = room;
      }
      if (!want) ringFor = null;
      const target = want ? 0.55 + 0.15 * Math.sin(time * 3) : 0;
      mat.opacity += (target - mat.opacity) * Math.min(1, dt * 10);
      ring.visible = mat.opacity > 0.02 && !!ring.parent;
    },
    onTab() {
      zoom = null;
      hover = null;
    },
  };
}
