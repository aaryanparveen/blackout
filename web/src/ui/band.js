import { STATES, STATE_ORDER, fmt, plural, when, day, graphSel, isAuditRule } from "./data.js";

/*
 * The text band under the picture, for Explore, Map and Graph: one building's folder, files,
 * import links and rules (with their state and history), a rule on its own, or the idle summary.
 * In the Graph it reads whichever node is selected, graphify-style: a folder's summary, exports,
 * top files, links and rules, or one file, symbol or summary note.
 * All text lives here, never over the scene.
 */

/** One <style> per module, added once (style.css stays the app's shared stylesheet). */
export function injectCSS(id, css) {
  if (document.getElementById(id)) return;
  document.head.append(Object.assign(document.createElement("style"), { id, textContent: css }));
}

const CSS = `
.info.kg-read { grid-template-columns: minmax(250px, 1.45fr) minmax(0, 1.6fr) minmax(0, 0.95fr) minmax(0, 1fr) minmax(0, 0.95fr); gap: 28px; }
.info.kg-read--4 { grid-template-columns: minmax(250px, 1.45fr) minmax(0, 1.75fr) minmax(0, 1fr) minmax(0, 1fr); }
.info.kg-read--3 { grid-template-columns: minmax(250px, 1.2fr) minmax(0, 2.1fr) minmax(0, 1.3fr); }
/* the Graph with nothing selected: what it is, how to read it, what the agent keeps, the rules */
.info.info--idle.kg-idle { grid-template-columns: minmax(230px, 1fr) minmax(0, 2.2fr) minmax(0, 1.3fr); gap: 32px; }
.info.kg-idle > .kg-idle__kept { display: none; }
@media (max-height: 780px) { .kg-idle .info__title { font-size: 15.5px; line-height: 1.36; } .kg-idle .info__lead p.muted { font-size: 13.5px; } }
@media (min-width: 1560px) {
  .info.info--idle.kg-idle { grid-template-columns: minmax(250px, 1fr) minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1.2fr); }
  .info.kg-idle > .kg-idle__kept { display: block; }
}
.info__lead .kg-sum, .info__lead .kg-src { margin: 0; }
/* the opening line: what the folder is, in one line of plain text (CONTRACTS §2d, §2g) */
.kg-sum { margin: 0; font-size: 15px; line-height: 1.42; max-width: 52ch; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; text-wrap: pretty; }
.info__path + .kg-sum { margin-top: 4px; }
.kg-sum--3 { -webkit-line-clamp: 3; }
.kg-sum--short { -webkit-line-clamp: 2; }
.kg-src { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 7px; margin-top: 3px !important; font-size: 12.5px; line-height: 1.4; color: var(--muted); }
/* a read folder's lead: the whole of what it contains, the points about it, one small line under */
.info.info--read { grid-template-columns: minmax(280px, 1.6fr) minmax(0, 1.7fr) minmax(0, 0.9fr) minmax(0, 0.9fr); }
.info.kg-read.info--read { grid-template-columns: minmax(280px, 1.7fr) minmax(0, 1.5fr) minmax(0, 0.9fr) minmax(0, 0.95fr) minmax(0, 0.9fr); }
.kg-contains { margin: 4px 0 0 !important; font-size: 14.5px; line-height: 1.45; max-width: 62ch; text-wrap: pretty; }
.kg-details__by { margin: 9px 0 0 !important; font-size: 12px; color: var(--muted); }
.kg-details { list-style: none; margin: 8px 0 0; padding: 0; display: grid; gap: 4px; max-width: 62ch; font-size: 13.5px; line-height: 1.42; color: #ddd2e6; }
.kg-details__by + .kg-details { margin-top: 3px; }
.kg-details li { position: relative; padding-left: 14px; text-wrap: pretty; }
.kg-details li::before { content: ""; position: absolute; left: 1px; top: 0.66em; width: 7px; height: 1.5px; border-radius: 1px; background: var(--muted); }
.kg-meta { margin: 9px 0 0 !important; font-size: 12.5px; color: var(--muted); font-variant-numeric: tabular-nums; }
.info__lead.kg-lead--read { padding-right: 10px; scrollbar-width: auto; }
.info__lead.kg-lead--read::-webkit-scrollbar { display: block; width: 6px; }
.info__lead.kg-lead--read > .actions { padding-top: 22px; background: linear-gradient(to bottom, rgba(11, 6, 16, 0), var(--ink) 20px); }
.kg-facts { margin: 1px 0 0 !important; font-size: 13.5px; color: var(--cream); font-variant-numeric: tabular-nums; }
.kg-status { margin-top: 4px !important; }
.kg-stale { color: var(--st-weak); }
.kg-stale-line { color: var(--st-weak); }
.kg-tab { flex: none; width: 10px; height: 10px; background: var(--sky); clip-path: polygon(0 0, 100% 0, 100% 100%); }
.kg-paper { flex: none; width: 12px; height: 9px; border-radius: 1.5px; background: var(--paper); }
.kg-paper--code { background: none; border: 1.5px solid var(--paper); }
.kg-stats { margin-top: 4px !important; font-size: 13.5px !important; }
.kg-by { font-weight: 400; font-size: 12.5px; color: var(--muted); }
.col h3.kg-h3-next { position: static; margin-top: 14px; }
.kg-big { margin: 0 0 8px; font-size: 16.5px; line-height: 1.45; max-width: 62ch; text-wrap: pretty; }
.kg-list li { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; padding: 3px 0; }
.kg-list .linkish { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.kg-list li[data-ctx] .linkish code { color: var(--st-lit); }
.kg-list li[data-on] .linkish { color: var(--sky-2); text-decoration-color: var(--sky-2); }
.kg-kind { flex: none; font: 400 12px var(--code); color: var(--muted); }
.kg-kind--class { color: var(--kiro); }
.info__path .kg-kind { font-size: 13px; vertical-align: 2px; }
/* what the building says outside, as it is painted: plain words, a dot between */
.kg-facade { display: flex; flex-wrap: wrap; align-items: baseline; margin: 10px 0 0; font-size: 13.5px; color: var(--muted); }
.kg-signs { display: flex; flex-wrap: wrap; gap: 2px 0; margin: 0; padding: 0; list-style: none; }
.kg-signs li { color: var(--cream); }
.kg-signs li + li::before { content: "·"; margin: 0 8px; color: #6f6286; }
.kg-signs__k { margin-right: 8px; }
.kg-crumb { margin: 2px 0 0; font-size: 13px; color: var(--muted); }
.kg-crumb .linkish code { font-size: 12.5px; }
.kg-rulelink { font: inherit; text-decoration-color: transparent; }
.kg-rulelink:hover, .kg-rulelink:focus-visible { text-decoration-color: var(--sky-2); }
.col q { color: var(--cream); }
.kg-state { margin: 4px 0 0; font-size: 14.5px; color: var(--cream); }

/* the street clock's read: the context meter, what a compaction now would drop, the last one */
.info.kg-clock { grid-template-columns: minmax(230px, 1.05fr) minmax(0, 1fr) minmax(0, 1.75fr) minmax(0, 1.05fr); }
.kg-clock__name { font: 400 20px/1.2 var(--display) !important; letter-spacing: 0.005em; }
.kg-meter { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 12px; margin: 6px 0 12px; }
.kg-meter__track { position: relative; height: 5px; border-radius: 3px; background: rgba(243, 231, 211, 0.16); }
.kg-meter__fill { position: absolute; inset: 0 auto 0 0; border-radius: 3px; background: var(--cream); }
.kg-meter.is-high .kg-meter__fill { background: var(--moon); }
.kg-meter__at { position: absolute; top: -5px; bottom: -5px; width: 2px; margin-left: -1px; border-radius: 1px; background: var(--moon); }
.kg-meter__val { font: 400 15px var(--code); font-variant-numeric: tabular-nums; color: var(--cream); }
.kg-clock__where { max-width: 34ch; }
.kg-clock .rule__text { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
.kg-forecast { margin-top: 12px; }
/* a short band (a 720px screen): the lead scrolls under its actions instead of losing them */
.info__lead { overflow-y: auto; scrollbar-width: none; }
.info__lead > * { flex-shrink: 0; }
.info__lead::-webkit-scrollbar { display: none; }
.info__lead > .actions { position: sticky; bottom: 0; padding-top: 14px; background: linear-gradient(to bottom, rgba(11, 6, 16, 0), var(--ink) 12px); }
@media (max-height: 820px) { .kg-sum--3 { -webkit-line-clamp: 2; } }
@media (max-width: 1100px) {
  .info.info--read { grid-template-columns: minmax(240px, 1.3fr) minmax(0, 1.5fr) minmax(0, 1fr); gap: 24px; }
  .info.kg-read.info--read { grid-template-columns: minmax(240px, 1.3fr) minmax(0, 1.5fr) minmax(0, 1fr); }
  .info.kg-clock { grid-template-columns: minmax(210px, 1fr) minmax(0, 1fr) minmax(0, 1.5fr); gap: 24px; }
  .info.kg-clock > .col:last-child { display: none; }
  .info.kg-read, .info.kg-read--4 { grid-template-columns: minmax(210px, 1fr) minmax(0, 1.5fr) minmax(0, 1fr); gap: 24px; }
  .info.kg-read > .col:nth-child(n + 4) { display: none; }
  .info.info--idle.kg-idle { grid-template-columns: minmax(200px, 1fr) minmax(0, 1.6fr) minmax(0, 1.1fr); gap: 24px; }
}
@media (max-width: 900px) {
  .info.kg-read, .info.kg-read--4, .info.kg-read--3, .info.info--read, .info.kg-read.info--read { grid-template-columns: 1fr; overflow-y: auto; gap: 14px; }
  .info.kg-read > .col:nth-child(n + 4) { display: block; }
  .info.info--idle.kg-idle { grid-template-columns: 1fr; }
  .info.kg-idle > .kg-idle__kept { display: block; }
}
`;

/** el("p.cls", { attrs }, ...children): children are nodes or text (always set as text). */
export function el(tag, attrs, ...kids) {
  const [name, ...cls] = tag.split(".");
  const n = document.createElement(name || "div");
  if (cls.length) n.className = cls.join(" ");
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else if (k === "data") Object.assign(n.dataset, v);
    else n.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) n.append(k.nodeType ? k : String(k));
  return n;
}

const ICON = {
  back: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3.5 5.5 8l4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  city: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 14V7.5l4-2V14M6 14V3l5 2.2V14M11 14V8.5l3 1.2V14M1 14h14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>',
};
const iconBtn = (icon, label, onclick, cls = "") => {
  const b = el(`button.chip${cls}`, { type: "button", onclick }, label);
  b.insertAdjacentHTML("afterbegin", ICON[icon]);
  return b;
};

/** The state marker: a hand-inked shape as well as a colour, so it reads without colour too. */
export const mark = (state) => el(`span.mark.mark--${state}`, { "aria-hidden": "true" });
/** A state said in passing: the mark, then the plain word in the text around it. Never a tag. */
export const stateTag = (state, word = STATES[state]?.label ?? state) => el("span.state", { data: { state } }, mark(state), word);
/** The state as a word inside a sentence: "restored". */
const word = (state) => (STATES[state]?.label ?? state).toLowerCase();

/** What a rule went through, oldest first, ending on its state now; repeats folded. */
function trailOf(r) {
  const steps = (r.history ?? []).map((h) => h.state).filter((s) => STATES[s]);
  const seq = steps.filter((s, i) => s !== steps[i - 1]);
  if (seq.at(-1) !== r.state) seq.push(r.state);
  return seq;
}

/** The quiet line under a rule: its id, then what happened to it ("lit → lost → restored"). */
function meta(r, ...more) {
  const seq = trailOf(r);
  return el("p.rule__meta", null,
    el("span.rule__id", null, r.id),
    seq.length > 1
      ? el("ol.trail", { "aria-label": "What happened to it" }, seq.map((s) => el("li", { data: { state: s } }, word(s))))
      : el("span", null, word(r.state)),
    ...more);
}

/** A folder's path as the band's title: it breaks after a slash, never inside a name, and a long one steps down a size. */
function pathTitle(path) {
  const parts = String(path).split("/");
  const code = el("code", null, parts.flatMap((p, i) => (i < parts.length - 1 ? [`${p}/`, el("wbr")] : [p])));
  return el(`p.info__path${path.length > 26 ? ".info__path--long" : ""}`, null, code);
}

/** Another folder named from this one: past their shared parent, "…/src" for packages/x/src beside packages/x/test. */
function relPath(path, from) {
  const a = path.split("/"), b = (from ?? "").split("/");
  let k = 0;
  while (k < a.length - 1 && k < b.length && a[k] === b[k]) k++;
  return k >= 2 ? `…/${a.slice(k - 1).join("/")}` : path;
}

/** The first sentence of a longer text: a folder's line in the band is one line (CONTRACTS §2g). */
export function firstSentence(text = "") {
  const t = String(text).trim();
  const m = /^(.{24,}?[.!?])(?=\s+[A-Z“"(`])/.exec(t);
  return m ? m[1] : t;
}

/** A rule's text; for a weak rule, the words the paraphrase lost are struck through. */
function ruleText(r) {
  const p = el("span.rule__text");
  if (r.state !== "weak" || !r.weakKeep?.length) {
    p.textContent = r.text;
    return p;
  }
  const keep = new Set(r.weakKeep);
  r.text.split(/(\s+)/).forEach((w, i) => {
    if (/^\s+$/.test(w)) return p.append(w);
    const idx = i / 2;
    p.append(keep.has(idx) ? w : el("s.rule__gone", null, w));
  });
  return p;
}

/** The whole trail of one rule, for the rule's own read; null when it never changed. */
function history(r) {
  const seq = trailOf(r);
  if (seq.length < 2) return null;
  return el("ol.trail", { "aria-label": "What happened to it" }, seq.map((s) => el("li", { data: { state: s } }, word(s))));
}

/** What the last compaction's summary said in place of a rule, and the words it dropped. */
function said(r, last) {
  const d = last?.details?.[r.id];
  if (!d) return null;
  // "(negation)" and "(only)" stand for a word's meaning, not the word: name them
  const missing = (d.missing ?? []).map((w) => {
    const m = /^\((.*)\)$/.exec(w);
    return !m ? w : m[1] === "negation" ? "the negation" : `“${m[1]}”`;
  });
  return el("p.said", null,
    d.matched ? el("span", null, "Summary: ", el("q", null, d.matched)) : el("span", null, "Not in the summary."),
    missing.length ? el("span.said__miss", null, ` Missing: ${missing.join(", ")}.`) : null);
}

const KIND = { class: "class", function: "function", const: "const", variable: "const", type: "type", interface: "interface", default: "default" };
const ord = (n) => { const s = ["th", "st", "nd", "rd"], v = n % 100; return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`; };

export class Band {
  constructor(root, { data, onFocus, onBack, onToggleFiles, rulesOf }) {
    this.root = root;
    this.data = data;
    this.rulesOf = rulesOf; // (path) → the rules the city has pinned in that building, if it knows
    this.onFocus = onFocus;
    this.onBack = onBack;
    this.onToggleFiles = onToggleFiles;
    this.ledger = null;
    this.ix = null;
    injectCSS("kg-band", CSS);
    this.setupCollapse();
  }

  // ───────────── collapsing the band to a thin strip ─────────────

  /**
   * A chevron on the band's top edge folds it down to a thin strip (the folder or the tab's name; on
   * the Story, its play rail) and the picture takes the room: body[data-band] sets --band, and the
   * canvas follows through main.js's ResizeObserver. B toggles it too. The choice is remembered.
   * For other modules (features/first-person.js): band.collapse(true | false, { remember }) and
   * band.collapsed.
   */
  setupCollapse() {
    const foot = this.root.closest(".band") ?? this.root.parentElement;
    if (!foot) return;
    this.foot = foot;
    this.toggle = el("button.band__toggle", { type: "button", "aria-controls": foot.id || null, onclick: () => this.collapse(!this.collapsed) });
    this.toggle.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 6 8 10.5 12.5 6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    this.strip = el("p.band__strip", { "aria-live": "polite" });
    foot.append(this.strip, this.toggle);
    let saved = null;
    try {
      saved = localStorage.getItem("blackout:band");
    } catch {}
    this.collapse(saved === "collapsed", { remember: false });
    addEventListener("keydown", (e) => {
      if ((e.key !== "b" && e.key !== "B") || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      if (e.target.closest?.("input, textarea, select, [contenteditable]")) return;
      if (document.body.dataset.tab === "how" || document.body.dataset.tab === "use") return;
      e.preventDefault();
      this.collapse(!this.collapsed);
    });
    // the strip names what the band holds: say it again when the tab or the band's content changes
    let queued = 0;
    const later = () => queued || (queued = requestAnimationFrame(() => ((queued = 0), this.collapsed && this.title())));
    new MutationObserver(later).observe(document.body, { attributes: true, attributeFilter: ["data-tab"] });
    new MutationObserver(later).observe(foot, { childList: true, subtree: true });
  }

  get collapsed() {
    return document.body.dataset.band === "collapsed";
  }

  /** Fold the band down (true) or open it (false). `remember: false` leaves the saved choice alone. */
  collapse(on = true, { remember = true } = {}) {
    if (on) document.body.dataset.band = "collapsed";
    else delete document.body.dataset.band;
    if (this.toggle) {
      this.toggle.setAttribute("aria-expanded", String(!on));
      const label = on ? "Show the details band (B)" : "Hide the details band (B)";
      this.toggle.setAttribute("aria-label", label);
      this.toggle.title = label;
    }
    if (on) this.title();
    if (remember) {
      try {
        localStorage.setItem("blackout:band", on ? "collapsed" : "open");
      } catch {}
    }
    return on;
  }

  /** The strip's words: the tab, then what is open in it (a folder, a file, a rule, a version). */
  title() {
    if (!this.strip) return;
    const tab = document.body.dataset.tab ?? "";
    const name = { explore: "Explore", map: "Map", graph: "Graph", history: "History" }[tab] ?? "";
    const open = ["explore", "map", "graph"].includes(tab) ? this.root.querySelector(".info__path")?.textContent?.trim()
      : tab === "history" ? this.foot.querySelector(".hist__msg")?.textContent?.trim() : null;
    const key = `${name}|${open ?? ""}`;
    if (key === this.stripKey) return; // unchanged: no write, so the observer that called this rests
    this.stripKey = key;
    const kids = [el("span.band__strip-k", null, name)];
    if (open) kids.push(el(tab === "history" ? "span.band__strip-v" : "code.band__strip-v", null, open));
    this.strip.replaceChildren(...kids);
  }

  setLedger(ledger, ix, risk = null) {
    this.ledger = ledger;
    this.ix = ix;
    this.risk = risk;
  }

  /** The forecast for one rule: its risk if Kiro compacted now, and why (a heuristic). */
  forecastOf(id) {
    const f = this.risk?.rules?.find((x) => x.id === id);
    if (!f) return null;
    const word = { lost: "likely lost", weak: "may weaken", safe: "likely kept" }[f.band] ?? f.band;
    return el("p.said", null, `If Kiro compacted now: ${word} (${Math.round(f.risk * 100)}% risk, a heuristic)`, f.reasons?.length ? `: ${f.reasons.join("; ")}.` : ".");
  }

  put(...nodes) {
    this.root.replaceChildren(...nodes.filter(Boolean));
  }

  /** In the Graph a name walks the graph; elsewhere it flies to the building. */
  go(id, graph) {
    if (graph && graphSel.select) graphSel.select(id);
    else this.onFocus(id);
  }

  folderLink(l, graph = false, n = l.n, from = null) {
    return el("li", null,
      el("button.linkish", { type: "button", onclick: () => this.go(l.path, graph), title: graph ? `Select ${l.path} in the graph` : `Fly to ${l.path}` }, el("code", null, relPath(l.path, from))),
      el("span.num", null, plural(n, "import")));
  }

  /** Links in and out when the analyzer knows who imports whom; else one list, both ways summed. */
  linksCols(info, graph) {
    const none = (t) => el("p.muted.small", null, t);
    if (!this.data.hasDirection) {
      return [el("h3", null, "Links", el("span.num", null, info.links.length || "")),
        info.links.length ? el("ul.links", null, info.links.map((l) => this.folderLink(l, graph, l.n, info.path))) : none("No imports across folders.")];
    }
    const outs = info.links.filter((l) => l.out).sort((x, y) => y.out - x.out);
    const ins = info.links.filter((l) => l.in).sort((x, y) => y.in - x.in);
    return [
      el("h3", null, "Imports from", el("span.num", null, outs.length || "")),
      outs.length ? el("ul.links", null, outs.map((l) => this.folderLink(l, graph, l.out, info.path))) : none("Imports nothing from other folders."),
      el("h3.kg-h3-next", null, "Imported by", el("span.num", null, ins.length || "")),
      ins.length ? el("ul.links", null, ins.map((l) => this.folderLink(l, graph, l.in, info.path))) : none("No other folder imports it."),
    ];
  }

  // ───────────── what a folder is, and its rules ─────────────

  /**
   * The opening line whenever a building or folder is read (CONTRACTS §2d): the audit's `contains`,
   * else the model's note, else the analyzer's summary, else what the file list says. Always labelled.
   */
  what(info, clamp = "", facts = []) {
    const w = info.what;
    const via = { readme: "its README", exports: "its exports", files: "its file names" }[w.via] ?? null;
    const label = {
      audit: [el("span.kg-paper", { "aria-hidden": "true" }), `Audited ${day(w.at)}`.trim()],
      note: [el("span.kg-tab", { "aria-hidden": "true" }), w.by === "seed" ? "Written for the demo" : (w.by && w.by !== "model" ? `Note by ${w.by}` : "Model note") + (w.at ? `, ${day(w.at)}` : "")],
      code: [el("span.kg-paper.kg-paper--code", { "aria-hidden": "true" }), `From the code${via ? `: ${via}` : ""}`],
      files: ["From the file list; not audited yet"],
    }[w.source];
    const line = firstSentence(w.text);
    const shown = facts.filter(Boolean);
    return [
      // one line about what it is; the whole text is a hover away, and in the Graph's summary card
      el(`p.kg-sum${clamp}`, { title: line === w.text ? null : w.text }, line),
      el(`p.kg-src.kg-src--${w.source}`, null, ...label,
        w.stale ? el("span.kg-stale", { title: "The folder's files changed since this audit" }, "· now stale") : null),
      shown.length ? el("p.kg-facts", null, shown.flatMap((f, i) => (i ? [" · ", f] : [f]))) : null,
    ];
  }

  /**
   * A folder's lead column (CONTRACTS §2h). Unread: its path, one line about it, where that line
   * came from, its counts. Read (an audit, or a model note with points): its path, the whole of what
   * it contains, the points about it as a quiet list, then one small line of counts and when it was
   * read. On a short band it scrolls under its actions.
   */
  lead(path, info, facts, ...after) {
    const w = info.what;
    const label = el("h3.lead__label", null, "Folder");
    if (!w.read) return el("div.info__lead", null, label, pathTitle(path), ...this.what(info, ".kg-sum--short", facts), ...after);
    const when = w.source === "audit" ? `audited ${day(w.at)}`.trim()
      : w.source === "note" ? (w.by === "seed" ? "written for the demo" : `noted by the model${w.at ? ` ${day(w.at)}` : ""}`)
      : "summary from the code";
    const fromModel = w.details.length && w.detailsBy !== "audit";
    const meta = [...facts.filter(Boolean), when];
    return el("div.info__lead.kg-lead--read", null,
      label,
      pathTitle(path),
      el("p.kg-contains", null, w.text),
      w.details.length ? [
        fromModel ? el("p.kg-details__by", null, w.detailsBy === "seed" ? "Written for the demo" : "From the model") : null,
        el("ul.kg-details", { "aria-label": fromModel ? "Points from the model" : "Points from the audit" }, w.details.map((d) => el("li", null, d))),
      ] : null,
      el("p.kg-meta", null, meta.flatMap((f, i) => (i ? [" · ", f] : [f])),
        w.stale ? el("span.kg-stale", { title: "The folder's files changed since this audit" }, " · changed since") : null),
      ...after);
  }

  /** A folder's rules, from the ledger and from what the city pinned in the building, split by who set them. */
  rulesOfFolder(path) {
    const seen = new Map();
    for (const r of this.ix?.byFolder.get(path) ?? []) seen.set(r.id, r);
    for (const r of this.rulesOf?.(path) ?? []) if (!seen.has(r.id)) seen.set(r.id, this.ix?.rule(r.id) ?? r);
    const all = [...seen.values()];
    return { audit: all.filter(isAuditRule), user: all.filter((r) => !isAuditRule(r)) };
  }

  /** After the opening line: no user rules yet, files in context; the rules column carries the counts. */
  status(rules, ctx) {
    const parts = [];
    if (!rules.user.length) parts.push(rules.audit.length ? "No user rules yet; the audit set the rules here" : "No user rules yet");
    if (ctx) parts.push(`${plural(ctx, "file")} in context`);
    return parts.length ? el("p.muted.small.kg-status", null, `${parts.join(". ")}.`) : null;
  }

  /** Each rule: its mark in the margin, its words (styled by state), then what happened to it. */
  ruleList(rules) {
    return el("ul.rules", null, rules.map((r) => el("li.rule", { data: { state: r.state } },
      mark(r.state), ruleText(r), meta(r), said(r, this.ix?.last))));
  }

  /** Rules for compaction (set by the audit) first, then the user's own. */
  rulesCol(rules, info) {
    const { audit, user } = rules;
    const body = [];
    if (audit.length) body.push(el("h3", null, "Rules for compaction", el("span.kg-by", null, "set by the audit"), el("span.num", null, audit.length)), this.ruleList(audit));
    if (user.length) body.push(el(`h3${audit.length ? ".kg-h3-next" : ""}`, null, "User rules", el("span.num", null, user.length)), this.ruleList(user));
    if (!body.length) {
      body.push(el("h3", null, "Rules"),
        el("p.muted.small", null, info.audit
          ? "The audit set no rules for compaction here, and the agent has been told nothing about this folder."
          : "When the folder is audited, its rules for compaction appear here; so does anything you tell the agent about it."));
    }
    return el("section.col.col--wide", { "aria-label": "Rules" }, body);
  }

  // ───────────── summaries ─────────────

  counts() {
    const c = this.ix?.counts ?? {};
    const parts = STATE_ORDER.filter((s) => c[s]).map((s) => el("li", null, stateTag(s), el("span.num", null, fmt(c[s]))));
    return parts.length ? el("ul.counts", { "aria-label": "Rules by state" }, parts) : el("p.muted", null, "No rules filed yet.");
  }

  compaction(last = this.ix?.last, { titled = false } = {}) {
    if (!last) return el("p.muted", null, "No compaction yet.");
    const row = (state, ids) => {
      if (!ids?.length) return null;
      const tag = stateTag(state === "kept" ? "lit" : state);
      if (state === "kept") tag.lastChild.textContent = "Kept";
      return el("li", null, tag, el("span", null, ids.join(", ")));
    };
    return el("div.compaction", null,
      el("p.compaction__head", null, titled ? `${last.at ? `${when(last.at)}. ` : ""}Restored rules were put back word for word.` : `Last compaction${last.at ? `, ${when(last.at)}` : ""}. Restored rules were put back word for word.`),
      el("ul.compaction__rows", null, row("kept", last.kept), row("weak", last.weak), row("lost", last.lost), row("restored", last.restored)));
  }

  /** If Kiro compacted now, by rule: blackout/src/forecast.mjs, a heuristic, and labelled as one. */
  forecastAll() {
    const f = this.risk?.rules;
    if (!f?.length) return null;
    const by = (band) => f.filter((r) => r.band === band).map((r) => r.id);
    const row = (label, ids, state) => {
      if (!ids.length) return null;
      const tag = stateTag(state);
      tag.lastChild.textContent = label;
      return el("li", null, tag, el("span", null, ids.join(", ")));
    };
    const rows = [row("Likely lost", by("lost"), "lost"), row("May weaken", by("weak"), "weak")].filter(Boolean);
    return el("div.compaction.kg-forecast", null,
      el("p.compaction__head", null, "If Kiro compacted now: a forecast from each rule's wording and history, not a measurement."),
      rows.length ? el("ul.compaction__rows", null, rows) : el("p.small", null, "Every rule looks safe."));
  }

  session() {
    const l = this.ledger;
    if (!l) return "";
    if (l.scripted) return "The Story's scripted session";
    if (l.empty) return "No session yet: no rules have been filed for this codebase";
    return `${l.demo ? "Demo ledger" : "Live ledger"}${l.updatedAt ? `, updated ${when(l.updatedAt)}` : ""}`;
  }

  /** Nothing selected: how to use the view, the ledger at a glance, and a way in by keyboard. */
  idle(view) {
    const how = {
      explore: ["Hover a building to read it. Click it to fly there and open it.", "Drag to orbit, right-drag to pan, scroll to zoom. WASD flies, E and Q rise and sink. Esc comes back."],
      map: ["Every folder of the repo, drawn from the city's own plan.", "Click a building to fly to it in the city."],
      graph: ["The city's folders as a web: who imports whom, and where your rules are pinned.", "Hover a dot to see what it uses and what uses it. Click to read it, double-click to fly there, drag to move it."],
    }[view];
    const select = el("select.goto", { "aria-label": "Fly to a folder", onchange: (e) => e.target.value && this.onFocus(e.target.value) },
      el("option", { value: "" }, "Fly to a folder…"),
      ...[...this.data.folders.keys()].sort().map((p) => el("option", { value: p }, p)));
    // the Graph has its own finder (/), so its lead keeps the room for reading
    const lead = el("div.info__lead", null, el("h3.lead__label", null, { explore: "The city", map: "The plan", graph: "The graph" }[view]),
      el("p.info__title", null, how[0]), el("p.muted", null, how[1]),
      view === "graph" ? null : select);
    const rules = this.ledger?.rules ?? [];
    if (view === "graph") {
      // what the agent retains (the last compaction, and a forecast), then the rules themselves
      const user = rules.filter((r) => !isAuditRule(r)), audit = rules.filter(isAuditRule);
      const item = (r) => el("li.rule", { data: { state: r.state } },
        mark(r.state),
        el("span.rule__text", null, el("button.linkish.kg-rulelink", { type: "button", onclick: () => this.go(`rule:${r.id}`, true) }, r.text)),
        meta(r, el("code.rule__where", null, r.folder)));
      return this.put(el("div.info.info--idle.kg-idle", null, lead,
        el("section.col.kg-idle__how", { "aria-label": "How to read the graph" }, el("h3", null, "How to read it"), graphSel.key?.()),
        el("section.col.kg-idle__kept", { "aria-label": "What the agent retains" }, el("h3", null, "What the agent retains"), el("p.muted.small", null, this.session()), this.compaction(), this.forecastAll()),
        el("section.col", { "aria-label": "Every rule" },
          el("h3", null, "User rules", el("span.num", null, user.length || "")),
          user.length ? el("ul.rules", null, user.map(item)) : el("p.muted", null, "No user rules filed yet."),
          audit.length ? [el("h3.kg-h3-next", null, "Rules for compaction", el("span.kg-by", null, "set by the audit"), el("span.num", null, audit.length)), el("ul.rules", null, audit.map(item))] : null)));
    }
    this.put(el("div.info.info--idle", null, lead,
      el("section.col", { "aria-label": "Rules" }, el("h3", null, "Rules"), el("p.muted.small", null, this.session()), this.counts()),
      el("section.col.col--wide", { "aria-label": "Last compaction" }, el("h3", null, "What the summary kept"), this.compaction())));
  }

  // ───────────── one building (Explore, Map) ─────────────

  building(path, opts = {}) {
    if (opts.graph) return this.graphNode(path, opts);
    const { selected = false } = opts;
    const f = this.data.folders.get(path);
    const info = this.data.info(path);
    if (!f || !info) return this.idle("explore");
    const rules = this.rulesOfFolder(path);
    const ctx = new Set(this.ix?.context.get(path) ?? []);
    const links = this.data.linksOf(path);
    const files = f.files;

    const actions = [];
    if (selected) actions.push(iconBtn("back", "Overview", () => this.onBack()));
    else actions.push(el("span.hint", null, "Click to open"));

    const head = this.lead(path, info, [plural(f.fileCount, "file"), plural(f.lines, "line")],
      this.status(rules, ctx.size),
      el("div.actions", null, actions));

    const fileList = el("ul.files", null,
      files.slice(0, 40).map(([name, lines]) => el("li", ctx.has(`${path}/${name}`) ? { data: { ctx: "1" } } : null,
        el("code", null, name), el("span.num", null, fmt(lines)))),
      f.fileCount > Math.min(40, files.length) ? el("li.muted", null, `${fmt(f.fileCount - Math.min(40, files.length))} more, smaller`) : null);

    this.put(el(`div.info${selected ? ".info--open" : ""}${info.what.read ? ".info--read" : ""}`, null,
      head,
      this.rulesCol(rules, info),
      el("section.col", { "aria-label": "Files" }, el("h3", null, "Files", el("span.num", null, fmt(f.fileCount)), ctx.size ? el("span.legend-ctx", null, "in context") : null), files.length ? fileList : el("p.muted", null, "No text files.")),
      el("section.col", { "aria-label": "Import links" }, el("h3", null, "Imports"), links.length ? el("ul.links", null, links.map((l) => this.folderLink(l, false, l.n, path))) : el("p.muted", null, "No imports across folders."))));
  }

  // ───────────── the Graph: whichever node is selected ─────────────

  /** For main.js: read any graph node (rules, folders, files, symbols, summaries). */
  node(n, opts = {}) {
    if (!n) return this.idle("graph");
    if (n.kind === "rule") return this.rule(n.rule);
    graphSel.node = n;
    return this.graphNode(n.folder ?? n.path, opts);
  }

  /** main.js hands every non-rule node over as its folder; graphSel says which node it really is. */
  graphNode(path, opts = {}) {
    const n = graphSel.node;
    if (n && n.folder === path) {
      if (n.kind === "file") return this.file(n);
      if (n.kind === "symbol") return this.symbol(n);
      if (n.kind === "summary") return this.note(path);
    }
    return this.graphFolder(path, opts);
  }

  cityBtn(path) {
    return iconBtn("city", "Show in city", () => this.onFocus(path), ".chip--go");
  }

  folderBtn(path) {
    return el("button.chip", { type: "button", onclick: () => this.go(path, true) }, "Read the folder");
  }

  crumb(path, prefix) {
    return el("p.kg-crumb", null, prefix, " ", el("button.linkish", { type: "button", onclick: () => this.go(path, true), title: `Select ${path} in the graph` }, el("code", null, path)));
  }

  exportsList(list, path, on = null) {
    return el("ul.kg-list", null, list.map((x) => el("li", x.name === on ? { data: { on: "1" } } : null,
      el("button.linkish", { type: "button", onclick: () => this.go(`symbol:${path}#${x.name}`, true), title: `Select ${x.name} in the graph` }, el("code", null, x.name)),
      el(`span.kg-kind${x.kind === "class" ? ".kg-kind--class" : ""}`, null, KIND[x.kind] ?? x.kind ?? ""))));
  }

  filesList(path, files, ctx, { on = null, max = 8, total = files.length } = {}) {
    return el("ul.kg-list", null,
      files.slice(0, max).map(([name, lines]) => el("li", { data: { ...(ctx.has(`${path}/${name}`) ? { ctx: "1" } : {}), ...(name === on ? { on: "1" } : {}) } },
        el("button.linkish", { type: "button", onclick: () => this.go(`file:${path}/${name}`, true), title: `Select ${name} in the graph` }, el("code", null, name)),
        el("span.num", null, fmt(lines)))),
      total > Math.min(max, files.length) ? el("li.muted.small", null, `${fmt(total - Math.min(max, files.length))} more, smaller`) : null);
  }

  /** The graphify-style read of one folder: what it is, its rules, exports, top files and links. */
  graphFolder(path, { filesShown } = {}) {
    const info = this.data.info(path);
    if (!info) return this.idle("graph");
    const shown = filesShown ?? graphSel.expanded?.has(path) ?? false;
    const rules = this.rulesOfFolder(path);
    const ctx = new Set(this.ix?.context.get(path) ?? []);
    const n = this.data.folders.size;
    const weightNote = `${ord(info.rank)} heaviest of ${n}; ${info.weightSource === "analyzer" ? "from the analyzer: size, import degree and centrality" : "derived here from lines and imports"}`;

    const actions = [this.cityBtn(path)];
    if (info.files.length || info.exports.length) {
      actions.push(el("button.chip", { type: "button", "aria-pressed": String(shown), onclick: () => this.onToggleFiles(path) },
        shown ? "Hide files" : info.exports.length ? "Files and exports" : "Show files"));
    }
    // what the lines on the sheet mean for this folder, in words (its size on the sheet is the weight)
    const outs = info.links.filter((l) => l.out).length, ins = info.links.filter((l) => l.in).length;
    const conn = this.data.hasDirection ? `uses ${plural(outs, "folder")}, used by ${ins}` : plural(info.links.length, "linked folder");
    const head = this.lead(path, info, [plural(info.fileCount, "file"), plural(info.lines, "line"), el("span", { title: weightNote }, conn)],
      this.status(rules, ctx.size),
      el("div.actions", null, actions));

    this.put(el(`div.info.kg-read${info.what.read ? ".info--read" : ""}`, null,
      head,
      this.rulesCol(rules, info),
      el("section.col", { "aria-label": "Exports" }, el("h3", null, "Exports", el("span.num", null, info.exports.length || "")),
        info.exports.length ? this.exportsList(info.exports, path) : el("p.muted.small", null, "No exported symbols listed.")),
      el("section.col", { "aria-label": "Top files" }, el("h3", null, "Top files", ctx.size ? el("span.legend-ctx", null, "in context") : null),
        info.files.length ? this.filesList(path, info.files, ctx, { total: info.fileCount }) : el("p.muted.small", null, "No text files.")),
      el("section.col", { "aria-label": "Links in and out" }, this.linksCols(info, true))));
  }

  /** One file: where it sits, its size, whether it is in context, and its folder's rules. */
  file(n) {
    const path = n.folder;
    const info = this.data.info(path);
    if (!info) return this.idle("graph");
    const ctx = new Set(this.ix?.context.get(path) ?? []);
    const lines = info.files.find(([x]) => x === n.name)?.[1] ?? n.lines ?? 0;
    const inCtx = ctx.has(`${path}/${n.name}`);
    const mine = info.exports.filter((x) => x.file === n.name);
    const rules = this.rulesOfFolder(path);
    this.put(el("div.info.kg-read.kg-read--4", null,
      el("div.info__lead", null,
        el("p.info__path", null, el("code", null, n.name)),
        this.crumb(path, "A file in"),
        el("p.info__stats.kg-stats", null, plural(lines, "line"), inCtx ? el("span.legend-ctx", null, " · in context this session") : ""),
        el("div.actions", null, this.cityBtn(path), this.folderBtn(path))),
      this.rulesCol(rules, info),
      el("section.col", { "aria-label": "Exports" }, el("h3", null, mine.length ? "Exports here" : `Exports of ${path}`),
        (mine.length ? mine : info.exports).length ? this.exportsList(mine.length ? mine : info.exports, path) : el("p.muted.small", null, "No exported symbols listed.")),
      el("section.col", { "aria-label": "Files alongside" }, el("h3", null, "Alongside it"), this.filesList(path, info.files, ctx, { on: n.name, max: 10, total: info.fileCount }))));
  }

  /** One exported symbol: what kind, where from, and what the agent must keep about its folder. */
  symbol(n) {
    const path = n.folder;
    const info = this.data.info(path);
    if (!info) return this.idle("graph");
    const x = info.exports.find((e) => e.name === n.name) ?? { name: n.name, kind: n.symKind, file: n.file };
    const rules = this.rulesOfFolder(path);
    this.put(el("div.info.kg-read.kg-read--4", null,
      el("div.info__lead", null,
        el("p.info__path", null, el("code", null, x.name), " ", el(`span.kg-kind${x.kind === "class" ? ".kg-kind--class" : ""}`, null, KIND[x.kind] ?? x.kind ?? "export")),
        this.crumb(path, x.file ? `Exported from ${x.file} in` : "Exported from"),
        el("div.actions", null, this.cityBtn(path), this.folderBtn(path))),
      this.rulesCol(rules, info),
      el("section.col", { "aria-label": "Other exports" }, el("h3", null, "Alongside it"), this.exportsList(info.exports, path, x.name)),
      el("section.col", { "aria-label": "Links" }, this.linksCols(info, true))));
  }

  /** The summary note of a folder: the whole line, who wrote it, and what it replaced. */
  note(path) {
    const info = this.data.info(path);
    if (!info) return this.idle("graph");
    const w = info.what;
    const behind = [];
    if (w.source === "audit") {
      const a = info.audit;
      behind.push(el("p.small", null, `Written by the audit subagent${a.model ? ` (${a.model})` : ""}, which read the folder's files${a.at ? `, on ${day(a.at)}` : ""}.`));
      if (a.stale) behind.push(el("p.small.kg-stale-line", null, "Stale: the folder's files changed since. It is re-audited when the agent next runs the audit plan."));
      if (info.defaultSummary) behind.push(el("p.small.muted", null, "The analyzer's line: ", el("q", null, info.defaultSummary)));
    } else if (w.source === "note") {
      behind.push(el("p.small", null, w.by === "seed"
        ? "Written by hand for this demo, the same kind of note the agent writes with describe_folder. It overrides the analyzer's line until the folder is audited."
        : `Written with describe_folder${w.at ? ` on ${day(w.at)}` : ""}. It overrides the analyzer's line until the folder is audited.`));
      if (info.defaultSummary) behind.push(el("p.small.muted", null, "The analyzer's line: ", el("q", null, info.defaultSummary)));
    } else {
      behind.push(el("p.small", null, "Not audited yet. The audit subagent reads the folder and writes what it contains, with rules for compaction."));
    }
    this.put(el("div.info.kg-read.kg-read--3", null,
      el("div.info__lead", null,
        pathTitle(path),
        el("p.kg-crumb", null, "What the folder is"),
        el("div.actions", null, this.cityBtn(path), this.folderBtn(path))),
      el("section.col.col--wide", { "aria-label": "What it is" }, el("h3", null, "What it is"),
        el("p.kg-big", null, w.text),
        this.what(info)[1],
        info.tagline || info.signs.length ? el("div.kg-facade", null, el("span.kg-signs__k", null, "On the facade:"),
          el("ul.kg-signs", { "aria-label": "Signs on the building" }, [info.tagline, ...info.signs].filter(Boolean).map((t) => el("li", null, t)))) : null),
      el("section.col", { "aria-label": "Where it comes from" }, el("h3", null, "Where it comes from"), behind)));
  }

  // ───────────── one workroom, looked at closer (CONTRACTS §2g) ─────────────

  /**
   * A workroom in an opened building (features/room-zoom.js): the file at its desk, how long it is,
   * whether the agent has it in context, the rules of its folder, and the files beside it. Back
   * returns to the whole building.
   *   { path, file, name, lines, inContext }   path: the folder; file: its path from the repo root
   */
  room({ path, file, name, lines, inContext = false } = {}) {
    const info = this.data.info(path);
    if (!info) return this.idle("explore");
    const base = name ?? String(file ?? "").split("/").pop();
    const size = Number.isFinite(lines) ? lines : info.files.find(([x]) => x === base)?.[1] ?? null;
    const ctx = new Set(this.ix?.context.get(path) ?? []);
    const rules = this.rulesOfFolder(path);
    const shown = info.files.slice(0, 40);
    const files = el("ul.files", null,
      shown.map(([n, l]) => el("li", { data: { ...(ctx.has(`${path}/${n}`) ? { ctx: "1" } : {}), ...(n === base ? { on: "1" } : {}) } },
        el("code", null, n), el("span.num", null, fmt(l)))),
      info.fileCount > shown.length ? el("li.muted", null, `${fmt(info.fileCount - shown.length)} more, smaller`) : null);
    this.put(el("div.info.kg-read.kg-read--3", null,
      el("div.info__lead", null,
        el("p.info__path.kg-room__name", null, el("code", null, base)),
        el("p.kg-crumb", null, "A workroom in ", el("button.linkish", { type: "button", onclick: () => this.onFocus(path), title: `Back to the whole of ${path}` }, el("code", null, path))),
        el("p.kg-facts", null, size != null ? plural(size, "line") : "", size != null && inContext ? " · " : "", inContext ? el("span.legend-ctx", null, "in the agent's context") : ""),
        inContext ? null : el("p.muted.small.kg-status", null, "Not in the agent's context this session."),
        el("div.actions", null, iconBtn("back", "The whole building", () => this.onFocus(path)))),
      this.rulesCol(rules, info),
      el("section.col", { "aria-label": "Files in the building" }, el("h3", null, "Beside it", el("span.num", null, fmt(info.fileCount))), files)));
  }

  // ───────────── the street clock: the context meter ─────────────

  /**
   * The street clock's read (CONTRACTS §2g), for a click on the clock. It renders into the band like
   * every other read, and returns its element.
   *   read = {
   *     used,       % of the context window in use, 0–100 (also `meter`); null: no reading yet
   *     threshold,  % at which Kiro compacts (default 85, the clock's)
   *     atRisk,     forecast.mjs's result ({ rules }), its `rules`, or ids (["R3", "R5"]); default: the ledger's
   *     last,       the last compaction { at, kept, weak, lost, restored }; default: the ledger's
   *     rules,      the rules to name ids by (the Story passes its own); default: the ledger's
   *     scripted,   true in the Story: the reading is the script's, and the band says so
   *     onClose,    optional: adds a Back button that calls it
   *   }
   */
  clock(read = {}) {
    const threshold = Number.isFinite(read.threshold) ? read.threshold : 85;
    const raw = read.used ?? read.meter ?? this.ledger?.meter ?? null;
    const used = Number.isFinite(raw) ? Math.max(0, Math.min(100, raw)) : null;
    const rules = read.rules ?? this.ledger?.rules ?? [];
    const ruleOf = (id) => rules.find((r) => r.id === id) ?? this.ix?.rule(id) ?? null;
    const last = read.last === undefined ? this.ix?.last ?? null : read.last;

    // the forecast, in whatever shape it came: riskiest first, only what is at risk
    const src = read.atRisk ?? this.risk;
    const list = Array.isArray(src) ? src : src?.rules ?? [];
    const risky = list
      .map((x) => (typeof x === "string" ? { id: x, band: "lost" } : x))
      .filter((x) => x?.id && (x.band === "lost" || x.band === "weak"))
      .sort((a, b) => (b.risk ?? 0) - (a.risk ?? 0));

    const left = used == null ? null : Math.round(threshold - used);
    const where = used == null
      ? "No reading yet: the ledger carries no context meter."
      : left > 0 ? `${Math.round(used)}% of the context window is used. Kiro compacts at ${threshold}%, ${left} points from here.`
      : `${Math.round(used)}% used: past ${threshold}%, so a compaction is due.`;

    const lead = el("div.info__lead", null,
      el("p.info__path.kg-clock__name", null, "The street clock"),
      el("p.kg-sum", null, "How full the agent's context is. Midnight is the compaction."),
      el("p.kg-src", null, read.scripted ? "The Story's scripted session" : this.session() || "The ledger"),
      read.onClose ? el("div.actions", null, iconBtn("back", "Back", () => read.onClose())) : null);

    // the dial unrolled: how much is used, and a red tick where midnight falls
    const meter = el("div.kg-meter", { role: "img", "aria-label": used == null ? "No reading" : `${Math.round(used)}% used; compaction at ${threshold}%` },
      el("span.kg-meter__track", null,
        el("span.kg-meter__fill", { style: `width: ${used ?? 0}%` }),
        el("span.kg-meter__at", { style: `left: ${threshold}%` })),
      el("span.kg-meter__val", null, used == null ? "—" : `${Math.round(used)}%`));
    if (used != null && used >= threshold * (10 / 12)) meter.classList.add("is-high"); // the clock's eleventh hour

    const item = (f) => {
      const r = ruleOf(f.id);
      const state = f.band === "lost" ? "lost" : "weak";
      const odds = Number.isFinite(f.risk) ? `, ${Math.round(f.risk * 100)}% risk` : "";
      return el("li.rule", { data: { state: "forecast" } },
        mark(state),
        el("span.rule__text", null, r?.text ?? f.text ?? f.id),
        el("p.rule__meta", null, el("span.rule__id", null, f.id), el("span", null, `${f.band === "lost" ? "likely lost" : "may weaken"}${odds}`)),
        f.reasons?.length ? el("p.said", null, f.reasons[0].charAt(0).toUpperCase() + f.reasons[0].slice(1), ".") : null);
    };

    const node = el("div.info.kg-clock", null,
      lead,
      el("section.col", { "aria-label": "Context used" }, el("h3", null, "Context used"),
        meter,
        el("p.small.kg-clock__where", null, where)),
      el("section.col.col--wide", { "aria-label": "At risk" },
        el("h3", null, "At risk if Kiro compacted now", el("span.kg-by", null, "a heuristic"), el("span.num", null, risky.length || "")),
        risky.length ? el("ul.rules", null, risky.slice(0, 6).map(item)) : el("p.muted.small", null, rules.length ? "Every rule looks safe from here." : "No rules filed yet."),
        risky.length > 6 ? el("p.muted.small", null, `${risky.length - 6} more at risk.`) : null,
        el("p.forecast__note", null, "A forecast from each rule's wording and history: lists of exact values, hard “only” and “no”, old rules. Not a measurement.")),
      el("section.col", { "aria-label": "Last compaction" }, el("h3", null, "Last compaction"), this.compaction(last, { titled: true })));
    this.put(node);
    return node;
  }

  // ───────────── one rule (Graph) ─────────────

  rule(id) {
    const r = this.ix?.rule(id);
    if (!r) return this.idle("graph");
    const last = this.ix.last;
    const inLast = last && ["kept", "weak", "lost", "restored"].filter((k) => last[k]?.includes(r.id));
    const verdict = inLast?.length ? `Last compaction: ${inLast.join(", then ")}.` : "Not in a compaction yet.";
    const v = (this.ledger?.violations ?? []).filter((x) => x.rule === r.id);
    const audit = isAuditRule(r);
    this.put(el("div.info", null,
      el("div.info__lead", null,
        el("p.info__path", null, el("code", null, r.id)),
        el("p.kg-state", null, stateTag(r.state), STATES[r.state] ? `: ${STATES[r.state].means}` : ""),
        this.crumb(r.folder, audit ? "A rule for compaction, set by the audit for" : "A user rule, filed in"),
        el("div.actions", null, iconBtn("city", "Show in city", () => this.onFocus(r.folder), ".chip--go"), this.folderBtn(r.folder))),
      el("section.col.col--wide", { "aria-label": "Rule" }, el("h3", null, "The rule", audit ? el("span.kg-by", null, "set by the audit, not the user's words") : null), el("p.rule__big", { data: { state: r.state } }, ruleText(r))),
      el("section.col", { "aria-label": "History" }, el("h3", null, "History"), history(r) ?? el("p.muted", null, "Unchanged since it was filed."), el("p.small", null, verdict), said(r, last), this.forecastOf(r.id)),
      el("section.col", { "aria-label": "Violations" }, el("h3", null, "Violations"),
        v.length ? el("ul.links", null, v.map((x) => el("li", null, el("span", null, x.note), el("span.num", null, when(x.at))))) : el("p.muted", null, "None."))));
  }
}
