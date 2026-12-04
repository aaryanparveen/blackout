// Folder notes: what a building says on its outside, written by the model or the developer
// (CONTRACTS 2b, `notes.json`), and `folderInfo`, the one read that gathers everything about a folder.
//
//   notes.json = { folders: { "<folder>": { summary?, sign?, tagline?, role?, signs?, design?, theme?, details?,
//                                           updatedAt, by, audit? } }, updatedAt }
//   details a few short points about the folder (CONTRACTS 2h): an audit's details win over a note's
//   design  the building's archetype (one word: shophouse, tower, station, library, …; CONTRACTS 2e)
//   theme   a short phrase for its look ("lanterns and fog", "abandoned observatory")
//
// Every field is optional and overrides the analyzer's default (city.json). `audit` belongs to the audit
// (CONTRACTS 2d); describe() keeps it as it is. Writes are locked and atomic, like the ledger's.
import { describeBuilding, readLedger, resolveFolder } from "./ledger.mjs";
import { isConfirmed, trustLabel } from "./trust.mjs";
import { BULLET, collapse, nowIso, readJson, textProblem, withLock, writeJsonAtomic } from "./util.mjs";

/** The fields describe() writes, with their limits (characters; signs: items × characters). */
export const NOTE_LIMITS = { summary: 500, sign: 40, tagline: 48, role: 24, signs: [8, 32], design: 24, theme: 60, details: [6, 160] };
export const NOTE_FIELDS = Object.keys(NOTE_LIMITS);

export function emptyNotes() {
  return { folders: {}, updatedAt: nowIso() };
}

export function readNotes(file) {
  const n = readJson(file, null) ?? emptyNotes();
  if (!n.folders || typeof n.folders !== "object" || Array.isArray(n.folders)) n.folders = {};
  return n;
}

/** Read-modify-write under the lock, like updateLedger. */
export function updateNotes(file, fn) {
  return withLock(file, () => {
    const n = readNotes(file);
    const result = fn(n);
    n.updatedAt = nowIso();
    writeJsonAtomic(file, n);
    return result;
  });
}

/** One line of sign text: no control characters, no runs of spaces. */
const oneLine = (v) => String(v ?? "").replace(/[\x00-\x1f\x7f\x85]+/g, " ").replace(/\s+/g, " ").trim();

/**
 * Check and clean one field. Returns the clean value, or null to clear the field ("" / null / []).
 * Throws with a message the model can act on when a value is too long or malformed.
 */
export function cleanField(field, value) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (field === "details") {
    // points shown as a list in the band: one line each, hardened like an audit's (no front matter, no markup)
    const [max, len] = NOTE_LIMITS.details;
    const raw = Array.isArray(value) ? value : String(value).split(/\r?\n/);
    const list = [];
    raw.forEach((d, i) => {
      const problem = textProblem(typeof d === "string" ? d : String(d ?? ""), `details[${i}]`);
      if (problem) throw new Error(problem);
      const t = collapse(d).replace(BULLET, "");
      if (!t || list.some((x) => x.toLowerCase() === t.toLowerCase())) return;
      if (t.length > len) throw new Error(`details[${i}]: at most ${len} characters (got ${t.length})`);
      list.push(t);
    });
    if (!list.length) return null;
    if (list.length > max) throw new Error(`details: at most ${max} points (got ${list.length})`);
    return list;
  }
  if (field === "signs") {
    const list = (Array.isArray(value) ? value : String(value).split(",")).map(oneLine).filter(Boolean);
    if (!list.length) return null;
    const [max, len] = NOTE_LIMITS.signs;
    if (list.length > max) throw new Error(`signs: at most ${max} signs (got ${list.length})`);
    const long = list.find((s) => s.length > len);
    if (long) throw new Error(`signs: each sign at most ${len} characters ("${long.slice(0, 40)}…" has ${long.length})`);
    return list;
  }
  const s = oneLine(value);
  if (!s) return null;
  if (field === "role" || field === "design") {
    if (!/^[a-z][a-z0-9-]{0,23}$/i.test(s)) throw new Error(`${field}: one word of letters, digits or "-", at most ${NOTE_LIMITS[field]} characters`);
    return s.toLowerCase();
  }
  if (s.length > NOTE_LIMITS[field]) throw new Error(`${field}: at most ${NOTE_LIMITS[field]} characters (got ${s.length})`);
  return s;
}

/** The building a note is for: a building path, a short name ("cancel") or a file in it. Unknown: an error. */
function buildingOf(city, folder) {
  if (!String(folder ?? "").trim()) throw new Error("folder is required (a building path such as \"lib/core\")");
  const { folder: path } = resolveFolder(city, folder);
  if (!city.folders.some((f) => f.path === path)) throw new Error(`no building for "${folder}" (folder_info or city() lists them)`);
  return path;
}

/**
 * Write a folder's note. Fields left out stay as they are; "" or null (or [] for signs) clears one.
 * Returns { folder, building, note, changed }.
 */
export function describe(p, city, { folder, by = "model", ...fields }) {
  const path = buildingOf(city, folder);
  const clean = {};
  for (const k of NOTE_FIELDS) {
    const v = cleanField(k, fields[k]);
    if (v !== undefined) clean[k] = v;
  }
  if (!Object.keys(clean).length) throw new Error(`describe: give at least one of ${NOTE_FIELDS.join(", ")} ("" clears one)`);
  return updateNotes(p.notes, (n) => {
    const old = n.folders[path] ?? {};
    const note = { ...old };
    const changed = [];
    for (const [k, v] of Object.entries(clean)) {
      const before = JSON.stringify(old[k] ?? null);
      if (v === null) delete note[k];
      else note[k] = v;
      if (JSON.stringify(note[k] ?? null) !== before) changed.push(k);
    }
    if (changed.length) {
      note.updatedAt = nowIso();
      note.by = String(by);
    }
    const left = Object.keys(note).filter((k) => !["updatedAt", "by"].includes(k));
    if (left.length) n.folders[path] = note;
    else delete n.folders[path];
    return { folder: path, ...describeBuilding(city, path), note: left.length ? note : null, changed };
  });
}

const linesOf = (f) => f.lines ?? (f.files ?? []).reduce((a, x) => a + x[1], 0);

/**
 * Everything about one folder, the graphify-style read: what it is (summary, exports, weight), what
 * it holds (files), how it connects (imports out and in), what governs it (rules and their states),
 * what it says outside (sign, tagline, signs) and what is in the agent's context.
 */
export function folderInfo(p, city, folder, { ledger = readLedger(p.ledger), notes = readNotes(p.notes) } = {}) {
  const path = buildingOf(city, folder);
  const f = city.folders.find((x) => x.path === path);
  const note = notes.folders?.[path] ?? null;
  const audit = note?.audit ?? null;
  // what it is: the audit's line when there is one, then the note's summary, then the analyzer's
  const what = audit?.contains ? { text: audit.contains, source: "audit" } : note?.summary ? { text: note.summary, source: `note (${note.by ?? "?"})` } : f.summary ? { text: f.summary, source: `analyzer: ${f.summarySource}` } : null;
  // its details (CONTRACTS 2h): the audit's when it has them, else a note's, labelled by who wrote them
  const noteBy = note?.by === "model" ? "from the model" : note?.by === "cli" ? "from the developer" : `note (${note?.by ?? "?"})`;
  const details = Array.isArray(audit?.details) && audit.details.length ? { list: audit.details, source: "audit" } : Array.isArray(note?.details) && note.details.length ? { list: note.details, source: noteBy } : null;

  // imports: this folder's own list (city.json `imports`), and every other folder's that names it
  const out = (f.imports ?? []).map(([to, n]) => ({ to, imports: n }));
  const inn = city.folders.flatMap((o) => (o.imports ?? []).filter(([to]) => to === path).map(([, n]) => ({ from: o.path, imports: n }))).sort((a, b) => b.imports - a.imports || (a.from < b.from ? -1 : 1));
  const both = city.links.filter(([a, b]) => a === path || b === path).map(([a, b, n]) => ({ with: a === path ? b : a, imports: n }));
  const directed = city.folders.some((o) => o.imports);
  const nested = (a, b) => b.startsWith(a === "." ? "" : a + "/");
  const rules = ledger.rules.filter((r) => r.folder === path);
  return {
    folder: path,
    ...describeBuilding(city, path),
    role: f.role ?? null,
    weight: f.weight ?? null,
    what: what?.text ?? null,
    whatSource: what?.source ?? null,
    summary: note?.summary ?? f.summary ?? null,
    summarySource: note?.summary ? "note" : f.summarySource ?? null,
    analyzerSummary: f.summary ?? null,
    details: details?.list ?? [],
    detailsSource: details?.source ?? null,
    audit,
    exports: f.exports ?? [],
    lines: linesOf(f),
    fileCount: f.fileCount ?? f.files.length,
    files: f.files.slice(0, 40),
    links: directed ? { out, in: inn } : { both },
    inside: city.folders.filter((o) => o.path !== path && nested(o.path, path)).sort((a, b) => b.path.length - a.path.length)[0]?.path ?? null,
    contains: city.folders.filter((o) => o.path !== path && nested(path, o.path)).map((o) => o.path),
    outside: {
      sign: note?.sign ?? (path.includes("/") ? path : `${path}/`),
      tagline: note?.tagline ?? null,
      role: note?.role ?? null,
      signs: note?.signs ?? [],
      design: note?.design ?? null,
      theme: note?.theme ?? null,
      by: note?.by ?? null,
      updatedAt: note?.updatedAt ?? null,
    },
    rules: rules.map((r) => ({ id: r.id, text: r.text, state: r.state, kind: r.kind ?? "user", source: r.source ?? null, confirmed: isConfirmed(r), ...(trustLabel(r) ? { label: trustLabel(r) } : {}) })),
    userRules: rules.filter((r) => (r.kind ?? "user") === "user").length,
    inContext: ledger.context.filter((c) => path === "." || c.startsWith(path + "/")),
  };
}

/** folderInfo as text for the terminal. */
export function formatInfo(i) {
  const out = [];
  out.push(`${i.folder}  [${i.building ?? "no building"} · ${i.role ?? "?"}${i.weight != null ? ` · weight ${i.weight}` : ""}]`);
  if (i.what) out.push(`  ${i.what}`, `    (${i.whatSource})`);
  if (i.details?.length) out.push(...i.details.map((d) => `  - ${d}`), `    (details: ${i.detailsSource})`);
  const o = i.outside;
  out.push(`  outside   sign "${o.sign}"${o.tagline ? ` · tagline "${o.tagline}"` : ""}${o.signs.length ? ` · signs ${o.signs.map((s) => `"${s}"`).join(", ")}` : ""}${o.design ? ` · design ${o.design}` : ""}${o.theme ? ` · theme "${o.theme}"` : ""}${o.by ? `  (note by ${o.by}, ${o.updatedAt})` : ""}`);
  if (i.exports.length) out.push(`  exports   ${i.exports.map(([n, k]) => `${n} (${k})`).join(", ")}`);
  out.push(`  files     ${i.fileCount} · ${i.lines} lines: ${i.files.slice(0, 8).map(([n, l]) => `${n} ${l}`).join(", ")}${i.fileCount > 8 ? ", …" : ""}`);
  if (i.links.out) {
    out.push(`  imports   ${i.links.out.map((l) => `→ ${l.to} ${l.imports}`).join(", ") || "-"}`);
    out.push(`  imported  ${i.links.in.map((l) => `← ${l.from} ${l.imports}`).join(", ") || "-"}`);
  } else out.push(`  links     ${i.links.both.map((l) => `↔ ${l.with} ${l.imports}`).join(", ") || "-"}`);
  if (i.inside) out.push(`  inside    ${i.inside}`);
  if (i.contains.length) out.push(`  contains  ${i.contains.join(", ")}`);
  if (!i.userRules) out.push("  rules     no rule from the user here yet");
  for (const r of i.rules) out.push(`  ${r.id.padEnd(4)} ${r.state.padEnd(8)} ${r.text}${r.label ? `  [${r.label}]` : ""}`);
  if (i.inContext.length) out.push(`  context   ${i.inContext.join(", ")}`);
  return out.join("\n");
}
