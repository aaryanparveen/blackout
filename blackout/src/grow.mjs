// The city grows (CONTRACTS §2e): map a repo folder as a building, unmap it, and map a new folder
// automatically when the agent works in it.
//
//   mapFolder(p, { folder, plot?, by })   -> { folder, plot, building, kind, files, lines, from, moved, rev, … }
//   unmapFolder(p, { folder })            -> { folder, plot, to, moved, rules, rev }
//   newFolderFor(city, repo, file)        -> { folder, parent } the folder auto-map would map, or null
//   autoMap(p, files)                     -> { mapped: [{ folder, plot, from, building }], text }
//
// Files belong to the deepest mapped folder: mapping a subfolder moves its files out of the building that
// held them, and unmapping gives them back. Only the buildings whose files change hands are described
// again (files, lines, summary, exports, imports), with the analyzer's own functions; the buildings
// linked to them are read again for their imports; links and weights follow. Plots are append-only: a new
// building takes the given plot or the lowest free one, and an unmapped one frees its plot.
//
// city.json is written under its lock, atomically, with `rev` + 1 and `updatedAt`. The work happens
// before the lock; if city.json's rev moved meanwhile (another writer), the change is computed again.
// Like analyze, this only reads files. It never runs anything from the repo.
import {
  countMode, findPackages, folderRecord, folderWeights, ignoreTest, importGraph, isCode, linksFrom, listRepo, lowestFreePlot,
  makeResolver, orderRecord, ownerOf, parentOf, readCityFile, roleOf, scanRepoAsync, skippedDir, slotOfPlot, stampCity,
} from "./analyze.mjs";
import { folderBase, safeFolder } from "./audit.mjs";
import { buildingFor, describeBuilding, loadCity, readLedger, updateLedger } from "./ledger.mjs";
import { readNotes } from "./notes.mjs";
import { existsSync } from "node:fs";
import { normPath, nowIso, repoRelative, withLock, writeJsonAtomic } from "./util.mjs";

const RESOLVE_FILES = /(^|\/)(package\.json|tsconfig[^/]*\.json|pnpm-workspace\.ya?ml|lerna\.json)$/;
const ATTEMPTS = 4;

const ignoreOf = (city) => (Array.isArray(city?.generator?.ignore) ? city.generator.ignore : []);
const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;

/** A folder argument as a repo path that analyze could map, or an error a model can act on. */
export function checkFolder(repo, city, folder) {
  const raw = String(folder ?? "").trim();
  if (!raw) throw new Error("folder is required: a folder path in the repo, such as \"lib/retry\"");
  const path = repoRelative(repo, raw);
  if (!safeFolder(path)) throw new Error(`"${raw}" is not a folder inside the repo: give a repo-relative path, with no ".." and no hidden folders`);
  const seg = path === "." ? null : path.split("/").find(skippedDir);
  if (seg) throw new Error(`"${path}" is inside ${seg}/: Blackout never maps dependency, build output or hidden folders`);
  if (path !== "." && ignoreTest(ignoreOf(city))(path)) throw new Error(`"${path}" is ignored by this city (analyze --ignore ${ignoreOf(city).join(",")})`);
  const where = folderBase(repo, path);
  if (where.error === "missing") throw new Error(`no folder "${path}" in the repo`);
  if (where.error) throw new Error(`"${path}" is a symbolic link, a junction or outside the repo: Blackout never maps it`);
  return path;
}

/** The deepest mapped folder above `path` (or null). */
function mappedAbove(set, path) {
  if (path === ".") return null;
  for (let d = parentOf(path); ; d = parentOf(d)) {
    if (set.has(d)) return d;
    if (d === ".") return null;
  }
}

/**
 * The city after a change: `add` folders ([{ path, plot, by }]) and `remove` folders ([path]). Pure apart
 * from reading the repo; returns { city, changed, moved, empty }. An added folder left with no files of
 * its own is an error, unless `skipEmpty` (then it is listed in `empty`). `unmapped` and `folded` are the
 * caller's to update.
 */
async function regrow(repo, city, { add = [], remove = [], skipEmpty = false }) {
  const count = countMode(city);
  const oldSet = new Set(city.folders.map((f) => f.path));
  const nextSet = new Set(oldSet);
  const adding = new Map(add.map((a) => [a.path, a]));
  for (const a of add) nextSet.add(a.path);
  for (const r of remove) nextSet.delete(r);
  const touched = [...adding.keys(), ...remove];

  // the files whose building changes, and the buildings on both ends
  const list = listRepo(repo, { ignore: ignoreOf(city) });
  const ownerAfter = new Map();
  const changed = new Set(touched);
  let moved = 0;
  for (const e of list) {
    const before = ownerOf(e.path, oldSet), after = ownerOf(e.path, nextSet);
    ownerAfter.set(e.path, after);
    if (before !== after) {
      moved++;
      if (before) changed.add(before);
      if (after) changed.add(after);
    }
  }
  // buildings rebuilt, and the buildings linked to them (their imports may now point elsewhere)
  const redo = new Set([...changed].filter((x) => nextSet.has(x)));
  const readers = new Set(redo);
  for (const [a, b] of city.links ?? []) {
    if (changed.has(a) && nextSet.has(b)) readers.add(b);
    if (changed.has(b) && nextSet.has(a)) readers.add(a);
  }
  const toRead = list.filter((e) => readers.has(ownerAfter.get(e.path)) || RESOLVE_FILES.test(e.path));
  const read = await scanRepoAsync(repo, { list: toRead, count });
  const byPath = new Map(read.map((r) => [r.path, r]));
  const tried = new Set(toRead.map((e) => e.path));
  // every file for resolving imports (only the read ones carry source); binaries and big files read out
  const files = list.map((e) => byPath.get(e.path) ?? (tried.has(e.path) ? null : { path: e.path, lines: 0, code: isCode(e.name) })).filter(Boolean);

  const resolver = makeResolver(repo, files, { packages: findPackages(read) });
  const g = importGraph(repo, files, nextSet, { resolver, from: readers });

  // links: untouched pairs stay; every pair with a rebuilt building is counted again
  const pairs = new Map();
  for (const [a, b, n] of city.links ?? []) if (!changed.has(a) && !changed.has(b)) pairs.set(`${a}\u0000${b}`, n);
  for (const [k, n] of g.counts) {
    const [a, b] = k.split("\u0000");
    if (redo.has(a) || redo.has(b)) pairs.set(k, n);
  }
  const links = linksFrom(pairs);

  // records: rebuilt ones from their files; the others keep theirs, with imports into rebuilt buildings recounted
  const chosen = [...nextSet].sort();
  const old = new Map(city.folders.map((f) => [f.path, f]));
  // a linked building whose summary names the folders it imports from ("files") is described again too
  for (const x of readers) if (old.get(x)?.summarySource === "files") redo.add(x);
  const owned = new Map([...redo].map((x) => [x, []]));
  for (const r of read) {
    const o = ownerAfter.get(r.path);
    if (owned.has(o)) owned.get(o).push(r);
  }
  const byImports =(a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1);
  const folders = [];
  const empty = [];
  for (const path of chosen) {
    const was = old.get(path);
    const added = adding.get(path);
    if (redo.has(path)) {
      const own = owned.get(path);
      if (!own.length) {
        if (added && !skipEmpty) throw new Error(`"${path}" has no files of its own to show: ${files.some((f) => f.path.startsWith(path === "." ? "" : path + "/")) ? "every file in it already belongs to a building inside it" : "no text or source files Blackout reads"}`);
        if (added) empty.push(path);
        continue; // a building left with no files (its last ones moved into the new one) is gone
      }
      const r = folderRecord(path, own, { chosen, directed: g.directed, fileIn: g.fileIn });
      if (was?.by) r.by = was.by;
      if (added?.by) r.by = added.by;
      r.plot = added ? added.plot : was?.plot;
      folders.push(r);
      continue;
    }
    const f = { ...was };
    if (readers.has(path)) {
      const kept = (was.imports ?? []).filter(([to]) => !changed.has(to));
      const fresh = [...(g.directed.get(path) ?? [])].filter(([to]) => redo.has(to));
      const imports = [...kept, ...fresh].sort(byImports);
      if (imports.length) f.imports = imports;
      else delete f.imports;
    }
    // a folder above the change may gain or lose the buildings inside it (its "root" role)
    if (touched.some((t) => path === "." || t.startsWith(path + "/"))) {
      const prefix = path === "." ? "" : path + "/";
      f.role = roleOf(path, (f.files ?? []).map(([n]) => n), { childFolders: chosen.filter((c) => c !== path && (path === "." || c.startsWith(prefix))).length });
    }
    folders.push(f);
  }
  const weights = folderWeights(folders, links);
  const out = folders.map((f) => orderRecord({ ...f, weight: weights.get(f.path), slot: slotOfPlot(f.plot) }));
  return { city: { ...city, folders: out, links }, changed: [...changed].sort(), moved, empty };
}

/** `unmapped` without `add`, with `remove`; `folded` without `add` anywhere. Returns the city. */
function relist(city, { add = [], remove = [] } = {}) {
  const unmapped = new Set(city.unmapped ?? []);
  for (const a of add) unmapped.delete(a);
  for (const r of remove) unmapped.add(r);
  city.unmapped = [...unmapped].sort();
  if (city.folded && add.length) city.folded = cleanFolded(Object.fromEntries(Object.entries(city.folded).map(([k, v]) => [k, v.filter((c) => !add.includes(c))])));
  return city;
}

/** `folded` with empty lists dropped and lists sorted; undefined when nothing is folded. */
function cleanFolded(folded) {
  const out = {};
  for (const k of Object.keys(folded ?? {}).sort()) {
    const v = [...new Set(folded[k] ?? [])].sort();
    if (v.length) out[k] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Write `next` if city.json is still at `rev`; null when another writer got there first. */
function commit(file, next, rev) {
  return withLock(file, () => {
    const cur = readCityFile(file);
    if ((Number.isInteger(cur?.rev) ? cur.rev : 0) !== rev) return null;
    const out = stampCity(next, rev + 1);
    writeJsonAtomic(file, out);
    return out;
  });
}

const revOf = (city) => (Number.isInteger(city?.rev) ? city.rev : 0);
const loadFresh = (p) => structuredClone(loadCity(p));

function checkPlot(plot, used) {
  if (plot == null) return null;
  const n = Number(plot);
  if (!Number.isInteger(n) || n < 1) throw new Error(`plot must be a whole number from 1 (got ${JSON.stringify(plot)})`);
  if (used.has(n)) throw new Error(`plot ${n} is taken by ${used.get(n)}: leave plot out to take the lowest free one`);
  return n;
}

/**
 * Map a repo folder as a building (MCP map_folder, `blackout map`). The folder must be a real folder in
 * the repo (no links, nothing outside it, not hidden, a dependency or build output). It takes `plot`, or the
 * lowest free plot; plots 1-8 are the hand-modelled hero buildings. Its files move out of the building
 * that held them. Mapping a folder that is already a building with another plot moves it there.
 */
export async function mapFolder(p, { folder, plot = null, by = "map" } = {}) {
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const city = loadFresh(p);
    const path = checkFolder(p.repo, city, folder);
    const used = new Map(city.folders.filter((f) => Number.isInteger(f.plot)).map((f) => [f.plot, f.path]));
    const cur = city.folders.find((f) => f.path === path);
    if (cur) {
      if (plot == null || Number(plot) === cur.plot) return { folder: path, ...describeBuilding(city, path), already: true, note: `${path} is already a building (plot ${cur.plot}).`, rev: revOf(city) };
      used.delete(cur.plot);
      const n = checkPlot(plot, used);
      const next = { ...city, folders: city.folders.map((f) => (f.path === path ? orderRecord({ ...f, plot: n, slot: slotOfPlot(n) }) : f)) };
      const out = commit(p.city, next, revOf(city));
      if (!out) continue;
      return { folder: path, ...describeBuilding(out, path), moved: { from: cur.plot, to: n }, note: `${path} moved from plot ${cur.plot} to plot ${n}.`, rev: out.rev };
    }
    const n = checkPlot(plot, used) ?? lowestFreePlot(new Set(used.keys()), path);
    const from = mappedAbove(new Set(city.folders.map((f) => f.path)), path);
    const { city: next, moved, changed } = await regrow(p.repo, city, { add: [{ path, plot: n, by }] });
    const out = commit(p.city, relist(next, { add: [path] }), revOf(city));
    if (!out) continue;
    const f = out.folders.find((x) => x.path === path);
    const fileCount = f.fileCount ?? f.files.length;
    return {
      folder: path, ...describeBuilding(out, path), files: fileCount, lines: f.lines, from, moved, rebuilt: changed,
      note: `Mapped ${path} on plot ${n}${f.slot ? ` (${f.slot}, a hero building)` : ""}: ${plural(fileCount, "file")}, ${f.lines} lines${from ? `, moved out of ${from}` : ""}.`,
      rev: out.rev,
    };
  }
  throw new Error("city.json kept changing while the folder was mapped; try again");
}

/**
 * Remove a building (MCP unmap_folder, `blackout unmap`). Its plot is free again; its files go back to the
 * deepest mapped folder above it. It stays unmapped when the repo is analyzed again, until it is mapped.
 * Rules filed under it stay in the ledger as they are, and show in the building that now holds its files.
 */
export async function unmapFolder(p, { folder } = {}) {
  const raw = String(folder ?? "").trim();
  if (!raw) throw new Error("folder is required: a building path such as \"lib/retry\"");
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const city = loadFresh(p);
    const path = repoRelative(p.repo, raw);
    const f = city.folders.find((x) => x.path === path);
    if (!f) {
      const near = city.folders.filter((x) => x.path.endsWith("/" + path)).map((x) => x.path);
      throw new Error(`"${raw}" is not a building${near.length ? ` (did you mean ${near.slice(0, 3).join(", ")}?)` : ""}`);
    }
    const to = mappedAbove(new Set(city.folders.map((x) => x.path)), path);
    const { city: next, moved } = await regrow(p.repo, city, { remove: [path] });
    const out = commit(p.city, relist(next, { remove: [path] }), revOf(city));
    if (!out) continue;
    let rules = [];
    try {
      rules = readLedger(p.ledger).rules.filter((r) => r.folder === path).map((r) => r.id);
    } catch {}
    return {
      folder: path, plot: f.plot ?? null, to, moved, rules,
      note: `Unmapped ${path}: plot ${f.plot ?? "?"} is free${to ? `, its files are back in ${to}` : ""}${rules.length ? `; ${rules.join(", ")} filed there now show${rules.length === 1 ? "s" : ""} in ${to ?? "no building"}` : ""}. Analyze keeps it unmapped until it is mapped again.`,
      rev: out.rev,
    };
  }
  throw new Error("city.json kept changing while the folder was unmapped; try again");
}

/**
 * The folder auto-map would map for a file the agent touched, or null. It is the topmost folder on the
 * file's path below its building that the building did not know (no file of the building was in it when it
 * was analyzed or mapped): a folder created since. Folders the analyzer folded into their parent on purpose
 * are known, and never mapped this way; nor are hidden, dependency, build or ignored folders, or folders
 * unmapped by hand. Files outside every building (no mapped folder above them) are left alone.
 */
export function newFolderFor(city, repo, file) {
  const rel = repoRelative(repo, file);
  if (!rel || rel === "." || rel.startsWith("/") || /^[A-Za-z]:/.test(rel) || rel.split("/").includes("..")) return null;
  const set = new Set(city.folders.map((f) => f.path));
  const dir = parentOf(rel);
  if (set.has(dir)) return null;
  const parent = ownerOf(rel, set);
  if (parent == null) return null;
  const rec = city.folders.find((f) => f.path === parent);
  const complete = !rec.fileCount || Array.isArray(rec.dirs);
  if (!complete) return null; // a cut file list without its folders: cannot tell new from known
  const known = new Set(rec.dirs ?? []);
  for (const [n] of rec.files ?? []) for (let i = n.indexOf("/"); i > 0; i = n.indexOf("/", i + 1)) known.add(n.slice(0, i));
  const ignored = ignoreTest(ignoreOf(city));
  const unmapped = new Set(city.unmapped ?? []);
  const segs = (parent === "." ? dir : dir.slice(parent.length + 1)).split("/");
  for (let i = 1; i <= segs.length; i++) {
    if (skippedDir(segs[i - 1])) return null;
    const sub = segs.slice(0, i).join("/");
    const folder = parent === "." ? sub : `${parent}/${sub}`;
    if (unmapped.has(folder) || ignored(folder)) return null;
    if (!known.has(sub)) return { folder, parent };
  }
  return null;
}

/**
 * Map the new folders the agent is working in (touch_files, the post-tool-use hook): for each touched file,
 * newFolderFor's folder, when it exists on disk as a real folder in the repo and holds at least one source
 * file. Only when city.json exists (it is never generated here). Returns { mapped, text }; text is what the
 * agent is told, "" when nothing was mapped.
 */
export async function autoMap(p, files, { max = 5 } = {}) {
  const mapped = [];
  const unfolded = [];
  const skipped = [];
  if (!existsSync(p.city)) return { mapped, unfolded, text: "" };
  const seen = new Set();
  for (const file of (Array.isArray(files) ? files : [files]).filter(Boolean)) {
    if (mapped.length + unfolded.length >= max) break;
    let city;
    try {
      city = loadCity(p, { write: false });
    } catch {
      break;
    }
    // a file in a folded folder: that folder gets its building back (auto-unfold, CONTRACTS 2i)
    const folded = foldedChildFor(city, p.repo, file);
    if (folded) {
      if (seen.has(folded.folder)) continue;
      seen.add(folded.folder);
      try {
        const r = await unfoldFolder(p, { folder: folded.folder });
        for (const u of r.unfolded) unfolded.push({ ...u, parent: folded.parent });
      } catch (e) {
        skipped.push(`${folded.folder} (${e.message})`);
      }
      continue;
    }
    const hit = newFolderFor(city, p.repo, file);
    if (!hit || seen.has(hit.folder)) continue;
    seen.add(hit.folder);
    if (folderBase(p.repo, hit.folder).error) continue;
    if (!listRepo(p.repo, { ignore: ignoreOf(city), under: hit.folder }).some((e) => isCode(e.name))) continue;
    try {
      const r = await mapFolder(p, { folder: hit.folder, by: "auto-map" });
      if (!r.already) mapped.push({ folder: r.folder, plot: r.plot, building: r.building, from: r.from, files: r.files });
    } catch (e) {
      skipped.push(`${hit.folder} (${e.message})`);
    }
  }
  const text = [
    mapped.length
      ? `Blackout: ${mapped.map((m) => `${m.folder} is a new building on plot ${m.plot}${m.from ? ` (its ${plural(m.files, "file")} moved out of ${m.from})` : ""}`).join("; ")}. ` +
        "Auto-mapped because you worked in a folder the map did not have; `unmap_folder` removes it."
      : "",
    unfoldText(unfolded),
  ].filter(Boolean).join("\n");
  return { mapped, unfolded, ...(skipped.length ? { skipped } : {}), text };
}

// ───────────── folding look-alike subfolders (CONTRACTS 2i) ─────────────
//
//   foldFolder(p, { folder, force? })   -> { folder, folded, kept, rules, note }
//   unfoldFolder(p, { folder })         -> { folder, parent, unfolded, rules, note }
//   foldCandidates(city, { ledger, notes })  -> [{ parent, children, buildings, files, lines, pattern, sample, keep }]
//   foldedChildFor(city, repo, path)    -> { folder, parent } the deepest folded folder holding path, or null
//   unfoldFor(p, paths)                 -> { unfolded, text }: auto-unfold for remember
//
// city.json `folded: { [parent]: [children] }` lists what each fold took in, so analyze keeps it folded and
// unfold knows what to map again. Rules filed in a folded child move to the building that now holds its
// files, with `foldedFrom` so unfolding puts them back.

const inside = (parent, path) => (parent === "." ? path !== "." : path.startsWith(parent + "/"));

/**
 * Why each building must stay its own when its parent folds: rules filed in it, an audit, files in context.
 * Map(building → "2 rules (R3, R9), an audit"); buildings that hold nothing are not in it.
 */
function holdMap(city, { ledger, notes }) {
  const set = new Set(city.folders.map((f) => f.path));
  const owner = (x) => {
    const n = normPath(String(x ?? "."));
    return set.has(n) ? n : ownerOf(`${n}/x`, set);
  };
  const rules = new Map();
  const ctx = new Map();
  for (const r of ledger?.rules ?? []) {
    const b = owner(r.folder);
    if (b) rules.set(b, [...(rules.get(b) ?? []), r.id]);
  }
  for (const f of ledger?.context ?? []) {
    const b = ownerOf(normPath(String(f)), set);
    if (b) ctx.set(b, (ctx.get(b) ?? 0) + 1);
  }
  const out = new Map();
  for (const path of set) {
    const why = [];
    const ids = rules.get(path) ?? [];
    if (ids.length) why.push(`${plural(ids.length, "rule")} (${ids.slice(0, 3).join(", ")}${ids.length > 3 ? ", …" : ""})`);
    if (notes?.folders?.[path]?.audit) why.push("an audit");
    if (ctx.get(path)) why.push(`${plural(ctx.get(path), "file")} in context`);
    if (why.length) out.set(path, why.join(", "));
  }
  return out;
}

const readOr = (fn, fallback) => {
  try {
    return fn();
  } catch {
    return fallback;
  }
};

/**
 * Fold a folder's buildings into it (MCP fold_folder, `blackout fold`): every mapped folder inside it goes,
 * and one building holds all their files. Buildings with rules, an audit or files in context stay their own
 * unless `force`. The folder takes the lowest plot among itself and the buildings it takes in (moving there if
 * that is nearer the main street); their other plots are free. Rules filed in a folded one move to the
 * building that holds its files.
 * The repo root cannot be folded. A folder that is not a building yet becomes one.
 */
export async function foldFolder(p, { folder, force = false } = {}) {
  const raw = String(folder ?? "").trim();
  if (!raw) throw new Error("folder is required: the folder whose subfolders become one building, e.g. \"packages/nodes-base/nodes\"");
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const city = loadFresh(p);
    const path = repoRelative(p.repo, raw);
    if (path === ".") throw new Error("folding the repo root would make the whole repo one building: fold a folder inside it");
    const set = new Set(city.folders.map((f) => f.path));
    const addParent = !set.has(path);
    if (addParent) checkFolder(p.repo, city, path);
    const inner = city.folders.map((f) => f.path).filter((x) => inside(path, x));
    if (!inner.length) throw new Error(`${path} has no buildings inside it to fold`);
    const ledger = readOr(() => readLedger(p.ledger), null);
    const notes = readOr(() => readNotes(p.notes), null);
    const holds = holdMap(city, { ledger, notes });
    const kept = [];
    const fold = [];
    for (const d of inner) {
      if (holds.has(d) && !force) kept.push({ folder: d, why: holds.get(d) });
      else fold.push(d);
    }
    if (!fold.length) {
      return { folder: path, folded: [], kept, rev: revOf(city), note: `Nothing folded: every building inside ${path} has rules, an audit or files in context. force: true folds them anyway.` };
    }
    // the fold stands where the nearest of them stood: the lowest plot among the folder and the buildings it
    // takes in (so a fold never leaves a hole near the main street while it sits far out); the rest are free
    const before = new Map(city.folders.map((f) => [f.path, f.plot]));
    const plotsHere = [before.get(path), ...fold.map((d) => before.get(d))].filter(Number.isInteger);
    const used = new Set(city.folders.map((f) => f.plot).filter(Number.isInteger));
    const plot = plotsHere.length ? Math.min(...plotsHere) : lowestFreePlot(used, path);
    const from = addParent ? null : before.get(path);
    const { city: next } = await regrow(p.repo, city, { add: addParent ? [{ path, plot, by: "fold" }] : [], remove: fold });
    if (!addParent && plot !== from) next.folders = next.folders.map((f) => (f.path === path ? orderRecord({ ...f, plot, slot: slotOfPlot(plot) }) : f));
    // a folded building that was a fold itself hands its list to this one
    const lists = { ...(city.folded ?? {}) };
    lists[path] = [...(lists[path] ?? []), ...fold];
    for (const d of fold) if (lists[d]) {
      lists[path].push(...lists[d]);
      delete lists[d];
    }
    next.folded = cleanFolded(lists);
    relist(next, { add: addParent ? [path] : [] });
    const out = commit(p.city, next, revOf(city));
    if (!out) continue;
    // rules filed in a folded building move to the building that holds its files now
    const foldedSet = new Set(fold);
    const moved = existsSync(p.ledger)
      ? updateLedger(p.ledger, (l) => {
        const at = nowIso();
        const ids = [];
        for (const r of l.rules) {
          const was = buildingFor(city, r.folder ?? ".");
          if (!foldedSet.has(was)) continue;
          const to = buildingFor(out, r.folder ?? ".") ?? path;
          r.foldedFrom ??= r.folder;
          (r.history ??= []).push({ at, state: r.state, via: "fold", note: `${r.folder} folded into ${to}` });
          r.folder = to;
          ids.push(r.id);
        }
        return ids;
      })
      : [];
    return {
      folder: path, ...describeBuilding(out, path), folded: fold, kept, rules: moved, rev: out.rev,
      ...(!addParent && from !== plot ? { moved: { from, to: plot } } : {}),
      note: `Folded ${plural(fold.length, "building")} into ${path}${addParent ? ` (now a building on plot ${plot})` : from !== plot ? ` (it moves from plot ${from} to plot ${plot}, the nearest of theirs)` : ""}; their other plots are free.` +
        (kept.length ? ` Kept ${kept.map((k) => `${k.folder} (${k.why})`).slice(0, 5).join("; ")}${kept.length > 5 ? `; and ${kept.length - 5} more` : ""}.` : "") +
        (moved.length ? ` Rules ${moved.join(", ")} moved with their files.` : "") +
        " unfold_folder maps them again; working in one gives it its building back.",
    };
  }
  throw new Error("city.json kept changing while the folder was folded; try again");
}

/** The deepest folded folder that holds `path` (a file or a folder), with the fold it belongs to; or null. */
export function foldedChildFor(city, repo, path) {
  const rel = repoRelative(repo, path);
  if (!rel || rel === "." || rel.startsWith("/") || /^[A-Za-z]:/.test(rel)) return null;
  let best = null;
  for (const [parent, kids] of Object.entries(city?.folded ?? {})) {
    for (const c of kids) if ((rel === c || rel.startsWith(c + "/")) && (!best || c.length > best.folder.length)) best = { folder: c, parent };
  }
  return best;
}

/**
 * Map folded folders again (MCP unfold_folder, `blackout unfold`). Given a fold's parent, every folder it
 * took in; given one folded folder, just that one. Each takes the lowest free plot; rules that moved when
 * it was folded go back to it. A folder gone from disk, or left with no files of its own, is dropped.
 */
export async function unfoldFolder(p, { folder } = {}) {
  const raw = String(folder ?? "").trim();
  if (!raw) throw new Error("folder is required: a folded folder, or the folder it was folded into");
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const city = loadFresh(p);
    const path = repoRelative(p.repo, raw);
    const lists = city.folded ?? {};
    let parent = null;
    let children;
    if (lists[path]) [parent, children] = [path, lists[path]];
    else {
      parent = Object.keys(lists).find((k) => lists[k].includes(path)) ?? null;
      if (!parent) throw new Error(`${path} is not folded${Object.keys(lists).length ? ` (folded: ${Object.keys(lists).slice(0, 5).join(", ")})` : ""}`);
      children = [path];
    }
    const set = new Set(city.folders.map((f) => f.path));
    const gone = children.filter((c) => folderBase(p.repo, c).error);
    const todo = children.filter((c) => !set.has(c) && !gone.includes(c));
    const used = new Set(city.folders.map((f) => f.plot).filter(Number.isInteger));
    const add = todo.map((c) => {
      const plot = lowestFreePlot(used, c);
      used.add(plot);
      return { path: c, plot };
    });
    const { city: next, empty } = await regrow(p.repo, city, { add, skipEmpty: true });
    const done = new Set(children);
    next.folded = cleanFolded({ ...lists, [parent]: lists[parent].filter((c) => !done.has(c)) });
    const out = commit(p.city, next, revOf(city));
    if (!out) continue;
    const back = new Set(add.map((a) => a.path).filter((c) => !empty.includes(c)));
    const rules = existsSync(p.ledger)
      ? updateLedger(p.ledger, (l) => {
        const at = nowIso();
        const ids = [];
        for (const r of l.rules) {
          if (!r.foldedFrom) continue;
          const home = buildingFor(out, r.foldedFrom);
          if (!back.has(home)) continue;
          (r.history ??= []).push({ at, state: r.state, via: "unfold", note: `back to ${r.foldedFrom}` });
          r.folder = r.foldedFrom;
          delete r.foldedFrom;
          ids.push(r.id);
        }
        return ids;
      })
      : [];
    const unfolded = out.folders.filter((f) => back.has(f.path)).map((f) => ({ folder: f.path, plot: f.plot }));
    return {
      folder: path, parent, unfolded, rules, rev: out.rev,
      ...(empty.length ? { empty } : {}), ...(gone.length ? { gone } : {}),
      note: unfolded.length
        ? `Unfolded ${unfolded.length === 1 ? `${unfolded[0].folder} onto plot ${unfolded[0].plot}` : `${unfolded.length} buildings out of ${parent}`}${rules.length ? `; rules ${rules.join(", ")} are back in their buildings` : ""}.`
        : `Nothing to map again out of ${parent}${gone.length ? ` (${gone.length} folded folders are gone from disk)` : ""}.`,
    };
  }
  throw new Error("city.json kept changing while the folder was unfolded; try again");
}

/**
 * Auto-unfold for a rule about to be filed (remember with `folder` or `files`): every folded folder holding
 * one of the paths gets its building back. Returns { unfolded: [{ folder, plot, parent }], text }.
 */
export async function unfoldFor(p, list) {
  const unfolded = [];
  if (!existsSync(p.city)) return { unfolded, text: "" };
  const seen = new Set();
  for (const x of (list ?? []).filter(Boolean)) {
    const city = readOr(() => loadCity(p, { write: false }), null);
    const hit = city && foldedChildFor(city, p.repo, x);
    if (!hit || seen.has(hit.folder)) continue;
    seen.add(hit.folder);
    try {
      const r = await unfoldFolder(p, { folder: hit.folder });
      for (const u of r.unfolded) unfolded.push({ ...u, parent: hit.parent });
    } catch {}
  }
  return { unfolded, text: unfoldText(unfolded) };
}

const unfoldText = (list) =>
  list.length
    ? `Blackout: ${list.map((u) => `${u.folder} has its building back on plot ${u.plot} (it was folded into ${u.parent})`).join("; ")}.`
    : "";

// ───────────── which folders to fold ─────────────

/** A file name's look: its own folder's name replaced by "*" ("Slack.node.ts" in Slack/ is "*.node.ts"). */
function looks(child, names) {
  const own = child.split("/").at(-1).toLowerCase().replace(/[^a-z0-9]/g, "");
  const out = new Set();
  for (const n of names) {
    const base = n.split("/").at(-1);
    const norm = base.toLowerCase().replace(/[^a-z0-9.]/g, "");
    if (own.length >= 3 && norm.includes(own)) out.add(norm.replace(own, "*"));
    const dots = base.indexOf(".", 1);
    if (dots > 0 && base.indexOf(".", dots + 1) > 0) out.add(`*${base.slice(dots).toLowerCase()}`); // *.node.ts, *.test.ts
    out.add(base); // the same file name in every one (locales, fixtures)
  }
  return out;
}

const GENERIC = new Set(["index.ts", "index.js", "index.tsx", "README.md", "package.json", "tsconfig.json", "*.d.ts", "*.test.ts", "*.spec.ts", "*.test.js", "*.spec.js"]);

/**
 * Folders whose many buildings look alike and carry nothing (fold_candidates, `blackout fold --candidates`):
 * at least `min` subfolders with buildings that share a file-name pattern ("*.node.ts" in 90% of them, or
 * the same file names, as locale folders have), with no rules, audit or files in context, and small (the
 * median subfolder at most `maxMedian` lines: big modules that share a naming scheme are each worth a
 * building). Workspace packages are never suggested. A candidate inside another is left out. Biggest
 * saving first.
 */
export function foldCandidates(city, { ledger = null, notes = null, min = 8, limit = 20, maxMedian = 8000 } = {}) {
  const records = new Map(city.folders.map((f) => [f.path, f]));
  const groups = new Map(); // parent dir -> Map(child dir -> [building paths])
  for (const f of city.folders) {
    if (f.path === ".") continue;
    const segs = f.path.split("/");
    for (let i = 1; i < segs.length; i++) {
      const parent = segs.slice(0, i).join("/");
      const child = segs.slice(0, i + 1).join("/");
      if (!groups.has(parent)) groups.set(parent, new Map());
      const g = groups.get(parent);
      if (!g.has(child)) g.set(child, []);
      g.get(child).push(f.path);
    }
  }
  const already = new Set(Object.keys(city.folded ?? {}));
  const holds = holdMap(city, { ledger, notes });
  const out = [];
  for (const [parent, kids] of groups) {
    if (kids.size < min) continue;
    const keep = [];
    const ok = [];
    for (const [child, blds] of kids) {
      const isPackage = blds.some((b) => b === child && (records.get(b).files ?? []).some(([n]) => n === "package.json"));
      if (isPackage) continue;
      if (blds.some((b) => holds.has(b))) keep.push(child);
      else ok.push([child, blds]);
    }
    if (ok.length < min) continue;
    // the pattern most of them share
    const count = new Map();
    for (const [child, blds] of ok) {
      const names = blds.flatMap((b) => (records.get(b).files ?? []).map(([n]) => (b === child ? n : `${b.slice(child.length + 1)}/${n}`)));
      for (const l of looks(child, names)) count.set(l, (count.get(l) ?? 0) + 1);
    }
    const [pattern, n] = [...count].filter(([l]) => !GENERIC.has(l)).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0] ?? [null, 0];
    if (!pattern || n / ok.length < 0.6) continue;
    // many small look-alikes, not a handful of big modules that happen to share a naming scheme
    const sizes = ok.map(([, b]) => b.reduce((s, x) => s + (records.get(x).lines ?? 0), 0)).sort((a, b) => a - b);
    if (sizes[Math.floor(sizes.length / 2)] > maxMedian) continue;
    const buildings = ok.reduce((a, [, b]) => a + b.length, 0);
    const lines = ok.reduce((a, [, b]) => a + b.reduce((s, x) => s + (records.get(x).lines ?? 0), 0), 0);
    const files = ok.reduce((a, [, b]) => a + b.reduce((s, x) => s + (records.get(x).fileCount ?? records.get(x).files?.length ?? 0), 0), 0);
    out.push({
      parent, children: ok.length, buildings, files, lines, pattern, share: Math.round((n / ok.length) * 100) / 100,
      sample: ok.slice(0, 5).map(([c]) => c.slice(parent.length + 1)), ...(keep.length ? { keep: keep.map((c) => c.slice(parent.length + 1)) } : {}),
      ...(already.has(parent) ? { folded: true } : {}),
    });
  }
  const parents = out.map((c) => c.parent);
  return out
    .filter((c) => !parents.some((q) => q !== c.parent && inside(q, c.parent)))
    .sort((a, b) => b.buildings - a.buildings || (a.parent < b.parent ? -1 : 1))
    .slice(0, limit);
}

/** foldCandidates as text for the terminal. */
export function formatCandidates(list) {
  if (!list.length) return "No fold candidates: no folder has 8 or more look-alike buildings without rules, audits or files in context.";
  return list.map((c) => `${c.parent}: ${c.children} look-alike folders (${c.buildings} buildings, ${c.files} files, ${c.lines} lines), "${c.pattern}" in ${Math.round(c.share * 100)}%, e.g. ${c.sample.join(", ")}` +
    `${c.keep?.length ? `; keeps ${c.keep.length} with rules, audits or context` : ""}${c.folded ? " (partly folded already)" : ""}`).join("\n") +
    "\nFold one with: blackout fold <folder>   (unfold with: blackout unfold <folder>)";
}
