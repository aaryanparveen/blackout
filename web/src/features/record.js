/*
 * P4 and P5, record mode: open the viewer with `?record`.
 *
 * The picture becomes a fixed 1920×1080 canvas (shown scaled to the window), every piece of chrome is
 * hidden, and a strip under it offers two renders of the Story, from the KIRO title to the last line:
 *
 *   Record the Story      a 60 fps WebM. The frame loop is paused (ctx.loop.pause()) and stepped
 *                         exactly 1/60 s per frame (ctx.loop.step), whatever a frame costs to render.
 *                         Each finished frame goes to a WebCodecs VideoEncoder (VP9, else VP8) stamped
 *                         i / 60 s, and the WebM is written here (a small Matroska muxer, below), so the
 *                         timing is exact however slow the rendering. Without WebCodecs it falls back to
 *                         canvas.captureStream(0) and MediaRecorder, holding each frame for 1/60 s of
 *                         recorder time; MediaRecorder stamps frames by the wall clock, so that path
 *                         can drop or bunch frames, and the status line says so.
 *                         While recording, performance.now() reads story time, so anything animated by
 *                         the wall clock (lantern flicker, the room painter's time budget) follows the
 *                         story too.
 *                         The Story's notes (features/story-notes.js) and subtitles (#sub in the band)
 *                         are HTML, so each frame is composited on a 2D canvas before it is encoded: the
 *                         picture, then the subtitle and the notes, drawn after their CSS (paper, pins,
 *                         double rule, fonts, corners) with their CSS transitions timed in frames.
 *   Render the soundtrack a WAV of the same frames, rendered by feature-sound.js's synth into an
 *                         OfflineAudioContext: frame i sounds at i / 60 s, so it lines up with the video.
 *
 * `?record=12` stops both renders after 12 seconds (for trying it out).
 */
import "./record.css";
import { stateAt, DURATION } from "../demo-script.js";
import * as demo from "../demo.js"; // holdFor, and story.player once main.js has made it
import { renderSoundtrack, wav } from "../feature-sound.js";

/** demo.js's rule for how long a line holds (a copy only if demo.js ever stops exporting it) */
const holdFor = demo.holdFor ?? ((text = "") => Math.min(8, Math.max(2.5, 0.9 + 0.3 * text.split(/\s+/).filter(Boolean).length)));

const FPS = 60;
const W = 1920, H = 1080;
const LETTERS = 0.9; // as main.js: the scattered letters start to lock 0.9 s after the opening cut
const INTRO = 3; // a held beat on the title; the Story itself opens on the KIRO title and holds it
const TAIL = 2; // after the last line (main.js leaves for Explore 3 s after the end)
const KEY_EVERY = 2 * FPS; // a keyframe, and a new cluster, every 2 s

/**
 * The Story's frames, one state per 1/60 s: the title, then the player's clock as DemoPlayer runs it
 * (it waits before a line that would cut the one on screen short, see demo.js advance()), then the
 * tail. Pure, so the soundtrack can render without drawing a frame; once a whole recording exists,
 * the soundtrack uses the states those frames actually had instead.
 */
export function storyFrames(limit = Infinity) {
  const dt = 1 / FPS;
  const out = [];
  const cap = Math.round(limit * FPS);
  const intro = stateAt(0);
  for (let i = 0; i < INTRO * FPS; i++) out.push(intro);
  // start() → seek(0): t = 0, the current line "not yet seen"
  let t = 0, sayAge = Infinity, seenSay, state = stateAt(0);
  while (t < DURATION && out.length < cap) {
    const cur = state.say;
    sayAge += dt;
    let next = Math.min(DURATION, t + dt);
    const coming = stateAt(next).say;
    if (cur && coming && coming.t !== cur.t && sayAge < holdFor(cur.text)) next = Math.min(next, coming.t - 1e-3);
    t = Math.max(t, next);
    state = stateAt(t);
    if (state.say?.t !== seenSay) {
      seenSay = state.say?.t;
      sayAge = 0;
    }
    out.push(state);
  }
  for (let i = 0; i < TAIL * FPS; i++) out.push(state);
  return out.slice(0, cap);
}

// ───────────── a WebM file: one video track in Matroska's EBML ─────────────
const utf8 = new TextEncoder();
const concat = (parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) out.set(p, (o += p.length) - p.length);
  return out;
};
/** an element's data size: the shortest EBML variable-length integer that holds it */
function vsize(n) {
  let len = 1;
  while (len < 8 && n >= 2 ** (7 * len) - 1) len++;
  const out = new Uint8Array(len);
  for (let i = len - 1, v = n; i >= 0; i--, v = Math.floor(v / 256)) out[i] = v % 256;
  out[0] |= 1 << (8 - len);
  return out;
}
const bytes = (n, width = 0) => {
  const b = [];
  do b.unshift(n % 256), (n = Math.floor(n / 256));
  while (n > 0);
  while (b.length < width) b.unshift(0);
  return Uint8Array.from(b);
};
const el_ = (id, data) => concat([bytes(id), vsize(data.length), data]);
const uint = (id, n, width) => el_(id, bytes(n, width));
const str = (id, s) => el_(id, utf8.encode(s));
const float = (id, x) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setFloat64(0, x);
  return el_(id, b);
};
const master = (id, ...kids) => el_(id, concat(kids));

/** Collect encoded frames into clusters (one per keyframe); blob() writes the file, cues first. */
function webm({ codec, width, height, fps }) {
  const clusters = [];
  let cur = null, end = 0;
  return {
    add(chunk) {
      const ms = Math.round(chunk.timestamp / 1000);
      const key = chunk.type === "key";
      if (!cur || key || ms - cur.time > 30000) clusters.push((cur = { time: ms, key, parts: [], size: 0 }));
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      const head = new Uint8Array(4); // track 1, the time from the cluster's start, keyframe flag
      head[0] = 0x81;
      new DataView(head.buffer).setInt16(1, ms - cur.time);
      head[3] = key ? 0x80 : 0;
      const block = [Uint8Array.of(0xa3), vsize(4 + data.length), head, data];
      cur.parts.push(...block);
      cur.size += block.reduce((n, p) => n + p.length, 0);
      end = Math.max(end, ms + 1000 / fps);
    },
    blob() {
      const header = master(0x1a45dfa3, uint(0x4286, 1), uint(0x42f7, 1), uint(0x42f2, 4), uint(0x42f3, 8), str(0x4282, "webm"), uint(0x4287, 4), uint(0x4285, 2));
      const info = master(0x1549a966, uint(0x2ad7b1, 1e6), str(0x4d80, "Blackout record mode"), str(0x5741, "Blackout record mode"), float(0x4489, end));
      const tracks = master(0x1654ae6b, master(0xae, uint(0xd7, 1), uint(0x73c5, 1), uint(0x83, 1), str(0x86, codec), uint(0x9c, 0),
        uint(0x23e383, Math.round(1e9 / fps)), master(0xe0, uint(0xb0, width), uint(0xba, height))));
      const heads = clusters.map((c) => {
        const time = uint(0xe7, c.time);
        return concat([bytes(0x1f43b675), vsize(time.length + c.size), time]);
      });
      // cluster positions are 8 bytes wide, so the cues' size is known before the positions are
      const cues = (pos) => master(0x1c53bb6b, ...clusters.flatMap((c, i) => (c.key ? [master(0xbb, uint(0xb3, c.time), master(0xb7, uint(0xf7, 1), uint(0xf1, pos[i] ?? 0, 8)))] : [])));
      let at = info.length + tracks.length + cues([]).length;
      const pos = clusters.map((c, i) => ((at += heads[i].length + c.size), at - heads[i].length - c.size));
      const body = [info, tracks, cues(pos)];
      const size = body.reduce((n, p) => n + p.length, 0) + clusters.reduce((n, c, i) => n + heads[i].length + c.size, 0);
      return new Blob([header, bytes(0x18538067), vsize(size), ...body, ...clusters.flatMap((c, i) => [heads[i], ...c.parts])], { type: "video/webm" });
    },
  };
}

/** WebCodecs: each frame encoded with its exact time. null when the browser has no VP9 or VP8 encoder. */
async function encoderSink(canvas) {
  if (!window.VideoEncoder || !window.VideoFrame) return null;
  for (const [codec, id, label] of [["vp09.00.41.08", "V_VP9", "VP9"], ["vp8", "V_VP8", "VP8"]]) {
    const config = { codec, width: W, height: H, bitrate: 20_000_000, framerate: FPS, latencyMode: "realtime" };
    const ok = await VideoEncoder.isConfigSupported(config).then((r) => r.supported, () => false);
    if (!ok) continue;
    const mux = webm({ codec: id, width: W, height: H, fps: FPS });
    let failed = null;
    const encoder = new VideoEncoder({ output: (chunk) => mux.add(chunk), error: (e) => (failed = e) });
    encoder.configure(config);
    const drained = () => new Promise((r) => ("ondequeue" in encoder ? encoder.addEventListener("dequeue", r, { once: true }) : setTimeout(r, 4)));
    return {
      label: `${label} through WebCodecs, every frame stamped at exactly 1/${FPS} s`,
      exact: true,
      async add(i) {
        if (failed) throw failed;
        // the drawing buffer still holds the frame just rendered, in this same task
        const vf = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / FPS), duration: Math.round(1e6 / FPS) });
        encoder.encode(vf, { keyFrame: i % KEY_EVERY === 0 });
        vf.close();
        while (encoder.encodeQueueSize > 4) await drained();
      },
      async finish() {
        await encoder.flush();
        encoder.close();
        if (failed) throw failed;
        return mux.blob();
      },
    };
  }
  return null;
}

/** captureStream + MediaRecorder: the recorder runs for 1/60 s of wall time while each frame is up. */
function recorderSink(canvas, realNow) {
  const mime = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"].find((m) => window.MediaRecorder?.isTypeSupported?.(m));
  if (!mime || !canvas.captureStream) return null;
  const stream = canvas.captureStream(0); // frames only when asked: one per stepped frame
  const track = stream.getVideoTracks()[0];
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 20_000_000 });
  const chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const stopped = new Promise((r) => (rec.onstop = r));
  rec.start(1000);
  rec.pause(); // nothing reaches the file until the first frame is ready
  let onAir = 0; // ms the recorder has run: (i + 1) / 60 s after frame i
  return {
    label: "MediaRecorder, which stamps frames by the wall clock, so frames can be dropped or bunched. Chrome or Edge record frame-exact",
    exact: false,
    async add(i) {
      rec.resume();
      track.requestFrame();
      const held = realNow();
      // a hold that ran over is taken off the next one, so the video's clock does not drift
      const hold = Math.max(2, ((i + 1) * 1000) / FPS - onAir);
      await new Promise((r) => setTimeout(r, 1)); // let the browser paint, which captures the frame
      while (realNow() - held < hold);
      rec.pause();
      onAir += realNow() - held;
    },
    async finish() {
      rec.stop();
      await stopped;
      track.stop();
      return new Blob(chunks, { type: "video/webm" });
    },
  };
}

// ───────────── the Story's notes and subtitles, painted onto the frame ─────────────
// After story-notes.css and the band's .sub rules (style.css), in CSS pixels of a 1920-wide window
// times K: the app shows the picture about 780 px high under the top bar and over the band, the video
// is 1080, so K keeps a note the same size against the picture.
const K = 1.3;
const NOTE = { w: 300, border: 2, padX: 14, padT: 9, padB: 12, id: 16, label: 12.5, text: 15.5, pin: 9, pinAt: 6 };
const AT = { tl: [0.018, 0.05, -1.1], tr: [-0.018, 0.05, 0.9], bl: [0.018, -0.06, 0.8], br: [-0.018, -0.06, -0.9], ml: [0.018, 0.38, -0.7], mr: [-0.018, 0.38, 0.7] };
const INK = "#0b0610", PAPER = "#f3e7d3", TEAL = "#2f7a7a", PIN = "#d8261c";

/** a CSS cubic-bezier timing function */
function bezier(x1, y1, x2, y2) {
  const at = (t, a, b) => 3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3;
  return (x) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let lo = 0, hi = 1, t = x;
    for (let i = 0; i < 28; i++) (at((t = (lo + hi) / 2), x1, x2) < x ? (lo = t) : (hi = t));
    return at(t, y1, y2);
  };
}
const easeOut = bezier(0.16, 1, 0.3, 1), ease = bezier(0.25, 0.1, 0.25, 1);

/** story-notes.js's paper speckle: the same 96 px tile from the same seed */
function grainTile() {
  const c = document.createElement("canvas");
  c.width = c.height = 96;
  const g = c.getContext("2d");
  let s = 7;
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 260; i++) {
    g.fillStyle = r() < 0.6 ? "rgba(91,74,125,0.09)" : "rgba(255,255,255,0.1)";
    g.fillRect(Math.floor(r() * 96), Math.floor(r() * 96), 2, 2);
  }
  return c;
}

/** lines of `text` no wider than `max`; `balance` evens them out like text-wrap: balance */
function wrap(g, text, max, balance = false) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const fit = (width) => {
    const out = [];
    let line = "";
    for (const w of words) {
      const next = line ? `${line} ${w}` : w;
      if (line && g.measureText(next).width > width) out.push(line), (line = w);
      else line = next;
    }
    if (line) out.push(line);
    return out;
  };
  const lines = fit(max);
  if (!balance || lines.length < 2) return lines;
  let lo = max / lines.length, hi = max;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    fit(mid).length > lines.length ? (lo = mid) : (hi = mid);
  }
  return fit(hi);
}

/** where a line's baseline sits in a line box of height `lh` (CSS half-leading) */
function baseline(g, lh, sample = "Hg") {
  const m = g.measureText(sample);
  const a = m.fontBoundingBoxAscent ?? m.actualBoundingBoxAscent, d = m.fontBoundingBoxDescent ?? m.actualBoundingBoxDescent;
  return (lh - (a + d)) / 2 + a;
}

function overlay() {
  const css = getComputedStyle(document.documentElement);
  const v = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
  const F = { display: v("--display", "'Dela Gothic One', sans-serif"), body: v("--body", "'Zen Kaku Gothic New', sans-serif"), code: v("--code", "'IBM Plex Mono', monospace") };
  const WHO = { kiro: v("--kiro", "#c3b0f0"), blackout: v("--sky-2", "#ff8a3d"), summary: v("--muted", "#b9adcb") };
  const CREAM = v("--cream", PAPER), MUTED = v("--muted", "#b9adcb");
  const grain = grainTile();
  const notes = new Map(); // painted papers by note time

  /** a note's paper, painted once: { canvas, w, h, m } with m the margin kept for its shadows */
  function paper(n) {
    const key = `${n.t}`;
    if (notes.has(key)) return notes.get(key);
    const k = (x) => x * K;
    const w = k(NOTE.w), b = k(NOTE.border);
    const probe = document.createElement("canvas").getContext("2d");
    probe.font = `700 ${k(NOTE.text)}px ${F.body}`;
    const lines = wrap(probe, n.text, w - 2 * b - 2 * k(NOTE.padX));
    const idLH = 1.1 * k(NOTE.id), lineH = 1.42 * k(NOTE.text);
    const headTop = b + k(NOTE.padT) + k(2);
    const headBottom = headTop + idLH + k(5) + k(2.5);
    const textTop = headBottom + k(9);
    const h = textTop + lines.length * lineH + k(NOTE.padB) + b;
    const m = k(44);
    const c = document.createElement("canvas");
    c.width = Math.ceil(w + 2 * m);
    c.height = Math.ceil(h + 2 * m);
    const g = c.getContext("2d");
    g.translate(m, m);
    const box = () => {
      g.beginPath();
      g.roundRect(0, 0, w, h, k(2));
    };
    // box-shadow: 0 10px 26px rgba(11,6,16,.4), then 0 3px 0 rgba(11,6,16,.55)
    g.save();
    g.shadowColor = "rgba(11,6,16,0.4)";
    g.shadowBlur = k(26);
    g.shadowOffsetY = k(10);
    box();
    g.fillStyle = PAPER;
    g.fill();
    g.restore();
    g.save();
    g.translate(0, k(3));
    box();
    g.fillStyle = "rgba(11,6,16,0.55)";
    g.fill();
    g.restore();
    // the paper: cream, the speckle, lighter in the middle and darker toward the edges
    g.save();
    box();
    g.clip();
    g.fillStyle = PAPER;
    g.fillRect(0, 0, w, h);
    const pat = g.createPattern(grain, "repeat");
    pat.setTransform(new DOMMatrix().scale(K));
    g.fillStyle = pat;
    g.fillRect(0, 0, w, h);
    g.save();
    g.translate(w * 0.5, h * 0.45);
    g.scale(w * 1.2, h * 1.4);
    const rg = g.createRadialGradient(0, 0, 0, 0, 0, 1);
    rg.addColorStop(0.3, "rgba(255,255,255,0.14)");
    rg.addColorStop(1, "rgba(185,140,160,0.22)");
    g.fillStyle = rg;
    g.fillRect(-1, -1, 2, 2);
    g.restore();
    g.restore();
    // the ink outline
    g.lineWidth = b;
    g.strokeStyle = INK;
    g.beginPath();
    g.roundRect(b / 2, b / 2, w - b, h - b, k(1.5));
    g.stroke();
    // two drawing pins
    const r = k(NOTE.pin) / 2, py = b + k(NOTE.pinAt) + r;
    for (const px of [b + k(NOTE.pinAt) + r, w - b - k(NOTE.pinAt) - r]) {
      g.save();
      g.beginPath();
      g.arc(px, py, r, 0, Math.PI * 2);
      g.fillStyle = PIN;
      g.fill();
      g.clip();
      g.beginPath(); // inset -1.5px -1.5px: the shade on its lower right
      g.arc(px, py, r, 0, Math.PI * 2);
      g.arc(px - k(1.5), py - k(1.5), r, 0, Math.PI * 2);
      g.fillStyle = "rgba(11,6,16,0.28)";
      g.fill("evenodd");
      g.restore();
      g.beginPath();
      g.arc(px, py, r - k(0.75), 0, Math.PI * 2);
      g.lineWidth = k(1.5);
      g.strokeStyle = INK;
      g.stroke();
    }
    // the head: id and label on one baseline over a double rule
    const x0 = b + k(NOTE.padX) + k(8), x1 = w - b - k(NOTE.padX) - k(8);
    g.fillStyle = INK;
    g.font = `400 ${k(NOTE.id)}px ${F.display}`;
    const base = headTop + baseline(g, idLH);
    g.letterSpacing = `${0.02 * k(NOTE.id)}px`;
    g.fillText(n.head ?? "", x0, base);
    g.letterSpacing = "0px";
    if (n.label) {
      g.font = `700 ${k(NOTE.label)}px ${F.body}`;
      g.fillStyle = TEAL;
      g.textAlign = "right";
      g.fillText(n.label, x1, base);
      g.textAlign = "left";
    }
    g.fillStyle = INK;
    g.fillRect(x0, headBottom - k(2.5), x1 - x0, k(2.5));
    g.fillRect(x0, headBottom + k(2.5), x1 - x0, k(1.3));
    // the words
    g.font = `700 ${k(NOTE.text)}px ${F.body}`;
    const tb = baseline(g, lineH);
    lines.forEach((line, i) => g.fillText(line, b + k(NOTE.padX), textTop + i * lineH + tb));
    const out = { canvas: c, w, h, m };
    notes.set(key, out);
    return out;
  }

  /** one note at its corner; `dir` "in" or "out", `dt` seconds since that transition began */
  function note(g, n, dir, dt) {
    const p = paper(n);
    const [fx, fy, rot] = AT[n.at] ?? AT.tl;
    const x = fx >= 0 ? fx * W : W + fx * W - p.w;
    const y = fy >= 0 ? fy * H : H + fy * H - p.h;
    let alpha, ty, deg;
    if (dir === "in") {
      const e = easeOut(dt / 0.42);
      alpha = ease(dt / 0.32);
      ty = -10 * K * (1 - e);
      deg = rot * (3 - 2 * e);
    } else {
      alpha = 1 - ease(dt / 0.26);
      ty = 4 * K * easeOut(dt / 0.26);
      deg = rot;
    }
    if (alpha <= 0.001) return;
    g.save();
    g.globalAlpha = alpha;
    g.translate(x + p.w / 2, y + ty); // transform-origin: 50% 0
    g.rotate((deg * Math.PI) / 180);
    g.drawImage(p.canvas, -p.w / 2 - p.m, -p.m);
    g.restore();
  }

  /** the subtitle, centred low on the picture over a fall of ink, the band's type and colours */
  function sub(g, say, dt) {
    if (!say?.text) return;
    const k = (x) => x * K;
    const who = (say.who ?? "").toLowerCase();
    const max = Math.min(W * 0.52, k(760));
    const lineFont = `${who === "summary" ? "italic " : ""}500 ${k(21)}px ${F.body}`;
    g.font = lineFont;
    const lines = wrap(g, say.text, max, true);
    const lineH = 1.4 * k(21), whoH = 1.55 * k(13.5);
    const bottom = H - k(40);
    const top = bottom - lines.length * lineH - k(4) - whoH;
    const e = easeOut(dt / 0.45);
    // the fall of ink behind it, so it reads over any shot
    const fall = g.createLinearGradient(0, top - k(70), 0, H);
    fall.addColorStop(0, "rgba(11,6,16,0)");
    fall.addColorStop(0.45, "rgba(11,6,16,0.78)");
    fall.addColorStop(1, "rgba(11,6,16,0.9)");
    g.fillStyle = fall;
    g.fillRect(0, top - k(70), W, H - top + k(70));
    g.save();
    g.globalAlpha = e;
    g.translate(0, k(5) * (1 - e));
    g.textAlign = "center";
    // who, and the hook in a code chip
    g.font = `700 ${k(13.5)}px ${F.body}`;
    const whoBase = top + baseline(g, whoH);
    const name = say.who ?? "";
    const nameW = g.measureText(name).width;
    let chipW = 0;
    if (say.hook) {
      g.font = `400 ${k(12)}px ${F.code}`;
      chipW = g.measureText(say.hook).width + k(14);
    }
    const total = nameW + (chipW ? k(6) + chipW : 0);
    const left = W / 2 - total / 2;
    g.textAlign = "left";
    g.font = `700 ${k(13.5)}px ${F.body}`;
    g.fillStyle = WHO[who] ?? CREAM;
    g.fillText(name, left, whoBase);
    if (chipW) {
      // an inline code chip: its font's box plus 2px of padding, raised 1px (vertical-align: 1px)
      const cx = left + nameW + k(6);
      g.font = `400 ${k(12)}px ${F.code}`;
      const cm = g.measureText(say.hook);
      const ca = cm.fontBoundingBoxAscent ?? k(10), cd = cm.fontBoundingBoxDescent ?? k(3);
      const cb = whoBase - k(1);
      g.fillStyle = "rgba(243,231,211,0.1)";
      g.beginPath();
      g.roundRect(cx, cb - ca - k(2), chipW, ca + cd + k(4), k(4));
      g.fill();
      g.fillStyle = WHO[who] ?? CREAM;
      g.fillText(say.hook, cx + k(7), cb);
    }
    // the line
    g.textAlign = "center";
    g.font = lineFont;
    g.fillStyle = who === "summary" ? MUTED : CREAM;
    const lb = baseline(g, lineH);
    lines.forEach((line, i) => g.fillText(line, W / 2, top + whoH + k(4) + i * lineH + lb));
    g.restore();
  }

  let now = { key: null, note: null, at: 0 }, going = [], said = { key: null, say: null, at: 0 };
  return {
    fonts: () => Promise.all([`400 20px ${F.display}`, `700 20px ${F.body}`, `500 20px ${F.body}`, `400 20px ${F.code}`].map((f) => document.fonts.load(f))),
    reset() {
      now = { key: null, note: null, at: 0 };
      going = [];
      said = { key: null, say: null, at: 0 };
    },
    /** what frame i shows, read the way story-notes.js and the player read it */
    track(state, i) {
      const started = demo.story?.player ? demo.story.player.started : document.getElementById("story")?.dataset.started === "true";
      const n = started ? state.note ?? null : null;
      const key = n ? `${n.t}` : null;
      if (key !== now.key) {
        if (now.note) going.push({ note: now.note, at: i });
        now = { key, note: n, at: i };
      }
      const s = started ? state.say ?? null : null;
      const sk = s ? s.t : null;
      if (sk !== said.key) said = { key: sk, say: s, at: i };
    },
    paint(g, i) {
      if (said.say) sub(g, said.say, (i - said.at) / FPS);
      going = going.filter((o) => (i - o.at) / FPS < 0.32);
      for (const o of going) note(g, o.note, "out", (i - o.at) / FPS);
      if (now.note) note(g, now.note, "in", (i - now.at) / FPS);
    },
  };
}

// ───────────── the page ─────────────
const el = (tag, cls, ...kids) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k);
  return e;
};
const button = (cls, label, onclick) => {
  const b = el("button", cls, label);
  b.type = "button";
  b.addEventListener("click", onclick);
  return b;
};
const mb = (n) => `${(n / 1048576).toFixed(n < 1048576 * 10 ? 1 : 0)} MB`;
const secs = (n) => `${(n / FPS).toFixed(1)} s`;
const frame = () => new Promise((r) => requestAnimationFrame(() => r()));

export function create(ctx) {
  const q = new URLSearchParams(location.search);
  if (!q.has("record")) return null;
  const limit = Number(q.get("record")) > 0 ? Number(q.get("record")) : Infinity;
  const stage = ctx.canvas.parentElement;

  // ── the fixed canvas, the chrome hidden ──
  ctx.renderer.setPixelRatio(1); // the drawing buffer is the video: 1920×1080 exactly
  document.body.classList.add("is-recording");
  const fitView = () => {
    const s = Math.min(innerWidth / W, (innerHeight - 64) / H);
    stage.style.setProperty("--rec-scale", String(s));
    stage.style.setProperty("--rec-left", `${Math.max(0, (innerWidth - W * s) / 2)}px`);
  };
  fitView();
  addEventListener("resize", fitView);
  ctx.sound?.suspend?.(true); // the live sound stays out of it; the soundtrack renders on its own

  // ── the strip ──
  const status = el("p", "rec__status");
  status.setAttribute("aria-live", "polite");
  const links = el("p", "rec__links");
  const go = button("chip chip--go", "Record the Story", () => record());
  const audio = button("chip", "Render the soundtrack", () => soundtrack());
  const stopBtn = button("chip", "Stop", () => (cancel = true));
  stopBtn.hidden = true;
  stage.append(el("div", "rec",
    el("p", "rec__title", "Record mode"),
    el("p", "rec__what", `${W} × ${H}, ${FPS} fps, rendered one frame at a time`),
    el("div", "rec__actions", go, audio, stopBtn),
    status, links));

  let frames = storyFrames(limit);
  const say = (s) => (status.textContent = s);
  say(`The Story runs about ${secs(frames.length)} (${frames.length.toLocaleString()} frames) from the KIRO title.`);
  const offer = (blob, name, label) => {
    links.querySelector(`[download="${name}"]`)?.remove();
    const a = el("a", "rec__link", `${label} (${mb(blob.size)})`);
    a.href = URL.createObjectURL(blob);
    a.download = name;
    links.append(a);
  };

  // ── performance.now() on story time, while a frame renders ──
  const realNow = performance.now.bind(performance);
  let pinned = null, calls = 0;
  performance.now = () => (pinned == null ? realNow() : pinned + calls++ * 1e-4);

  // the frame as encoded: the picture with the notes and the subtitle painted on
  const comp = el("canvas", "rec__frame");
  comp.width = W;
  comp.height = H;
  comp.hidden = true;
  const g2 = comp.getContext("2d");
  stage.append(comp);
  const over = overlay();
  let index = -1;

  // what the rendered frames carried, for the soundtrack
  let captured = null, whole = false;
  let busy = false, cancel = false;
  const lock = (on, stoppable = false) => {
    busy = on;
    go.disabled = audio.disabled = on;
    stopBtn.hidden = !stoppable;
  };

  async function record() {
    if (busy) return;
    lock(true);
    cancel = false;
    frames = storyFrames(limit);
    captured = [];
    whole = false;
    ctx.setTab("story");
    await over.fonts();
    over.reset();
    await frame();
    await frame(); // the canvas has taken its 1920×1080 size
    const sink = (await encoderSink(comp)) ?? recorderSink(comp, realNow);
    if (!sink) {
      captured = null;
      lock(false);
      return say("This browser can record neither with WebCodecs nor with MediaRecorder.");
    }
    lock(true, true);
    ctx.loop.pause();
    const base = realNow(), t0 = realNow();
    const start = Math.round(INTRO * FPS);
    const cap = Number.isFinite(limit) ? frames.length : frames.length * 2; // a guard, should the player never end
    const band = document.getElementById("story");
    let error = null, ended = null;
    ctx.director.cut(ctx.shots["title-open"]);
    comp.hidden = false; // the preview is the encoded frame
    try {
      // until the player says it is done (it waits for long lines, demo.js), then the tail
      for (let i = 0; i < cap && !cancel && (ended == null || i < ended + TAIL * FPS); i++) {
        if (i === Math.round(LETTERS * FPS)) ctx.director.go(ctx.shots.title);
        if (i === start) document.getElementById("start")?.click(); // the player from the top, as a visitor starts it
        await frame();
        pinned = base + ((i + 1) * 1000) / FPS;
        calls = 0;
        index = i;
        ctx.loop.step(1 / FPS);
        pinned = null;
        // in the same task as the render, while the WebGL drawing buffer still holds the frame
        g2.drawImage(ctx.canvas, 0, 0, W, H);
        over.paint(g2, i);
        await sink.add(i);
        const player = demo.story?.player;
        if (ended == null && i > start && (player ? player.done : band?.dataset.playing === "false")) ended = i;
        if (i % 15 === 0) {
          const rate = (i + 1) / ((realNow() - t0) / 1000);
          say(`Recording frame ${(i + 1).toLocaleString()} (${secs(i + 1)} of about ${secs(frames.length)}) at ${rate.toFixed(1)} frames a second.`);
        }
      }
    } catch (e) {
      error = e;
      console.error(e);
    }
    pinned = null;
    index = -1;
    comp.hidden = true;
    ctx.loop.resume();
    let blob = null;
    try {
      blob = await sink.finish();
    } catch (e) {
      error ??= e;
    }
    const done = captured.length;
    whole = !error && !cancel; // the soundtrack follows these frames from now on
    if (blob) offer(blob, `blackout-story-${W}x${H}-${FPS}fps.webm`, "Download the video (.webm)");
    say(error ? `Recording failed after ${secs(done)}: ${error.message}` : `${cancel ? "Stopped after" : "Recorded"} ${done.toLocaleString()} frames (${secs(done)}) with ${sink.label}.`);
    lock(false);
  }

  async function soundtrack() {
    if (busy) return;
    lock(true);
    // the states of the frames last recorded, when that recording ran to the end; else the Story's timeline
    const src = whole && captured?.length ? captured : frames;
    say(`Rendering ${secs(src.length)} of sound offline…`);
    try {
      const t0 = realNow();
      const buffer = await renderSoundtrack(src, { fps: FPS });
      offer(wav(buffer), "blackout-story-soundtrack.wav", "Download the soundtrack (.wav)");
      say(`Soundtrack rendered in ${((realNow() - t0) / 1000).toFixed(1)} s: 48 kHz stereo, starting on the video's first frame, ${secs(src.length)} plus ${(buffer.duration - src.length / FPS).toFixed(0)} s for the last sounds to ring out.`);
    } catch (e) {
      console.error(e);
      say(`The soundtrack could not render: ${e.message}`);
    }
    lock(false);
  }

  window.__record = { record, soundtrack, frames: () => frames, captured: () => captured, stop: () => (cancel = true) };

  return {
    update(state) {
      if (!busy || !captured || !ctx.loop.paused || index < 0) return;
      over.track(state, index);
      captured.push({ rules: { ...(state.rules ?? {}) }, files: { ...(state.files ?? {}) }, newFiles: state.newFiles, night: state.night, blackout: state.blackout, forgotten: state.forgotten, ghost: state.ghost, meter: state.meter });
    },
  };
}
