import * as THREE from "three";
import * as Streets from "../streets.js";
import { readNetwork, networkSig } from "./street-net.js";
import { Lamps, LOD } from "./street-lamps.js";
import { Ghosts, MAX_GHOSTS } from "./street-ghosts.js";
import { Flicker, sputter, waveLevel, hashStr } from "./street-flicker.js";
import { SHARED } from "./street-glow.js";

/*
 * Street life (CONTRACTS 2e, 2f): the lamps along every street, the flicker of the city's lights,
 * the blackout's wave, and the Kiro ghosts. A feature module: main.js loads it, this file alone.
 *
 *   Lamps (street-lamps.js) stand every 14 m on alternate sides of every street in city.streets, and
 *   along the Blender main street, rebuilt when the city grows. Their light is world-sized (lit glass,
 *   a halo, a painted pool on the ground) so it holds through every lens the Story uses.
 *   Flicker (street-flicker.js): some lamps sputter, some windows, signs and jack-o'-lanterns too.
 *   The blackout: when a compaction strikes (state.blackout at night, or a new compaction in the live
 *   ledger) the lamps and windows go out street by street, a wave outward from the compacted building
 *   (the one holding the rules at risk or lost); on restore they come back the same way.
 *   Ghosts (street-ghosts.js): 8 to 20, more as the city grows. They drift, peek out of alleys, gather
 *   at the buildings in the agent's context, carry each newly read file to its building, and scatter
 *   at a compaction.
 *
 * Nothing here is text, and nothing is drawn over the picture: it all stands in the street.
 */

const WAVE_SECONDS = 5.5; // a compaction's wave takes about this long to cross the whole city
const IN_SECONDS = 3.5; // the restoring wave is quicker

export function create(ctx) {
  const { scene, camera, city, director, cast } = ctx;
  if (!city?.list) return null;
  const reduced = !!ctx.reduced;
  const root = new THREE.Group();
  root.name = "streetlife";
  scene.add(root);
  const lamps = new Lamps(city, { paveY: Streets.PAVE_Y ?? 0.4 });
  const ghosts = new Ghosts(city, { reduced });
  const flicker = new Flicker(city);
  root.add(lamps.group, ghosts.group);

  let net = null, sig = "", sigTimer = 0;
  let out = false; // the lights are out (a blackout, or a live compaction's blink)
  let wave = null; // { kind: "out" | "in", t0, origin: [x, z], speed, end }
  let snap = true; // the next frame takes the state as it is: no wave, no carriers
  let pulse = null, pendingPulse = false, lastCompactions = null;
  let prevFiles = null, lastChapter = null, lastMode = null;
  let hidden = new Set(), openSig = "", farOut = null;
  const bDelay = new Map();

  /**
   * The ground in each wide Story shot's foreground (its camera's foot and the first ~10 m it looks
   * across): no lamp stands there to block the composition. Flat shots keep only a slab before their
   * facade, which the lamps fold out of on their own.
   */
  function storyForegrounds() {
    const out = [];
    const shots = ctx.shots ?? {};
    for (const s of new Set(Object.values(shots))) {
      if (!s?.target || !(s.fov >= 12) || s.explore) continue;
      let key;
      try {
        key = director.keyCamera(s, camera.aspect || 16 / 9);
      } catch {
        continue;
      }
      const C = key.cam.position, f = new THREE.Vector3();
      key.cam.getWorldDirection(f);
      const fl = Math.hypot(f.x, f.z) || 1;
      for (let d = 0; d <= 10.5; d += 3.5) out.push({ x: C.x + (f.x / fl) * d, z: C.z + (f.z / fl) * d, r: 3 + d * 0.25 });
    }
    return out;
  }

  function rebuild() {
    net = readNetwork(city, { keepOut: storyForegrounds() });
    sig = net.sig;
    lamps.build(net.lamps);
    ghosts.setNetwork(net);
    flicker.rebuild();
    openSig = ""; // place the hidden lamps again
    farOut = null; // and light the new far points for the state the street is in
    if (wave) planWave(wave);
  }
  rebuild();

  // ───────────── the wave ─────────────
  /** Where a compaction starts: the building holding most of the rules it put at risk or lost. */
  function compactionOrigin(state) {
    let ids = state?.atRisk?.length ? state.atRisk : null;
    if (!ids) {
      const c = ctx.ledger?.compactions?.at?.(-1);
      if (c) ids = [...(c.lost ?? []), ...(c.weak ?? [])];
    }
    const t = director.s?.target ?? new THREE.Vector3();
    let best = null, score = -Infinity;
    for (const b of city.list) {
      if (!b.frame || !b.box) continue;
      const n = ids?.length ? b.rules?.filter((r) => ids.includes(r.id)).length ?? 0 : 0;
      const c = b.box.getCenter(new THREE.Vector3());
      const s = n * 1000 - Math.hypot(c.x - t.x, c.z - t.z);
      if (s > score) (score = s), (best = b);
    }
    if (!best) return [t.x, t.z];
    const f = best.frame;
    const p = f.toWorld((f.uMin + f.uMax) / 2, 0, -3);
    return [p.x, p.z];
  }

  /** Each lamp and building's delay: its street's distance from the origin, then along the street. */
  function planWave(w) {
    const [ox, oz] = w.origin;
    const lineD = net.lines.map((l) => {
      const dx = l.b[0] - l.a[0], dz = l.b[1] - l.a[1], len = Math.hypot(dx, dz) || 1;
      const t = THREE.MathUtils.clamp(((ox - l.a[0]) * dx + (oz - l.a[1]) * dz) / len, 0, len);
      return { d: Math.hypot(l.a[0] + (dx / len) * t - ox, l.a[1] + (dz / len) * t - oz), t, dx: dx / len, dz: dz / len };
    });
    let maxD = 1;
    const raw = lamps.list.map((l) => {
      const L = lineD[l.line];
      if (!L) return Math.hypot(l.x - ox, l.z - oz);
      const along = Math.abs((l.x - net.lines[l.line].a[0]) * L.dx + (l.z - net.lines[l.line].a[1]) * L.dz - L.t);
      return L.d + along * 0.45;
    });
    for (const d of raw) maxD = Math.max(maxD, d);
    const bd = new Map();
    for (const b of city.list) {
      if (!b.box) continue;
      const c = b.box.getCenter(new THREE.Vector3());
      const d = Math.hypot(c.x - ox, c.z - oz);
      bd.set(b, d);
      maxD = Math.max(maxD, d);
    }
    w.speed = THREE.MathUtils.clamp(maxD / (w.kind === "out" ? WAVE_SECONDS : IN_SECONDS), 25, 600);
    lamps.list.forEach((l, i) => (l.delay = raw[i] / w.speed + l.seed * 0.12));
    bDelay.clear();
    for (const [b, d] of bd) bDelay.set(b, d / w.speed + hashStr(b.path) * 0.15);
    w.end = maxD / w.speed + 1;
  }

  function startWave(kind, time, state) {
    const origin = wave?.origin && kind === "in" ? wave.origin : compactionOrigin(state);
    wave = { kind, t0: time, origin };
    planWave(wave);
    if (kind === "out") ghosts.scatter(origin);
    else ghosts.comeBack();
  }

  // ───────────── opened cutaways on the screen ─────────────
  const _v = new THREE.Vector3(), _p = new THREE.Vector3();
  /** An opened cutaway as a box on the screen (NDC) and its nearest depth; null if the lens is in it. */
  function cutawayRect(b) {
    const f = b.frame, it = b.interior;
    const u0 = it.uStart, u1 = it.uStart + it.width, top = it.top ?? f.height;
    const r = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity, depth: Infinity };
    for (const [u, v] of [[u0, 0], [u1, 0], [u0, top], [u1, top]]) {
      const p = f.toWorld(u, v, 0);
      const d = -_v.copy(p).applyMatrix4(camera.matrixWorldInverse).z;
      if (d <= camera.near) return null;
      r.depth = Math.min(r.depth, d);
      p.project(camera);
      r.x0 = Math.min(r.x0, p.x), r.x1 = Math.max(r.x1, p.x), r.y0 = Math.min(r.y0, p.y), r.y1 = Math.max(r.y1, p.y);
    }
    return r.x1 < -1 || r.x0 > 1 || r.y1 < -1 || r.y0 > 1 ? null : r;
  }
  /** Something standing at (x, z) from y0 to y1, r wide: does it sit between the lens and a cutaway? */
  function blocksCutaway(rects, x, z, y0, y1, r) {
    if (!rects.length) return false;
    let d = Infinity, X0 = Infinity, X1 = -Infinity, Y0 = Infinity, Y1 = -Infinity;
    for (const y of [y0, y1]) {
      const dz = -_v.set(x, y, z).applyMatrix4(camera.matrixWorldInverse).z;
      if (dz <= 0.05) continue;
      d = Math.min(d, dz);
      _p.set(x, y, z).project(camera);
      X0 = Math.min(X0, _p.x), X1 = Math.max(X1, _p.x), Y0 = Math.min(Y0, _p.y), Y1 = Math.max(Y1, _p.y);
    }
    if (d === Infinity) return false;
    const pe = camera.projectionMatrix.elements, mx = (r * pe[0]) / d + 0.03, my = (r * pe[5]) / d + 0.03;
    return rects.some((R) => d < R.depth - 0.3 && X1 + mx > R.x0 && X0 - mx < R.x1 && Y1 + my > R.y0 && Y0 - my < R.y1);
  }

  const lampWave = (l, time) => {
    if (!wave) return out ? 0 : 1;
    return waveLevel(time - wave.t0 - (l.delay ?? 0), wave.kind, reduced, l.seed);
  };

  // ───────────── every frame ─────────────
  function update(state, dt, time) {
    SHARED.uNear.value = camera.near;
    SHARED.uTime.value = time;

    // the city grew or shrank: the lamps and lanes follow (checked about once a second)
    if ((sigTimer -= dt) <= 0) {
      sigTimer = 1;
      if (networkSig(city) !== sig) rebuild();
    }

    // a jump in the Story (a seek, a restart) is taken as it is, like a change of tab
    if (ctx.tab === "story" && state.chapter != null) {
      if (lastChapter != null && (state.chapter < lastChapter || state.chapter > lastChapter + 1)) snap = true;
      lastChapter = state.chapter;
    } else lastChapter = null;

    // ── the blackout ──
    if (pendingPulse) {
      pendingPulse = false;
      pulse = { at: time, back: time + 3.6 };
    }
    if (pulse && time > pulse.back + IN_SECONDS + 2) pulse = null;
    const cityOut = !!(state.blackout && state.night);
    const nowOut = cityOut || !!(pulse && time < pulse.back);
    if (nowOut !== out) {
      out = nowOut;
      if (snap) {
        wave = null;
        if (out) ghosts.scatter(compactionOrigin(state));
        else ghosts.comeBack();
      } else startWave(out ? "out" : "in", time, state);
    }
    if (wave && time > wave.t0 + wave.end) wave = null;

    // ── lamps: flicker, the wave, and none before an opened cutaway ──
    const open = city.list.filter((b) => b.cut > 0.01 && b.frame);
    const osig = open.map((b) => `${b.path}:${b.interior ? 1 : 0}`).join("|");
    if (osig !== openSig) {
      openSig = osig;
      hidden = new Set();
      for (const b of open) {
        const f = b.frame, it = b.interior;
        const u0 = (it ? it.uStart : f.uMin) - 1.2, u1 = (it ? it.uStart + it.width : f.uMax) + 1.2;
        for (const l of lamps.list) {
          for (const [x, z] of [[l.x, l.z], [l.hx, l.hz]]) {
            const px = x - f.origin.x, pz = z - f.origin.z;
            const u = px * f.right.x + pz * f.right.z, w = -(px * f.out.x + pz * f.out.z);
            if (w > -6.5 && w < 1 && u > u0 && u < u1) hidden.add(l);
          }
        }
      }
    }
    // in Explore and History, the opened cutaways as the lens sees them: nothing may stand before
    // them (a close-up on a building must read its rooms, not a lamp or a ghost)
    const rects = [];
    if (ctx.tab === "explore" || ctx.tab === "history") for (const b of open) if (b.interior) {
      const r = cutawayRect(b);
      if (r) rects.push(r);
    }
    // only the lamps in view (frustum and fog) are drawn, and only theirs are worked out
    const C = camera.position;
    const halfH = { css: (ctx.canvas?.clientHeight || 720) / 2, device: (ctx.renderer?.domElement.height || 720) / 2 };
    for (const l of lamps.cull(camera, scene.fog ? scene.fog.far + 40 : Infinity, halfH)) {
      l.level = (!reduced && l.sputter ? sputter(time, l.seed) : 1) * lampWave(l, time);
      const near = rects.length && Math.abs(l.x - C.x) + Math.abs(l.z - C.z) < 120;
      l.show = hidden.has(l) || (near && (blocksCutaway(rects, l.x, l.z, l.y, l.hy + 0.9, 0.45) || blocksCutaway(rects, l.hx, l.hz, l.hy - 0.45, l.hy + 0.5, 0.3))) ? 0 : 1;
    }
    // far points: a dot of a few pixels does not sputter; it only follows the blackout, and only
    // while that changes (a wave in progress, or the moment the lights go or come)
    if (wave) {
      for (const l of lamps.farVisible) lamps.setFar(l, lampWave(l, time));
      farOut = null; // settle every point when the wave is over
    } else if (out !== farOut) {
      farOut = out;
      for (const l of lamps.list) l.farLevel = out ? 0 : 1;
      for (const l of lamps.farVisible) lamps.setFar(l, l.farLevel);
    }
    // the foreground poles' lamps go with the street, when the wave reaches where they stand in this
    // shot (in the moon's long view down the street they are far from the compacted building: the
    // viewer watches them die)
    if (cast?.setLight) {
      const p = cast.poleL?.node?.position;
      const delay = wave && p ? Math.hypot(p.x - wave.origin[0], p.z - wave.origin[1]) / wave.speed : 0;
      const lv = wave ? waveLevel(time - wave.t0 - delay, wave.kind, reduced, 0.37) : out ? 0 : 1;
      cast.setLight(lv, city.state?.night ?? 0);
    }
    lamps.commit(city.state?.night ?? 0);

    // ── the city's own lights: flicker, and the wave through the windows ──
    flicker.apply(time, {
      reduced,
      out,
      wave: (b) => {
        if (!wave) return out && !cityOut ? { from: "snap", level: 0 } : null;
        const level = waveLevel(time - wave.t0 - (bDelay.get(b) ?? 0), wave.kind, reduced, hashStr(b.path), 0.35);
        return { from: wave.kind === "out" ? "snap" : "city", level };
      },
    });

    // ── ghosts ──
    // the Story's session and the live one are different sessions: a switch is not a file read
    if (city.mode !== lastMode) (lastMode = city.mode), (snap = true);
    const files = city.mode === "ledger" ? city.ledgerFiles : state.files;
    const keys = Object.keys(files ?? {}).filter((k) => files[k]).map((k) => city.fileKey?.(k) ?? k);
    const context = new Map();
    for (const k of keys) {
      const b = city.folderOfFile?.(k);
      if (b) context.set(b.path, (context.get(b.path) ?? 0) + 1);
    }
    if (prevFiles && !snap && !out) {
      // each file the agent just read: a ghost carries it to its building
      for (const k of keys) if (!prevFiles.has(k)) ghosts.carry(city.folderOfFile?.(k));
    }
    prevFiles = new Set(keys);
    const poles = [];
    if (ctx.tab === "story" && !cast?.parked) {
      for (const m of [cast?.poleL, cast?.poleR]) if (m?.node?.visible) poles.push({ x: m.node.position.x, z: m.node.position.z, r: 2.6 * Math.max(1, m.node.scale.x) });
      // and none right under the Story's lens, filling the frame
      if (camera.position.y < 30) {
        const f = camera.getWorldDirection(new THREE.Vector3()), fl = Math.hypot(f.x, f.z) || 1;
        poles.push({ x: camera.position.x, z: camera.position.z, r: 8 }, { x: camera.position.x + (f.x / fl) * 7, z: camera.position.z + (f.z / fl) * 7, r: 6.5 });
      }
    }
    // the title, and the prologue, where one scripted ghost crosses alone (features/story-film.js)
    const title = ctx.tab === "story" && /^(title|prologue)/.test(director.shot?.id ?? "");
    // a Story elevation keeps a slab of pavement before its subject: no ghost peeks up into it
    ghosts.pad = ctx.tab === "story" && director.flat ? 2.4 : 0.9;
    ghosts.update(dt, time, {
      // the Story's session is the agent at work: the street is busy with it
      count: ctx.tab === "story" ? MAX_GHOSTS : 8 + city.list.length * 0.12,
      focus: director.s?.target,
      hideAll: title,
      out,
      context,
      open,
      poles,
      camera,
      pins: ctx.tab === "story" && !cast?.parked,
      reduced,
      night: (city.state?.night ?? 0) > 0.5,
      nightLevel: city.state?.night ?? 0,
      halfH: halfH.css,
      blocks: rects.length ? (x, z, y0, y1, r) => blocksCutaway(rects, x, z, y0, y1, r) : null,
    });
    snap = false;
  }

  return {
    update,
    /** the street lamps (street-lamps.js), for checking where they stand */
    lamps,
    onTab() {
      snap = true;
    },
    onLedger(ledger) {
      const n = ledger?.raw?.compactions?.length ?? ledger?.compactions?.length ?? 0;
      // a compaction the live session just had: the city blinks out and back, street by street
      if (lastCompactions != null && n > lastCompactions && ctx.tab !== "story") pendingPulse = true;
      // the first ledger read is where the session stands, not news
      if (lastCompactions == null) snap = true;
      lastCompactions = n;
    },
    // for the console: __bo.features.find((f) => f.name === "streetlife").debug
    debug: { lamps, ghosts, flicker, LOD, loop: ctx.loop, get net() { return net; }, get wave() { return wave; }, rebuild },
  };
}
