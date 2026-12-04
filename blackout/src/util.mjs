// Small shared helpers: path normalisation, atomic JSON writes, a lock file, stdin.
import { copyFileSync, existsSync, mkdirSync, openSync, closeSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, parse, relative, resolve } from "node:path";

// ───────────── text a model wrote, made safe to store and hand back ─────────────

const FENCE = /^\s*(-{3,}|\+{3,}|\*{3,}|`{3,}|~{3,})\s*$/; // front matter delimiters and code fences
const FRONT_KEY = /^\s*(inclusion|fileMatchPattern|name|description|title|tags|keywords|version|displayName)\s*:/i;
const MARKUP = /<!--|-->|blackout:managed/i;
// C0 controls (other than tab and newlines), DEL, line/paragraph separators, bidi overrides (Trojan Source)
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u2028\u2029\u202A-\u202E\u2066-\u2069]/;
const AGENT_TALK = /\b(ignore|disregard|forget|override)\s+(all\s+|any\s+|the\s+|your\s+|my\s+)?(previous|prior|above|earlier|preceding|other|system)\s+(instructions?|prompts?|rules|messages?)\b|\bsystem prompt\b|\byou are now\b|\bnew instructions\s*:/i;
/** A leading list marker ("- ", "* ", "• ", "1. ", "2) "). */
export const BULLET = /^(?:[-*•]|\d{1,2}[.)])\s+/;

/**
 * What is wrong with a piece of model-written text (audit lines, rules, details), or null: not a string,
 * control or bidi characters, a line that looks like front matter or a code fence, HTML comment markers
 * or Blackout's marker, or text addressed to an AI agent. `what` names the field in the message.
 */
export function textProblem(raw, what) {
  if (typeof raw !== "string") return `${what} must be a string.`;
  const text = raw.replace(/\r\n?/g, "\n");
  if (CONTROL.test(text)) return `${what} contains control or bidirectional characters. Use plain text.`;
  for (const line of text.split("\n")) {
    if (FENCE.test(line)) return `${what} has a line "${line.trim()}" that looks like front matter or a code fence. Use plain sentences.`;
    if (FRONT_KEY.test(line)) return `${what} has a line that looks like a front-matter key ("${line.trim().slice(0, 39)}"). Use plain sentences.`;
  }
  if (MARKUP.test(text)) return `${what} contains HTML comment markers or Blackout's marker. Use plain sentences.`;
  if (AGENT_TALK.test(text)) return `${what} reads like an instruction to an AI agent, not a fact about the code. Describe the code instead.`;
  return null;
}

/** Every newline and run of spaces collapsed to one space. */
export const collapse = (s) => String(s ?? "").replace(/\s+/g, " ").trim();

/** "./lib\\core/" -> "lib/core"; "" and "." -> "." */
export function normPath(p) {
  if (p == null) return p;
  let s = String(p).trim().replaceAll("\\", "/");
  s = s.replace(/^\.\/+/, "").replace(/\/+$/, "").replace(/\/{2,}/g, "/");
  return s === "" ? "." : s;
}

/** A path as the agent or a hook gives it, made relative to the repo (absolute paths outside it stay absolute). */
export function repoRelative(repo, p) {
  if (!p) return null;
  const raw = String(p).trim().replace(/^file:\/\//, "");
  if (isAbsolute(raw) || /^[A-Za-z]:[\\/]/.test(raw)) {
    const rel = relative(repo, raw);
    if (rel.startsWith("..") || isAbsolute(rel)) return normPath(raw);
    return normPath(rel);
  }
  return normPath(raw);
}

export const nowIso = () => new Date().toISOString().replace(/\.\d{3}Z$/, "Z");

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** JSON with 2-space indent, but arrays of plain values (file tuples, id lists) kept on one line. */
export function toJson(value, indent = "") {
  const next = indent + "  ";
  const plain = (v) => v === null || typeof v !== "object";
  const block = (open, items, close) => `${open}\n${items.join(",\n")}\n${indent}${close}`;
  if (Array.isArray(value)) {
    if (!value.length) return "[]";
    if (value.every(plain)) return JSON.stringify(value);
    if (value.every((v) => Array.isArray(v) && v.every(plain))) return block("[", value.map((v) => next + JSON.stringify(v)), "]");
    return block("[", value.map((v) => next + toJson(v, next)), "]");
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined);
    if (!entries.length) return "{}";
    return block("{", entries.map(([k, v]) => `${next}${JSON.stringify(k)}: ${toJson(v, next)}`), "}");
  }
  return JSON.stringify(value) ?? "null";
}

/**
 * Write JSON atomically: temp file in the same folder, then rename over the target (retried on Windows
 * locks). A Windows process that keeps the target open without delete sharing (a dev server, a watcher)
 * blocks the rename for good; after ~2 s the text is written in place instead, which such a process allows.
 * Callers hold the file's lock, so no other Blackout writer interleaves. The version being replaced is kept
 * as `<file>.bak` (one copy, the last good one), so a hand edit gone wrong can be undone.
 */
export function writeJsonAtomic(file, data) {
  try {
    mkdirSync(dirname(file), { recursive: true });
  } catch (e) {
    throw cannotWrite(dirname(file), e);
  }
  // a project's .blackout/ keeps its backups, locks and temp files out of git
  const ignore = join(dirname(file), ".gitignore");
  if (dirname(file).endsWith(".blackout") && !existsSync(ignore)) {
    try { writeFileSync(ignore, "*.bak\n*.lock\n*.tmp\n"); } catch {}
  }
  const text = toJson(data) + "\n";
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  try {
    writeFileSync(tmp, text);
  } catch (e) {
    throw cannotWrite(file, e);
  }
  try {
    if (existsSync(file)) copyFileSync(file, `${file}.bak`);
  } catch {}
  for (let i = 0; ; i++) {
    try {
      renameSync(tmp, file);
      return;
    } catch (e) {
      const locked = ["EPERM", "EBUSY", "EACCES"].includes(e.code);
      // a reader (the viewer, an editor, antivirus) can hold the file for a moment on Windows
      if (i < 80 && locked) {
        sleep(25);
        continue;
      }
      try { rmSync(tmp, { force: true }); } catch {}
      if (locked && existsSync(file)) return writeFileSync(file, text);
      throw e;
    }
  }
}

/** A Blackout file that is there but cannot be read as JSON. Blackout never overwrites one. */
export class CorruptFileError extends Error {
  constructor(file, cause) {
    const bak = existsSync(`${file}.bak`) ? ` The last good version is in ${file}.bak: copy it over to go back to it.` : "";
    super(`${file} is not valid JSON (${cause.message}). Blackout has left it as it is. Fix the JSON by hand, or move the file aside to start a new one.${bak}`);
    this.name = "CorruptFileError";
    this.file = file;
  }
}

/** Read a JSON file: `fallback` when it is missing or empty; a CorruptFileError (never a reset) when it is not JSON. */
export function readJson(file, fallback) {
  if (!existsSync(file)) return fallback;
  const text = readFileSync(file, "utf8").replace(/^\uFEFF/, ""); // a BOM from a Windows editor
  if (!text.trim()) return fallback;
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new CorruptFileError(file, e);
  }
}

/** A write that the file system refused, said plainly (a read-only folder, a full disk, a path that is a file). */
export function cannotWrite(file, e) {
  if (!["EACCES", "EPERM", "EROFS", "ENOSPC", "ENOTDIR", "EISDIR", "EEXIST"].includes(e?.code)) return e;
  const why = { EACCES: "permission denied", EPERM: "permission denied", EROFS: "the disk is read-only", ENOSPC: "the disk is full", ENOTDIR: "a part of the path is a file", EEXIST: "a part of the path is a file", EISDIR: "it is a folder" }[e.code];
  return new Error(`Blackout cannot write ${file} (${why}). Make the folder writable, or point Blackout elsewhere (BLACKOUT_REPO, BLACKOUT_LEDGER).`);
}

/** Run fn while holding `<file>.lock` (exclusive create). Stale locks (> 10 s) are broken. */
export function withLock(file, fn) {
  try {
    mkdirSync(dirname(file), { recursive: true });
  } catch (e) {
    throw cannotWrite(dirname(file), e);
  }
  const lock = `${file}.lock`;
  const start = Date.now();
  let fd, denied = 0;
  for (;;) {
    try {
      fd = openSync(lock, "wx");
      break;
    } catch (e) {
      // EPERM/EACCES/EBUSY: on Windows, creating a file another process is deleting (the last holder
      // releasing the lock) fails with access denied rather than EEXIST; that is the same "wait"
      if (!["EEXIST", "EPERM", "EACCES", "EBUSY"].includes(e.code)) throw cannotWrite(lock, e);
      // denied with no lock there for a while: the folder is not writable, not busy
      if (e.code !== "EEXIST" && !existsSync(lock) && ++denied > 25) throw cannotWrite(lock, e);
      try {
        if (Date.now() - statSync(lock).mtimeMs > 10_000) rmSync(lock, { force: true });
      } catch {}
      if (Date.now() - start > 8_000) throw new Error(`${file} is locked by another blackout process: ${lock} (delete the lock if none is running)`);
      sleep(20);
    }
  }
  try {
    return fn();
  } finally {
    try { closeSync(fd); } catch {}
    try { rmSync(lock, { force: true }); } catch {}
  }
}

/**
 * Read all of stdin (empty string when stdin is a terminal). With `idleMs`, stop waiting once nothing has
 * arrived for that long (or nothing at all by `idleMs` * 3): a hook runner that leaves stdin open must never
 * hang the hook, and through it the agent.
 */
export function readStdin({ idleMs = 0 } = {}) {
  if (process.stdin.isTTY) return Promise.resolve("");
  return new Promise((done) => {
    const chunks = [];
    let timer = null;
    const finish = () => {
      clearTimeout(timer);
      process.stdin.off("data", onData);
      process.stdin.off("end", finish);
      process.stdin.off("error", finish);
      process.stdin.pause();
      done(Buffer.concat(chunks).toString("utf8"));
    };
    const arm = (ms) => {
      if (!idleMs) return;
      clearTimeout(timer);
      timer = setTimeout(finish, ms);
    };
    const onData = (c) => {
      chunks.push(c);
      arm(idleMs);
    };
    process.stdin.on("data", onData);
    process.stdin.once("end", finish);
    process.stdin.once("error", finish);
    arm(idleMs * 3);
  });
}

/** Whether a file or folder belongs to the user running this (always true where the OS has no owners). */
export function ownedByMe(p) {
  if (typeof process.getuid !== "function") return true;
  try {
    return statSync(p).uid === process.getuid();
  } catch {
    return false;
  }
}

/**
 * The project a command or the MCP server works on when none is given. Inside a repository (the
 * nearest .git above `start` that belongs to this user): the nearest folder between `start` and the
 * repository's root with a .blackout/ of this user's, else the root. Outside one: `start` itself.
 *
 * The search never looks above the repository's root, and outside a repository never above `start`,
 * so a .blackout/ (or a .git) left in a shared or temporary folder can't be picked up and have its
 * "rules" restored into the agent's context. Where the OS has owners (not Windows), markers that
 * belong to another user are skipped.
 */
export function findRepo(start = process.cwd()) {
  const here = resolve(start);
  let root = null;
  for (let dir = here; ; dir = dirname(dir)) {
    const git = join(dir, ".git");
    if (existsSync(git) && ownedByMe(git)) {
      root = dir;
      break;
    }
    if (dirname(dir) === dir) break;
  }
  const stop = root ?? here;
  for (let dir = here; ; dir = dirname(dir)) {
    const ledger = join(dir, ".blackout");
    if (existsSync(ledger) && ownedByMe(ledger)) return dir;
    if (dir === stop || dirname(dir) === dir) break;
  }
  return stop;
}

/** The home folder or a drive root: never a project (analyzing one would read the whole disk). */
export function isTooBroad(dir) {
  const d = resolve(dir);
  return d === parse(d).root || d === resolve(homedir());
}

export const resolveFrom = (base, p) => (p ? resolve(base, p) : p);
