/*
 * The Story's music: a slow western, synthesised here with WebAudio, so there is nothing to
 * license (a helper module, no `create`; features/story-film.js plays it, fuller in the prologue,
 * quieter under the session, and silent while the city is dark at midnight).
 *
 * A plucked guitar (Karplus-Strong) picks A minor, D minor and E in 3/4; a whistle carries a lonesome
 * tune over it, with a slide into each phrase and a slow vibrato; a soft kick on the one and a far-off
 * woodblock keep time. Everything runs through one long, dark reverb, as if across an empty street.
 * Sixteen bars, looping, scheduled a little ahead of the clock.
 *
 *   const music = createMusic();
 *   music.start();   // after a user gesture (the click on "Play the story")
 *   music.pause(true) / music.pause(false);
 *   music.level(0.3); // how loud, eased
 *   music.stop();    // fades out over a second and a half
 */

const BPM = 74;
const BEAT = 60 / BPM;
const BAR = 3 * BEAT;
const hz = (m) => 440 * 2 ** ((m - 69) / 12);

// sixteen bars: the progression, and the guitar's six eighth-notes over each chord
const CHORDS = ["Am", "Am", "Dm", "Am", "E", "E", "Am", "Am", "Am", "Am", "Dm", "Dm", "Am", "E", "Am", "Am"];
const PICK = {
  Am: [45, 52, 57, 60, 57, 52], // A2 E3 A3 C4 A3 E3
  Dm: [50, 57, 62, 65, 62, 57], // D3 A3 D4 F4 D4 A3
  E: [40, 47, 52, 56, 52, 47], //  E2 B2 E3 G#3 E3 B2
};
// the whistle: [beat, beats, midi] over the sixteen bars (48 beats); bars 9 and 10 are the guitar alone
const TUNE = [
  [0, 3, 76], [3, 2, 81], [5, 1, 79], [6, 2, 77], [8, 1, 76], [9, 2, 76], [11, 1, 74],
  [12, 1, 74], [13, 1, 76], [14, 1, 77], [15, 2, 76], [17, 1, 74], [18, 1, 72], [19, 1, 71], [20, 1, 68], [21, 3, 69],
  [30, 2, 81], [32, 1, 77], [33, 3, 74], [36, 1, 72], [37, 1, 74], [38, 1, 76], [39, 3, 71],
  [42, 2, 72], [44, 1, 71], [45, 3, 69],
];

export function createMusic({ volume = 0.55 } = {}) {
  let ac = null, out = null, wet = null, dry = null, noise = null;
  let timer = 0, next = 0, bar = 0, running = false, stopAt = 0, want = volume;
  const plucks = new Map();

  function boot() {
    if (ac) return true;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    ac = new AC();
    const comp = ac.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.ratio.value = 3;
    out = ac.createGain();
    out.gain.value = 0;
    out.connect(comp).connect(ac.destination);
    // the reverb: a long, darkened tail of noise
    const rev = ac.createConvolver();
    const len = Math.round(ac.sampleRate * 3.2), ir = ac.createBuffer(2, len, ac.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = ir.getChannelData(c);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        lp += 0.35 * ((Math.random() * 2 - 1) - lp);
        d[i] = lp * Math.pow(1 - i / len, 2.6);
      }
    }
    rev.buffer = ir;
    wet = ac.createGain();
    wet.gain.value = 0.55;
    dry = ac.createGain();
    dry.gain.value = 0.8;
    wet.connect(rev).connect(out);
    dry.connect(out);
    // a second of white noise, for the whistle's breath, the woodblock and the shaker
    noise = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
    const n = noise.getChannelData(0);
    for (let i = 0; i < n.length; i++) n[i] = Math.random() * 2 - 1;
    return true;
  }

  const send = (node, w = 1) => {
    node.connect(dry);
    const g = ac.createGain();
    g.gain.value = w;
    node.connect(g).connect(wet);
  };

  /** A plucked string, Karplus-Strong, rendered once per pitch. */
  function pluckBuffer(m) {
    if (plucks.has(m)) return plucks.get(m);
    const sr = ac.sampleRate, f = hz(m), N = Math.max(2, Math.round(sr / f)), len = Math.round(sr * 3);
    const buf = ac.createBuffer(1, len, sr), d = buf.getChannelData(0);
    const ring = new Float32Array(N);
    let prev = 0;
    for (let i = 0; i < N; i++) ring[i] = prev = 0.55 * prev + 0.45 * (Math.random() * 2 - 1); // a softened pick
    const decay = 0.9965 - Math.max(0, m - 60) * 0.0004;
    let k = 0;
    for (let i = 0; i < len; i++) {
      const a = ring[k], b = ring[(k + 1) % N];
      d[i] = a;
      ring[k] = decay * 0.5 * (a + b);
      k = (k + 1) % N;
    }
    plucks.set(m, buf);
    return buf;
  }

  function pluck(m, t, gain) {
    const s = ac.createBufferSource();
    s.buffer = pluckBuffer(m);
    const g = ac.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.setTargetAtTime(0, t + 2.2, 0.25);
    const tone = ac.createBiquadFilter();
    tone.type = "lowpass";
    tone.frequency.value = 2600;
    s.connect(tone).connect(g);
    send(g, 0.6);
    s.start(t);
    s.stop(t + 3);
  }

  function whistle(m, t, beats) {
    const dur = beats * BEAT, end = t + dur;
    const o = ac.createOscillator();
    o.type = "sine";
    // slide up into the note, then a slow vibrato that widens as it is held
    o.frequency.setValueAtTime(hz(m - 1.2), t);
    o.frequency.exponentialRampToValueAtTime(hz(m), t + 0.11);
    const lfo = ac.createOscillator(), depth = ac.createGain();
    lfo.frequency.value = 5.3;
    depth.gain.setValueAtTime(0, t);
    depth.gain.linearRampToValueAtTime(hz(m) * 0.012, t + Math.min(dur, 0.7));
    lfo.connect(depth).connect(o.frequency);
    const g = ac.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.16, t + 0.07);
    g.gain.setValueAtTime(0.16, end - 0.12);
    g.gain.linearRampToValueAtTime(0, end + 0.08);
    o.connect(g);
    // breath: a little band-passed noise on the same envelope
    const b = ac.createBufferSource();
    b.buffer = noise;
    b.loop = true;
    const bp = ac.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = hz(m) * 2;
    bp.Q.value = 6;
    const bg = ac.createGain();
    bg.gain.setValueAtTime(0, t);
    bg.gain.linearRampToValueAtTime(0.03, t + 0.05);
    bg.gain.linearRampToValueAtTime(0, end + 0.05);
    b.connect(bp).connect(bg);
    send(g, 1.2);
    send(bg, 1.2);
    for (const x of [o, lfo, b]) {
      x.start(t);
      x.stop(end + 0.2);
    }
  }

  function kick(t, gain = 0.5) {
    const o = ac.createOscillator();
    o.frequency.setValueAtTime(70, t);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.25);
    const g = ac.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
    o.connect(g);
    send(g, 0.4);
    o.start(t);
    o.stop(t + 0.55);
  }

  function block(t, f, gain) {
    const s = ac.createBufferSource();
    s.buffer = noise;
    const bp = ac.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = f;
    bp.Q.value = 9;
    const g = ac.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.07);
    s.connect(bp).connect(g);
    send(g, 0.9);
    s.start(t, Math.random() * 0.8);
    s.stop(t + 0.1);
  }

  function playBar(i, t) {
    const n = i % 16;
    const pick = PICK[CHORDS[n]];
    pick.forEach((m, k) => pluck(m, t + k * (BEAT / 2) + (k ? Math.random() * 0.012 : 0), k === 0 ? 0.42 : 0.26 - (k % 2) * 0.04));
    kick(t, n % 4 === 0 ? 0.55 : 0.35);
    // far off, like hooves: two woodblocks on the off-beats
    block(t + BEAT * 1.5, 1250, 0.05);
    block(t + BEAT * 2.5, 1050, 0.04);
    for (const [beat, beats, m] of TUNE) if (Math.floor(beat / 3) === n) whistle(m, t + (beat - n * 3) * BEAT, beats);
  }

  function schedule() {
    if (!ac || !running) return;
    while (next < ac.currentTime + 0.8) {
      playBar(bar++, next);
      next += BAR;
    }
  }

  return {
    get on() {
      return running;
    },
    start() {
      if (!boot()) return;
      clearTimeout(stopAt);
      ac.resume?.();
      if (!running) {
        running = true;
        bar = 0;
        next = ac.currentTime + 0.15;
        schedule();
        timer = setInterval(schedule, 150);
      }
      out.gain.cancelScheduledValues(ac.currentTime);
      out.gain.setTargetAtTime(want, ac.currentTime, 0.5);
    },
    level(v) {
      if (Math.abs(v - want) < 1e-3) return;
      want = v;
      if (ac && running) out.gain.setTargetAtTime(v, ac.currentTime, 0.6);
    },
    pause(on) {
      if (!ac || !running) return;
      on ? ac.suspend?.() : ac.resume?.();
    },
    stop(fade = 1.5) {
      if (!ac || !running) return;
      ac.resume?.();
      out.gain.cancelScheduledValues(ac.currentTime);
      out.gain.setTargetAtTime(0, ac.currentTime, fade / 4);
      clearTimeout(stopAt);
      stopAt = setTimeout(() => {
        running = false;
        clearInterval(timer);
      }, fade * 1000 + 300);
    },
  };
}
