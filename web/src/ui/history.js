import { el, mark, stateTag } from "./band.js";
import { STATES, STATE_ORDER, fmt, plural, ledgerIndex } from "./data.js";

/*
 * History: the map's versions from git (CONTRACTS.md §2c). `blackout history --out
 * web/public/data/history.json` writes one entry per commit that changed <repo>/.blackout/, with
 * what changed, and copies of that version's city.json, notes.json and ledger.json under versions/.
 *
 * The band shows a rail of versions under the selected one's message, date and changes. Scrubbing
 * applies that version to the 3D city: its ledger (city.applyLedger: rooms, notices, lit files), its
 * notes (city.applyNotes) and its buildings: the version's city.json goes to city.applyCityData
 * (CONTRACTS §2e), and a building that is still standing but that the version did not map is hidden:
 * every object tagged with its path, and the wires that end at it (a district building's massing and
 * roof are merged per block, so they stay as an empty block). Leaving the tab puts the live city back.
 */

const EMPTY = { session: "", rules: [], context: [], compactions: [], violations: [], updatedAt: "" };
const ICON = {
  prev: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3.5 5.5 8l4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  next: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  back: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3.5 5.5 8l4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};
/** replaceChildren, skipping the null and false of optional parts (it would print them). */
const fill = (node, ...kids) => node.replaceChildren(...kids.filter((k) => k != null && k !== false));
const withIcon = (node, icon) => (node.insertAdjacentHTML("afterbegin", ICON[icon]), node);

async function getJSON(url) {
  try {
    const res = await fetch(url, { cache: "no-store" });
    // the dev server answers a missing file with index.html: only JSON counts
    if (!res.ok || !(res.headers.get("content-type") ?? "").includes("json")) return null;
    return await res.json();
  } catch {
    return null;
  }
}

const date = (iso) => new Date(iso ?? "");
const valid = (d) => !Number.isNaN(d.getTime());
const clock = (iso) => (valid(date(iso)) ? date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "");
const dayOf = (iso) => (valid(date(iso)) ? date(iso).toLocaleDateString([], { day: "numeric", month: "short" }) : "");
const stamp = (iso) => (valid(date(iso)) ? date(iso).toLocaleString([], { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : String(iso ?? ""));

/** What a version's tick shows: the worst rule state it reached, else a building change, else a dot. */
function kindOf(c = {}) {
  const reached = new Set(Object.values(c.ruleStates ?? {}).map((p) => p.at(-1)));
  for (const s of ["broken", "lost", "weak", "restored"]) if (reached.has(s)) return s;
  if (c.violations?.length) return "broken";
  if (c.buildingsAdded?.length || c.buildingsRemoved?.length) return "city";
  if (c.rulesAdded?.length) return "lit";
  return "other";
}

export class HistoryView {
  /**
   * @param root   the band panel (#history)
   * @param opts   { base, city, data, onApply(), onFocus(path), onBack() }
   *   onApply   after a version is applied to the city (refresh picking, drop a hidden selection)
   *   onFocus   fly to a building and open it, staying in History
   *   onBack    back to the overview
   */
  constructor(root, { base, city, data, onApply, onFocus, onBack }) {
    Object.assign(this, { root, base, city, data, onApply, onFocus, onBack });
    this.doc = null; //        history.json
    this.state = "idle"; //    idle | loading | empty | ready
    this.i = -1; //            the version shown
    this.want = -1; //         the version asked for (scrubbing outruns loading)
    this.files = new Map(); // url → parsed JSON (or a pending promise)
    this.view = null; //       the applied version: { i, city, notes, ledger }
    this.ledger = null; //     that version's ledger as the views read it (folders resolved)
    this.ix = null;
    this.focused = null;
    this.hidden = { objs: [], mats: [] };
    this.mapped = null; //     Set of folder paths the applied version maps (null: all)
    this.cityData = null; //   true once a version's city.json went to city.applyCityData
    this.cityFile = null; //   that version's city.json, and the hero paths kept in it (cityKey)
    this.cityKey = null;
    this.liveCity = null; //   data/city.json
    this.active = false;
  }

  // ───────────── the tab ─────────────

  async show() {
    this.active = true;
    if (this.state === "idle") {
      this.state = "loading";
      this.put(el("div.hist.hist--msg", null, el("p.muted", null, "Reading the map's history…")));
      const [doc, live] = await Promise.all([getJSON(`${this.base}data/history.json`), getJSON(`${this.base}data/city.json`)]);
      this.doc = doc;
      this.liveCity = live; // the hero buildings' folders, for versions that did not map them
      this.state = doc?.versions?.length ? "ready" : "empty";
    }
    if (!this.active) return;
    if (this.state === "empty") return this.renderEmpty();
    if (this.state !== "ready") return;
    if (!this.rail) this.render();
    this.select(this.i < 0 ? this.doc.versions.length - 1 : this.i, { force: true });
  }

  /** Back to the live city: every building shown, the live notes. (The caller re-applies the live ledger.) */
  hide() {
    this.active = false;
    this.focused = null;
    this.setMapped(null);
    if (this.cityData) {
      // the live city back: buildings the versions removed rise again
      this.cityData = this.cityFile = this.cityKey = null;
      getJSON(`${this.base}data/city.json`).then((d) => d && !this.active && this.city.applyCityData(d));
    }
    this.view = null;
    if (this.city.applyNotes) getJSON(`${this.base}data/notes.json`).then((n) => !this.active && this.city.applyNotes(n ?? { folders: {} }));
  }

  /** Whether the version on show maps this folder (so its building is standing). */
  shows(path) {
    return !this.mapped || this.mapped.has(path);
  }

  focus(path) {
    this.focused = path;
    if (this.state === "ready") this.renderLead();
  }

  put(...nodes) {
    this.root.replaceChildren(...nodes.filter(Boolean));
  }

  // ───────────── choosing a version ─────────────

  async select(i, { force = false } = {}) {
    const n = this.doc?.versions.length ?? 0;
    if (!n) return;
    i = Math.max(0, Math.min(n - 1, i));
    if (i === this.want && !force) return;
    this.want = i;
    this.i = i;
    this.renderRail();
    this.renderLead();
    const v = this.doc.versions[i];
    let files;
    try {
      files = await this.load(v);
    } catch (e) {
      console.warn("history", e);
      files = null;
    }
    if (this.want !== i || !this.active) return; // the scrubber moved on
    if (!files) {
      this.renderChanges(null, "Could not read this version's files from data/versions/.");
      return;
    }
    this.apply(i, files);
    this.renderChanges(files);
    this.renderNow(files);
    // the neighbours, so stepping is instant
    for (const j of [i - 1, i + 1]) if (this.doc.versions[j]) this.load(this.doc.versions[j]).catch(() => {});
  }

  step(d) {
    this.select(this.i + d);
  }

  async load(v) {
    const get = (rel) => {
      if (!rel) return null;
      const url = `${this.base}data/${rel}`;
      if (!this.files.has(url)) {
        this.files.set(url, getJSON(url).then((json) => {
          if (!json) {
            this.files.delete(url);
            throw new Error(`missing ${rel}`);
          }
          return json;
        }));
      }
      return this.files.get(url);
    };
    const [city, notes, ledger] = await Promise.all([get(v.city), get(v.notes), get(v.ledger)]);
    return { city, notes, ledger };
  }

  /** Put a version into the 3D city. */
  apply(i, files) {
    const c = this.city;
    const keep = files.city?.folders ? new Set(files.city.folders.map((f) => f.path)) : null;
    // the version's city.json goes to the city, which places and removes district buildings (they rise
    // and sink). The hand-modelled hero buildings cannot be placed again once removed, so they stay in
    // the data it gets and are hidden here instead, like anything else it could not remove.
    if (c.applyCityData && files.city && keep) {
      const heroes = c.list.filter((b) => b.kind === "hero" && b.path && !keep.has(b.path)).map((b) => b.path);
      const key = `${heroes.join(",")}`;
      if (this.cityFile !== files.city || this.cityKey !== key) {
        const extra = heroes.map((p) => this.liveCity?.folders?.find((f) => f.path === p) ?? c.folderData?.get(p) ?? null).filter(Boolean);
        try {
          c.applyCityData(extra.length ? { ...files.city, folders: [...files.city.folders, ...extra] } : files.city);
          this.cityData = true;
          this.cityFile = files.city;
          this.cityKey = key;
        } catch (e) {
          console.warn("history: applyCityData", e);
        }
      }
    }
    this.setMapped(keep);
    const raw = files.ledger ?? EMPTY;
    c.applyLedger?.(raw);
    c.applyNotes?.(files.notes ?? { folders: {} });
    // the ledger as Explore's views read it: folders and files resolved the way the city files them
    const folder = (f) => c.folderOf?.(f)?.path ?? f;
    const file = (f) => c.fileKey?.(f) ?? f;
    const rules = (raw.rules ?? []).map((r) => ({ ...r, folder: folder(r.folder), state: STATES[r.state] ? r.state : "lit", history: r.history ?? [] }));
    this.ledger = { ...EMPTY, ...raw, raw, rules, context: (raw.context ?? []).map(file), scripted: false };
    this.ix = ledgerIndex(this.ledger, this.data);
    this.view = { i, ...files };
    this.onApply?.();
  }

  /** Show only the buildings in `keep` (a Set of folder paths); null shows them all. */
  setMapped(keep) {
    for (const o of this.hidden.objs) o.visible = true;
    for (const m of this.hidden.mats) m.visible = true;
    this.hidden = { objs: [], mats: [] };
    this.mapped = keep;
    if (!keep) return;
    const gone = new Set(this.city.list.map((b) => b.path).filter((p) => p && !keep.has(p)));
    if (!gone.size) return;
    for (const b of this.city.list) {
      if (!gone.has(b.path)) continue;
      b.want = 0; // close its cutaway at once
      b.instant = true;
    }
    // the top of every subtree tagged with a hidden building (its body, roof, facade, signs, rooms)
    this.city.scene.traverse((o) => {
      const p = o.userData?.building;
      if (!gone.has(p) || o.parent?.userData?.building === p || !o.visible) return;
      o.visible = false;
      this.hidden.objs.push(o);
    });
    // wires to it: each strand is an ink tube followed by its glow (links.js)
    const g = this.city.links?.group;
    for (const l of this.city.links?.items ?? []) {
      if (!gone.has(l.a) && !gone.has(l.b)) continue;
      for (const c of l.current ?? []) {
        const ink = g?.children[g.children.indexOf(c.glow) - 1];
        if (ink && ink !== c.glow && ink.visible) {
          ink.visible = false;
          this.hidden.objs.push(ink);
        }
        if (c.mat.visible) {
          c.mat.visible = false;
          this.hidden.mats.push(c.mat);
        }
      }
    }
  }

  // ───────────── the band ─────────────

  renderEmpty() {
    this.put(el("div.hist.hist--msg", null,
      el("p.hist__msg", null, "No map history yet."),
      el("p.muted", null, "Commit the map with ", el("code", null, "blackout snapshot -m \"…\""), ", then export it for the viewer with ",
        el("code", null, "blackout history --out web/public/data/history.json"), ".")));
  }

  render() {
    const n = this.doc.versions.length;
    this.lead = el("div.hist__lead");
    this.changes = el("section.col.col--wide.hist__changes", { "aria-label": "What changed" });
    this.now = el("section.col.hist__now", { "aria-label": "At this version" });

    // the rail: one tick per version, evenly spaced; a slider for the keyboard and screen readers
    this.ticks = this.doc.versions.map((v, i) => {
      const kind = kindOf(v.changes);
      const t = el(`span.hrail__tick.hrail__tick--${kind}`, { title: v.message }, STATES[kind] ? mark(kind) : el(`span.hrail__${kind === "city" ? "bldg" : "dot"}`));
      t.style.left = `${n > 1 ? (i / (n - 1)) * 100 : 50}%`;
      return t;
    });
    this.labels = this.doc.versions.map((v, i) => {
      const prev = this.doc.versions[i - 1];
      const text = !prev || dayOf(prev.date) !== dayOf(v.date) ? `${dayOf(v.date)}, ${clock(v.date)}` : clock(v.date);
      const s = el("span.hrail__label", { "aria-hidden": "true" }, text);
      s.style.left = `${n > 1 ? (i / (n - 1)) * 100 : 50}%`;
      if (i === 0 && n > 1) s.dataset.edge = "start";
      if (i === n - 1 && n > 1) s.dataset.edge = "end";
      return s;
    });
    this.fill = el("span.hrail__fill");
    this.track = el("div.hrail__track", {
      role: "slider", tabindex: "0", "aria-label": "Map version", "aria-valuemin": "1", "aria-valuemax": String(n),
      onkeydown: (e) => {
        const to = { ArrowLeft: this.i - 1, ArrowDown: this.i - 1, ArrowRight: this.i + 1, ArrowUp: this.i + 1, Home: 0, End: n - 1, PageUp: this.i + 5, PageDown: this.i - 5 }[e.key];
        if (to == null) return;
        e.preventDefault();
        this.select(to);
      },
    }, el("span.hrail__labels", null, this.labels), el("span.hrail__line", null, this.fill), el("span.hrail__ticks", null, this.ticks));
    const nearest = (e) => {
      const r = this.track.getBoundingClientRect();
      return Math.round(Math.max(0, Math.min(1, (e.clientX - r.left) / Math.max(1, r.width))) * (n - 1));
    };
    this.track.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      this.track.setPointerCapture(e.pointerId);
      this.track.focus({ preventScroll: true });
      this.track.dataset.drag = "true";
      this.select(nearest(e));
    });
    this.track.addEventListener("pointermove", (e) => this.track.hasPointerCapture(e.pointerId) && this.select(nearest(e)));
    const end = () => delete this.track.dataset.drag;
    this.track.addEventListener("pointerup", end);
    this.track.addEventListener("pointercancel", end);

    this.prev = withIcon(el("button.icon", { type: "button", "aria-label": "Previous version", onclick: () => this.step(-1) }), "prev");
    this.next = withIcon(el("button.icon", { type: "button", "aria-label": "Next version", onclick: () => this.step(1) }), "next");
    this.latest = el("button.chip", { type: "button", onclick: () => this.select(n - 1) }, "Latest");
    this.count = el("span.hrail__count", { "aria-hidden": "true" });
    this.rail = el("div.hrail", null, this.prev, this.next, this.track, this.count, this.latest);

    this.put(el("div.hist", null, el("div.hist__top", null, this.lead, this.changes, this.now), this.rail));
    new ResizeObserver(() => this.thinLabels()).observe(this.track);
  }

  /** With many versions, label every k-th tick (and the one on show) so labels never collide. */
  thinLabels() {
    const n = this.labels?.length ?? 0;
    if (!n) return;
    const room = this.track.clientWidth / Math.max(1, n - 1);
    const every = Math.max(1, Math.ceil(78 / Math.max(1, room)));
    this.labels.forEach((s, i) => (s.dataset.thin = String(!(i % every === 0 || i === n - 1) && i !== this.i)));
    // a label beside the one on show would collide with it
    if (every > 1) for (const j of [this.i - 1, this.i + 1]) if (this.labels[j] && j !== n - 1 && j !== 0) this.labels[j].dataset.thin = "true";
  }

  renderRail() {
    const n = this.doc.versions.length, i = this.i;
    this.fill.style.transform = `scaleX(${n > 1 ? i / (n - 1) : 1})`;
    this.ticks.forEach((t, k) => {
      t.classList.toggle("is-on", k === i);
      t.classList.toggle("is-past", k < i);
    });
    this.labels.forEach((s, k) => (k === i ? s.setAttribute("aria-current", "step") : s.removeAttribute("aria-current")));
    const v = this.doc.versions[i];
    this.track.setAttribute("aria-valuenow", String(i + 1));
    this.track.setAttribute("aria-valuetext", `Version ${i + 1} of ${n}: ${v.message}`);
    this.prev.disabled = i === 0;
    this.next.disabled = i === n - 1;
    this.latest.disabled = i === n - 1;
    this.count.textContent = `${i + 1} of ${n}`;
    this.thinLabels();
  }

  renderLead() {
    if (!this.lead) return;
    const n = this.doc.versions.length, i = this.i;
    const v = this.doc.versions[i];
    const last = i === n - 1;
    const note = last && this.doc.uncommitted
      ? el("p.hist__note", null, "The map has changed since this commit. ", el("code", null, "blackout snapshot"), " records it.")
      : null;
    const actions = this.focused
      ? el("div.actions", null, withIcon(el("button.chip", { type: "button", onclick: () => this.onBack?.() }, "Overview"), "back"), el("code.hist__open", null, this.focused))
      : el("p.hint.hist__hint", null, "Click a building to open it. Drag to orbit.");
    fill(this.lead,
      el("h3.lead__label", null, "Version", el("span.num", null, `${i + 1} of ${n}`)),
      el("p.hist__msg", null, v.message || "(no message)"),
      el("p.hist__meta", null, el("code", null, v.sha), ` · ${stamp(v.date)}${last ? " · latest" : ""}`),
      note,
      actions,
    );
  }

  renderChanges(files, error) {
    const v = this.doc.versions[this.i];
    const c = v.changes ?? {};
    const head = el("h3", null, "What changed", el("span.num", null, this.i === 0 ? "first version" : `since ${this.doc.versions[this.i - 1].sha}`));
    if (error) return fill(this.changes, head, el("p.hist__note", null, error));
    const rules = new Map((files?.ledger?.rules ?? []).map((r) => [String(r.id), r]));
    const rows = [];
    const row = (k, ...body) => rows.push(el("li", null, el("span.hist__k", null, k), el("span.hist__v", null, ...body)));
    const go = (p) => (this.shows(p) && this.city.buildings.get?.(p)
      ? el("button.linkish", { type: "button", onclick: () => this.onFocus?.(p), title: `Fly to ${p}` }, el("code", null, p))
      : el("code", null, p));

    const added = c.buildingsAdded ?? [], removed = c.buildingsRemoved ?? [];
    if (added.length > 6) row("Buildings", `${plural(added.length, "folder")} mapped as buildings.`);
    else if (added.length) row(added.length === 1 ? "New building" : "New buildings", ...added.flatMap((p, k) => [k ? ", " : "", go(p)]));
    if (removed.length) row("Removed", ...removed.flatMap((p, k) => [k ? ", " : "", el("code", null, p)]));
    if (c.rulesAdded?.length) row("Filed", el("span.hist__ids", null, c.rulesAdded.map((id) => el("span.hist__id", null, mark(rules.get(id)?.state ?? "lit"), id))));

    const states = Object.entries(c.ruleStates ?? {});
    // the worst news first
    states.sort(([, a], [, b]) => STATE_ORDER.indexOf(a.at(-1)) - STATE_ORDER.indexOf(b.at(-1)));
    const notes = new Map((c.violations ?? []).map((x) => [x.rule, x.note]));
    for (const [id, path] of states) {
      const r = rules.get(id);
      const why = path.at(-1) === "broken" && notes.get(id) ? notes.get(id) : r?.text ?? "";
      rows.push(el("li.hist__rule", { data: { state: path.at(-1) } },
        el("span.rule__id", null, id),
        el("span.hist__v", null,
          el("span.hist__path", null, path.flatMap((s, k) => [k ? el("span.hist__arrow", { "aria-label": "then" }, "→") : null, stateTag(s)])),
          why ? el("span.hist__text", { title: why }, why) : null)));
    }
    for (const x of c.violations ?? []) if (!c.ruleStates?.[x.rule]) row("Broken", el("code", null, x.rule ?? "?"), ` ${x.note}`);
    if (c.compactions && !states.length) row("Compaction", plural(c.compactions, "compaction"), " recorded.");
    const nc = c.notesChanged ?? [];
    if (nc.length > 6) row("Notes", `${plural(nc.length, "folder")} described.`);
    else if (nc.length) row("Notes", ...nc.flatMap((p, k) => [k ? ", " : "", go(p)]));
    const ca = c.contextAdded ?? [], cr = c.contextRemoved ?? [];
    if (ca.length || cr.length) {
      const fresh = ca.filter((f) => !this.data.folders.get(this.data.folderOfFile(f) ?? "")?.files.some(([name]) => f.endsWith(`/${name}`)));
      const moved = [ca.length ? `${plural(ca.length, "file")} came in` : "", cr.length ? `${fmt(cr.length)} left` : ""].filter(Boolean).join(", ");
      row("Context", `${moved}.`,
        fresh.length ? el("span.hist__new", null, ` New ${fresh.length === 1 ? "file" : "files"}: `, ...fresh.flatMap((f, k) => [k ? ", " : "", el("code", null, f)])) : "");
    }
    if (c.newSession) rows.unshift(el("li", null, el("span.hist__k", null, "Session"), el("span.hist__v", null, "A new session: the ledger starts over.")));
    fill(this.changes, head, rows.length ? el("ul.hist__events", null, rows) : el("p.muted", null, "Nothing the map shows changed."));
  }

  renderNow(files) {
    const l = this.ledger ?? EMPTY;
    const counts = this.ix?.counts ?? {};
    const parts = STATE_ORDER.filter((s) => counts[s]).map((s) => el("li", null, stateTag(s), el("span.num", null, fmt(counts[s]))));
    const buildings = files.city?.folders?.length ?? this.city.list.length;
    const missing = (files.city?.folders ?? []).filter((f) => !this.city.buildings.get?.(f.path)).length;
    fill(this.now,
      el("h3", null, "At this version"),
      el("p.small", null, `${plural(buildings, "building")} · ${plural(l.context.length, "file")} in context`),
      parts.length ? el("ul.counts", { "aria-label": "Rules by state" }, parts) : el("p.muted.small", null, "No rules filed yet."),
      missing ? el("p.muted.small", null, `${plural(missing, "folder")} of this version ${missing === 1 ? "has" : "have"} no building in today's city.`) : null,
    );
  }
}
