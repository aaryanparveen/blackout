// blackout analyze: scan a repo into city.json (see design/CONTRACTS.md §1, §2b, §2e).
//   folders -> buildings, files -> rooftop towers (non-blank lines), imports -> wires,
//   path heuristics -> roles, weight -> plots (1-8 are the hand-modelled hero buildings).
// Reads files only. Never runs anything from the scanned repo (not even git).
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { open } from "node:fs/promises";
import { basename, join, posix } from "node:path";
import { normPath, nowIso, readJson, withLock, writeJsonAtomic } from "./util.mjs";

// ───────────── what gets scanned ─────────────

/** Directories never entered: VCS, dependencies, build output, caches, vendored code. Hidden dirs are skipped too. */
export const SKIP_DIRS = new Set([
  "node_modules", "bower_components", "jspm_packages", "vendor", "vendors", "third_party", "third-party",
  "dist", "build", "out", "coverage", "target", "obj", "__pycache__", "venv", "site-packages",
  "Pods", "DerivedData", "elm-stuff", "_build",
]);
/** Source code extensions (these count as "code" for hero slots and are parsed for imports). */
export const CODE_EXT = new Set([
  "js", "mjs", "cjs", "jsx", "ts", "tsx", "mts", "cts", "vue", "svelte", "astro",
  "py", "pyi", "go", "rs", "java", "kt", "kts", "scala", "groovy", "rb", "php", "c", "h", "cc", "cpp", "cxx", "hpp", "hh",
  "m", "mm", "cs", "fs", "swift", "dart", "lua", "r", "jl", "ex", "exs", "erl", "hrl", "hs", "ml", "mli", "clj", "cljs",
  "elm", "zig", "nim", "sol", "sh", "bash", "zsh", "fish", "ps1", "psm1", "pl", "pm", "sql", "graphql", "gql", "proto",
  "css", "scss", "sass", "less", "styl", "html", "htm", "tf", "hcl", "nix",
]);
/** Other text files that are part of the codebase (docs, config, data). */
export const TEXT_EXT = new Set(["md", "mdx", "markdown", "rst", "txt", "adoc", "json", "jsonc", "json5", "yml", "yaml", "toml", "ini", "cfg", "xml"]);
const TEXT_NAMES = new Set(["Dockerfile", "Makefile", "Rakefile", "Gemfile", "Procfile", "Justfile", "Containerfile"]);
const MAX_BYTES = 2 * 1024 * 1024;

const extOf = (name) => {
  const i = name.lastIndexOf(".");
  return i > 0 ? name.slice(i + 1).toLowerCase() : "";
};
export const isCode = (name) => CODE_EXT.has(extOf(name));
export const isText = (name) => isCode(name) || TEXT_EXT.has(extOf(name)) || TEXT_NAMES.has(name);
export const isGenerated = (name) => /\.min\.(js|css)$|\.map$|\.bundle\.js$/i.test(name);
/** A directory analyze never enters (hidden, dependencies, build output, caches). */
export const skippedDir = (name) => name.startsWith(".") || SKIP_DIRS.has(name);

/** Lines that count. `nonblank` is the contract's measure; `code` also drops lines starting with // * or /* (the old codebase.js measure). */
export function countLines(src, mode = "nonblank") {
  let n = 0;
  for (const line of src.split("\n")) {
    const t = line.trim();
    if (!t) continue;
    if (mode === "code" && (t.startsWith("//") || t.startsWith("*") || t.startsWith("/*"))) continue;
    n++;
  }
  return n;
}

/** `--ignore` entries (path prefixes or globs) as a test on repo-relative paths. */
export function ignoreTest(ignore = []) {
  const ign = ignore.map(normPath).filter((p) => p && p !== ".");
  return (rel) => ign.some((p) => rel === p || rel.startsWith(p + "/") || globMatch(p, rel));
}

/**
 * The files analyze reads, without reading them: [{ path, abs, name }] in walk order (sorted by name),
 * repo-relative with "/" separators. Hidden and skipped folders, links, non-text and generated files
 * are left out. `under` lists one folder's subtree only (repo-relative; the caller checks it is safe).
 */
export function listRepo(repo, { ignore = [], under = "." } = {}) {
  const ignored = ignoreTest(ignore);
  const out = [];
  const walk = (dir, rel) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of entries) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (ignored(r)) continue;
      if (e.isDirectory()) {
        if (!skippedDir(e.name)) walk(join(dir, e.name), r);
      } else if (e.isFile() && isText(e.name) && !isGenerated(e.name)) out.push({ path: r, abs: join(dir, e.name), name: e.name });
    }
  };
  const start = normPath(under);
  walk(start === "." ? repo : join(repo, start), start === "." ? "" : start);
  return out;
}

/** One listed file's record from its bytes, or null for a binary file. */
function fileRecord(e, buf, count, keepSource) {
  if (buf.subarray(0, 8000).includes(0)) return null; // binary
  const src = buf.toString("utf8");
  return { path: e.path, lines: countLines(src, count), code: isCode(e.name), src: keepSource ? src : undefined };
}

/** Walk the repo: [{ path, lines, code, src? }] for every text/source file, repo-relative with "/" separators. */
export function scanRepo(repo, { ignore = [], count = "nonblank", keepSource = true, under = "." } = {}) {
  const out = [];
  for (const e of listRepo(repo, { ignore, under })) {
    let buf;
    try {
      if (statSync(e.abs).size > MAX_BYTES) continue;
      buf = readFileSync(e.abs);
    } catch {
      continue;
    }
    const r = fileRecord(e, buf, count, keepSource);
    if (r) out.push(r);
  }
  return out;
}

/**
 * scanRepo with the reads in parallel: the same result, many times faster where every file open is
 * slow (Windows with on-access virus scanning: n8n's 35,000 files take ~70 s one by one, a few seconds
 * this way). Raise UV_THREADPOOL_SIZE before the first fs call for the full effect (the CLI does).
 */
export async function scanRepoAsync(repo, { ignore = [], count = "nonblank", keepSource = true, under = ".", concurrency = 64, list } = {}) {
  const entries = list ?? listRepo(repo, { ignore, under });
  const recs = new Array(entries.length).fill(null);
  let next = 0;
  const worker = async () => {
    while (next < entries.length) {
      const i = next++;
      const e = entries[i];
      let fh;
      try {
        fh = await open(e.abs, "r");
        if ((await fh.stat()).size > MAX_BYTES) continue;
        recs[i] = fileRecord(e, await fh.readFile(), count, keepSource);
      } catch {
        // unreadable: left out, as scanRepo does
      } finally {
        await fh?.close().catch(() => {});
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, entries.length)) }, worker));
  return recs.filter(Boolean);
}

function globMatch(glob, path) {
  if (!/[*?]/.test(glob)) return false;
  const re = new RegExp("^" + glob.split("**").map((part) => part.split("*").map((s) => s.replace(/[.+^${}()|[\]\\?]/g, "\\$&")).join("[^/]*")).join(".*") + "(/.*)?$");
  return re.test(path);
}

// ───────────── workspaces: the repo's own packages ─────────────

/** The workspace globs a monorepo declares: package.json `workspaces`, pnpm-workspace.yaml `packages`, lerna.json `packages`. */
function workspaceGlobs(byPath) {
  const globs = [];
  const json = (p) => {
    try {
      return JSON.parse(byPath.get(p)?.src ?? "null");
    } catch {
      return null;
    }
  };
  const root = json("package.json");
  const ws = Array.isArray(root?.workspaces) ? root.workspaces : Array.isArray(root?.workspaces?.packages) ? root.workspaces.packages : [];
  globs.push(...ws.filter((g) => typeof g === "string"));
  for (const name of ["pnpm-workspace.yaml", "pnpm-workspace.yml"]) {
    const src = byPath.get(name)?.src;
    if (!src) continue;
    let inList = false;
    for (const line of src.replace(/\r/g, "").split("\n")) {
      if (/^packages\s*:/.test(line)) {
        inList = true;
        continue;
      }
      if (!inList) continue;
      if (!line.trim() || /^\s*#/.test(line)) continue;
      const m = line.match(/^\s+-\s*(['"]?)([^'"#]+?)\1\s*(#.*)?$/);
      if (m) globs.push(m[2].trim());
      else if (!/^\s/.test(line)) inList = false;
    }
  }
  const lerna = json("lerna.json");
  if (Array.isArray(lerna?.packages)) globs.push(...lerna.packages.filter((g) => typeof g === "string"));
  return globs;
}

/** A workspace glob (`packages/*`, `packages/frontend/**`, `!x/**`) as a RegExp on folder paths. */
function wsGlobRe(glob) {
  const segRe = (p) => p.split("*").map((s) => s.replace(/[.+^${}()|[\]\\?]/g, "\\$&")).join("[^/]*");
  let re = "";
  let first = true; // no folder matched yet: a leading ** is "any folders, then /"
  for (const part of normPath(glob.replace(/^!/, "")).split("/")) {
    if (part === "**") re += first ? "(?:[^/]+/)*" : "(?:/[^/]+)*";
    else {
      re += (first ? "" : "/") + segRe(part);
      first = false;
    }
  }
  return new RegExp("^" + re + "$");
}

/**
 * The repo's packages: every package.json with a name, and which of them are workspace packages.
 *   packages  [{ dir, name, json, manifest }] (dir "." for the root)
 *   members   folders that are workspace packages: the declared workspace globs' matches, or, when the
 *             repo declares none, every folder below the root with its own package.json
 *   byName    Map(name → package): a name two packages share goes to a workspace member, then the shallowest
 */
export function findPackages(files) {
  const byPath = new Map(files.map((f) => [f.path, f]));
  const packages = [];
  for (const f of files) {
    if (basename(f.path) !== "package.json" || f.src == null) continue;
    let json;
    try {
      json = JSON.parse(f.src);
    } catch {
      continue;
    }
    if (!json || typeof json !== "object") continue;
    const dir = f.path.includes("/") ? f.path.slice(0, f.path.lastIndexOf("/")) : ".";
    packages.push({ dir, name: typeof json.name === "string" ? json.name : null, json, manifest: f.path });
  }
  const globs = workspaceGlobs(byPath);
  const pos = globs.filter((g) => !g.startsWith("!")).map(wsGlobRe);
  const neg = globs.filter((g) => g.startsWith("!")).map(wsGlobRe);
  const member = (dir) => dir !== "." && (globs.length ? pos.some((r) => r.test(dir)) && !neg.some((r) => r.test(dir)) : true);
  const members = packages.filter((p) => member(p.dir)).map((p) => p.dir).sort();
  const memberSet = new Set(members);
  const byName = new Map();
  const rank = (p) => [memberSet.has(p.dir) ? 0 : 1, p.dir.split("/").length, p.dir];
  for (const p of packages) {
    if (!p.name) continue;
    const old = byName.get(p.name);
    if (!old || JSON.stringify(rank(p)) < JSON.stringify(rank(old))) byName.set(p.name, p);
  }
  return { packages, members, byName, declared: globs.length > 0 };
}

// ───────────── the folder tree and the choice of buildings ─────────────

export const parentOf = (p) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : ".");

function buildTree(files) {
  const nodes = new Map();
  const node = (path) => {
    let n = nodes.get(path);
    if (!n) {
      n = { path, depth: path === "." ? 0 : path.split("/").length, direct: [], children: new Set(), lines: 0, files: 0 };
      nodes.set(path, n);
      if (path !== ".") node(parentOf(path)).children.add(path);
    }
    return n;
  };
  node(".");
  for (const f of files) {
    const dir = parentOf(f.path);
    node(dir).direct.push(f);
    for (let d = dir; ; d = parentOf(d)) {
      const n = nodes.get(d);
      n.lines += f.lines;
      n.files += 1;
      if (d === ".") break;
    }
  }
  return nodes;
}

/** The split rule's defaults: see chooseFolders. */
export const SPLIT = { splitAt: 3000, minChild: 300, maxDepth: 8, minKeep: 100 };

/**
 * Pick the folders that become buildings. There is no cap on how many.
 *   - The repo root always splits into its top-level folders.
 *   - A folder with a workspace package below it splits, so every package (a folder with its own
 *     package.json) is at least one building.
 *   - Otherwise a folder splits into its subfolders when it is big (>= splitAt lines) and at least two
 *     of its subfolders are mid-sized or bigger (>= minChild lines each: an absolute size, so a folder of
 *     hundreds of node folders, each a sliver of it, splits), and it is less than maxDepth deep.
 *   - A folder that does not split is one building with every file below it. When a folder splits,
 *     each subfolder is visited the same way, and its own loose files make a building of their own.
 * Deterministic: the result depends only on the files and their line counts.
 */
export function chooseFolders(files, { splitAt = SPLIT.splitAt, minChild = SPLIT.minChild, maxDepth = SPLIT.maxDepth, minKeep = SPLIT.minKeep, packages = [] } = {}) {
  const nodes = buildTree(files);
  const kids = (n) => [...n.children].sort().map((c) => nodes.get(c)).filter((c) => c.files > 0);
  const pkgs = new Set(packages.map(normPath));
  // folders with a workspace package strictly below them
  const pkgAbove = new Set();
  for (const dir of packages) for (let d = parentOf(normPath(dir)); ; d = parentOf(d)) {
    pkgAbove.add(d);
    if (d === ".") break;
  }
  const memo = new Map();
  const wantsSplit = (n) => {
    if (memo.has(n.path)) return memo.get(n.path);
    const ch = kids(n);
    let yes = false;
    if (!ch.length) yes = false;
    else if (n.path === "." || pkgAbove.has(n.path)) yes = true;
    else if (n.depth >= maxDepth || n.lines < splitAt) yes = false;
    else {
      const heavy = ch.filter((c) => c.lines >= minChild);
      // one heavy subfolder that splits itself (a package's src/) splits its parent too
      yes = heavy.length >= 2 || (heavy.length === 1 && wantsSplit(heavy[0]));
    }
    memo.set(n.path, yes);
    return yes;
  };
  const chosen = [];
  const visit = (n) => {
    if (!wantsSplit(n)) return chosen.push(n.path);
    // tiny subfolders (< minKeep lines) stay in their parent's building, with its loose files
    const own = kids(n).filter((c) => c.lines >= minKeep || wantsSplit(c) || pkgAbove.has(c.path) || pkgs.has(c.path));
    if (n.direct.length || own.length < kids(n).length) chosen.push(n.path);
    for (const c of own) visit(c);
  };
  visit(nodes.get("."));
  return chosen.sort();
}

/** The building a file belongs to: the deepest chosen folder above it ("." only if chosen). */
export function ownerOf(path, folderSet) {
  for (let d = parentOf(path); ; d = parentOf(d)) {
    if (folderSet.has(d)) return d;
    if (d === ".") return null;
  }
}

// ───────────── imports ─────────────

const JS_IMPORT = [
  /(?:^|[^\w$.])(?:import|export)\s+(?:[^'"`;]*?\sfrom\s*)?['"]([^'"\n]+)['"]/g,
  /\bimport\s*\(\s*['"]([^'"\n]+)['"]\s*\)/g,
  /\brequire\s*\(\s*['"]([^'"\n]+)['"]\s*\)/g,
];
const JS_EXT = ["", ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".mts", ".cts", ".d.ts", ".json", ".vue", ".svelte"];
const TS_FOR_JS = [".ts", ".tsx", ".mts", ".cts", ".d.ts"];
export const JS_LIKE = /\.(m|c)?[jt]sx?$|\.(vue|svelte|astro)$/;

/**
 * A module path (repo-relative, no extension or a .js one) to a file of the repo: the path itself, with
 * an extension, as a folder's index, or a .js/.d.ts name standing for its TypeScript source.
 */
export function resolveTarget(target, fileSet) {
  if (!target || target === ".." || target.startsWith("../") || target.startsWith("/")) return null;
  const base = target === "." ? "" : target.replace(/\/$/, "");
  for (const e of JS_EXT) if (base && fileSet.has(base + e)) return base + e;
  for (const e of JS_EXT.slice(1)) {
    const t = `${base ? base + "/" : ""}index${e}`;
    if (fileSet.has(t)) return t;
  }
  // TypeScript ESM: import './x.js' is x.ts; a package's types/main entry (x.d.ts, x.js) stands for x.ts
  const stem = base.replace(/\.d\.[mc]?ts$/, "").replace(/\.(m|c)?jsx?$/, "");
  if (stem && stem !== base) for (const e of [...TS_FOR_JS, ".js", ".jsx", ".vue"]) if (fileSet.has(stem + e)) return stem + e;
  return null;
}

/** Strip a JSON-with-comments file (tsconfig) down to JSON: comments and trailing commas out, strings kept. */
export function parseJsonc(src) {
  const s = String(src ?? "");
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '"') {
      let j = i + 1;
      while (j < s.length && s[j] !== '"') j += s[j] === "\\" ? 2 : 1;
      out += s.slice(i, j + 1);
      i = j;
    } else if (c === "/" && s[i + 1] === "/") {
      while (i < s.length && s[i] !== "\n") i++;
      out += "\n";
    } else if (c === "/" && s[i + 1] === "*") {
      const end = s.indexOf("*/", i + 2);
      i = end < 0 ? s.length : end + 1;
    } else out += c;
  }
  try {
    return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
  } catch {
    return null;
  }
}

// a package entry (main, exports target) usually names build output: dist/esm/index.js is src/index.ts
const BUILD_DIR = /^(dist|build|lib|out|output|esm|cjs|es|mjs|umd|types|typings|bundle)\//;
function entryCandidates(c) {
  const t = c.replace(/^\.\//, "");
  const out = [t];
  let rest = t;
  while (BUILD_DIR.test(rest)) rest = rest.replace(BUILD_DIR, "");
  if (rest !== t) out.push(`src/${rest}`, rest);
  return out;
}

const CONDITIONS = ["source", "development", "import", "module", "default", "require", "node", "browser", "types"];
function exportTargets(v) {
  if (typeof v === "string") return [v];
  if (Array.isArray(v)) return v.flatMap(exportTargets);
  if (v && typeof v === "object") {
    const keys = Object.keys(v);
    return [...CONDITIONS.filter((k) => keys.includes(k)), ...keys.filter((k) => !CONDITIONS.includes(k))].flatMap((k) => exportTargets(v[k]));
  }
  return [];
}
/** package.json `exports` for "." or "./sub": the targets, best first, or null when it does not say. */
function exportsFor(exp, sub) {
  if (exp == null) return null;
  if (typeof exp === "string" || Array.isArray(exp)) return sub === "." ? exportTargets(exp) : null;
  if (typeof exp !== "object") return null;
  const keys = Object.keys(exp);
  if (!keys.some((k) => k.startsWith("."))) return sub === "." ? exportTargets(exp) : null; // conditions only
  if (Object.hasOwn(exp, sub)) return exportTargets(exp[sub]);
  let best = null;
  for (const k of keys) {
    const i = k.indexOf("*");
    if (i < 0) continue;
    const pre = k.slice(0, i), post = k.slice(i + 1);
    if (sub.length >= pre.length + post.length && sub.startsWith(pre) && sub.endsWith(post) && (!best || pre.length > best.pre.length)) best = { k, pre, post };
  }
  if (!best) return null;
  const star = sub.slice(best.pre.length, sub.length - best.post.length);
  return exportTargets(exp[best.k]).map((t) => t.replaceAll("*", star));
}

/** Python module names -> files. Every dotted suffix of the path counts (the source root is unknown); ambiguous ones are dropped. */
function pyModules(files) {
  const mods = new Map();
  const ambiguous = new Set();
  const paths = new Set();
  for (const f of files) {
    if (!f.path.endsWith(".py")) continue;
    paths.add(f.path);
    const parts = f.path.slice(0, -3).replace(/\/__init__$/, "").split("/");
    for (let i = 0; i < parts.length; i++) {
      const name = parts.slice(i).join(".");
      if (i === 0) mods.set(name, f.path);
      else if (mods.has(name) && mods.get(name) !== f.path) ambiguous.add(name);
      else if (!mods.has(name)) mods.set(name, f.path);
    }
  }
  for (const a of ambiguous) if (!paths.has(a.replaceAll(".", "/") + ".py")) mods.delete(a);
  return mods;
}

function resolvePy(fromPath, src, mods) {
  const out = [];
  const pkg = posix.dirname(fromPath);
  const rel = (dots, name) => {
    let base = pkg;
    for (let i = 1; i < dots; i++) base = posix.dirname(base);
    const p = (base === "." ? "" : base + "/") + (name ? name.replaceAll(".", "/") : "");
    return p.replace(/\/$/, "").replaceAll("/", ".");
  };
  for (const m of src.matchAll(/^[ \t]*from[ \t]+(\.*)([\w.]*)[ \t]+import[ \t]+\(?([\w ,*\t]+)/gm)) {
    const [, dots, name, what] = m;
    const base = dots ? rel(dots.length, name) : name;
    if (mods.has(base)) out.push(mods.get(base));
    else for (const w of what.split(",").map((s) => s.trim().split(/\s+/)[0])) if (w && w !== "*" && mods.has(`${base}.${w}`)) out.push(mods.get(`${base}.${w}`));
  }
  for (const m of src.matchAll(/^[ \t]*import[ \t]+([\w., \t]+)$/gm)) {
    for (const part of m[1].split(",")) {
      const name = part.trim().split(/\s+/)[0];
      if (mods.has(name)) out.push(mods.get(name));
    }
  }
  return out;
}

function goModule(repo) {
  try {
    return readFileSync(join(repo, "go.mod"), "utf8").match(/^module\s+(\S+)/m)?.[1] ?? null;
  } catch {
    return null;
  }
}

function resolveGo(src, mod, dirFiles) {
  if (!mod) return [];
  const specs = [];
  for (const m of src.matchAll(/^import\s+(?:\w+\s+)?"([^"]+)"/gm)) specs.push(m[1]);
  for (const m of src.matchAll(/^import\s*\(([\s\S]*?)\)/gm)) for (const s of m[1].matchAll(/"([^"]+)"/g)) specs.push(s[1]);
  const out = [];
  for (const s of specs) {
    if (!s.startsWith(mod + "/")) continue;
    const f = dirFiles.get(s.slice(mod.length + 1));
    if (f) out.push(f);
  }
  return out;
}

/**
 * How imports resolve in this repo. `files` must list every file (for existence checks); only the
 * package.json and tsconfig*.json records need `src`. Resolves:
 *   - relative JS/TS imports (.js .mjs .cjs .jsx .ts .tsx .mts .cts .vue .svelte .astro), with
 *     extensions, index files and .js → .ts
 *   - tsconfig `paths` aliases (`@/*` → `./src/*`), from the nearest folder with a tsconfig*.json,
 *     following `extends` (relative, or a workspace package's file), and `baseUrl`
 *   - workspace packages by name, with subpaths (`@n8n/config`, `n8n-workflow/common`): package.json
 *     `exports`, then `source`/`module`/`main`/`types`, then src/ and index; build output names
 *     (dist/esm/x.js) map to their source (src/x.ts); else the package's package.json, so the import
 *     still lands in the package's building
 *   - Python (relative and absolute module names of the repo's own files) and Go (go.mod module path)
 * Returns { targetsOf(file) → [repo paths], resolveJs(fromPath, spec) → path | null, packages }.
 */
export function makeResolver(repo, files, { packages } = {}) {
  const fileSet = new Set(files.map((f) => f.path));
  const srcOf = new Map(files.filter((f) => f.src != null && /(^|\/)(package|tsconfig[^/]*)\.json$/.test(f.path)).map((f) => [f.path, f.src]));
  const pk = packages ?? findPackages(files.filter((f) => srcOf.has(f.path) || /(^|\/)(pnpm-workspace\.ya?ml|lerna\.json)$/.test(f.path)));

  // ── packages by name
  const resolvePackage = (spec) => {
    const segs = spec.split("/");
    const name = spec.startsWith("@") ? segs.slice(0, 2).join("/") : segs[0];
    const pkg = pk.byName.get(name);
    if (!pkg) return null;
    const sub = spec.slice(name.length).replace(/^\//, "");
    const dir = pkg.dir === "." ? "" : pkg.dir + "/";
    const j = pkg.json;
    const cands = [...(exportsFor(j.exports, sub ? `./${sub}` : ".") ?? [])];
    if (!sub) cands.push(...[j.source, j.module, j.main, j.types, j.typings].filter((x) => typeof x === "string"), "src/index", "index", "lib/index");
    else cands.push(sub, `src/${sub}`);
    for (const c of cands) {
      for (const e of entryCandidates(c)) {
        const t = posix.normalize(dir + e);
        if (t.startsWith("..")) continue;
        const hit = resolveTarget(t, fileSet);
        if (hit) return hit;
      }
    }
    return pkg.manifest;
  };

  // ── tsconfig paths
  const tsCache = new Map();
  const loadTs = (path) => {
    if (!tsCache.has(path)) tsCache.set(path, srcOf.has(path) ? parseJsonc(srcOf.get(path)) : null);
    return tsCache.get(path);
  };
  const extendsPath = (from, e) => {
    if (typeof e !== "string" || !e) return null;
    const tries = [];
    if (e.startsWith(".")) {
      const t = posix.normalize(posix.join(posix.dirname(from), e));
      tries.push(t, t + ".json", t + "/tsconfig.json");
    } else {
      const segs = e.split("/");
      const name = e.startsWith("@") ? segs.slice(0, 2).join("/") : segs[0];
      const pkg = pk.byName.get(name);
      if (pkg) {
        const sub = e.slice(name.length).replace(/^\//, "");
        const t = posix.normalize((pkg.dir === "." ? "" : pkg.dir + "/") + (sub || "tsconfig.json"));
        tries.push(t, t + ".json");
      }
    }
    return tries.find((t) => srcOf.has(t)) ?? null;
  };
  const effective = (path, seen = new Set()) => {
    const c = loadTs(path);
    if (!c || seen.has(path) || seen.size > 12) return {};
    seen.add(path);
    let inherited = {};
    for (const e of [c.extends].flat()) {
      const ep = extendsPath(path, e);
      if (ep) inherited = { ...inherited, ...effective(ep, seen) };
    }
    const co = c.compilerOptions ?? {};
    const dir = posix.dirname(path);
    const out = { ...inherited };
    if (typeof co.baseUrl === "string") out.baseUrl = posix.normalize(posix.join(dir, co.baseUrl));
    if (co.paths && typeof co.paths === "object") {
      out.paths = co.paths;
      out.pathsDir = dir;
    }
    return out;
  };
  const tsByDir = new Map();
  for (const path of [...srcOf.keys()].filter((p) => /(^|\/)tsconfig[^/]*\.json$/.test(p)).sort((a, b) => (basename(a) === "tsconfig.json" ? 0 : 1) - (basename(b) === "tsconfig.json" ? 0 : 1) || (a < b ? -1 : 1))) {
    const d = parentOf(path);
    if (!tsByDir.has(d)) tsByDir.set(d, []);
    tsByDir.get(d).push(path);
  }
  const aliasCache = new Map();
  const aliasesIn = (dir) => {
    if (aliasCache.has(dir)) return aliasCache.get(dir);
    const rules = [];
    const seenPat = new Set();
    let baseUrl = null;
    for (const path of tsByDir.get(dir)) {
      const eff = effective(path);
      baseUrl ??= eff.baseUrl ?? null;
      if (!eff.paths) continue;
      const base = eff.baseUrl ?? eff.pathsDir;
      for (const [pat, targets] of Object.entries(eff.paths)) {
        if (seenPat.has(pat) || !Array.isArray(targets)) continue;
        seenPat.add(pat);
        const i = pat.indexOf("*");
        rules.push({ pre: i < 0 ? pat : pat.slice(0, i), post: i < 0 ? "" : pat.slice(i + 1), star: i >= 0, targets: targets.filter((t) => typeof t === "string"), base });
      }
    }
    rules.sort((a, b) => b.pre.length - a.pre.length);
    const r = { rules, baseUrl };
    aliasCache.set(dir, r);
    return r;
  };
  const nearestTs = new Map();
  const tsDirOf = (dir) => {
    if (nearestTs.has(dir)) return nearestTs.get(dir);
    const r = tsByDir.has(dir) ? dir : dir === "." ? null : tsDirOf(parentOf(dir));
    nearestTs.set(dir, r);
    return r;
  };
  const resolveAlias = (fromDir, spec) => {
    const td = tsDirOf(fromDir);
    if (td == null) return null;
    const { rules, baseUrl } = aliasesIn(td);
    for (const r of rules) {
      if (r.star ? !(spec.length >= r.pre.length + r.post.length && spec.startsWith(r.pre) && spec.endsWith(r.post)) : spec !== r.pre) continue;
      const star = r.star ? spec.slice(r.pre.length, spec.length - r.post.length) : "";
      for (const t of r.targets) {
        const hit = resolveTarget(posix.normalize(posix.join(r.base, r.star ? t.replace("*", star) : t)), fileSet);
        if (hit) return hit;
      }
    }
    if (baseUrl != null && !spec.startsWith("@")) return resolveTarget(posix.normalize(posix.join(baseUrl, spec)), fileSet);
    return null;
  };

  const memo = new Map();
  /** One JS/TS import specifier from a file to a repo file, or null (an outside package, a builtin, unresolved). */
  const resolveJs = (fromPath, spec) => {
    spec = spec.split("?")[0].split("#")[0];
    if (!spec) return null;
    const fromDir = parentOf(fromPath);
    if (spec === "." || spec === ".." || spec.startsWith("./") || spec.startsWith("../")) {
      const k = `${fromDir}\u0000${spec}`;
      if (!memo.has(k)) memo.set(k, resolveTarget(posix.normalize(posix.join(fromDir === "." ? "" : fromDir, spec)), fileSet));
      return memo.get(k);
    }
    if (spec.startsWith("/") || /^[a-z]+:/i.test(spec)) return null; // absolute, node:fs, https:
    const k = `${tsDirOf(fromDir) ?? ""}\u0000${spec}`;
    if (!memo.has(k)) memo.set(k, resolveAlias(fromDir, spec) ?? resolvePackage(spec));
    return memo.get(k);
  };

  let mods = null;
  const gomod = goModule(repo);
  let goDirs = null;
  const targetsOf = (f) => {
    if (!f.code || f.src == null) return [];
    if (JS_LIKE.test(f.path)) {
      const out = [];
      for (const re of JS_IMPORT) for (const m of f.src.matchAll(re)) {
        const t = resolveJs(f.path, m[1]);
        if (t) out.push(t);
      }
      return out;
    }
    if (f.path.endsWith(".py")) return resolvePy(f.path, f.src, (mods ??= pyModules(files)));
    if (f.path.endsWith(".go")) {
      if (!goDirs) {
        goDirs = new Map();
        for (const x of files) if (x.path.endsWith(".go")) goDirs.set(parentOf(x.path), x.path);
      }
      return resolveGo(f.src, gomod, goDirs);
    }
    return [];
  };
  return { targetsOf, resolveJs, packages: pk, fileSet };
}

/** Folder-to-folder import counts, both directions summed: [[a, b, n]] with a < b, heaviest first. */
export function importLinks(repo, files, folderSet) {
  return importGraph(repo, files, folderSet).links;
}

const byLinkWeight = (x, y) => y[2] - x[2] || (x[0] + x[1] < y[0] + y[1] ? -1 : x[0] + x[1] > y[0] + y[1] ? 1 : 0);

/** Pair counts → city.json `links`: [[a, b, n]] with a < b, heaviest first. */
export function linksFrom(counts) {
  return [...counts].map(([k, n]) => [...k.split("\u0000"), n]).sort(byLinkWeight);
}

/**
 * Every import resolved once:
 *   links     [[a, b, n]] both directions summed (city.json `links`)
 *   directed  Map(from folder → Map(to folder → n)): who imports whom
 *   fileIn    Map(file → n): imports of that file from files in other folders (ranks a folder's exports)
 * opts.resolver: a makeResolver() result to reuse; opts.from: only files of these folders import.
 */
export function importGraph(repo, files, folderSet, { resolver, from: only } = {}) {
  resolver ??= makeResolver(repo, files);
  const counts = new Map();
  const directed = new Map();
  const fileIn = new Map();
  for (const f of files) {
    if (!f.code || f.src == null) continue;
    const from = ownerOf(f.path, folderSet);
    if (from == null || (only && !only.has(from))) continue;
    for (const t of resolver.targetsOf(f)) {
      const to = ownerOf(t, folderSet);
      if (to == null || to === from) continue;
      const [a, b] = from < to ? [from, to] : [to, from];
      const k = `${a}\u0000${b}`;
      counts.set(k, (counts.get(k) ?? 0) + 1);
      if (!directed.has(from)) directed.set(from, new Map());
      directed.get(from).set(to, (directed.get(from).get(to) ?? 0) + 1);
      fileIn.set(t, (fileIn.get(t) ?? 0) + 1);
    }
  }
  return { links: linksFrom(counts), counts, directed, fileIn };
}

// ───────────── what a folder is: exports, summary, weight ─────────────

const IDENT = "[A-Za-z_$][\\w$]*";
const KIND_OF_DECL = { class: "class", function: "function", "function*": "function", interface: "interface", type: "type", enum: "enum", namespace: "namespace", module: "namespace" };

/** What a local name is, from its declaration in the same file. */
function localKind(src, name) {
  const n = name.replace(/\$/g, "\\$");
  if (new RegExp(`(?:^|[^\\w$.])class\\s+${n}\\b`).test(src)) return "class";
  if (new RegExp(`(?:^|[^\\w$.])function\\s*\\*?\\s*${n}\\s*\\(`).test(src)) return "function";
  const v = src.match(new RegExp(`(?:^|[^\\w$.])(?:const|let|var)\\s+${n}\\s*(?::[^=]+)?=\\s*([^;\\n]{0,40})`));
  if (v) return valueKind(v[1]);
  if (new RegExp(`(?:^|[^\\w$.])(?:interface)\\s+${n}\\b`).test(src)) return "interface";
  if (new RegExp(`(?:^|[^\\w$.])type\\s+${n}\\b`).test(src)) return "type";
  if (new RegExp(`(?:^|[^\\w$.])enum\\s+${n}\\b`).test(src)) return "enum";
  return "value";
}
/** What the right-hand side of `x = …` is. */
function valueKind(rhs) {
  const s = rhs.trim();
  if (/^(async\s+)?function\b/.test(s) || /^(async\s+)?(\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/.test(s) || /^(async\s+)?\(/.test(s)) return "function";
  if (/^class\b/.test(s)) return "class";
  if (/^\{/.test(s)) return "object";
  if (/^\[/.test(s)) return "array";
  if (/^new\s/.test(s)) return "instance";
  return "value";
}

/**
 * The exported symbols of one JS/TS file, by regex (no parser): `export` declarations, `export default`,
 * `export { a, b as c }`, `module.exports = …` and `exports.x = …`. Re-exports (`export … from`) are
 * left out: they are defined elsewhere. Returns [{ name, kind, default? }] in source order.
 */
export function exportsOf(path, src) {
  if (!/\.(m|c)?[jt]sx?$/.test(path) || src == null) return [];
  // comments out, so commented-out code does not count (strings are left alone; good enough here)
  const code = src.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:\\'"`])\/\/.*$/gm, "$1");
  const stem = basename(path).replace(/\.d\.[mc]?ts$/, "").replace(/\.[^.]+$/, "");
  // an anonymous default export is named after its file (when that is an identifier at all)
  const fileStem = /^index$/i.test(stem) ? basename(parentOf(path)) : stem;
  const fileName = new RegExp(`^${IDENT}$`).test(fileStem) ? fileStem : null;
  const out = [];
  const seen = new Set();
  const add = (name, kind, extra = {}) => {
    if (!name || name === "." || seen.has(name)) return;
    seen.add(name);
    out.push({ name, kind, ...extra, at: out.length });
  };
  const decl = new RegExp(`^[ \\t]*export[ \\t]+(default[ \\t]+)?(?:declare[ \\t]+)?(?:abstract[ \\t]+)?(?:async[ \\t]+)?(class|function\\*?|const|let|var|interface|type|enum|namespace|module)(?![\\w$])[ \\t]*(\\*)?[ \\t]*(${IDENT})?`, "gm");
  for (const m of code.matchAll(decl)) {
    const [, def, what] = m;
    const name = ["extends", "implements"].includes(m[4]) ? undefined : m[4];
    const isDefault = !!def;
    if (["const", "let", "var"].includes(what)) {
      if (!name) continue;
      const rhs = code.slice(m.index + m[0].length, m.index + m[0].length + 200).match(/^\s*(?::[^=\n]+)?=\s*([^;\n]{0,40})/);
      add(name, rhs ? valueKind(rhs[1]) : "value");
    } else if (name) add(name, KIND_OF_DECL[what] ?? "value", isDefault ? { default: true } : {});
    else if (isDefault) add(fileName, KIND_OF_DECL[what] ?? "value", { default: true });
  }
  // export default <expression>
  for (const m of code.matchAll(new RegExp(`^[ \\t]*export[ \\t]+default[ \\t]+(?!class\\b|function\\b|async\\b|abstract\\b|declare\\b)([^;\\n]{0,60})`, "gm"))) {
    const e = m[1].trim();
    const id = e.match(new RegExp(`^(${IDENT})\\s*;?$`));
    if (id) add(id[1], localKind(code, id[1]), { default: true });
    else add(fileName, valueKind(e), { default: true });
  }
  // export { a, b as c } (not re-exports)
  for (const m of code.matchAll(/(?:^|[^\w$.])export\s*(type\s*)?\{([^}]*)\}(?!\s*from)/g)) {
    for (const part of m[2].split(",")) {
      const [local, alias] = part.trim().replace(/^type\s+/, "").split(/\s+as\s+/);
      if (!local || !new RegExp(`^${IDENT}$`).test(local)) continue;
      const name = alias?.trim() || local;
      if (name === "default") add(local, localKind(code, local), { default: true });
      else add(name, m[1] ? "type" : localKind(code, local));
    }
  }
  // CommonJS
  const cjs = code.match(/(?:^|[^\w$.])module\.exports\s*=\s*([^;\n]{0,60})/);
  if (cjs) {
    const e = cjs[1].trim();
    const id = e.match(new RegExp(`^(${IDENT})\\s*;?$`));
    const obj = e.match(/^\{([^}]*)\}?/);
    if (id && !["require", "function", "class"].includes(id[1])) add(id[1], localKind(code, id[1]), { default: true });
    else if (obj && /^[\w$\s,:]*$/.test(obj[1])) {
      for (const part of obj[1].split(",")) {
        const [k, v] = part.split(":").map((s) => s.trim());
        if (k && new RegExp(`^${IDENT}$`).test(k)) add(k, localKind(code, v || k));
      }
    } else {
      const named = e.match(new RegExp(`^(?:async\\s+)?(?:function\\s*\\*?|class)\\s+(${IDENT})`));
      add(named?.[1] ?? fileName, valueKind(e), { default: true });
    }
  }
  for (const m of code.matchAll(new RegExp(`(?:^|[^\\w$.])(?:module\\.)?exports\\.(${IDENT})\\s*=\\s*([^;\\n]{0,40})`, "g"))) add(m[1], valueKind(m[2]));
  return out.map(({ at, ...e }) => e);
}

const LANG = {
  js: "JavaScript", mjs: "JavaScript", cjs: "JavaScript", jsx: "JavaScript", ts: "TypeScript", tsx: "TypeScript", mts: "TypeScript", cts: "TypeScript",
  py: "Python", go: "Go", rs: "Rust", java: "Java", kt: "Kotlin", rb: "Ruby", php: "PHP", c: "C", h: "C", cc: "C++", cpp: "C++", hpp: "C++",
  cs: "C#", swift: "Swift", md: "Markdown", mdx: "Markdown", json: "JSON", yml: "YAML", yaml: "YAML", html: "HTML", htm: "HTML",
  css: "CSS", scss: "CSS", vue: "Vue", svelte: "Svelte", sh: "shell", txt: "text", toml: "TOML", xml: "XML",
};
const langOf = (name) => (/\.d\.[mc]?ts$/.test(name) ? "TypeScript" : LANG[extOf(name)] ?? (extOf(name) ? extOf(name).toUpperCase() : "text"));

/** "a", "a and b", "a, b and c" */
export const andList = (xs) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
const plural = (n, one, many = one + "s") => (n === 1 ? one : many);
const KIND_PLURAL = { class: "classes", function: "functions", object: "objects", value: "values", interface: "interfaces", type: "types", enum: "enums", namespace: "namespaces", array: "arrays", instance: "instances" };

/** Inline markdown to plain text. */
function plainMd(s) {
  return s
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\[[^\]]*\]/g, "$1")
    .replace(/<(https?:[^>]+)>/g, "$1")
    .replace(/<\/?[A-Za-z][^>]*>/g, "")
    .replace(/`+([^`]*)`+/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[\s(])[*_]([^*_\s][^*_]*?)[*_](?=[\s.,;:!?)]|$)/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim();
}

/** Cut text to about max characters, at the end of a sentence when one is close enough. */
function clip(text, max = 360) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
  if (end > max * 0.45) return cut.slice(0, end + 1);
  return cut.slice(0, cut.lastIndexOf(" ")).replace(/[,;:]$/, "") + "…";
}

/**
 * The first paragraph of a README as plain text, or null. Headings, badges, HTML blocks, tables,
 * quotes and code are skipped. A paragraph that ends with ":" takes the list after it.
 */
export function readmeSummary(src) {
  const text = String(src ?? "").replace(/\r/g, "").replace(/^---\n[\s\S]*?\n---\n/, "").replace(/<!--[\s\S]*?-->/g, "");
  const lines = text.split("\n");
  let i = 0, fence = false;
  const para = [];
  for (; i < lines.length; i++) {
    const l = lines[i];
    if (/^\s*(```|~~~)/.test(l)) {
      fence = !fence;
      if (para.length) break;
      continue;
    }
    if (fence) continue;
    const t = l.trim();
    const skip = !t || /^#{1,6}\s|^#{1,6}$/.test(t) || /^(=+|-+)$/.test(t) || /^\|/.test(t) || /^>/.test(t) ||
      /^<\/?[A-Za-z][^>]*>\s*$/.test(t) || /^(\[?!\[[^\]]*\]\([^)]*\)\]?(\([^)]*\))?\s*)+$/.test(t) || /^[-*+]\s|^\d+[.)]\s/.test(t) || /^(<[^>]+>\s*)+$/.test(t);
    if (skip) {
      if (para.length) break;
      continue;
    }
    para.push(t);
  }
  let out = plainMd(para.join(" "));
  if (out.length < 12) return null;
  if (out.endsWith(":")) {
    // "Some examples are:" followed by a list: take its top-level items
    const items = [];
    for (let j = i; j < lines.length && items.length < 6; j++) {
      const l = lines[j];
      if (!l.trim()) {
        if (items.length) break;
        continue;
      }
      const m = l.match(/^[-*+]\s+(.*)$|^\d+[.)]\s+(.*)$/);
      // a list of commands or links is not prose: then the intro alone says too little
      if (m && /`|https?:\/\/|^\[/.test(m[1] ?? m[2])) return null;
      if (m) items.push(plainMd(m[1] ?? m[2]).replace(/[.;,]$/, "").replace(/^([A-Z])(?=[a-z])/, (c) => c.toLowerCase()));
      else if (/^\s+[-*+\d]/.test(l)) continue; // nested item
      else break;
    }
    if (!items.length) return null;
    out = `${out} ${andList(items)}.`;
  }
  return clip(out);
}

/** A markdown page's title: front matter `title:`, else its first heading. */
function mdTitle(src) {
  const fm = String(src ?? "").match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const t = fm?.[1].match(/^title:\s*["']?(.+?)["']?\s*$/m)?.[1] ?? String(src ?? "").match(/^#\s+(.+)$/m)?.[1];
  return t ? plainMd(t).slice(0, 60) : null;
}

/**
 * The analyzer's own account of a folder, deterministic and limited to what the files show:
 *   summary        its README's first paragraph (summarySource "readme"); else built from its top
 *                  exports ("exports"); else from its file names and kinds ("files")
 *   exports        up to 8 [name, kind], from the files other folders import most, then the largest
 */
export function describeFolder(path, list, { fileIn = new Map(), imports = [], role = "source" } = {}) {
  const prefix = path === "." ? "" : path + "/";
  const rel = (f) => f.path.slice(prefix.length);
  // exports, best first: the most imported files, then the biggest; at most 3 per file. Only the 60
  // most likely files are parsed: a folder of hundreds of files names its exports from its top ones.
  const candidates = list
    .filter((f) => f.code && f.src != null && /\.(m|c)?[jt]sx?$/.test(f.path) && !/\.config\.[mc]?[jt]s$/.test(f.path))
    .sort((a, b) => (fileIn.get(b.path) ?? 0) - (fileIn.get(a.path) ?? 0) || b.lines - a.lines || (a.path < b.path ? -1 : 1))
    .slice(0, 60);
  const ranked = candidates
    .map((f) => ({ f, ex: exportsOf(f.path, f.src), inn: fileIn.get(f.path) ?? 0 }))
    .filter((x) => x.ex.length);
  const picks = [];
  const names = new Set();
  for (let round = 0; round < 3; round++) {
    for (const { ex } of ranked) {
      const pick = [...ex].sort((a, b) => (b.default ? 1 : 0) - (a.default ? 1 : 0))[round];
      if (!pick || names.has(pick.name)) continue;
      names.add(pick.name);
      picks.push([pick.name, pick.kind]);
    }
  }
  // internal names (_x, __x) only when there is room
  const exports = [...picks.filter(([n]) => !n.startsWith("_")), ...picks.filter(([n]) => n.startsWith("_"))].slice(0, 8);
  const total = ranked.reduce((a, x) => a + x.ex.length, 0);

  // the files, said plainly
  // lockfiles are big and say nothing about the folder: never "the largest"
  const lock = (f) => /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|poetry\.lock|composer\.lock|go\.sum)$/.test(f.path);
  const byLines = [...list].sort((a, b) => (lock(a) ? 1 : 0) - (lock(b) ? 1 : 0) || b.lines - a.lines || (a.path < b.path ? -1 : 1));
  const langs = new Map();
  for (const f of list) langs.set(langOf(f.path), (langs.get(langOf(f.path)) ?? 0) + 1);
  const ordered = [...langs].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  const n = list.length;
  // "test files" only when every file is named like a test
  const tests = role === "tests" && list.every((f) => /(^|[./_-])(test|spec)s?[._-]|_test\.\w+$|^test_/i.test(basename(f.path)));
  const noun = `${tests ? "test " : ""}${plural(n, "file")}`;
  const what = langs.size === 1
    ? `${n} ${ordered[0][0]} ${noun}`
    : ordered[0][1] / n >= 0.8
      ? `${n} ${noun}, mostly ${ordered[0][0]}`
      : `${n} ${noun} (${andList(ordered.slice(0, 3).map(([l]) => l))})`;
  const largest = byLines.slice(0, 3).map(rel);
  const filesClause = n <= 3 ? `${what}: ${andList(largest)}` : `${what}, the largest ${andList(largest)}`;

  const readme = list.find((f) => parentOf(f.path) === (path === "." ? "." : path) && /^readme(\.(md|markdown|mdx|txt|rst|adoc))?$/i.test(basename(f.path)));
  const fromReadme = readme ? readmeSummary(readme.src) : null;
  if (fromReadme) return { summary: fromReadme, summarySource: "readme", exports };

  if (exports.length) {
    const groups = new Map();
    for (const [name, kind] of exports.slice(0, 6)) groups.set(kind, [...(groups.get(kind) ?? []), name]);
    const parts = [...groups].map(([kind, ns]) => `${andList(ns)} (${ns.length === 1 ? kind : KIND_PLURAL[kind] ?? kind + "s"})`);
    const more = total > 6 ? `, among ${total} exports` : "";
    return { summary: `Exports ${andList(parts)}${more}, from ${filesClause}.`, summarySource: "exports", exports };
  }
  // no exports: what the files are, and what they import
  const pages = list.filter((f) => /\.(md|mdx|markdown)$/i.test(f.path)).sort((a, b) => b.lines - a.lines || (a.path < b.path ? -1 : 1));
  if (pages.length >= n * 0.6) {
    const titles = [...new Set(pages.slice(0, 40).map((f) => mdTitle(f.src)).filter(Boolean))].slice(0, 3);
    const pagesWord = `${pages.length} Markdown ${plural(pages.length, "page")}`;
    const extra = n > pages.length ? ` and ${n - pages.length} other ${plural(n - pages.length, "file")}` : "";
    return { summary: titles.length ? `${pagesWord}${extra}, the largest titled ${andList(titles.map((t) => `"${t}"`))}.` : `${pagesWord}${extra}, the largest ${andList(pages.slice(0, 3).map(rel))}.`, summarySource: "files", exports };
  }
  const uses = imports.slice(0, 3).map(([to]) => to);
  const tail = uses.length ? `; ${n === 1 ? "it imports" : "they import"} from ${andList(uses)}` : "";
  return { summary: `${filesClause[0].toUpperCase()}${filesClause.slice(1)}${tail}.`, summarySource: "files", exports };
}

/**
 * How much a folder matters, 0–1: 0.45 × size (log lines / log max) + 0.35 × import degree / max
 * + 0.2 × centrality (distinct folders it imports or is imported by / max).
 */
export function folderWeights(folders, links) {
  const deg = new Map(), nb = new Map();
  for (const [a, b, n] of links) {
    deg.set(a, (deg.get(a) ?? 0) + n);
    deg.set(b, (deg.get(b) ?? 0) + n);
    nb.set(a, (nb.get(a) ?? 0) + 1);
    nb.set(b, (nb.get(b) ?? 0) + 1);
  }
  const maxL = Math.max(1, ...folders.map((f) => f.lines));
  const maxD = Math.max(1, ...deg.values());
  const maxN = Math.max(1, ...nb.values());
  const out = new Map();
  for (const f of folders) {
    const w = 0.45 * Math.log1p(f.lines) / Math.log1p(maxL) + 0.35 * (deg.get(f.path) ?? 0) / maxD + 0.2 * (nb.get(f.path) ?? 0) / maxN;
    out.set(f.path, Math.round(Math.min(1, w) * 100) / 100);
  }
  return out;
}

// ───────────── roles ─────────────

const seg = (path, re) => path.split("/").some((s) => re.test(s));

/** A painting/role hint from the path and the files. */
export function roleOf(path, fileNames, { childFolders = 0 } = {}) {
  if (path === ".") return "repo";
  const last = path.split("/").at(-1);
  const total = fileNames.length || 1;
  const testShare = fileNames.filter((n) => /(^|[./_-])(test|spec)s?[._-]|_test\.\w+$|^test_/i.test(basename(n))).length / total;
  const mdShare = fileNames.filter((n) => /\.(md|mdx|markdown|rst|adoc|txt)$/i.test(n)).length / total;
  if (seg(path, /^(tests?|__tests__|spec|specs|e2e|testing|integration[-_]tests?)$/i) || testShare > 0.6) return "tests";
  if (seg(path, /^(docs?|documentation|wiki|guides?|manual|website)$/i) || mdShare > 0.7) return "docs";
  if (seg(path, /^(examples?|demos?|samples?|tutorials?)$/i)) return "examples";
  if (seg(path, /^(sandbox|playground|scratch)$/i)) return "sandbox";
  if (seg(path, /^(scripts?|bin|tools?|tasks|ci|devtools)$/i)) return "scripts";
  if (/^(adapters?|drivers?|providers?|connectors?|transports?|integrations?|clients?|plugins?|backends?)$/i.test(last)) return "adapters";
  if (/^helpers?$/i.test(last)) return "helpers";
  if (/^(utils?|utilities|common|shared|support|misc)$/i.test(last)) return "utils";
  if (/^(core|kernel|engine|internal|runtime|base)$/i.test(last)) return "core";
  if (/^(defaults?|config|configs?|configuration|settings|conf)$/i.test(last)) return "config";
  if (/^(platforms?|env|environments?|os|arch|compat)$/i.test(last)) return "platform";
  if (/^(types|typings|@types|interfaces|models?|schemas?|entities)$/i.test(last)) return "types";
  if (/^(data|fixtures|assets|static|public|resources|res|i18n|locales?)$/i.test(last)) return "data";
  if (/^(api|routes?|controllers?|handlers?|server|services?)$/i.test(last)) return "api";
  if (/^(ui|components?|views?|pages|screens|widgets)$/i.test(last)) return "ui";
  if (childFolders >= 2) return "root"; // a source folder that other buildings hang off (lib/, src/)
  return "source";
}

const NON_SOURCE = new Set(["tests", "docs", "examples", "sandbox", "scripts", "data", "repo"]);

// ───────────── the eight hero slots ─────────────

/** The hand-modelled Blender buildings. Areas are their footprints in the scene (m²). */
export const SLOTS = [
  { slot: "building 1", size: "small, on the plaza corner (the front door)", area: 267 },
  { slot: "building 2", size: "large", area: 1461 },
  { slot: "building 3", size: "small", area: 218 },
  { slot: "building 4", size: "long", area: 2705 },
  { slot: "building 5", size: "large, at the back", area: 2656 },
  { slot: "building 6", size: "very long", area: 3001 },
  { slot: "building 7", size: "very long", area: 2542 },
  { slot: "building 8", size: "end of the street", area: 2512 },
];
/** Biggest to smallest: very long, long, large, end of street, small. */
const CAPACITY_ORDER = ["building 6", "building 7", "building 4", "building 5", "building 2", "building 8", "building 1", "building 3"];

/**
 * Give the 8 slots to the 8 most central or largest source folders.
 * score = 0.5 * import degree / max degree + 0.5 * log(code lines) / log(max code lines).
 * The source root (role "root", e.g. lib/) takes building 1, the front door; the rest go by bulk
 * (lines + 40 per file, since every file is a rooftop tower) into the slots by capacity.
 * `fixed` ({ folder: slot }) is applied first; the remaining slots are filled the same way.
 */
export function assignSlots(folders, links, fixed = {}) {
  const deg = new Map();
  for (const [a, b, n] of links) {
    deg.set(a, (deg.get(a) ?? 0) + n);
    deg.set(b, (deg.get(b) ?? 0) + n);
  }
  const slotOf = new Map();
  const used = new Set();
  for (const [folder, slot] of Object.entries(fixed)) {
    if (!folders.some((f) => f.path === folder)) throw new Error(`--slots: no folder "${folder}" in the city`);
    if (!SLOTS.some((s) => s.slot === slot)) throw new Error(`--slots: unknown slot "${slot}" (use "building 1" … "building 8")`);
    if (used.has(slot)) throw new Error(`--slots: ${slot} given twice`);
    slotOf.set(folder, slot);
    used.add(slot);
  }
  const free = CAPACITY_ORDER.filter((s) => !used.has(s));
  if (!free.length) return { slotOf, ranking: [] };

  const maxDeg = Math.max(1, ...deg.values());
  const maxCode = Math.max(1, ...folders.map((f) => f.code));
  const score = (f) => 0.5 * (deg.get(f.path) ?? 0) / maxDeg + 0.5 * Math.log1p(f.code) / Math.log1p(maxCode);
  const rest = folders.filter((f) => !slotOf.has(f.path));
  const ranking = rest
    .filter((f) => !NON_SOURCE.has(f.role) && f.code > 0)
    .map((f) => ({ path: f.path, score: +score(f).toFixed(3), degree: deg.get(f.path) ?? 0, code: f.code }))
    .sort((a, b) => b.score - a.score || (a.path < b.path ? -1 : 1));
  let pick = ranking.slice(0, free.length).map((r) => r.path);
  if (pick.length < free.length) {
    // not enough source folders: lend the slots to the biggest of the rest (never the repo root)
    const extra = rest.filter((f) => !pick.includes(f.path) && f.path !== ".").sort((a, b) => b.lines - a.lines || (a.path < b.path ? -1 : 1));
    pick = pick.concat(extra.slice(0, free.length - pick.length).map((f) => f.path));
  }
  const byPath = new Map(folders.map((f) => [f.path, f]));
  const bulk = (p) => byPath.get(p).lines + 40 * (byPath.get(p).fileCount ?? byPath.get(p).files?.length ?? 0);
  let slots = [...free];
  const root = pick.filter((p) => byPath.get(p).role === "root").sort((a, b) => a.split("/").length - b.split("/").length || (a < b ? -1 : 1))[0];
  if (root && slots.includes("building 1")) {
    slotOf.set(root, "building 1");
    slots = slots.filter((s) => s !== "building 1");
    pick = pick.filter((p) => p !== root);
  }
  pick.sort((a, b) => bulk(b) - bulk(a) || (a < b ? -1 : 1));
  pick.forEach((p, i) => slots[i] && slotOf.set(p, slots[i]));
  return { slotOf, ranking };
}

// ───────────── plots: where each building stands (CONTRACTS 2e) ─────────────

export const HERO_PLOTS = 8;
/** "building 3" for plot 3; plots past the hand-modelled eight have no slot. */
export const slotOfPlot = (plot) => (Number.isInteger(plot) && plot >= 1 && plot <= HERO_PLOTS ? `building ${plot}` : undefined);
const plotOfSlot = (slot) => {
  const n = +String(slot ?? "").match(/^building (\d+)$/i)?.[1];
  return n >= 1 && n <= HERO_PLOTS ? n : null;
};

/** The lowest free plot (the repo root "." never takes one of the hero plots). */
export function lowestFreePlot(used, path = null) {
  let n = path === "." ? HERO_PLOTS + 1 : 1;
  while (used.has(n)) n++;
  return n;
}

/** The plots a city.json already gives: Map(path → plot). A city from before plots gives its hero slots. */
export function priorPlots(prior) {
  const out = new Map();
  const folders = Array.isArray(prior?.folders) ? prior.folders : [];
  const hasPlots = folders.some((f) => Number.isInteger(f?.plot));
  for (const f of folders) {
    const path = normPath(f?.path);
    if (!path || out.has(path)) continue;
    const plot = hasPlots ? f.plot : plotOfSlot(f.slot);
    if (Number.isInteger(plot) && plot >= 1) out.set(path, plot);
  }
  return out;
}

/**
 * Persistent plots for the folders (Map(path → plot)), append-only:
 *   - `fixed` slots ({ folder: "building k" }, from --slots) take plot k first.
 *   - Folders keep the plots `prior` (the last city.json) gave them; a plot two folders claim goes to
 *     the first by path.
 *   - First run (no folder has a prior plot): the hero choice (assignSlots: central and large source
 *     folders, the source root at the front door) takes plots 1–8, then the rest follow by weight.
 *   - Afterwards each new folder, heaviest first, takes the lowest free plot. A folder that is gone
 *     frees its plot.
 * folders: [{ path, lines, fileCount, code, role, weight }]
 */
export function assignPlots(folders, { prior = null, fixed = {}, links = [] } = {}) {
  const plotOf = new Map();
  const used = new Set();
  const take = (path, plot) => {
    plotOf.set(path, plot);
    used.add(plot);
  };
  const paths = new Set(folders.map((f) => f.path));
  for (const [folder, slot] of Object.entries(fixed)) {
    if (!paths.has(folder)) throw new Error(`--slots: no folder "${folder}" in the city`);
    const plot = plotOfSlot(slot);
    if (!plot) throw new Error(`--slots: unknown slot "${slot}" (use "building 1" … "building 8")`);
    if (used.has(plot)) throw new Error(`--slots: ${slot} given twice`);
    take(folder, plot);
  }
  const before = priorPlots(prior);
  for (const f of [...folders].sort((a, b) => (a.path < b.path ? -1 : 1))) {
    const plot = before.get(f.path);
    if (plot != null && !plotOf.has(f.path) && !used.has(plot) && !(f.path === "." && plot <= HERO_PLOTS)) take(f.path, plot);
  }
  const heavyFirst = (a, b) => (b.weight ?? 0) - (a.weight ?? 0) || b.lines - a.lines || (a.path < b.path ? -1 : 1);
  const firstRun = ![...plotOf.keys()].some((p) => before.has(p));
  if (firstRun) {
    const fixedSlots = Object.fromEntries([...plotOf].map(([p, n]) => [p, `building ${n}`]));
    const { slotOf } = assignSlots(folders, links, fixedSlots);
    for (const [p, slot] of slotOf) if (!plotOf.has(p)) take(p, plotOfSlot(slot));
    let next = HERO_PLOTS + 1;
    for (const f of folders.filter((x) => !plotOf.has(x.path)).sort(heavyFirst)) {
      while (used.has(next)) next++;
      take(f.path, next);
    }
  } else {
    for (const f of folders.filter((x) => !plotOf.has(x.path)).sort(heavyFirst)) take(f.path, lowestFreePlot(used, f.path));
  }
  return plotOf;
}

// ───────────── repo identity (read from .git files, never by running git) ─────────────

export function repoInfo(repo) {
  let gitDir = join(repo, ".git");
  const info = { name: basename(repo), commit: null };
  try {
    if (existsSync(gitDir) && statSync(gitDir).isFile()) {
      const m = readFileSync(gitDir, "utf8").match(/gitdir:\s*(.+)/);
      if (m) gitDir = join(repo, m[1].trim());
    }
    const cfg = readFileSync(join(gitDir, "config"), "utf8");
    const origin = cfg.match(/\[remote "origin"\][^[]*?url\s*=\s*(\S+)/);
    const gh = origin?.[1].match(/[:/]([^/:]+)\/([^/]+?)(?:\.git)?\/?$/);
    if (gh) info.name = `${gh[1]}/${gh[2]}`;
  } catch {}
  if (info.name === basename(repo)) {
    try {
      info.name = JSON.parse(readFileSync(join(repo, "package.json"), "utf8")).name || info.name;
    } catch {}
  }
  try {
    const head = readFileSync(join(gitDir, "HEAD"), "utf8").trim();
    let sha = head;
    const ref = head.match(/^ref:\s*(.+)$/)?.[1];
    if (ref) {
      const loose = join(gitDir, ref);
      if (existsSync(loose)) sha = readFileSync(loose, "utf8").trim();
      else sha = readFileSync(join(gitDir, "packed-refs"), "utf8").split("\n").find((l) => l.endsWith(" " + ref))?.split(" ")[0];
    }
    if (/^[0-9a-f]{40}$/.test(sha ?? "")) info.commit = sha.slice(0, 7);
  } catch {}
  return info;
}

// ───────────── one building's record ─────────────

/** Files listed per building in city.json; past this the biggest are listed and `fileCount` gives the total. */
export const FILE_CAP = 400;

/** Count mode from a city.json's generator line. */
export const countMode = (city) => (/non-comment/.test(city?.generator?.lines ?? "") ? "code" : "nonblank");

/**
 * A building's city.json record from its own files (with src) and the import graph:
 * { path, lines, files, fileCount?, role, plot?, slot?, summary, summarySource, exports, imports?, weight? }.
 *   chosen   every building path (for the role's count of buildings inside it)
 *   directed Map(from → Map(to → n)), fileIn Map(file → n)
 */
export function folderRecord(path, list, { chosen = [], childFolders = null, directed = new Map(), fileIn = new Map(), fileCap = FILE_CAP } = {}) {
  const prefix = path === "." ? "" : path + "/";
  const all = list.map((f) => [f.path.slice(prefix.length), f.lines]).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  childFolders ??= chosen.filter((c) => c !== path && (path === "." || c.startsWith(prefix))).length;
  const role = roleOf(path, all.map((f) => f[0]), { childFolders });
  const imports = [...(directed.get(path) ?? [])].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  const d = describeFolder(path, list, { fileIn, imports, role });
  const o = { path, lines: all.reduce((a, f) => a + f[1], 0), files: all.length > fileCap ? all.slice(0, fileCap) : all };
  if (all.length > fileCap) {
    // the list is cut: the total, and every folder its files sit in (so a new folder can be told from a known one)
    o.fileCount = all.length;
    const dirs = new Set();
    for (const [n] of all) for (let i = n.indexOf("/"); i > 0; i = n.indexOf("/", i + 1)) dirs.add(n.slice(0, i));
    if (dirs.size) o.dirs = [...dirs].sort();
  }
  o.role = role;
  o.summary = d.summary;
  o.summarySource = d.summarySource;
  o.exports = d.exports;
  if (imports.length) o.imports = imports;
  Object.defineProperty(o, "code", { value: list.filter((f) => f.code).reduce((a, f) => a + f.lines, 0), enumerable: false, writable: true });
  return o;
}

/** A record's field order in city.json (plot and slot after role, as the contract shows). */
export function orderRecord(o) {
  const { path, lines, files, fileCount, dirs, role, plot, slot, summary, summarySource, exports, imports, weight, ...rest } = o;
  const out = { path, lines, files, fileCount, dirs, role, plot, slot, summary, summarySource, exports, imports, weight, ...rest };
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out;
}

/** Give each record its plot (and the hero slot for plots 1–8) and its weight. Mutates and returns the records. */
export function placeFolders(records, links, { prior = null, fixed = {} } = {}) {
  const weights = folderWeights(records, links);
  for (const r of records) r.weight = weights.get(r.path);
  const plots = assignPlots(records.map((r) => ({ path: r.path, lines: r.lines, fileCount: r.fileCount ?? r.files.length, code: r.code ?? r.lines, role: r.role, weight: r.weight })), { prior, fixed, links });
  return records.map((r) => orderRecord({ ...r, plot: plots.get(r.path), slot: slotOfPlot(plots.get(r.path)) }));
}

// ───────────── the whole thing ─────────────

/**
 * Which folders are buildings: the split rule's choice (or an explicit list), plus the folders mapped
 * by hand or automatically in `prior` (city.json `folders[].by`) that still hold files, minus the folders
 * unmapped by hand (`prior.unmapped`).
 */
function chooseBuildings(files, opts, members) {
  if (opts.folders?.length) return { chosen: [...new Set(opts.folders.map(normPath))], unmapped: [], folded: {} };
  const auto = chooseFolders(files, { ...opts, packages: members });
  const prior = opts.prior;
  const unmapped = Array.isArray(prior?.unmapped) ? prior.unmapped.map(normPath).filter(Boolean) : [];
  const dirs = new Set();
  for (const f of files) for (let d = parentOf(f.path); ; d = parentOf(d)) {
    if (dirs.has(d)) break;
    dirs.add(d);
    if (d === ".") break;
  }
  const byHand = (prior?.folders ?? []).filter((f) => f?.by && dirs.has(normPath(f.path))).map((f) => normPath(f.path));
  const drop = new Set(unmapped);
  // folds (CONTRACTS 2i): the parent stays one building; inside it only the buildings the last map kept
  // (they had rules, an audit or context) stand, and nothing new is split off
  const folded = {};
  for (const [parent, kids] of Object.entries(prior?.folded ?? {})) {
    const p = normPath(parent);
    if (p && p !== "." && dirs.has(p) && Array.isArray(kids)) folded[p] = [...new Set(kids.map(normPath))].sort();
  }
  const parents = Object.keys(folded);
  const before = new Set((prior?.folders ?? []).map((f) => normPath(f.path)));
  const inFold = (p) => parents.some((q) => p.startsWith(q + "/")) && !before.has(p);
  const chosen = [...new Set([...auto.filter((p) => !drop.has(p) && !inFold(p)), ...byHand, ...parents])].sort();
  return { chosen, unmapped: unmapped.filter((p) => !chosen.includes(p)), folded };
}

/**
 * analyze(repo, opts) -> city.json object (without `rev` and `updatedAt`: saveCity stamps those).
 * opts: files (already scanned: scanRepo / scanRepoAsync), folders (explicit list of building paths),
 *       slots ({ folder: slot }), prior (the last city.json: keeps plots, hand-mapped and unmapped
 *       folders), ignore ([prefix|glob]), count ("nonblank" | "code"), name, commit, date,
 *       splitAt, minChild, maxDepth, fileCap.
 */
export function analyze(repo, opts = {}) {
  const files = opts.files ?? scanRepo(repo, { ignore: opts.ignore ?? [], count: opts.count ?? "nonblank" });
  const pk = findPackages(files);
  const { chosen, unmapped, folded } = chooseBuildings(files, opts, pk.members);
  const folderSet = new Set(chosen);
  const groups = new Map(chosen.map((p) => [p, []]));
  for (const f of files) {
    const o = ownerOf(f.path, folderSet);
    if (o != null) groups.get(o).push(f);
  }
  const live = new Set();
  for (const path of chosen) {
    if (groups.get(path).length) live.add(path);
    else if (opts.folders?.length) process.emitWarning(`blackout analyze: folder "${path}" has no text files`);
  }
  const resolver = makeResolver(repo, files, { packages: pk });
  const { links, directed, fileIn } = importGraph(repo, files, live, { resolver });
  const priorBy = new Map((opts.prior?.folders ?? []).filter((f) => f?.by).map((f) => [normPath(f.path), f.by]));
  // how many buildings each building holds (its "root" role), counted once rather than per folder
  const inside = new Map();
  for (const c of live) for (let d = c; d !== "."; ) {
    d = parentOf(d);
    if (live.has(d)) inside.set(d, (inside.get(d) ?? 0) + 1);
  }
  const records = [...live].map((path) => {
    const r = folderRecord(path, groups.get(path), { childFolders: inside.get(path) ?? 0, directed, fileIn, fileCap: opts.fileCap ?? FILE_CAP });
    if (priorBy.has(path) && !opts.folders?.length) r.by = priorBy.get(path);
    return r;
  });
  const folders = placeFolders(records, links, { prior: opts.prior, fixed: opts.slots ?? {} });
  const info = repoInfo(repo);
  const ignore = (opts.ignore ?? []).map(normPath).filter((p) => p && p !== ".");
  const city = {
    repo: {
      name: opts.name ?? info.name,
      commit: opts.commit ?? info.commit,
      date: opts.date ?? new Date().toISOString().slice(0, 10),
    },
    generator: {
      tool: "blackout analyze", lines: opts.count === "code" ? "non-blank, non-comment" : "non-blank", folders: opts.folders?.length ? "explicit" : "auto", slots: Object.keys(opts.slots ?? {}).length ? "given" : "auto",
      summary: "README first paragraph, else top exports, else file names",
      weight: "0.45 size + 0.35 import degree + 0.2 distinct neighbours",
      plots: "1-8 the hero buildings; kept across runs; a new folder takes the lowest free plot",
      ...(ignore.length ? { ignore } : {}),
      ...(folders.some((f) => f.fileCount) ? { fileCap: opts.fileCap ?? FILE_CAP } : {}),
    },
    folders,
    links,
  };
  if (unmapped.length) city.unmapped = unmapped;
  if (Object.keys(folded).length) city.folded = folded;
  return city;
}

/** analyze with the files read in parallel (scanRepoAsync): the CLI's way, much faster on big repos. */
export async function analyzeAsync(repo, opts = {}) {
  const files = opts.files ?? (await scanRepoAsync(repo, { ignore: opts.ignore ?? [], count: opts.count ?? "nonblank" }));
  return analyze(repo, { ...opts, files });
}

// ───────────── city.json on disk: rev, updatedAt, locked writes ─────────────

/** city.json with `rev` and `updatedAt` (now), in the file's order: repo, rev, updatedAt, generator, folders, links, unmapped. */
export function stampCity(city, rev) {
  const { repo, rev: _rev, updatedAt: _at, generator, folders, links, unmapped, ...rest } = city;
  return { repo, rev, updatedAt: nowIso(), generator, folders, links, ...(unmapped?.length ? { unmapped: [...new Set(unmapped)].sort() } : {}), ...rest };
}

/** city.json as it is on disk, or null (missing or unreadable). */
export function readCityFile(file) {
  try {
    return readJson(file, null);
  } catch {
    return null;
  }
}

/**
 * Write an analyzed city to `file` under its lock. `rev` counts up from the file on disk and
 * `updatedAt` is now, so the viewer can poll cheaply. If the file's plots changed since `prior` was read
 * (a map_folder while the repo was being scanned), plots are assigned again against the file on disk.
 * Folders mapped or unmapped by hand in that window are not carried over: run analyze again.
 * fresh: the city's plots stand as they are (analyze --fresh ignores the old file on purpose).
 */
export function saveCity(file, city, { prior = null, fixed = {}, fresh = false } = {}) {
  return withLock(file, () => {
    const cur = readCityFile(file);
    if (cur && !fresh && JSON.stringify([...priorPlots(cur)]) !== JSON.stringify([...priorPlots(prior)])) {
      const plots = assignPlots(city.folders.map((f) => ({ path: f.path, lines: f.lines, fileCount: f.fileCount ?? f.files.length, code: f.lines, role: f.role, weight: f.weight })), { prior: cur, fixed, links: city.links });
      city = { ...city, folders: city.folders.map((f) => orderRecord({ ...f, plot: plots.get(f.path), slot: slotOfPlot(plots.get(f.path)) })) };
    }
    const out = stampCity(city, (Number.isInteger(cur?.rev) ? cur.rev : Number.isInteger(prior?.rev) ? prior.rev : 0) + 1);
    writeJsonAtomic(file, out);
    return out;
  });
}

/** Parse a --slots file: { "lib": "building 1" } or { "building 1": "lib" } (either way round). */
export function parseSlots(obj) {
  const out = {};
  const src = obj.slots ?? obj;
  for (const [k, v] of Object.entries(src)) {
    if (/^building \d$/i.test(k)) out[normPath(v)] = k.toLowerCase();
    else out[normPath(k)] = String(v).toLowerCase();
  }
  return out;
}
