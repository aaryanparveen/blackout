import * as THREE from "three";
import { toon, flat, INK } from "./materials.js";

/*
 * The midnight clock: the context meter, standing in the street as a Victorian post clock.
 *
 * One turn of the hour hand is one context window. Noon is a fresh session; midnight is the
 * compaction threshold. The hour from eleven to twelve is painted red (the eleventh hour), the
 * twelve is a red moon, and a window in the dial shows the exact percentage. The hands only ever
 * move forward: when a compaction empties the context, they sweep through midnight into the next
 * day instead of running back. While the compaction runs (state.blackout) they hold at twelve and
 * the dial pulses red three times, in step with the bell in feature-sound.js. From ten o'clock, if
 * the forecast names rules the summary is likely to lose, a plate drops open under the dial:
 * AT RISK  R3  R5. The warning comes before the loss.
 *
 *   import { createClock, clockShot } from "./feature-clock.js";
 *   const clock = createClock({ threshold: 85 });   // % of the window at which compaction fires
 *                                                    // (also: at, yaw, scale)
 *   scene.add(clock.group);                          // stands at CLOCK_SPOT by default
 *   clock.place([x, 0, z], yawDeg);                  // or anywhere else on the pavement
 *   clock.update(state, dt);                         // every frame; reads state.meter, .blackout, .night,
 *                                                    // and .atRisk (["R3","R5"]) or .forecast (forecast.mjs)
 *   shots.clock = clockShot(clock, camera.aspect);   // a flat telephoto elevation of the dial
 *   Object.assign(shots, clockShots(clock, aspect)); // the Story's three: clock, clock-worm, clock-high
 *   clock.setHover(true);                            // lifts the iron and brass (features/clock-click.js)
 *   clock.hit(raycaster) → distance | null           // where a ray meets the clock, if it does
 *   clock.timeText()                                  // what the hands say: "11:52 pm"
 *
 * In the Story, state.day (0 before the compaction, 1 after) pins which turn of the dial the meter is
 * on, so a seek backwards snaps the hands instead of sweeping them through another day.
 *
 * Every mesh carries userData.building = "clock", so a raycast hit can tell it apart.
 */

// the pavement on the left of the crossing, in front of lib/core, facing back up the street
export const CLOCK_SPOT = { at: [-9.5, 0, -12.5], yaw: 0 };
export const TOLL_GAP = 0.95; // seconds between the three strikes at midnight (feature-sound.js matches)

const PAPER = "#f3e7d3";
const RED = "#e0261c";
const INK_CSS = "#0b0610";
const LACQUER = new THREE.Color("#2a1b3d"); // painted cast iron, the city's violet-black
const BRASS = new THREE.Color("#d9772b"); // the pumpkin orange of the signs
const FACE_DAY = new THREE.Color(1.12, 1.06, 0.96); // a lit dial: a touch over 1 so bloom catches it
const FACE_NIGHT = new THREE.Color(1.5, 0.42, 0.3); // red-lit under the moon
const FACE_STRIKE = new THREE.Color(2.4, 0.3, 0.2);
const HOVER = new THREE.Color(0x3a1c08); // a warm lift under the pointer, as the buildings get (ui/world.js)

const R = 0.78; // dial radius, metres
const HEAD_Y = 4.35; // centre of the dial above the pavement
const DRUM = 0.38; // depth of the clock head

/** Draw the dial: ticks, the red eleventh hour, the moon at twelve, the maker's name, a % window. */
function drawDial(ctx, size, pct) {
  const c = size / 2, r = size * 0.48;
  ctx.clearRect(0, 0, size, size);
  ctx.save();
  ctx.translate(c, c);

  ctx.fillStyle = PAPER;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();

  // the eleventh hour: from 11 to 12, an annular band in moon red
  const a0 = -Math.PI / 2 - Math.PI / 6, a1 = -Math.PI / 2;
  ctx.fillStyle = RED;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.94, a0, a1);
  ctx.arc(0, 0, r * 0.7, a1, a0, true);
  ctx.closePath();
  ctx.fill();

  // minute ticks, then hour ticks; the twelve is a moon instead of a tick
  ctx.fillStyle = INK_CSS;
  for (let i = 0; i < 60; i++) {
    if (i % 5 === 0) continue;
    ctx.save();
    ctx.rotate((i / 60) * Math.PI * 2);
    ctx.fillRect(-size * 0.0035, -r * 0.93, size * 0.007, r * 0.06);
    ctx.restore();
  }
  for (let i = 1; i < 12; i++) {
    ctx.save();
    ctx.rotate((i / 12) * Math.PI * 2);
    ctx.fillStyle = i === 11 ? PAPER : INK_CSS; // the 11 sits on the red band: paper on red
    ctx.fillRect(-size * 0.011, -r * 0.93, size * 0.022, r * 0.17);
    ctx.restore();
  }
  ctx.fillStyle = PAPER;
  ctx.beginPath();
  ctx.arc(0, -r * 0.82, r * 0.085, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = RED;
  ctx.beginPath();
  ctx.arc(0, -r * 0.82, r * 0.07, 0, Math.PI * 2);
  ctx.fill();

  // 3, 6, 9 in the display face
  ctx.fillStyle = INK_CSS;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `400 ${Math.round(size * 0.1)}px "Dela Gothic One", "Zen Kaku Gothic New", sans-serif`;
  ctx.fillText("3", r * 0.58, 0);
  ctx.fillText("9", -r * 0.58, 0);
  ctx.fillText("6", 0, r * 0.6);

  // the maker's name, as a clockmaker would sign the dial
  ctx.font = `700 ${Math.round(size * 0.05)}px "Zen Kaku Gothic New", sans-serif`;
  if ("letterSpacing" in ctx) ctx.letterSpacing = `${Math.round(size * 0.012)}px`;
  ctx.fillText("CONTEXT", 0, -r * 0.36);
  if ("letterSpacing" in ctx) ctx.letterSpacing = "0px";

  // the date window: the exact share of the context window in use
  const w = r * 0.5, h = r * 0.2, y = r * 0.3;
  ctx.fillStyle = INK_CSS;
  ctx.beginPath();
  ctx.roundRect?.(-w / 2, y - h / 2, w, h, h * 0.18) ?? ctx.rect(-w / 2, y - h / 2, w, h);
  ctx.fill();
  ctx.fillStyle = pct >= 0 ? PAPER : RED;
  ctx.font = `400 ${Math.round(h * 0.72)}px "Dela Gothic One", sans-serif`;
  ctx.fillText(pct >= 0 ? `${pct}%` : "--", 0, y + h * 0.04);

  // the bezel line
  ctx.strokeStyle = INK_CSS;
  ctx.lineWidth = size * 0.012;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.985, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function handGeometry(len, width, tail) {
  const s = new THREE.Shape();
  s.moveTo(-width / 2, -tail);
  s.lineTo(width / 2, -tail);
  s.lineTo(width * 0.36, len * 0.84);
  s.lineTo(0, len);
  s.lineTo(-width * 0.36, len * 0.84);
  s.closePath();
  return new THREE.ExtrudeGeometry(s, { depth: 0.03, bevelEnabled: false });
}

/** Rule ids at risk, from state.atRisk (["R3", "R5"]) or a forecast object (state.forecast). */
function atRiskOf(state) {
  if (Array.isArray(state?.atRisk)) return state.atRisk;
  if (Array.isArray(state?.forecast?.atRisk)) return state.forecast.atRisk.filter((id) => state.forecast.rules?.find((r) => r.id === id)?.band === "lost");
  return [];
}

/** Builds the clock. All options are optional. */
export function createClock({ threshold = 85, at = CLOCK_SPOT.at, yaw = CLOCK_SPOT.yaw, scale = 1.2 } = {}) {
  const group = new THREE.Group();
  group.name = "Feature_Clock";
  group.scale.setScalar(scale); // 1 is a 5 m street clock; the city's poles are 13 m

  const iron = toon(LACQUER.clone());
  const brass = toon(BRASS.clone());
  const ink = flat(INK.clone());

  const add = (geo, mat, x, y, z, parent = group) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    parent.add(m);
    return m;
  };

  // plinth, column, collars, neck: octagonal, like the painted city's faceted props
  add(new THREE.CylinderGeometry(0.46, 0.58, 0.34, 8), iron, 0, 0.17, 0);
  add(new THREE.CylinderGeometry(0.3, 0.4, 0.4, 8), iron, 0, 0.54, 0);
  add(new THREE.CylinderGeometry(0.34, 0.34, 0.08, 8), brass, 0, 0.78, 0);
  add(new THREE.CylinderGeometry(0.13, 0.17, 2.6, 12), iron, 0, 2.08, 0);
  add(new THREE.CylinderGeometry(0.2, 0.2, 0.07, 12), brass, 0, 3.0, 0);
  // the neck flares up to the drum, narrower than the drum's depth so it never crosses a dial
  const drumBottom = HEAD_Y - R - 0.07;
  add(new THREE.CylinderGeometry(0.17, 0.12, drumBottom - 3.02, 12), iron, 0, (drumBottom + 3.02) / 2, 0);

  // the head: a drum with a dial on each side
  const head = new THREE.Group();
  head.position.y = HEAD_Y;
  group.add(head);
  const drum = add(new THREE.CylinderGeometry(R + 0.07, R + 0.07, DRUM, 40), iron, 0, 0, 0, head);
  drum.rotation.x = Math.PI / 2;
  // the cap: a small dome and a spire with a lamp at its tip
  add(new THREE.SphereGeometry(0.3, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), iron, 0, R + 0.04, 0, head);
  add(new THREE.ConeGeometry(0.07, 0.5, 8), iron, 0, R + 0.5, 0, head);
  const lamp = add(new THREE.SphereGeometry(0.075, 12, 8), flat(new THREE.Color(1.6, 0.62, 0.12)), 0, R + 0.78, 0, head);

  const SIZE = 512;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext("2d");
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const faceMat = flat(FACE_DAY.clone(), { map: tex });
  let shownPct = null;
  const redraw = (pct) => {
    shownPct = pct;
    drawDial(ctx, SIZE, pct);
    tex.needsUpdate = true;
  };
  redraw(0);

  const hands = [];
  const hourGeo = handGeometry(R * 0.52, 0.1, 0.1);
  const minuteGeo = handGeometry(R * 0.82, 0.065, 0.13);
  for (const side of [1, -1]) {
    const face = new THREE.Group();
    face.rotation.y = side > 0 ? 0 : Math.PI;
    face.position.z = 0; // the drum is centred; each dial sits on its own side
    head.add(face);
    const dial = add(new THREE.CircleGeometry(R * 0.96, 48), faceMat, 0, 0, DRUM / 2 + 0.004, face);
    dial.userData.dial = true;
    const bezel = add(new THREE.TorusGeometry(R * 0.985, 0.055, 6, 48), brass, 0, 0, DRUM / 2 + 0.01, face);
    bezel.userData.bezel = true;
    const hour = add(hourGeo, ink, 0, 0, DRUM / 2 + 0.03, face);
    const minute = add(minuteGeo, ink, 0, 0, DRUM / 2 + 0.065, face);
    add(new THREE.CylinderGeometry(0.06, 0.06, 0.09, 12), brass, 0, 0, DRUM / 2 + 0.07, face).rotation.x = Math.PI / 2;
    hands.push({ hour, minute });
  }

  // the warning plate: before midnight it drops open under the dial and names the rules the
  // forecast (blackout/src/forecast.mjs) expects the summary to lose. One on each side of the post.
  const PW = 1.25, PH = 0.42;
  const plateCanvas = document.createElement("canvas");
  plateCanvas.width = 512;
  plateCanvas.height = Math.round((512 * PH) / PW);
  const pctx = plateCanvas.getContext("2d");
  const plateTex = new THREE.CanvasTexture(plateCanvas);
  plateTex.colorSpace = THREE.SRGBColorSpace;
  const plateMat = flat(new THREE.Color(1.05, 1.0, 0.92), { map: plateTex });
  let plateText = null;
  const drawPlate = (ids) => {
    plateText = ids.join(" ");
    const w = plateCanvas.width, h = plateCanvas.height;
    pctx.fillStyle = PAPER;
    pctx.fillRect(0, 0, w, h);
    pctx.strokeStyle = INK_CSS;
    pctx.lineWidth = 10;
    pctx.strokeRect(5, 5, w - 10, h - 10);
    pctx.textAlign = "center";
    pctx.textBaseline = "middle";
    pctx.fillStyle = INK_CSS;
    pctx.font = `700 ${Math.round(h * 0.2)}px "Zen Kaku Gothic New", sans-serif`;
    if ("letterSpacing" in pctx) pctx.letterSpacing = "6px";
    pctx.fillText("AT RISK", w / 2, h * 0.27);
    if ("letterSpacing" in pctx) pctx.letterSpacing = "0px";
    pctx.fillStyle = RED;
    const label = ids.length > 4 ? `${ids.slice(0, 3).join("  ")}  +${ids.length - 3}` : ids.join("  ");
    pctx.font = `400 ${Math.round(h * 0.4)}px "Dela Gothic One", sans-serif`;
    pctx.fillText(label, w / 2, h * 0.65, w * 0.9);
    plateTex.needsUpdate = true;
  };
  const plates = [];
  for (const side of [1, -1]) {
    const hinge = new THREE.Group(); // hinged along its top edge, under the collar
    hinge.position.set(0, 2.92, side * 0.2);
    hinge.rotation.y = side > 0 ? 0 : Math.PI;
    group.add(hinge);
    const board = add(new THREE.BoxGeometry(PW + 0.06, PH + 0.06, 0.04), iron, 0, -PH / 2 - 0.05, 0, hinge);
    add(new THREE.PlaneGeometry(PW, PH), plateMat, 0, 0, 0.021, board);
    hinge.visible = false;
    plates.push(hinge);
  }

  // the dial and the plate use the page's own faces: draw them again once those have loaded
  const fontsLoaded = Promise.all([
    document.fonts?.load?.('400 40px "Dela Gothic One"'),
    document.fonts?.load?.('700 40px "Zen Kaku Gothic New"'),
  ]).catch(() => {});
  fontsLoaded.then(() => {
    redraw(shownPct ?? 0);
    if (plateText) drawPlate(plateText.split(" "));
  });

  const meshes = [];
  group.traverse((o) => {
    if (o.isMesh) {
      o.userData.building = "clock";
      o.castShadow = true;
      o.receiveShadow = true;
      meshes.push(o);
    }
  });
  const bounds = new THREE.Sphere();
  const lifted = [iron, brass];

  // ── state ───────────────────────────────────────────────────────────────────────────────
  // `turns` counts context windows: 0.5 is half full, 1.0 the first midnight, 1.26 the next day
  const st = { turns: 0, target: 0, strike: -1, wasBlackout: false, held: false, plate: 0, hover: 0, hoverWant: 0 };

  function aim(state) {
    const meter = Number.isFinite(state?.meter) ? state.meter : null;
    if (Number.isFinite(state?.day)) {
      // the Story says which turn it is on: midnight at the end of the day before, else the meter
      if (state.blackout) return state.day;
      return meter == null ? st.target : state.day + THREE.MathUtils.clamp(meter / threshold, 0, 0.999);
    }
    if (state?.blackout) {
      // compaction: midnight. Go to the next twelve, or stay on it
      return Math.ceil(st.turns - 1e-3);
    }
    if (meter == null) return st.target;
    const r = THREE.MathUtils.clamp(meter / threshold, 0, 0.999);
    let t = Math.floor(st.turns) + r;
    // a small step back is a rounding wobble: hold. Anything bigger means a new window: go forward
    if (t < st.turns - 0.02) t += 1;
    else if (t < st.turns) t = st.turns;
    return t;
  }

  function update(state = {}, dt = 1 / 60) {
    st.target = aim(state);
    // a Story seek backwards (or a jump of more than a turn) is a jump in time: no sweep
    if (Number.isFinite(state?.day) && (st.target < st.turns - 1e-3 || st.target - st.turns > 1)) st.turns = st.target;
    // sweep: fast enough that a jump of a quarter turn takes ~0.6 s, and never backwards
    const gap = st.target - st.turns;
    if (gap > 0) {
      const step = Math.max(gap * (1 - Math.exp(-dt * 5)), Math.min(gap, dt * 0.05));
      st.turns += Math.min(gap, step, dt * 1.6);
    }
    const hourA = (st.turns % 1) * Math.PI * 2;
    const minA = ((st.turns * 12) % 1) * Math.PI * 2;
    for (const h of hands) {
      h.hour.rotation.z = -hourA;
      h.minute.rotation.z = -minA;
    }

    // the window shows what the hands show
    // ("--" while compacting, and while there is no reading: Explore before the ledger has a meter)
    const pct = state?.blackout || !Number.isFinite(state?.meter) ? -1 : Math.round((st.turns % 1) * threshold);
    if (pct !== shownPct) redraw(pct);

    // the strike: three red pulses when the compaction starts
    if (state?.blackout && !st.wasBlackout) st.strike = 0;
    st.wasBlackout = !!state?.blackout;
    let pulse = 0;
    if (st.strike >= 0) {
      st.strike += dt;
      const k = st.strike / TOLL_GAP;
      if (k < 3) pulse = Math.exp(-(k % 1) * 4);
      else st.strike = -1;
    }
    const night = state?.night || state?.blackout ? 1 : 0;
    st.night = THREE.MathUtils.lerp(st.night ?? 0, night, 1 - Math.exp(-dt * (night ? 2 : 1)));
    const redZone = THREE.MathUtils.smoothstep(st.turns % 1, 10.5 / 12, 11.5 / 12); // in the eleventh hour
    faceMat.color.copy(FACE_DAY).lerp(FACE_NIGHT, Math.max(st.night, redZone * 0.35)).lerp(FACE_STRIKE, pulse);
    lamp.material.color.setRGB(1.6, 0.62 - 0.5 * Math.max(st.night, pulse), 0.12);

    // under the pointer: the iron and brass warm up a little, the dial brightens
    st.hover += (st.hoverWant - st.hover) * (1 - Math.exp(-dt * 14));
    for (const m of lifted) m.emissive.copy(HOVER).multiplyScalar(st.hover);
    faceMat.color.multiplyScalar(1 + 0.12 * st.hover);

    // the plate: open from the tenth hour while the forecast names rules at risk, shut at midnight
    const ids = atRiskOf(state);
    const want = ids.length && !state?.blackout && (st.turns % 1) >= 10 / 12 ? 1 : 0;
    if (want && ids.join(" ") !== plateText) drawPlate(ids);
    st.plate += (want - st.plate) * (1 - Math.exp(-dt * (want ? 5 : 8)));
    const swing = want ? 1 - Math.pow(1 - st.plate, 2) * Math.cos(st.plate * 9) : st.plate; // a little bounce as it drops
    for (const h of plates) {
      h.visible = st.plate > 0.01;
      h.rotation.x = (-Math.PI / 2) * (1 - swing);
    }
  }

  /**
   * Stand the clock at a point on the pavement. `yawDeg` is in the director's convention: the
   * front dial faces a camera whose shot has that yaw (0 faces +Z, back up the street).
   */
  function place(p = CLOCK_SPOT.at, yawDeg = CLOCK_SPOT.yaw) {
    group.position.fromArray(p);
    group.rotation.y = -THREE.MathUtils.degToRad(yawDeg);
    group.updateMatrixWorld(true);
    api.yaw = yawDeg;
  }

  const api = {
    group,
    threshold,
    yaw: yaw,
    meshes,
    update,
    place,
    /** lift the clock under the pointer (features/clock-click.js) */
    setHover(on) {
      st.hoverWant = on ? 1 : 0;
    },
    /** the distance along a THREE.Raycaster's ray to the clock, or null; drawn meshes only */
    hit(raycaster) {
      if (!group.visible) return null;
      bounds.center.copy(head.getWorldPosition(new THREE.Vector3()));
      bounds.center.y *= 0.62;
      bounds.radius = 4.2 * group.scale.y;
      if (!raycaster.ray.intersectsSphere(bounds)) return null;
      const h = raycaster.intersectObjects(meshes, false).find((x) => x.object.visible && x.distance >= raycaster.near);
      return h ? h.distance : null;
    },
    /** what the hands say, from noon (a fresh session) round to midnight (compaction) and on */
    timeText() {
      const day = Math.floor(st.turns + 1e-6);
      const h = (st.turns - day) * 12;
      const hh = Math.floor(h), mm = Math.floor((h - hh) * 60);
      return `${hh === 0 ? 12 : hh}:${String(mm).padStart(2, "0")} ${day % 2 === 0 ? "pm" : "am"}`;
    },
    /** the dial centre in world space */
    dialCenter: () => head.getWorldPosition(new THREE.Vector3()),
    /** the turns shown, for tests: 1.0 is the first midnight */
    get turns() { return st.turns; },
    /** jump straight to a state, with no sweep (after a seek) */
    snap(state) { st.turns = st.target = aim(state); update(state, 0); },
  };
  place(at, yaw);
  update({ meter: 0 }, 0);
  return api;
}

/** A flat telephoto elevation of the dial, in the director's shot format. */
export function clockShot(clock, aspect = 16 / 9, { tight = false } = {}) {
  const c = clock.dialCenter();
  // the whole head and part of the column, or just the dial
  const k = clock.group.scale.y;
  // wide: from the warning plate to the lamp on the spire
  const frameH = k * (tight ? 2.3 : Math.max(3.7, 2.8 / Math.min(1, aspect / 1.4)));
  return {
    id: "clock",
    name: "midnight clock",
    target: [c.x, c.y - k * (tight ? 0 : 0.55), c.z],
    yaw: clock.yaw,
    pitch: 0,
    frameH,
    fov: 5,
    clip: 4,
    push: 0.02,
    cast: { flat: true, gap: 3, car: false },
  };
}

/**
 * The Story's clock shots, in the reference clip's alternation: the flat telephoto elevation of the
 * dial (`clock`), an eye-level one-point down the street with the clock big in the left foreground
 * (`clock-street`), and a worm's-eye from the kerb up the post into the wires (`clock-worm`). Each is
 * authored in the clock's own frame, so the shots follow the clock if it is placed elsewhere.
 */
export function clockShots(clock, aspect = 16 / 9) {
  const D2R = Math.PI / 180;
  const base = clock.group.position;
  const k = clock.group.scale.y;
  const yr = clock.yaw * D2R;
  const out = new THREE.Vector3(-Math.sin(yr), 0, Math.cos(yr)); // the way the front dial faces
  const right = new THREE.Vector3(Math.cos(yr), 0, Math.sin(yr)); // to the right, facing the dial
  // a camera x metres to the right of the post, d in front of it, h up, turned by dyaw, looking
  // dist metres ahead: the director's shot format
  const eye = (x, d, h, dyaw, pitch, fov, dist, extra) => {
    const p = base.clone().addScaledVector(right, x * k).addScaledVector(out, d * k);
    p.y = h;
    const yaw = clock.yaw + dyaw;
    const f = new THREE.Vector3(Math.sin(yaw * D2R) * Math.cos(pitch * D2R), Math.sin(pitch * D2R), -Math.cos(yaw * D2R) * Math.cos(pitch * D2R));
    return { target: p.addScaledVector(f, dist).toArray(), yaw, pitch, fov, frameH: 2 * dist * Math.tan((fov * D2R) / 2), ...extra };
  };
  return {
    clock: clockShot(clock, aspect),
    // eye level, one point down the street: the clock stands big at the left, the road runs away
    "clock-street": { id: "clock-street", ...eye(2.2, 6.4, 1.6, -3, 8, 60, 9, { name: "clock, down the street", cast: { poles: [5.2, 4.8], car: [1.2, 26, 0], signV: 0.36 } }) },
    // from the kerb at the foot of the post, straight up at the dial and into the wires
    "clock-worm": { id: "clock-worm", ...eye(0.75, 2.4, 0.45, -13, 47, 62, 4.5, { name: "clock, worm's-eye", cast: { poles: [4.2, 3.8], car: false, signV: 0.45 } }) },
  };
}
