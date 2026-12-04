// Map history in git (design/CONTRACTS.md §2c). Blackout keeps city.json, notes.json and ledger.json in
// <repo>/.blackout/; committed with the repo, git versions the map.
//
//   readHistory({ repo, limit })        every commit that touched .blackout/{city,notes,ledger}.json,
//                                       oldest first, with what changed since the version before
//   exportHistory({ repo, out, limit }) writes history.json and versions/<sha>/<file>.json for the viewer
//   snapshot({ repo, message, date })   stages .blackout/ and commits it, nothing else. Only ever run
//                                       because the user asked for it.
//
// git runs through child_process with argument arrays (never a shell string). Only commit hashes,
// dates and subjects are read from the log: no author names, no emails. Nothing outside .blackout/
// in the user's repo is read, staged or written.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { writeJsonAtomic } from "./util.mjs";

export const DIR = ".blackout";
export const FILES = ["city", "notes", "ledger"];
// .blackout/ and everything in it, except the ledger's lock, temp and backup files
const SPECS = [DIR, `:(exclude,glob)${DIR}/**/*.lock`, `:(exclude,glob)${DIR}/**/*.tmp`, `:(exclude,glob)${DIR}/**/*.bak`];

// ───────────── git ─────────────

function git(cwd, args, { input, ok = [0], env } = {}) {
  const r = spawnSync("git", args, {
    cwd,
    input,
    maxBuffer: 1 << 30,
    windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0", ...env },
  });
  if (r.error) throw new Error(r.error.code === "ENOENT" ? "git is not installed or not on PATH" : `git ${args[0]}: ${r.error.message}`);
  if (!ok.includes(r.status)) {
    const why = String(r.stderr || r.stdout).trim().split(/\r?\n/).filter(Boolean).slice(-3).join(" ");
    throw new Error(`git ${args[0]} failed${why ? `: ${why}` : ` (exit ${r.status})`}`);
  }
  return r;
}
const text = (r) => r.stdout.toString("utf8");

/** The repo, its .blackout/ folder, and that folder's path from the top of the work tree. */
function locate(repo) {
  const root = resolve(repo ?? process.env.BLACKOUT_REPO ?? process.cwd());
  const dir = join(root, DIR);
  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    throw new Error(`no ${DIR}/ folder in ${root}. Blackout writes it there (blackout analyze, or any command that files a rule).`);
  }
  const inside = git(root, ["rev-parse", "--is-inside-work-tree"], { ok: [0, 128] });
  if (inside.status !== 0 || text(inside).trim() !== "true") {
    throw new Error(`${root} is not in a git repository. Run git init there first; Blackout never does.`);
  }
  const prefix = text(git(root, ["rev-parse", "--show-prefix"])).trim(); // "" at the top, "pkg/" in a subfolder
  return { root, dir, rel: `${prefix}${DIR}` };
}

const hasCommits = (loc) => git(loc.root, ["rev-parse", "--verify", "--quiet", "HEAD"], { ok: [0, 1, 128] }).status === 0;

/** Read many `<rev>:<path>` blobs with one `git cat-file --batch`. null for a path missing at that rev. */
function catBlobs(root, specs) {
  if (!specs.length) return [];
  const buf = git(root, ["cat-file", "--batch"], { input: specs.join("\n") + "\n" }).stdout;
  const out = [];
  let i = 0;
  for (let k = 0; k < specs.length; k++) {
    const nl = buf.indexOf(10, i);
    if (nl < 0) throw new Error("git cat-file: output ended early");
    const head = buf.subarray(i, nl).toString("utf8");
    i = nl + 1;
    const m = /^([0-9a-f]{40,64}) (\w+) (\d+)$/.exec(head);
    if (!m) {
      out.push(null); // "<spec> missing": the file did not exist in that version
      continue;
    }
    const size = +m[3];
    out.push(m[2] === "blob" ? { oid: m[1], text: buf.subarray(i, i + size).toString("utf8") } : null);
    i += size + 1;
  }
  return out;
}

function parse(blob, warnings, where) {
  if (!blob) return null;
  try {
    return JSON.parse(blob.text);
  } catch {
    warnings.push(`${where} is not valid JSON`);
    return null;
  }
}

/** The three files as committed at `rev`. */
function readAt(loc, rev) {
  if (!hasCommits(loc)) return {};
  const blobs = catBlobs(loc.root, FILES.map((f) => `${rev}:${loc.rel}/${f}.json`));
  const out = {};
  FILES.forEach((f, i) => (out[f] = parse(blobs[i], [], f)));
  return out;
}

/** The three files as they are on disk now. */
function readWorking(loc) {
  const out = {};
  for (const f of FILES) {
    const file = join(loc.dir, `${f}.json`);
    try {
      out[f] = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
    } catch {
      out[f] = null;
    }
  }
  return out;
}

/** Changes in .blackout/ not yet committed (lock and temp files ignored). */
function pending(loc) {
  const st = text(git(loc.root, ["-c", "core.quotepath=off", "status", "--porcelain", "--untracked-files=all", "--", ...SPECS]));
  return st.split(/\r?\n/).filter(Boolean);
}

// ───────────── what changed between two versions ─────────────

const stable = (v) =>
  Array.isArray(v) ? `[${v.map(stable).join(",")}]`
  : v && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(",")}}`
  : JSON.stringify(v);

/** A rule's states between two versions, repeats collapsed: ["lit", "lost", "restored"]. */
function statePath(before, r) {
  const now = r.state ?? "lit";
  const hist = (Array.isArray(r.history) ? r.history : []).map((h) => h?.state).filter(Boolean);
  const steps = before
    ? [before.state ?? "lit", ...hist.slice((before.history ?? []).length), now]
    : [hist[0] ?? now, ...hist.slice(1), now];
  return steps.filter((s, i) => i === 0 || s !== steps[i - 1]);
}

/**
 * What changed from one version of { city, notes, ledger } to the next (CONTRACTS §2c `changes`),
 * plus context, violation and compaction counts. A ledger with a new session id is a fresh start:
 * its rules count as added.
 */
export function diffVersions(prev = {}, cur = {}) {
  const folders = (c) => new Set((c?.folders ?? []).map((f) => f?.path).filter(Boolean));
  const fa = folders(prev.city), fb = folders(cur.city);

  const fresh = !!(prev.ledger && cur.ledger && prev.ledger.session && cur.ledger.session && prev.ledger.session !== cur.ledger.session);
  const pl = fresh ? null : prev.ledger;
  const rulesOf = (l) => new Map((l?.rules ?? []).filter((r) => r?.id != null).map((r) => [String(r.id), r]));
  const ra = rulesOf(pl), rb = rulesOf(cur.ledger);
  const ruleStates = {};
  for (const [id, r] of rb) {
    const path = statePath(ra.get(id), r);
    if (path.length > 1) ruleStates[id] = path;
  }

  const na = prev.notes?.folders ?? {}, nb = cur.notes?.folders ?? {};
  const note = (n) => {
    if (!n || typeof n !== "object") return stable(n ?? null);
    const { updatedAt, by, ...rest } = n; // re-saving a note unchanged is not a change
    return stable(rest);
  };
  const notesChanged = [...new Set([...Object.keys(na), ...Object.keys(nb)])].filter((k) => note(na[k]) !== note(nb[k])).sort();

  const ca = new Set(pl?.context ?? []), cb = new Set(cur.ledger?.context ?? []);
  const since = (key) => (cur.ledger?.[key] ?? []).slice((pl?.[key] ?? []).length);

  return {
    buildingsAdded: [...fb].filter((p) => !fa.has(p)),
    buildingsRemoved: [...fa].filter((p) => !fb.has(p)),
    rulesAdded: [...rb.keys()].filter((id) => !ra.has(id)),
    rulesRemoved: [...ra.keys()].filter((id) => !rb.has(id)),
    ruleStates,
    notesChanged,
    contextAdded: [...cb].filter((f) => !ca.has(f)),
    contextRemoved: [...ca].filter((f) => !cb.has(f)),
    compactions: since("compactions").length,
    violations: since("violations").map((v) => ({ rule: v?.rule ?? null, note: v?.note ?? "" })),
    ...(fresh ? { newSession: true } : {}),
  };
}

const list = (xs, n = 3) => (xs.length <= n ? xs.join(" ") : `${xs.slice(0, n).join(" ")} +${xs.length - n}`);

/** One line for a change set: "+1 building (lib/env) · R1 lit→broken · notes lib/helpers". */
export function summarize(c) {
  if (!c) return "";
  const out = [];
  const many = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;
  if (c.buildingsAdded?.length) out.push(`+${many(c.buildingsAdded.length, "building")} (${list(c.buildingsAdded)})`);
  if (c.buildingsRemoved?.length) out.push(`-${many(c.buildingsRemoved.length, "building")} (${list(c.buildingsRemoved)})`);
  if (c.rulesAdded?.length) out.push(`filed ${list(c.rulesAdded, 6)}`);
  if (c.rulesRemoved?.length) out.push(`dropped ${list(c.rulesRemoved)}`);
  const states = Object.entries(c.ruleStates ?? {}).filter(([id, p]) => !(c.rulesAdded ?? []).includes(id) || p.length > 1);
  if (states.length) out.push(states.map(([id, p]) => `${id} ${p.join("→")}`).join(", "));
  if (c.compactions) out.push(many(c.compactions, "compaction"));
  if (c.violations?.length) out.push(`${many(c.violations.length, "violation")} (${c.violations.map((v) => v.rule).join(" ")})`);
  if (c.notesChanged?.length) out.push(`notes ${list(c.notesChanged)}`);
  if (c.contextAdded?.length) out.push(`+${many(c.contextAdded.length, "file")} in context`);
  return out.join(" · ");
}

// ───────────── reading the history ─────────────

/**
 * Every commit that changed .blackout/{city,notes,ledger}.json, oldest first:
 *   { versions: [{ sha, date, message, changes, data: { city, notes, ledger }, blobs, warnings }],
 *     uncommitted, commits }
 * `limit` keeps the most recent n. A repo with no commits has no versions.
 */
export function readHistory({ repo, limit } = {}) {
  const loc = locate(repo);
  const uncommitted = pending(loc).length > 0;
  if (!hasCommits(loc)) return { versions: [], uncommitted, commits: false, loc };

  const args = ["log", "--no-color", "--format=%H%x1f%h%x1f%aI%x1f%s%x1e"];
  if (limit > 0) args.push(`--max-count=${Math.floor(limit) + 1}`); // one more, to diff the first shown against
  args.push("--", ...FILES.map((f) => `${DIR}/${f}.json`));
  const commits = text(git(loc.root, args))
    .split("\x1e")
    .map((s) => s.replace(/^\s+/, ""))
    .filter(Boolean)
    .map((s) => {
      const [full, sha, date, message] = s.split("\x1f");
      return { full, sha, date, message: (message ?? "").trim() };
    })
    .reverse();

  const blobs = catBlobs(loc.root, commits.flatMap((c) => FILES.map((f) => `${c.full}:${loc.rel}/${f}.json`)));
  let prev = {};
  const versions = commits.map((c, i) => {
    const warnings = [];
    const data = {}, mine = {};
    FILES.forEach((f, k) => {
      mine[f] = blobs[i * FILES.length + k];
      data[f] = parse(mine[f], warnings, `${f}.json at ${c.sha}`);
    });
    const v = { sha: c.sha, date: c.date, message: c.message, changes: diffVersions(prev, data), data, blobs: mine };
    if (warnings.length) v.warnings = warnings;
    prev = data;
    return v;
  });
  // the extra oldest commit only served as the base of the first diff
  if (limit > 0 && versions.length > limit) versions.splice(0, versions.length - limit);
  return { versions, uncommitted, commits: true, loc };
}

/**
 * Write the history for the viewer: `out` (history.json) and, next to it, versions/<sha>/<file>.json.
 * A file unchanged since an earlier version points at that version's copy, so each blob is written once.
 * Stale versions/<sha>/ folders from an earlier export (holding only these files) are removed.
 */
export function exportHistory({ repo, out, limit } = {}) {
  if (!out) throw new Error("exportHistory: out (the history.json path) is required");
  const h = readHistory({ repo, limit });
  const file = resolve(out);
  const base = dirname(file);
  const written = new Map(); // blob oid → path relative to history.json
  const keep = new Set();
  const versions = h.versions.map((v) => {
    const entry = { sha: v.sha, date: v.date, message: v.message, changes: v.changes };
    for (const f of FILES) {
      const blob = v.blobs[f];
      if (!blob || v.data[f] == null) {
        entry[f] = null;
        continue;
      }
      if (!written.has(blob.oid)) {
        const rel = `versions/${v.sha}/${f}.json`;
        mkdirSync(join(base, "versions", v.sha), { recursive: true });
        writeFileSync(join(base, rel), blob.text.endsWith("\n") ? blob.text : blob.text + "\n");
        written.set(blob.oid, rel);
        keep.add(v.sha);
      }
      entry[f] = written.get(blob.oid);
    }
    if (v.warnings) entry.warnings = v.warnings;
    return entry;
  });
  pruneVersions(join(base, "versions"), keep);
  const doc = { versions, uncommitted: h.uncommitted };
  writeJsonAtomic(file, doc);
  return { file, versions: versions.length, files: written.size, uncommitted: h.uncommitted, history: doc };
}

function pruneVersions(dir, keep) {
  if (!existsSync(dir)) return;
  const ours = new Set(FILES.map((f) => `${f}.json`));
  for (const name of readdirSync(dir)) {
    if (keep.has(name) || !/^[0-9a-f]{4,64}$/.test(name)) continue;
    const sub = join(dir, name);
    try {
      if (!statSync(sub).isDirectory()) continue;
      if (readdirSync(sub).every((f) => ours.has(f))) rmSync(sub, { recursive: true, force: true });
    } catch {}
  }
}

// ───────────── committing a version ─────────────

/**
 * Stage .blackout/ and commit it, and nothing else: other staged or unstaged changes in the repo are
 * left exactly as they were (the commit is limited to .blackout/ with --only). The default message
 * says what changed since the last version. `date` (ISO) pins the commit's dates, for reproducible demos.
 * Returns { committed, sha, message, changes } or { committed: false, reason }.
 */
export function snapshot({ repo, message, date } = {}) {
  const loc = locate(repo);
  if (!pending(loc).length) {
    const ignored = git(loc.root, ["check-ignore", "-q", "--", DIR], { ok: [0, 1, 128] }).status === 0;
    if (ignored) throw new Error(`${DIR}/ is ignored by .gitignore. Un-ignore it to version the map.`);
    return { committed: false, reason: `nothing to commit: ${DIR}/ has not changed since the last snapshot` };
  }
  const changes = diffVersions(readAt(loc, "HEAD"), readWorking(loc));
  const msg = String(message ?? "").trim() || `Blackout map: ${summarize(changes) || "snapshot"}`;
  const env = date ? { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : {};
  git(loc.root, ["add", "--all", "--", ...SPECS]);
  git(loc.root, ["commit", "--quiet", "--only", "-m", msg, "--", ...SPECS], { env });
  const sha = text(git(loc.root, ["rev-parse", "--short", "HEAD"])).trim();
  return { committed: true, sha, message: msg, changes };
}
