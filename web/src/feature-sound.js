/*
 * Night sounds: every sound in Blackout is synthesised here with WebAudio. No samples, no music,
 * nothing to license. Each sound marks a change in the session, so the soundtrack carries the
 * same information as the picture:
 *
 *   a rule is filed            a drawing pin pressed into cork
 *   the agent reads files      a relay click per file (a tool call)
 *   the context fills          the street clock ticks, louder from 60%
 *   compaction starts          the power drops, then a bell strikes three times (midnight)
 *   the red word appears       a low drone
 *   a rule is lost             paper flutters off the wall
 *   a rule is weakened         a pencil scrape (paraphrased)
 *   a rule is restored         the pin goes back in, firmly
 *   a rule is broken           a sour two-note sting, and the ghost's moan
 *   always                     wind, stronger at night; crickets at dusk
 *
 *   import { createSound } from "./feature-sound.js";
 *   const sound = createSound();               // silent until enabled by a user gesture
 *   sound.mountToggle(document.querySelector(".rail"));   // a speaker button, class "icon"
 *   sound.update(state, dt);                   // every frame, with the same state the city gets
 *   sound.resync(state);                       // after a seek: adopt the state without playing it
 *   sound.play([{ cue: "lost" }]);             // play cues now (only while sound is on)
 *   sound.suspend(true);                       // silence without changing the visitor's choice
 *
 * The choice is remembered (localStorage "blackout:sound"); `?sound=1` turns it on for recording
 * (the browser still wants one click on the page before it plays anything).
 *
 * The same voices render offline: renderSoundtrack(states, { fps }) plays a list of per-frame states
 * into an OfflineAudioContext, frame i at i / fps seconds, and wav(buffer) encodes the result
 * (features/record.js uses both for the Story's soundtrack).
 */

import { TOLL_GAP } from "./feature-clock.js";

const KEY = "blackout:sound";
const ICON_ON =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 6h2.2L8 3.2v9.6L4.7 10H2.5z"/><path d="M10.4 5.6a3.4 3.4 0 0 1 0 4.8M12.2 3.9a5.8 5.8 0 0 1 0 8.2" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>';
const ICON_OFF =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 6h2.2L8 3.2v9.6L4.7 10H2.5z"/><path d="M10.6 6l3.6 4M14.2 6l-3.6 4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>';

const truthy = (o) => Object.keys(o ?? {}).filter((k) => o[k]);

/** A seeded generator (mulberry32), so an offline render comes out the same every time. */
export function seeded(seed = 1) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ── the state → cues ──────────────────────────────────────────────────────────────────────
function snapshot(s = {}) {
  return {
    rules: { ...(s.rules ?? {}) },
    files: truthy(s.files).length,
    night: !!s.night,
    blackout: !!s.blackout,
    forgotten: !!s.forgotten,
    ghost: !!s.ghost,
    meter: Number.isFinite(s.meter) ? s.meter : null,
  };
}

/** What changed between two snapshots, as a list of cues. */
function cues(a, b) {
  const out = [];
  if (!a.blackout && b.blackout) out.push({ cue: "power-down" });
  if (a.blackout && !b.blackout) out.push({ cue: "power-up" });
  if (!a.night && b.night) out.push({ cue: "midnight" });
  if (!a.forgotten && b.forgotten) out.push({ cue: "drone" });
  if (!a.ghost && b.ghost) out.push({ cue: "ghost" });
  for (const [id, st] of Object.entries(b.rules)) {
    const was = a.rules[id];
    if (was === st) continue;
    if (st === "lost") out.push({ cue: "lost", id });
    else if (st === "weak") out.push({ cue: "weak", id });
    else if (st === "restored") out.push({ cue: "restored", id });
    else if (st === "broken") out.push({ cue: "broken", id });
    else if (st === "lit" && !was) out.push({ cue: "filed", id });
  }
  for (let i = a.files; i < Math.min(b.files, a.files + 3); i++) out.push({ cue: "tool" });
  return out;
}

/** A seek lands many changes in one frame: adopt them silently rather than play a pile-up. */
const PILE_UP = 5;

/**
 * The voices on one audio context: the graph (master, reverb, shared noise, wind) and every sound.
 * `play(list, t0)` schedules cues from time t0; `ambient(cur, dt, t)` keeps the wind, crickets and
 * clock ticks going for one frame at time t. Live and offline rendering share it.
 */
function engine(ctx, { rand = Math.random, gain = 0 } = {}) {
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -14;
  comp.ratio.value = 4;
  const master = ctx.createGain();
  master.gain.value = gain;
  master.connect(comp).connect(ctx.destination);

  // a street at night: a short, dark reverb from decaying noise
  const len = Math.floor(ctx.sampleRate * 2.6);
  const ir = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = ir.getChannelData(c);
    for (let i = 0; i < len; i++) d[i] = (rand() * 2 - 1) * Math.pow(1 - i / len, 3.2);
  }
  const verb = ctx.createConvolver();
  verb.buffer = ir;
  const verbTone = ctx.createBiquadFilter();
  verbTone.type = "lowpass";
  verbTone.frequency.value = 2600;
  const wet = ctx.createGain();
  wet.gain.value = 0.5;
  wet.connect(verbTone).connect(verb).connect(master);

  // one second of white noise, shared by every noisy voice
  const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const nd = noise.getChannelData(0);
  for (let i = 0; i < nd.length; i++) nd[i] = rand() * 2 - 1;

  // the wind: looped noise through a slowly wandering low-pass
  const src = ctx.createBufferSource();
  src.buffer = noise;
  src.loop = true;
  const windFilter = ctx.createBiquadFilter();
  windFilter.type = "lowpass";
  windFilter.frequency.value = 420;
  windFilter.Q.value = 0.7;
  const windGain = ctx.createGain();
  windGain.gain.value = 0;
  src.connect(windFilter).connect(windGain).connect(master);
  src.start();

  /** an envelope on a fresh gain node: attack, then exponential decay to silence */
  function env(at, peak, attack, decay, dest = master) {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), at + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, at + attack + decay);
    g.connect(dest);
    return g;
  }
  function osc(type, freq, at, dur, dest) {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, at);
    o.connect(dest);
    o.start(at);
    o.stop(at + dur + 0.05);
    return o;
  }
  function burst(at, dur, filterType, freq, q, dest, offset = rand() * Math.max(0, 0.9 - dur)) {
    const s = ctx.createBufferSource();
    s.buffer = noise;
    const f = ctx.createBiquadFilter();
    f.type = filterType;
    f.frequency.setValueAtTime(freq, at);
    f.Q.value = q;
    s.connect(f).connect(dest);
    s.start(at, offset, dur + 0.05);
    return f;
  }

  // ── voices ──────────────────────────────────────────────────────────────────────────────
  /** A church bell: inharmonic partials (hum, prime, tierce, quint, nominal...), low ones ringing longest. */
  function bell(at, strength = 1) {
    const f0 = 174; // the prime, about F3; the hum sits an octave below
    const partials = [[0.5, 0.5, 6], [1, 0.42, 4.5], [1.19, 0.3, 3.2], [1.5, 0.18, 2.6], [2, 0.3, 2.4], [2.52, 0.12, 1.6], [3.01, 0.1, 1.2], [4.16, 0.06, 0.8], [5.43, 0.04, 0.5]];
    for (const [ratio, amp, decay] of partials) {
      const g = env(at, amp * 0.32 * strength, 0.004, decay);
      g.connect(wet);
      osc("sine", f0 * ratio * (1 + (rand() - 0.5) * 0.002), at, decay + 0.1, g);
    }
    // the clapper
    burst(at, 0.05, "bandpass", 2400, 1.2, env(at, 0.18 * strength, 0.001, 0.05));
  }

  /** The power drops: a heavy switch, then the mains hum sinks away. */
  function powerDown(at) {
    burst(at, 0.04, "lowpass", 900, 0.8, env(at, 0.5, 0.001, 0.09));
    const thud = env(at, 0.5, 0.004, 0.5);
    const o = osc("sine", 90, at, 0.6, thud);
    o.frequency.exponentialRampToValueAtTime(32, at + 0.5);
    const hum = env(at, 0.08, 0.01, 1.4);
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 700;
    lp.connect(hum);
    const h = osc("sawtooth", 120, at, 1.5, lp);
    h.frequency.exponentialRampToValueAtTime(38, at + 1.4);
  }
  function powerUp(at) {
    const hum = env(at, 0.05, 0.5, 0.5);
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 800;
    lp.connect(hum);
    const h = osc("sawtooth", 45, at, 1.1, lp);
    h.frequency.exponentialRampToValueAtTime(120, at + 0.9);
  }

  /** A notice comes off the wall: paper flapping as it falls, the flaps slowing and dropping in pitch. */
  function paperFall(at) {
    const dur = 0.9;
    const g = ctx.createGain();
    g.gain.value = 0;
    g.connect(master);
    g.connect(wet);
    let t = at;
    let gap = 0.025;
    while (t < at + dur) {
      const k = (t - at) / dur;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.34 * (1 - k * 0.7) * (0.6 + rand() * 0.4), t + gap * 0.35);
      g.gain.linearRampToValueAtTime(0.0001, t + gap);
      t += gap;
      gap *= 1.08;
    }
    const f = burst(at, dur, "bandpass", 4200, 1.4, g);
    f.frequency.exponentialRampToValueAtTime(1300, at + dur);
  }

  /** Paraphrased: a short pencil scrape. */
  function scrape(at) {
    const f = burst(at, 0.32, "bandpass", 2600, 2, env(at, 0.5, 0.03, 0.28));
    f.frequency.linearRampToValueAtTime(1700, at + 0.3);
  }

  /** A drawing pin into cork; `firm` for a restore. */
  function pin(at, firm = false) {
    burst(at, 0.012, "highpass", 3800, 0.7, env(at, firm ? 0.22 : 0.12, 0.001, 0.02));
    const ping = env(at + 0.004, firm ? 0.12 : 0.06, 0.001, 0.05);
    const o = osc("sine", 2100, at + 0.004, 0.08, ping);
    o.frequency.exponentialRampToValueAtTime(950, at + 0.05);
    const knock = env(at + 0.006, firm ? 0.35 : 0.16, 0.002, 0.09);
    osc("triangle", firm ? 165 : 210, at + 0.006, 0.12, knock);
  }

  /** A tool call: a relay closing. */
  function relay(at) {
    burst(at, 0.006, "bandpass", 5200, 1.2, env(at, 0.4, 0.0005, 0.012));
    osc("square", 2600, at, 0.02, env(at, 0.012, 0.0005, 0.015));
  }

  /** A broken rule: two sour notes a tritone apart, swelling and cut. */
  function sting(at) {
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(400, at);
    lp.frequency.exponentialRampToValueAtTime(2400, at + 0.35);
    const g = env(at, 0.07, 0.18, 0.9);
    lp.connect(g);
    g.connect(wet);
    for (const f of [146.8, 207.7, 293.7 * 1.003]) osc("sawtooth", f, at, 1.2, lp);
  }

  /** The ghost: a theremin-like moan that rises, wavers and sinks. */
  function moan(at) {
    const g = env(at, 0.16, 0.6, 1.9);
    g.connect(wet);
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 1400;
    lp.connect(g);
    const o = osc("triangle", 330, at, 2.6, lp);
    o.frequency.setValueAtTime(330, at);
    o.frequency.exponentialRampToValueAtTime(560, at + 0.9);
    o.frequency.exponentialRampToValueAtTime(410, at + 2.4);
    const vib = ctx.createOscillator();
    vib.frequency.value = 5.5;
    const depth = ctx.createGain();
    depth.gain.value = 9;
    vib.connect(depth).connect(o.frequency);
    vib.start(at);
    vib.stop(at + 2.7);
  }

  /** The red word: a low drone, root and fifth, swelling in. */
  function drone(at) {
    const g = env(at, 0.12, 1.2, 2.6);
    g.connect(wet);
    for (const f of [55, 82.4, 110.3]) osc("sine", f, at, 4, g);
  }

  function tick(at, tock, loud) {
    burst(at, 0.01, "bandpass", tock ? 2300 : 3100, 4, env(at, 0.06 * loud, 0.0005, 0.03));
  }

  function cricket(at) {
    const g = env(at, 0.015, 0.005, 0.18);
    const am = ctx.createGain();
    am.gain.value = 0;
    am.connect(g);
    const lfo = ctx.createOscillator();
    lfo.type = "square";
    lfo.frequency.value = 32;
    lfo.connect(am.gain);
    lfo.start(at);
    lfo.stop(at + 0.25);
    osc("sine", 4300 + rand() * 300, at, 0.22, am);
  }

  /** Schedule a list of cues from t0. */
  function play(list, t0) {
    let paper = 0, pins = 0, tools = 0;
    for (const c of list) {
      switch (c.cue) {
        case "power-down": powerDown(t0); break;
        case "power-up": powerUp(t0); break;
        case "midnight": for (let i = 0; i < 3; i++) bell(t0 + 0.25 + i * TOLL_GAP, i ? 0.8 : 1); break;
        case "drone": drone(t0); break;
        case "ghost": moan(t0 + 0.3); break;
        case "lost": paperFall(t0 + 0.3 * paper++); break;
        case "weak": scrape(t0 + 0.3 * paper++); break;
        case "restored": pin(t0 + 0.28 * pins++, true); break;
        case "filed": pin(t0 + 0.2 * pins++); break;
        case "broken": sting(t0); break;
        case "tool": relay(t0 + 0.07 * tools++); break;
      }
    }
  }

  // wind, crickets and the clock: one frame's worth at time t
  let tickClock = 0, tickIdx = 0, cricketClock = 1.5, night = 0;
  function ambient(cur, dt, t) {
    // wind and crickets follow the night
    night += ((cur.night ? 1 : 0) - night) * (1 - Math.exp(-dt * 0.8));
    windGain.gain.setTargetAtTime(0.025 + 0.07 * night, t, 0.3);
    windFilter.frequency.setTargetAtTime(380 + 260 * Math.sin(t * 0.23) * Math.sin(t * 0.07 + 1), t, 0.5);
    cricketClock -= dt;
    if (cricketClock <= 0) {
      cricketClock = 0.9 + rand() * 2.4;
      if (night < 0.5) cricket(t + 0.01);
    }
    // the clock ticks once a second, audible from 60% of the window, loudest at the threshold
    const loud = cur.meter == null || cur.blackout ? 0 : Math.min(1, Math.max(0, (cur.meter - 60) / 25));
    tickClock += dt;
    if (tickClock >= 1) {
      tickClock %= 1;
      if (loud > 0) tick(t + 0.01, tickIdx++ % 2 === 1, 0.3 + 0.7 * loud);
    }
  }

  return { ctx, master, play, ambient };
}

export function createSound({ volume = 0.8, context = null } = {}) {
  let ctx = null, voices = null;
  let enabled = false, held = false;
  let prev = null;
  const buttons = new Set();

  function boot() {
    if (ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!context && !AC) return;
    ctx = context ?? new AC(); // an OfflineAudioContext in tests
    voices = engine(ctx);
  }
  const live = () => enabled && !held && ctx && ctx.state === "running";

  function update(state, dt = 1 / 60) {
    const cur = snapshot(state);
    if (!prev) return void (prev = cur);
    const list = cues(prev, cur);
    prev = cur;
    if (!live()) return;
    if (list.length > PILE_UP) return;
    voices.play(list, ctx.currentTime + 0.02);
    voices.ambient(cur, dt, ctx.currentTime);
  }

  const level = () => (enabled && !held ? volume : 0);
  function setEnabled(on) {
    enabled = !!on;
    try { localStorage.setItem(KEY, enabled ? "on" : "off"); } catch {}
    if (enabled) {
      boot();
      ctx?.resume?.();
    }
    if (ctx) voices.master.gain.setTargetAtTime(level(), ctx.currentTime, 0.08);
    for (const b of buttons) paint(b);
  }

  function paint(b) {
    b.innerHTML = enabled ? ICON_ON : ICON_OFF;
    b.setAttribute("aria-pressed", String(enabled));
    b.setAttribute("aria-label", enabled ? "Sound on" : "Sound off");
    b.title = enabled ? "Sound on (M)" : "Sound off (M)";
  }

  /** A speaker button (class "icon", like the player's buttons), appended to `container`. */
  function mountToggle(container, { className = "icon", key = "m" } = {}) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = className;
    b.dataset.feature = "sound";
    b.addEventListener("click", () => setEnabled(!enabled));
    buttons.add(b);
    paint(b);
    container?.appendChild(b);
    if (key && buttons.size === 1) {
      addEventListener("keydown", (e) => {
        if (e.key.toLowerCase() === key && !e.metaKey && !e.ctrlKey && !e.altKey && !e.target.closest?.("input, textarea, [contenteditable]")) setEnabled(!enabled);
      });
    }
    return b;
  }

  // a remembered choice, or ?sound=1, waits for the first gesture (autoplay rules)
  let wanted = false;
  try { wanted = new URLSearchParams(location.search).get("sound") === "1" || localStorage.getItem(KEY) === "on"; } catch {}
  if (wanted) {
    enabled = true;
    const go = () => { setEnabled(true); removeEventListener("pointerdown", go); removeEventListener("keydown", go); };
    addEventListener("pointerdown", go);
    addEventListener("keydown", go);
  }

  return {
    update,
    resync: (state) => void (prev = snapshot(state)),
    setEnabled,
    toggle: () => setEnabled(!enabled),
    mountToggle,
    get enabled() { return enabled; },
    /** whether the visitor has ever chosen (localStorage), for a first-visit prompt */
    get chosen() {
      try { return localStorage.getItem(KEY) != null; } catch { return true; }
    },
    /** play cues now, if sound is on: for changes the frame state does not carry */
    play(list) {
      if (live()) voices.play(list, ctx.currentTime + 0.02);
    },
    /** silence everything without touching the visitor's choice (features/record.js) */
    suspend(on) {
      held = !!on;
      if (ctx) voices.master.gain.setTargetAtTime(level(), ctx.currentTime, 0.05);
    },
    /** for tests: the cues a change from state a to state b would play */
    cues: (a, b) => cues(snapshot(a), snapshot(b)),
    /** play one cue by name, for checking a sound by ear (or into an OfflineAudioContext) */
    preview(cue) {
      boot();
      if (!ctx) return;
      if (context) voices.master.gain.value = volume;
      voices.play([{ cue }], ctx.currentTime + 0.02);
    },
  };
}

/**
 * Render a run of frame states offline: frame i plays at i / fps seconds, through the same cue rules
 * as the live sound (a change of more than five things in one frame stays silent). Seeded, so the same
 * states give the same audio. Resolves to an AudioBuffer of `states.length / fps + tail` seconds.
 */
export async function renderSoundtrack(states, { fps = 60, sampleRate = 48000, volume = 0.8, seed = 7, tail = 3 } = {}) {
  const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!OAC) throw new Error("This browser has no OfflineAudioContext");
  const seconds = states.length / fps + tail;
  const ac = new OAC(2, Math.ceil(seconds * sampleRate), sampleRate);
  const v = engine(ac, { rand: seeded(seed), gain: volume });
  const dt = 1 / fps;
  let prev = null;
  states.forEach((s, i) => {
    const t = i * dt;
    const cur = snapshot(s);
    if (prev) {
      const list = cues(prev, cur);
      if (list.length <= PILE_UP) v.play(list, t + 0.02);
    }
    prev = cur;
    v.ambient(cur, dt, t);
  });
  return ac.startRendering();
}

/** A 16-bit PCM WAV file of an AudioBuffer. */
export function wav(buffer) {
  const ch = buffer.numberOfChannels, n = buffer.length, rate = buffer.sampleRate;
  const out = new DataView(new ArrayBuffer(44 + n * ch * 2));
  const str = (o, s) => [...s].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF");
  out.setUint32(4, 36 + n * ch * 2, true);
  str(8, "WAVE");
  str(12, "fmt ");
  out.setUint32(16, 16, true);
  out.setUint16(20, 1, true); // PCM
  out.setUint16(22, ch, true);
  out.setUint32(24, rate, true);
  out.setUint32(28, rate * ch * 2, true);
  out.setUint16(32, ch * 2, true);
  out.setUint16(34, 16, true);
  str(36, "data");
  out.setUint32(40, n * ch * 2, true);
  const data = [...Array(ch)].map((_, c) => buffer.getChannelData(c));
  let o = 44;
  for (let i = 0; i < n; i++)
    for (let c = 0; c < ch; c++) {
      const x = Math.max(-1, Math.min(1, data[c][i]));
      out.setInt16(o, x < 0 ? x * 0x8000 : x * 0x7fff, true);
      o += 2;
    }
  return new Blob([out.buffer], { type: "audio/wav" });
}
