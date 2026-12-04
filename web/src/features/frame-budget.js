/*
 * Frame budget (CONTRACTS 2i): tells the frame loop (ctx.loop, main.js) when the picture is changing,
 * so it draws at its full rate only then and idles otherwise.
 *
 *   wakes (full rate for a moment)   input anywhere on the page, a tab change, a new ledger, the city's
 *                                    own changes (city.wake: notes, a new city.json), the camera moving
 *                                    since the last drawn frame, new geometry or textures on the GPU
 *   holds (full rate while on)       a camera flight or cut (director.busy), the city settling
 *                                    (city.settling: lights, the cutaway's sweep, notices, rooms waiting
 *                                    for paint), the district still building (district.busy(), or its
 *                                    share of the frame while it has none)
 *
 * It also gives the city the drawing buffer's height (city.viewPx: rooms are painted again at full
 * size once they take more pixels than their half-size painting has), and paints the rooms again after
 * a lost WebGL context (their canvases are freed once uploaded).
 *
 * Dev: window.__frames() → { mode, why, holds, frames, fps } over the last second.
 */
import * as THREE from "three";

const INPUT = ["pointermove", "pointerdown", "pointerup", "wheel", "keydown", "touchstart", "touchmove"];
const DISTRICT_MS = 5; // the district's queue takes ~6 ms a frame while it has work; its view alone, ~2 ms

export function create(ctx) {
  const { loop, camera, director, city, canvas, renderer } = ctx;
  if (!loop?.wake || !camera || !city) return null;

  const input = () => loop.wake("input");
  for (const ev of INPUT) addEventListener(ev, input, { passive: true, capture: true });
  city.wake = (why) => loop.wake(why, 3000);
  canvas?.addEventListener("webglcontextrestored", () => city.repaintRooms?.());

  const size = new THREE.Vector2();
  const measure = () => {
    renderer.getDrawingBufferSize(size);
    if (size.y > 0) city.viewPx = size.y;
  };
  measure();
  if (canvas) new ResizeObserver(measure).observe(canvas);

  // the camera as last drawn (its world matrix and its lens)
  const last = new Float64Array(32);
  let mem = -1;
  const info = renderer?.info?.memory;
  const district = city.districtApi;

  if (import.meta.env?.DEV) {
    let f0 = loop.frames, t0 = performance.now(), fps = 0;
    window.__frames = () => {
      const t = performance.now();
      if (t - t0 > 900) (fps = ((loop.frames - f0) * 1000) / (t - t0)), (f0 = loop.frames), (t0 = t);
      return { mode: loop.mode, why: loop.why, holds: [...loop.holds], frames: loop.frames, fps: +fps.toFixed(1), facadeMs: +(city.facadeMs ?? 0).toFixed(1) };
    };
  }

  return {
    update() {
      const a = camera.matrixWorld.elements, p = camera.projectionMatrix.elements;
      let d = 0;
      for (let i = 0; i < 16; i++) {
        d += Math.abs(a[i] - last[i]) + Math.abs(p[i] - last[16 + i]);
        last[i] = a[i];
        last[16 + i] = p[i];
      }
      if (d > 1e-4) loop.wake("camera", 400);
      loop.busy("director", !!director?.busy);
      if (document.body.dataset.walk === "on") loop.wake("walk", 500); // (first-person.js holds "walk" itself too)
      loop.busy("city", !!city.settling);
      loop.busy("district", typeof district?.busy === "function" ? !!district.busy() : (city.facadeMs ?? 0) > DISTRICT_MS);
      // something new reached the GPU (a chunk, a painting): more may follow
      if (info) {
        const m = info.geometries * 65536 + info.textures;
        if (m !== mem) {
          if (mem >= 0) loop.wake("built", 600);
          mem = m;
        }
      }
    },
    onTab() {
      loop.wake("tab", 2500);
    },
    onLedger() {
      loop.wake("ledger", 3000);
    },
  };
}
