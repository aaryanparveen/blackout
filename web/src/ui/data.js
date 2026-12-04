/*
 * The two data files the viewer reads (CONTRACTS.md §1), with fallbacks while they are missing:
 *   city.json    the codebase: folders, their files, import links
 *   ledger.json  the session: rules and their state, files in context, compactions, violations
 *   notes.json   folder notes the model writes (describe_folder), merged over city.json's own
 *                summary, exports and weight by `CityData.info(path)` (CONTRACTS.md §2b)
 *
 * Until `blackout analyze` writes city.json, the city comes from the modules the 3D city is built
 * from (codebase.js, district-data.js). Until a ledger exists, the ledger is the Story's scripted
 * session, and every view says so.
 */

import { DATASET } from "../dataset.js"; // ?data=<name>: another codebase, which never gets the Story's rules

// optional modules: present today, replaced by the JSON files later; never a hard import
const legacy = import.meta.glob(["../codebase.js", "../district-data.js"], { eager: true });
const CB = legacy["../codebase.js"] ?? {};
const DD = legacy["../district-data.js"] ?? {};

/** Old short building keys → folder paths. */
export const PATHS = {
  root: "lib", core: "lib/core", defaults: "lib/defaults", adapters: "lib/adapters",
  cancel: "lib/cancel", platform: "lib/platform", helpers: "lib/helpers", env: "lib/env",
};
export const SHORT = Object.fromEntries(Object.entries(PATHS).map(([k, v]) => [v, k]));
export const toPath = (k) => PATHS[k] ?? k;

/** Rule states, in the order they read best in a legend. */
export const STATES = {
  lit: { label: "Lit", means: "kept in the summary" },
  weak: { label: "Weak", means: "only a paraphrase survived" },
  lost: { label: "Lost", means: "dropped by the summary" },
  restored: { label: "Restored", means: "put back word for word" },
  broken: { label: "Broken", means: "the agent broke it" },
};
export const STATE_ORDER = ["broken", "lost", "weak", "restored", "lit"];

/*
 * Districts, from the data alone: a folder's top folder, or its first two parts under a generic
 * parent (packages/cli, apps/web). The district holding the most hand-modelled buildings comes first,
 * then the biggest; up to TONES districts of two or more folders get a colour of their own, and
 * every other folder shares the last one. Map, Graph and legends all read it.
 */
const GENERIC = new Set(["packages", "apps", "libs", "modules", "services", "src", "plugins", "crates", "projects"]);
export const TONES = 7; // named districts take tones 0–6; the rest share tone 7
export function districtOf(path) {
  const parts = String(path).split("/");
  return GENERIC.has(parts[0]) && parts.length > 1 ? `${parts[0]}/${parts[1]}` : parts[0];
}
const isHero = (f) => !!f.slot || (Number.isFinite(f.plot) && f.plot >= 1 && f.plot <= 8);

function planDistricts(folders) {
  const by = new Map();
  for (const f of folders) {
    const key = districtOf(f.path);
    const d = by.get(key) ?? by.set(key, { key, folders: 0, heroes: 0, lines: 0, tone: TONES }).get(key);
    d.folders++;
    d.heroes += f.hero ? 1 : 0;
    d.lines += f.lines;
  }
  const ranked = [...by.values()].sort((a, b) => b.heroes - a.heroes || b.folders - a.folders || b.lines - a.lines || (a.key < b.key ? -1 : 1));
  const named = ranked.filter((d) => d.folders > 1).slice(0, TONES);
  named.forEach((d, i) => (d.tone = i));
  for (const d of named) d.label = `${d.key}/`;
  const rest = ranked.filter((d) => d.tone === TONES);
  const names = rest.map((d) => d.key);
  const other = rest.length
    ? { key: "·", tone: TONES, folders: rest.reduce((a, d) => a + d.folders, 0), label: names.length <= 4 ? names.join(", ") : `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` }
    : null;
  for (const f of folders) {
    const d = by.get(districtOf(f.path));
    f.district = d.key;
    f.tone = d.tone;
  }
  return { list: named, other, byKey: by };
}

const nf = new Intl.NumberFormat("en");
export const fmt = (n) => nf.format(Math.round(n));
export const plural = (n, one, many = `${one}s`) => `${fmt(n)} ${n === 1 ? one : many}`;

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

// ───────────── the codebase ─────────────

function legacyCity() {
  const folders = [];
  for (const [key, f] of Object.entries(CB.FOLDERS ?? {})) folders.push({ path: toPath(key), files: f.files, role: key, slot: f.building });
  for (const d of DD.DISTRICT ?? []) folders.push({ path: d.path, files: d.files, role: d.role ?? d.path.split("/")[0] });
  const links = (CB.LINKS ?? []).map(([a, b, n]) => [toPath(a), toPath(b), n]);
  const src = CB.SOURCE ?? {};
  return { repo: { name: src.repo ?? "unknown", commit: src.commit ?? "", date: src.date ?? "" }, folders, links };
}

/** With no audit, note or summary yet: what the file list alone says, and labelled as such. */
function fileLine(f) {
  if (!f.files.length) return "No text files.";
  const ext = new Map();
  for (const [name, lines] of f.files) {
    const e = /\.[a-z0-9]+$/i.exec(name)?.[0].toLowerCase() ?? "";
    ext.set(e, (ext.get(e) ?? 0) + lines);
  }
  const [top] = [...ext].sort((x, y) => y[1] - x[1]);
  const kind = { ".js": "JavaScript", ".mjs": "JavaScript", ".cjs": "JavaScript", ".ts": "TypeScript", ".md": "Markdown", ".json": "JSON", ".html": "HTML", ".css": "CSS" }[top?.[0]] ?? (top?.[0] ? `${top[0]} files` : "text");
  const names = f.files.slice(0, 3).map(([n]) => n).join(", ");
  return `${plural(f.fileCount ?? f.files.length, "file")}, mostly ${kind}. The largest: ${names}.`;
}

/** A ledger rule the audit subagent set for a folder, not the user (CONTRACTS §2d). */
export const isAuditRule = (r) => r?.kind === "compaction" || r?.source === "audit";

/** "4 Dec" from an ISO time. */
export function day(at) {
  const d = new Date(at ?? "");
  return Number.isNaN(d.getTime()) ? String(at ?? "") : d.toLocaleDateString([], { day: "numeric", month: "short" });
}

/** An audit's or a note's `details`: up to six one-line points, blanks and non-strings dropped. */
const pointsOf = (list) => (Array.isArray(list) ? list : [])
  .filter((x) => typeof x === "string" && x.trim())
  .map((x) => x.replace(/\s+/g, " ").trim())
  .slice(0, 6);

/** `exports` as written by the analyzer: [name, kind, file?] or { name, kind, file }. */
const toExports = (list) => (Array.isArray(list) ? list : [])
  .map((x) => (Array.isArray(x) ? { name: x[0], kind: x[1] ?? "", file: x[2] ?? null } : { name: x?.name, kind: x?.kind ?? "", file: x?.file ?? null }))
  .filter((x) => typeof x.name === "string" && x.name);

/**
 * A link as written: [a, b, n] (both directions summed, the analyzer's form today) or
 * { from, to, n } (one direction). Directed counts are kept apart so the graph can draw arrows.
 */
function toLink(x) {
  if (Array.isArray(x)) return { a: toPath(x[0]), b: toPath(x[1]), n: +x[2] || 1, dir: false };
  if (x && (x.from ?? x.a) && (x.to ?? x.b)) return { a: toPath(x.from ?? x.a), b: toPath(x.to ?? x.b), n: +x.n || 1, dir: x.from != null };
  return null;
}

/** The codebase model every view reads. */
export class CityData {
  constructor(json, { generated, base = "/" }) {
    this.base = base;
    this.notes = new Map(); // folder → the note notes.json holds for it (describe_folder)
    this.demoNotes = new Map(); // folder → the demo's own note (data/demo/notes.json), under the live one
    this.notesStamp = null;
    this.listeners = new Set();
    this.notesTimer = 0;
    this.load(json, generated);
    this.loadDemoNotes();
  }

  /** The demo's hand-written notes, read once, and only for the demo's own repo (as city.js does). */
  async loadDemoNotes() {
    const demo = await getJSON(`${this.base}data/demo/notes.json`);
    if (!demo?.folders || (demo.repo && demo.repo !== this.repo?.name)) return;
    this.demoNotes = new Map(Object.entries(demo.folders).map(([k, v]) => [toPath(k), v ?? {}]));
    for (const fn of this.listeners) fn(this);
  }

  /**
   * A new city.json (features/city-feed.js polls it): folders and links rebuilt in place, so every
   * view holding this object reads the new codebase. Notes of folders that are gone are dropped.
   */
  setCity(json) {
    if (!Array.isArray(json?.folders)) return;
    this.load(json, true);
    this.notes = new Map([...this.notes].filter(([p]) => this.folders.has(p)));
    this.notesStamp = null; // the next poll reads notes.json again, for the new folders too
  }

  load(json, generated) {
    this.generated = generated; // true when read from city.json
    this.json = generated ? json : null; // handed to loadCity as it is
    this.repo = json.repo ?? {};
    this.linksBy = null; // linksOf's index, rebuilt on demand
    this.folders = new Map();
    for (const f of json.folders ?? []) {
      const files = (f.files ?? []).map((x) => (Array.isArray(x) ? x : [x.name, x.lines ?? 0])).sort((a, b) => b[1] - a[1]);
      const summary = typeof f.summary === "string" && f.summary.trim() ? f.summary.trim() : null;
      this.folders.set(f.path, {
        path: f.path,
        files, // the largest files; city.json caps the list (400) for a huge folder
        // totals come from city.json when it has them: `files` may be only the top of the list
        fileCount: Number.isFinite(f.fileCount) ? f.fileCount : files.length,
        lines: Number.isFinite(f.lines) ? f.lines : files.reduce((a, x) => a + x[1], 0),
        role: f.role ?? "",
        slot: f.slot ?? null,
        plot: Number.isFinite(f.plot) ? f.plot : null,
        // v3, written by `blackout analyze`; every one optional
        summary,
        summarySource: summary ? f.summarySource ?? "files" : null,
        exports: toExports(f.exports),
        weight: Number.isFinite(f.weight) ? Math.max(0, Math.min(1, f.weight)) : null,
        hash: f.hash ?? null, // the folder's fingerprint now; an audit with another one is stale
      });
    }
    // directed counts, when the analyzer writes them: "a>b" → n
    this.directed = new Map();
    const sum = new Map();
    for (const l of (json.links ?? []).map(toLink)) {
      if (!l || !this.folders.has(l.a) || !this.folders.has(l.b) || l.a === l.b) continue;
      if (l.dir) this.directed.set(`${l.a}>${l.b}`, (this.directed.get(`${l.a}>${l.b}`) ?? 0) + l.n);
      // an undirected pair is already both ways summed; directed pairs add up to it
      const k = l.a < l.b ? `${l.a}\n${l.b}` : `${l.b}\n${l.a}`;
      const s = sum.get(k);
      if (s) s[2] += l.n;
      else sum.set(k, [l.a, l.b, l.n]);
    }
    // [a, b, n] as the Map and the city read them, in the order written
    this.links = [...sum.values()];
    // a folder's own `imports` ([[to, n]], what it imports from whom) gives every link its direction
    for (const f of json.folders ?? []) {
      for (const [to, n] of Array.isArray(f.imports) ? f.imports : []) {
        const t = toPath(to);
        if (this.folders.has(t) && t !== f.path && n > 0) this.directed.set(`${f.path}>${t}`, Math.max(this.directed.get(`${f.path}>${t}`) ?? 0, +n));
      }
    }
    for (const f of this.folders.values()) f.hero = isHero(f);
    this.districts = planDistricts([...this.folders.values()]);
    this.byLength = [...this.folders.keys()].sort((a, b) => b.length - a.length);
    this.weigh();
  }

  /**
   * Weight (0–1): the analyzer's when city.json has it, else derived here from size and import
   * degree, and labelled as derived. The rank orders every folder by it.
   */
  weigh() {
    const deg = new Map();
    for (const [a, b, n] of this.links) {
      const d = Math.log2(1 + n);
      deg.set(a, (deg.get(a) ?? 0) + d);
      deg.set(b, (deg.get(b) ?? 0) + d);
    }
    const fs = [...this.folders.values()];
    const maxL = Math.max(1, ...fs.map((f) => Math.sqrt(f.lines)));
    const maxD = Math.max(1, ...fs.map((f) => deg.get(f.path) ?? 0));
    for (const f of fs) {
      f.degree = deg.get(f.path) ?? 0;
      f.weightGiven = f.weight != null;
      if (!f.weightGiven) f.weight = Math.max(0.04, 0.55 * (Math.sqrt(f.lines) / maxL) + 0.45 * (f.degree / maxD));
    }
    fs.sort((a, b) => b.weight - a.weight).forEach((f, i) => (f.rank = i + 1));
  }

  /** Import routes from one folder: [{ path, n, out, in }], busiest first. `out`/`in` only with directed data. */
  linksOf(path) {
    // indexed once: a big repo has thousands of folders and tens of thousands of routes
    if (!this.linksBy) {
      this.linksBy = new Map();
      const push = (p, x) => (this.linksBy.get(p) ?? this.linksBy.set(p, []).get(p)).push(x);
      for (const [a, b, n] of this.links) {
        push(a, { path: b, n, out: this.directed.get(`${a}>${b}`) ?? 0, in: this.directed.get(`${b}>${a}`) ?? 0 });
        push(b, { path: a, n, out: this.directed.get(`${b}>${a}`) ?? 0, in: this.directed.get(`${a}>${b}`) ?? 0 });
      }
      for (const list of this.linksBy.values()) list.sort((x, y) => y.n - x.n);
    }
    return (this.linksBy.get(path) ?? []).map((x) => ({ ...x }));
  }

  get hasDirection() {
    return this.directed.size > 0;
  }

  // ───────────── notes.json: what the model wrote about a folder ─────────────

  /**
   * Everything about one folder, merged: the analyzer's defaults, overridden field by field by the
   * folder's note. The graphify-style read the band and the graph share (CONTRACTS §2b).
   */
  info(path) {
    const f = this.folders.get(path);
    if (!f) return null;
    const live = this.notes.get(path), demo = this.demoNotes.get(path);
    const note = live && demo ? { ...demo, ...live } : live ?? demo ?? null;
    const noted = typeof note?.summary === "string" && note.summary.trim() ? note.summary.trim() : null;
    const a = note?.audit;
    const audit = typeof a?.contains === "string" && a.contains.trim()
      ? { ...a, contains: a.contains.trim(), stale: a.stale === true || (!!f.hash && !!a.hash && f.hash !== a.hash) }
      : null;
    // the opening line, always present: the audit, else the model's note, else the analyzer, else the file list
    const what = audit ? { text: audit.contains, source: "audit", at: audit.at ?? null, stale: audit.stale }
      : noted ? { text: noted, source: "note", at: note.updatedAt ?? null, by: note.by ?? "model" }
      : f.summary ? { text: f.summary, source: "code", via: f.summarySource }
      : { text: fileLine(f), source: "files", derived: true };
    // the points about it (CONTRACTS §2h): the audit's, else a model note's, labelled as the model's
    const aDetails = pointsOf(a?.details), nDetails = pointsOf(note?.details);
    what.details = audit && aDetails.length ? aDetails : nDetails;
    what.detailsBy = audit && aDetails.length ? "audit" : nDetails.length ? note.by ?? "model" : null;
    what.read = what.source === "audit" || what.details.length > 0; // someone read the folder's files
    return {
      ...f,
      note,
      audit,
      what,
      summary: noted ?? f.summary,
      summarySource: noted ? "note" : f.summarySource,
      defaultSummary: f.summary,
      defaultSource: f.summarySource,
      tagline: note?.tagline ?? null,
      signs: Array.isArray(note?.signs) ? note.signs.filter(Boolean) : [],
      weightSource: f.weightGiven ? "analyzer" : "derived",
      links: this.linksOf(path),
    };
  }

  setNotes(json) {
    const folders = json?.folders && typeof json.folders === "object" ? json.folders : {};
    this.notes = new Map(Object.entries(folders).map(([k, v]) => [toPath(k), v ?? {}]).filter(([k]) => this.folders.has(k)));
    for (const fn of this.listeners) fn(this);
  }

  async pollNotes() {
    const json = await getJSON(`${this.base}data/notes.json`);
    const stamp = json ? JSON.stringify(json) : "";
    if (stamp === this.notesStamp) return;
    this.notesStamp = stamp;
    this.setNotes(json);
  }

  /** Call `fn(data)` whenever notes.json changes; polls while anyone listens. Returns an unsubscribe. */
  watchNotes(fn, every = 2500) {
    this.listeners.add(fn);
    if (!this.notesTimer) this.notesTimer = setInterval(() => this.pollNotes(), every);
    return () => {
      this.listeners.delete(fn);
      if (!this.listeners.size) clearInterval(this.notesTimer), (this.notesTimer = 0);
    };
  }

  /** The folder that holds a file path (the longest folder that prefixes it). */
  folderOfFile(file) {
    return this.byLength.find((p) => file.startsWith(`${p}/`)) ?? null;
  }
}

/** city.json (or the legacy modules) and notes.json, read together so the first paint has both. */
export async function loadCityData(base) {
  const json = await getJSON(`${base}data/city.json`);
  const data = json?.folders?.length ? new CityData(json, { generated: true, base }) : new CityData(legacyCity(), { generated: false, base });
  await data.pollNotes();
  return data;
}

/**
 * The Graph's selection, shared with the band. main.js wires the two separately, so a file, symbol
 * or summary node tells the band what it is through here; `select(id)` walks the graph from the band.
 */
export const graphSel = { node: null, select: null, expanded: null };

// ───────────── the session ─────────────

/** The Story's session as a ledger: what the scripted demo ends with. */
function scriptedLedger() {
  const end = { R1: "restored", R3: "restored", R5: "restored" };
  const hist = {
    R1: [["lit", "filed"], ["weak", "compaction 1 kept a paraphrase"], ["broken", "p-retry added to dependencies"], ["restored", "restated to Kiro"]],
    R3: [["lit", "filed"], ["lost", "compaction 1 dropped it"], ["restored", "put back word for word"]],
    R5: [["lit", "filed"], ["lost", "compaction 1 dropped it"], ["restored", "put back word for word"]],
  };
  return {
    scripted: true,
    session: "scripted",
    rules: (CB.RULES ?? []).map((r) => ({
      id: r.id,
      folder: toPath(r.folder),
      text: r.text,
      state: end[r.id] ?? "lit",
      weakKeep: [],
      history: (hist[r.id] ?? [["lit", "filed"]]).map(([state, note]) => ({ state, note })),
    })),
    context: ["lib/core/dispatchRequest.js", "lib/core/Axios.js", "lib/helpers/retry.js"],
    compactions: [{ at: "compaction 1", kept: ["R2", "R4", "R6"], weak: ["R1"], lost: ["R3", "R5"], restored: ["R3", "R5"] }],
    violations: [{ at: "after compaction 1", rule: "R1", note: "p-retry added to dependencies" }],
    updatedAt: "scripted",
  };
}

/** The Story's own ledger (what its rooms are built for): story-ledger.json, else the script's rules. */
export async function loadStoryLedger(base) {
  const json = await getJSON(`${base}data/story-ledger.json`);
  return json?.rules ? normaliseLedger(json, true) : normaliseLedger(scriptedLedger(), true);
}

/** No ledger.json for this codebase yet. Not a live session (`demo`), and the band says so (`empty`). */
const emptyLedger = () => ({ scripted: false, demo: true, empty: true, session: "", rules: [], context: [], compactions: [], violations: [], meter: null, conflicts: [], restatements: [], updatedAt: "" });

function normaliseLedger(l, scripted) {
  const rules = l.rules ?? [];
  return {
    scripted,
    // a ledger file whose every rule came from the demo script is a demo, not a real session
    demo: !scripted && rules.length > 0 && rules.every((r) => r.source === "demo"),
    session: l.session ?? "",
    rules: (l.rules ?? []).map((r) => ({ ...r, folder: toPath(r.folder), state: STATES[r.state] ? r.state : "lit", history: r.history ?? [] })),
    context: l.context ?? [],
    compactions: l.compactions ?? [],
    violations: l.violations ?? [],
    // the context meter (features/weather.js, the clock) and the backend's conflict and restatement checks
    meter: Number.isFinite(+l.meter) && l.meter !== null ? +l.meter : null,
    conflicts: Array.isArray(l.conflicts) ? l.conflicts : [],
    restatements: Array.isArray(l.restatements) ? l.restatements : [],
    updatedAt: l.updatedAt ?? l.session ?? "",
  };
}

/**
 * Polls ledger.json. `onChange(ledger)` fires on the first read and whenever `updatedAt` changes.
 * With no ledger on the server, it settles on the scripted session once and keeps listening.
 */
export class LedgerFeed {
  constructor(base, onChange) {
    this.url = `${base}data/ledger.json`;
    this.onChange = onChange;
    this.ledger = null;
    this.stamp = null;
    this.timer = 0;
  }
  async poll() {
    const json = await getJSON(this.url);
    const next = json ? normaliseLedger(json, false) : this.ledger?.scripted === false ? this.ledger
      // another codebase with no session yet: an empty ledger, not the axios Story's rules
      : DATASET ? emptyLedger() : normaliseLedger(scriptedLedger(), true);
    const stamp = `${next.scripted}:${next.updatedAt}:${next.rules.length}`;
    if (stamp === this.stamp) return;
    this.stamp = stamp;
    this.ledger = next;
    this.onChange(next);
  }
  start(every = 1500) {
    if (this.timer) return;
    this.poll();
    this.timer = setInterval(() => this.poll(), every);
  }
  stop() {
    clearInterval(this.timer);
    this.timer = 0;
  }
}

/** Ledger lookups the views share. */
export function ledgerIndex(ledger, data) {
  const byFolder = new Map();
  for (const r of ledger?.rules ?? []) {
    if (!byFolder.has(r.folder)) byFolder.set(r.folder, []);
    byFolder.get(r.folder).push(r);
  }
  const context = new Map(); // folder → [file paths in context]
  for (const f of ledger?.context ?? []) {
    const p = data.folderOfFile(f);
    if (!p) continue;
    if (!context.has(p)) context.set(p, []);
    context.get(p).push(f);
  }
  const counts = Object.fromEntries(Object.keys(STATES).map((s) => [s, 0]));
  for (const r of ledger?.rules ?? []) counts[r.state]++;
  return { byFolder, context, counts, last: ledger?.compactions?.at(-1) ?? null, rule: (id) => ledger?.rules?.find((r) => r.id === id) };
}

/** "10:12" from an ISO time; anything else as it is. */
export function when(at) {
  if (!at) return "";
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return String(at);
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}
