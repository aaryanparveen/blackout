/*
 * The Story's notes: small paper slips pinned to a corner of the picture, in the style of the rule
 * notices in the rooms (cream paper, an ink outline, two red pins, an id over a double rule, a teal
 * label). Before the action they set the scene; during it, one note says what the beat is doing.
 *
 * The script owns the words and the timing (demo-script.js: an event's `note`, folded into
 * `state.note` by stateAt). A note comes down when its time is up or the shot changes, so it never
 * sits over the next shot's subject. `at` picks the corner the shot leaves free: tl, tr, bl, br, ml, mr.
 * Notes show only while the Story is playing (or paused) on its tab.
 *
 * `storyNotes.pin(note)` puts up a note of another module's (features/clock-click.js: the clock's
 * read when the Story is paused on it); it stays until the Story plays again or `unpin()`.
 */
import "./story-notes.css";

function grain() {
  const c = document.createElement("canvas");
  c.width = c.height = 96;
  const g = c.getContext("2d");
  let s = 7;
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 260; i++) {
    g.fillStyle = r() < 0.6 ? "rgba(91,74,125,0.09)" : "rgba(255,255,255,0.1)";
    g.fillRect(Math.floor(r() * 96), Math.floor(r() * 96), 2, 2);
  }
  return `url(${c.toDataURL()})`;
}

/** Pin a note over the Story from another module; it comes down when the Story plays on. */
export const storyNotes = {
  pinned: null,
  pin(n) {
    this.pinned = n ? { ...n, t: `pin${++pins}` } : null;
  },
  unpin() {
    this.pinned = null;
  },
};
let pins = 0;

export function create(ctx) {
  const stage = ctx.page("sheets") ?? ctx.canvas.parentElement;
  const story = ctx.page("story");
  const layer = document.createElement("div");
  layer.className = "snotes";
  layer.setAttribute("aria-live", "polite");
  layer.style.setProperty("--snote-grain", grain());
  stage.append(layer);

  let key = null, cur = null;

  function drop(el) {
    if (!el) return;
    el.dataset.state = "out";
    setTimeout(() => el.remove(), 320);
  }

  function show(n) {
    drop(cur);
    cur = null;
    if (!n) return;
    const el = document.createElement("div");
    el.className = `snote snote--${n.at ?? "tl"}`;
    el.dataset.state = "in";
    const head = document.createElement("div");
    head.className = "snote__head";
    const id = document.createElement("span");
    id.className = "snote__id";
    id.textContent = n.head ?? "";
    head.append(id);
    if (n.label) {
      const label = document.createElement("span");
      label.className = "snote__label";
      label.textContent = n.label;
      head.append(label);
    }
    const p = document.createElement("p");
    p.className = "snote__text";
    p.textContent = n.text;
    el.append(head, p);
    layer.append(el);
    void el.offsetWidth;
    el.dataset.state = "";
    cur = el;
  }

  return {
    update(state) {
      const here = ctx.tab === "story";
      if (storyNotes.pinned && (!here || story?.dataset.playing === "true")) storyNotes.unpin();
      const on = here && story?.dataset.started === "true";
      const n = storyNotes.pinned ?? (on ? state.note : null);
      const k = n ? `${n.t}` : null;
      if (k === key) return;
      key = k;
      show(n);
    },
    onTab(name) {
      if (name === "story") return;
      storyNotes.unpin();
      key = null;
      show(null);
    },
  };
}
