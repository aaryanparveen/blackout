import { CHAPTERS, DURATION, LENGTH, stateAt } from "./demo-script.js";

const ICON = {
  pause: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3.5" y="2.5" width="3" height="11" rx="0.5"/><rect x="9.5" y="2.5" width="3" height="11" rx="0.5"/></svg>',
  play: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.6v10.8a.6.6 0 0 0 .9.5l8.6-5.4a.6.6 0 0 0 0-1L4.9 2.1a.6.6 0 0 0-.9.5z"/></svg>',
  replay: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5a5.5 5.5 0 1 1-5.3 4.1" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M1.6 2.4l1.2 4.4 4.3-1.4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

/** The Story's player, for features that act on it (features/clock-click.js pauses it on the clock). */
export const story = { player: null };

/** How long a subtitle stays up before the next may replace it: 2.5 s, longer for long lines. */
export const holdFor = (text = "") => Math.min(8, Math.max(2.5, 0.9 + 0.3 * text.split(/\s+/).filter(Boolean).length));

/**
 * Plays the scripted session: subtitles, chapter rail, context meter, and the city's state (the
 * notes on the picture are features/story-notes.js, reading state.note).
 * The script's clock waits whenever the next line would replace one that has not been up long
 * enough to read, so nothing flashes by.
 */
export class DemoPlayer {
  constructor({ shots, director, onEnd }) {
    this.shots = shots;
    this.director = director;
    this.onEnd = onEnd;
    this.t = 0;
    this.playing = false;
    this.started = false;
    this.active = false;
    this.sayAge = Infinity; // seconds the current line has been up
    this.endWait = 0;
    this.state = stateAt(0);
    this.prev = { shot: null, say: null, chapter: -1 };
    this.aside = null; // a shot outside the script, held while paused (lookAside)
    story.player = this;

    this.$band = document.getElementById("story");
    this.$who = document.getElementById("sub-who");
    this.$line = document.getElementById("sub-line");
    this.$sub = document.getElementById("sub");
    this.$chapters = document.getElementById("chapters");
    this.$fill = document.getElementById("rail-fill");
    this.$play = document.getElementById("play");
    this.$playIcon = document.getElementById("play-icon");
    this.$playLabel = document.getElementById("play-label");
    this.$meter = document.getElementById("meter-fill");
    this.$meterVal = document.getElementById("meter-val");

    for (const [i, c] of CHAPTERS.entries()) {
      const li = document.createElement("li");
      li.style.left = `${(c.t / DURATION) * 100}%`;
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = c.label;
      b.addEventListener("click", () => this.seek(c.t, true));
      li.appendChild(b);
      this.$chapters.appendChild(li);
      c.$ = b;
      c.i = i;
    }
    this.$play.addEventListener("click", () => this.toggle());
    document.getElementById("restart").addEventListener("click", () => this.seek(0, true));
    document.getElementById("start").addEventListener("click", () => this.start());
    addEventListener("keydown", (e) => {
      if (this.active && e.code === "Space" && !e.target.closest("button, a, input, select, textarea, [tabindex]")) {
        e.preventDefault();
        this.started ? this.toggle() : this.start();
      }
    });
    this.setIcon();
  }

  get done() {
    return this.t >= DURATION;
  }

  setIcon() {
    const [icon, label] = this.done ? [ICON.replay, "Replay"] : this.playing ? [ICON.pause, "Pause"] : [ICON.play, "Play"];
    this.$playIcon.innerHTML = icon;
    this.$playLabel.textContent = label;
    this.$band.dataset.playing = this.playing ? "true" : "false";
  }

  /** Leave the intro and run the story from the top. */
  start() {
    this.started = true;
    this.$band.dataset.started = "true";
    this.seek(0, false);
  }

  /** Back to the intro, from the top: the film is left (features/story-film.js, Esc). */
  exit() {
    this.back();
    this.started = false;
    this.playing = false;
    this.t = 0;
    this.state = stateAt(0);
    this.prev = { shot: null, say: null, chapter: -1 };
    this.$band.dataset.started = "false";
    this.setIcon();
    if (this.shots.title) this.director.go(this.shots.title);
  }

  /**
   * Pause and look at a shot outside the script (a click on the clock). Play goes back to the
   * script's own shot and carries on from where it paused.
   */
  lookAside(shot) {
    if (!shot) return;
    if (this.playing) {
      this.playing = false;
      this.setIcon();
    }
    this.aside = shot;
    this.director.go(shot);
  }

  /** Back from lookAside: the script's shot is taken again on the next frame. */
  back() {
    if (!this.aside) return;
    this.aside = null;
    this.prev.shot = null;
  }

  toggle() {
    this.back();
    if (!this.started) return this.start();
    if (this.done) return this.seek(0, true);
    this.playing = !this.playing;
    this.setIcon();
  }

  enter() {
    this.active = true;
    // the intro's "…on the real axios code, about two minutes" (main.js writes a figure at boot; this
    // runs after it)
    const len = document.getElementById("story-length");
    if (len) len.textContent = LENGTH;
    this.$band.dataset.started = String(this.started);
    if (!this.started) return;
    if (this.done) this.seek(0, false);
    else {
      this.prev.shot = null; // take the story's current shot again
      this.prev.say = null;
    }
  }

  leave() {
    this.back();
    this.active = false;
    this.playing = false;
    this.setIcon();
  }

  seek(t, cut) {
    this.aside = null;
    this.t = Math.max(0, Math.min(DURATION, t));
    this.playing = true;
    this.endWait = 0;
    this.state = stateAt(this.t);
    const shot = this.shots[this.state.shot];
    if (shot) cut ? this.director.cut(shot) : this.director.go(shot);
    this.prev.shot = this.state.shot;
    this.prev.say = null;
    this.sayAge = Infinity;
    this.setIcon();
  }

  /** Advance the clock by dt, but hold before a line that would cut the current one short. */
  advance(dt) {
    const cur = this.state.say;
    this.sayAge += dt;
    let t = Math.min(DURATION, this.t + dt);
    const next = stateAt(t).say;
    if (cur && next && next.t !== cur.t && this.sayAge < holdFor(cur.text)) t = Math.min(t, next.t - 1e-3);
    this.t = Math.max(this.t, t);
  }

  update(dt) {
    if (this.active && this.started && this.playing) {
      this.advance(dt);
      if (this.done) {
        this.playing = false;
        this.setIcon();
      }
    }
    if (this.active && this.done && this.onEnd) {
      this.endWait += dt;
      if (this.endWait > 3) {
        this.endWait = -Infinity;
        this.onEnd();
      }
    }
    const s = (this.state = stateAt(this.t));
    if (!this.started) return s;

    if (!this.aside && s.shot !== this.prev.shot) {
      this.prev.shot = s.shot;
      if (this.shots[s.shot]) this.director.go(this.shots[s.shot]);
    }

    if (s.say?.t !== this.prev.say?.t) {
      this.prev.say = s.say;
      this.sayAge = 0;
      const who = s.say?.who ?? "";
      this.$sub.dataset.who = who.toLowerCase();
      this.$who.textContent = who;
      if (s.say?.hook) {
        const code = document.createElement("code");
        code.textContent = s.say.hook;
        this.$who.append(" ", code);
      }
      this.$line.textContent = s.say?.text ?? "";
      this.$sub.classList.remove("is-in");
      void this.$sub.offsetWidth;
      this.$sub.classList.add("is-in");
    }

    if (s.chapter !== this.prev.chapter) {
      this.prev.chapter = s.chapter;
      CHAPTERS.forEach((c) => c.$.setAttribute("aria-current", c.i === s.chapter ? "step" : "false"));
    }

    this.$fill.style.transform = `scaleX(${this.t / DURATION})`;
    this.$meter.style.transform = `scaleX(${s.meter / 100})`;
    this.$meterVal.textContent = `${s.meter}%`;
    this.$meter.parentElement.parentElement.classList.toggle("is-high", s.meter >= 80);
    return s;
  }
}
