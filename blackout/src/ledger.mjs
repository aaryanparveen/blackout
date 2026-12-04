// The ledger: the rules the developer gave the agent, each filed under the folder it governs.
// Schema: design/CONTRACTS.md §1 (ledger.json). Every write is locked and atomic.
import { existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { analyze, isCode, saveCity } from "./analyze.mjs";
import { classify, similarity } from "./text.mjs";
import { conflicts } from "./conflicts.mjs";
import { findRepo, normPath, nowIso, ownedByMe, readJson, repoRelative, withLock, writeJsonAtomic } from "./util.mjs";
import { groupedLines, isConfirmed, isModelSource, splitByTrust } from "./trust.mjs";

export const STATES = ["lit", "weak", "lost", "broken", "restored"];
const CONTEXT_MAX = 24;

// ───────────── where things live ─────────────

/**
 * Resolve the repo, ledger and city paths.
 *   repo:   opts.repo | $BLACKOUT_REPO | the nearest folder up from cwd with .blackout/, else with .git, else cwd
 *   ledger: opts.ledger | $BLACKOUT_LEDGER | <repo>/.blackout/ledger.json
 *   city:   opts.city | $BLACKOUT_CITY | <repo>/.blackout/city.json (generated on first use if missing)
 *   notes:  opts.notes | $BLACKOUT_NOTES | <repo>/.blackout/notes.json (folder notes, see notes.mjs)
 */
export function paths(opts = {}) {
  const env = opts.env ?? process.env;
  const repo = resolve(opts.repo ?? env.BLACKOUT_REPO ?? findRepo(opts.cwd ?? process.cwd()));
  // a ledger folder that belongs to another user is never read or written (where the OS has owners)
  const own = join(repo, ".blackout");
  if (existsSync(own) && !ownedByMe(own)) throw new Error(`${own} belongs to another user; refusing to use it.`);
  const ledger = resolve(repo, opts.ledger ?? env.BLACKOUT_LEDGER ?? join(".blackout", "ledger.json"));
  const city = resolve(repo, opts.city ?? env.BLACKOUT_CITY ?? join(".blackout", "city.json"));
  const notes = resolve(repo, opts.notes ?? env.BLACKOUT_NOTES ?? join(".blackout", "notes.json"));
  return { repo, ledger, city, notes };
}

export function emptyLedger() {
  const at = nowIso();
  return { session: at, rules: [], context: [], compactions: [], violations: [], updatedAt: at };
}

export function readLedger(file) {
  const l = readJson(file, null) ?? emptyLedger();
  l.rules ??= [];
  l.context ??= [];
  l.compactions ??= [];
  l.violations ??= [];
  return l;
}

/** Read-modify-write under the lock. fn(ledger) returns the result; the ledger is saved afterwards. */
export function updateLedger(file, fn) {
  return withLock(file, () => {
    const l = readLedger(file);
    const result = fn(l);
    l.updatedAt = nowIso();
    writeJsonAtomic(file, l);
    return result;
  });
}

// ───────────── the city (for filing rules into buildings) ─────────────

const cityCache = new Map();

/** Load city.json; if it does not exist, analyze the repo and write it there. */
export function loadCity(p, { write = true } = {}) {
  if (cityCache.has(p.city)) {
    const c = cityCache.get(p.city);
    if (existsSync(p.city) && c.mtime === mtimeOf(p.city)) return c.city;
  }
  let city = readJson(p.city, null);
  if (!city) {
    city = analyze(p.repo, {});
    if (write) {
      try {
        city = saveCity(p.city, city); // plots, rev and updatedAt (CONTRACTS 2e)
      } catch {}
    }
  }
  cityCache.set(p.city, { city, mtime: mtimeOf(p.city) });
  return city;
}
const mtimeOf = (f) => {
  try {
    const st = statSync(f);
    return `${st.mtimeMs}:${st.size}`;
  } catch {
    return null;
  }
};

/** The building a folder/file path belongs to: exact folder, else the deepest folder above it. */
export function buildingFor(city, path) {
  const p = normPath(path);
  const set = new Set(city.folders.map((f) => f.path));
  if (set.has(p)) return p;
  for (let d = p; d.includes("/"); ) {
    d = d.slice(0, d.lastIndexOf("/"));
    if (set.has(d)) return d;
  }
  return set.has(".") ? "." : null;
}

/** The repo root's building: "." if the city has one, else the front door (slot building 1), else the shallowest folder. */
export function rootBuilding(city) {
  if (city.folders.some((f) => f.path === ".")) return ".";
  const door = city.folders.find((f) => f.slot === "building 1");
  if (door) return door.path;
  return [...city.folders].sort((a, b) => a.path.split("/").length - b.path.split("/").length || (a.path < b.path ? -1 : 1))[0]?.path ?? ".";
}

const stemOf = (name) => name.split("/").at(-1).split(".")[0].toLowerCase();
const singular = (w) => w.toLowerCase().replace(/ies$/, "y").replace(/(?<!s)s$/, "");
const NOT_NAMES = new Set(["index", "main", "readme", "package", "test", "tests", "spec", "types", "init", "__init__", "mod", "lib", "src", "app", "data", "the", "and", "new", "all", "get", "set", "use"]);

const NOT_SOURCE = new Set(["tests", "docs", "examples", "sandbox", "scripts", "data", "repo"]);

/** Stems of source files and names of source folders: words that name code, so they count as key terms. */
export function cityNames(city) {
  const names = new Set();
  for (const f of city?.folders ?? []) {
    if (NOT_SOURCE.has(f.role)) continue;
    for (const s of f.path.split("/")) if (s.length >= 3 && !NOT_NAMES.has(s.toLowerCase())) names.add(s.toLowerCase());
    for (const [n] of f.files) {
      if (!isCode(n)) continue;
      const s = stemOf(n);
      if (s.length >= 3 && !NOT_NAMES.has(s)) names.add(s);
    }
  }
  return names;
}

/**
 * Infer the folder a rule governs from the files and the text.
 * Each name in the text votes for the buildings it matches: a folder path 10, a file path 10, a file
 * name with extension 6, a folder name 4, a file stem 3. A vote is split between the buildings it
 * matches, keeping only source folders when one matches (or only test/docs folders when the text
 * talks about tests/docs). Best score >= 2.5 wins; otherwise the repo root.
 */
export function inferFolder(city, text, files = []) {
  if (files?.length) {
    const votes = new Map();
    for (const f of files) {
      const b = buildingFor(city, f);
      if (b) votes.set(b, (votes.get(b) ?? 0) + 1);
    }
    const best = [...votes].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0];
    if (best) return { folder: best[0], how: `files: ${files.join(", ")}` };
  }
  const folders = city.folders;
  const roleOf = new Map(folders.map((f) => [f.path, f.role]));
  const talks = {
    tests: /\b(tests?|specs?|testing)\b/i.test(text),
    docs: /\b(docs?|documentation|readme)\b/i.test(text),
    examples: /\b(examples?|sandbox|scripts?|demo)\b/i.test(text),
  };
  const offTopic = (p) => {
    const r = roleOf.get(p);
    if (r === "tests") return !talks.tests;
    if (r === "docs") return !talks.docs;
    if (["examples", "sandbox", "scripts"].includes(r)) return !talks.examples;
    return false;
  };
  // a rule about tests prefers test folders; otherwise source folders win over tests/docs/examples
  const prefer = talks.tests ? (p) => roleOf.get(p) === "tests" : talks.docs ? (p) => roleOf.get(p) === "docs" : (p) => !offTopic(p);
  const score = new Map();
  const why = new Map();
  const add = (paths, pts, reason) => {
    let ps = [...new Set(paths)];
    if (!ps.length) return;
    const preferred = ps.filter(prefer);
    if (preferred.length) ps = preferred;
    else if (ps.every(offTopic)) pts /= 2;
    for (const p of ps) {
      score.set(p, (score.get(p) ?? 0) + pts / ps.length);
      if (!why.has(p)) why.set(p, reason);
    }
  };
  const fullFiles = [];
  for (const f of folders) for (const [n] of f.files) fullFiles.push({ folder: f.path, full: f.path === "." ? n : `${f.path}/${n}`, name: n.split("/").at(-1), stem: stemOf(n) });
  // a Windows path in the text (lib\core\Axios.js) is the same path as lib/core/Axios.js
  const raw = String(text).replace(/(?<=[\w.])\\(?=[\w.])/g, "/").match(/[A-Za-z0-9_@.\-\/]+/g) ?? [];
  const seen = new Set();
  for (let tok of raw) {
    tok = tok.replace(/^[./]+(?=\w)/, "").replace(/[.,;:)]+$/, "").replace(/\/$/, "");
    if (!tok || seen.has(tok.toLowerCase())) continue;
    seen.add(tok.toLowerCase());
    const low = tok.toLowerCase();
    if (tok.includes("/")) {
      const exact = folders.filter((f) => f.path.toLowerCase() === low).map((f) => f.path);
      if (exact.length) { add(exact, 10, `"${tok}" names the folder`); continue; }
      const file = fullFiles.filter((f) => f.full.toLowerCase() === low);
      if (file.length) { add(file.map((f) => f.folder), 10, `"${tok}" is a file there`); continue; }
      const tailF = folders.filter((f) => f.path.toLowerCase().endsWith("/" + low)).map((f) => f.path);
      if (tailF.length) { add(tailF, 8, `"${tok}" names the folder`); continue; }
      const tail = fullFiles.filter((f) => f.full.toLowerCase().endsWith("/" + low));
      if (tail.length) { add([...new Set(tail.map((f) => f.folder))], 8, `"${tok}" is a file there`); continue; }
      const inner = buildingFor(city, tok);
      if (inner && inner !== ".") { add([inner], 6, `"${tok}" is inside it`); continue; }
    }
    if (/\.\w{1,5}$/.test(tok)) {
      const byName = fullFiles.filter((f) => f.name.toLowerCase() === low);
      if (byName.length) { add([...new Set(byName.map((f) => f.folder))], 6, `"${tok}" is a file there`); continue; }
    }
    const word = low.replace(/\(\)$/, "").split(".").at(-1);
    if (word.length < 3 || NOT_NAMES.has(word)) continue;
    const byFolder = folders.filter((f) => singular(f.path.split("/").at(-1)) === singular(word)).map((f) => f.path);
    add(byFolder, 4, `"${tok}" names the folder`);
    const ident = low.replace(/\(\)$/, "");
    const byStem = [...new Set(fullFiles.filter((f) => f.stem === ident || f.stem === word || singular(f.stem) === singular(word)).map((f) => f.folder))];
    add(byStem, 3, `"${tok}" matches a file there`);
  }
  const slotRank = (p) => (folders.find((f) => f.path === p)?.slot ? 0 : 1);
  const ranked = [...score].sort((a, b) => b[1] - a[1] || slotRank(a[0]) - slotRank(b[0]) || a[0].length - b[0].length || (a[0] < b[0] ? -1 : 1));
  if (ranked.length && ranked[0][1] >= 2.5) return { folder: ranked[0][0], how: why.get(ranked[0][0]) };
  return { folder: rootBuilding(city), how: "no folder or file named; filed at the repo root" };
}

/** Normalise a folder argument to a building path ("core" -> "lib/core", "lib/core/Axios.js" -> "lib/core"). */
export function resolveFolder(city, folder) {
  const p = normPath(folder);
  if (p === "." || p === "/") return { folder: rootBuilding(city), how: "given: repo root" };
  if (city.folders.some((f) => f.path === p)) return { folder: p, how: "given" };
  const byName = city.folders.filter((f) => f.path.split("/").at(-1) === p.split("/").at(-1) && f.path.endsWith(p));
  if (byName.length) return { folder: byName.sort((a, b) => (a.slot ? 0 : 1) - (b.slot ? 0 : 1) || a.path.length - b.path.length)[0].path, how: `given "${folder}"` };
  const inside = buildingFor(city, p);
  if (inside && inside !== ".") return { folder: inside, how: `given "${folder}", which is inside it` };
  const guess = inferFolder(city, p);
  if (guess.how.startsWith("no folder")) return { folder: p, how: `given "${folder}" (not a building in the city yet)` };
  return { folder: guess.folder, how: `given "${folder}": ${guess.how}` };
}

export function describeBuilding(city, folder) {
  const f = city.folders.find((x) => x.path === folder);
  if (!f) return { building: null, kind: "none" };
  const plot = Number.isInteger(f.plot) ? { plot: f.plot } : {};
  return f.slot ? { building: f.slot, kind: "hero", ...plot } : { building: `district: ${f.path}`, kind: "district", ...plot };
}

// ───────────── operations ─────────────

// The next rule id. Never reuses one: record_audit removes old compaction rules, and their ids may still
// appear in compactions, violations or git history. `lastRuleNumber` keeps the highest ever issued.
const ruleNumber = (id) => +String(id ?? "").replace(/\D/g, "") || 0;
const nextId = (l) => {
  let m = l.lastRuleNumber ?? 0;
  for (const r of l.rules) m = Math.max(m, ruleNumber(r.id));
  for (const c of l.compactions ?? []) for (const k of ["kept", "weak", "lost", "restored"]) for (const id of c[k] ?? []) m = Math.max(m, ruleNumber(id));
  for (const v of l.violations ?? []) m = Math.max(m, ruleNumber(v.rule));
  l.lastRuleNumber = m + 1;
  return `R${m + 1}`;
};
const setState = (rule, state, at, via, note) => {
  rule.state = state; // weakKeep stays until the next compaction check: it shows what the last one kept
  rule.history.push({ at, state, via, ...(note ? { note } : {}) });
};

const confirmRule = (r, at, by) => {
  r.confirmed = true;
  r.confirmedAt = at;
  r.confirmedBy = by;
};

/**
 * File a rule. Returns { id, folder, building, how, duplicate, confirmed }.
 *   source  "cli", "hook:prompt-submit", "demo": the user's own words, confirmed.
 *           "mcp", "agent", "audit": written by a model, unconfirmed until the user confirms it.
 *   kind    "user" (default) or "compaction" (a fact the audit wants kept; always labelled as the audit's)
 * Filing a rule that is already in the ledger from a user source confirms it.
 */
export function remember(p, { text, folder, files, source = "agent", kind = "user", hash }) {
  text = String(text ?? "").trim();
  if (!text) throw new Error("remember: text is required");
  if (!["user", "compaction"].includes(kind)) throw new Error(`remember: kind must be "user" or "compaction", not "${kind}"`);
  const city = loadCity(p);
  const rel = (files ?? []).map((f) => repoRelative(p.repo, f)).filter(Boolean);
  const placed = folder ? resolveFolder(city, folder) : inferFolder(city, text, rel);
  const fromUser = !isModelSource(source);
  return updateLedger(p.ledger, (l) => {
    // only within one kind: a re-audit replaces audit facts, and would take a merged user rule with it
    const dup = l.rules.find((r) => (r.kind ?? "user") === kind && similarity(r.text, text) >= 0.8);
    if (dup) {
      if (fromUser && !isConfirmed(dup)) confirmRule(dup, nowIso(), source);
      return { id: dup.id, folder: dup.folder, ...describeBuilding(city, dup.folder), how: "already in the ledger", duplicate: true, text: dup.text, confirmed: isConfirmed(dup) };
    }
    const at = nowIso();
    const rule = {
      id: nextId(l), folder: placed.folder, text, kind, state: "lit", weakKeep: [], createdAt: at,
      history: [{ at, state: "lit", via: "remember" }], source, confirmed: fromUser && kind === "user",
    };
    if (rel.length) rule.files = rel;
    if (hash) rule.hash = String(hash);
    l.rules.push(rule);
    l.conflicts = conflicts(l, { city }); // the viewer's red string (CONTRACTS §2f); a heuristic
    const clash = l.conflicts.filter((c) => c.a === rule.id || c.b === rule.id);
    return { id: rule.id, folder: rule.folder, ...describeBuilding(city, rule.folder), how: placed.how, duplicate: false, text, confirmed: rule.confirmed, ...(clash.length ? { conflicts: clash } : {}) };
  });
}

/** The user confirms rules a model filed (`blackout confirm R3 R5`). Returns { confirmed, already, unknown }. */
export function confirm(p, { ids, by = "cli" }) {
  const want = (ids ?? []).map((i) => `R${String(i).replace(/\D/g, "")}`);
  if (!want.length) throw new Error("confirm: give rule ids, e.g. R3");
  return updateLedger(p.ledger, (l) => {
    const at = nowIso();
    const out = { confirmed: [], already: [], unknown: [] };
    for (const id of want) {
      const r = l.rules.find((x) => x.id.toUpperCase() === id.toUpperCase());
      if (!r) out.unknown.push(id);
      else if (isConfirmed(r)) out.already.push(r.id);
      else {
        confirmRule(r, at, by);
        out.confirmed.push(r.id);
      }
    }
    return out;
  });
}

/**
 * Confirm the unconfirmed rules the user just said in a prompt: the rule's words appear in it, or one
 * of its sentences matches the rule (similarity >= 0.8). Returns the ids confirmed.
 */
export function confirmSeen(p, prompt) {
  const said = String(prompt ?? "");
  if (!said.trim()) return [];
  const flat = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const whole = ` ${flat(said)} `;
  const parts = said.split(/(?<=[.!?;])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
  const l0 = readLedger(p.ledger);
  if (!l0.rules.some((r) => !isConfirmed(r))) return [];
  return updateLedger(p.ledger, (l) => {
    const at = nowIso();
    const ids = [];
    for (const r of l.rules) {
      if (isConfirmed(r) || r.kind === "compaction") continue; // audit facts: only `blackout confirm` confirms them
      const t = flat(r.text);
      if ((t && whole.includes(` ${t} `)) || parts.some((s) => similarity(r.text, s) >= 0.8)) {
        confirmRule(r, at, "hook:prompt-submit");
        ids.push(r.id);
      }
    }
    return ids;
  });
}

/** Mark files as in the agent's context (most recent first, capped). replace: set exactly these. */
export function touch(p, { files, replace = false }) {
  const rel = (Array.isArray(files) ? files : [files]).map((f) => repoRelative(p.repo, f)).filter((f) => f && f !== ".");
  return updateLedger(p.ledger, (l) => {
    const next = replace ? [...new Set(rel)] : [...new Set([...rel, ...l.context])];
    l.context = next.slice(0, CONTEXT_MAX);
    return { context: l.context };
  });
}

/** Compare a compaction summary with the ledger. Records a compaction entry and updates rule states. */
export function check(p, { summary }) {
  summary = String(summary ?? "");
  if (!summary.trim()) throw new Error("check: summary text is required");
  let names;
  let city = null;
  try {
    city = loadCity(p);
    names = cityNames(city);
  } catch {
    names = new Set();
  }
  return updateLedger(p.ledger, (l) => {
    const at = nowIso();
    const entry = { at, kept: [], weak: [], lost: [], restored: [], summaryChars: summary.length, details: {} };
    // audit facts only for the folders in context: a summary owes nothing to folders the session never
    // touched, and a big repo has hundreds of them (they keep their state and are listed as skipped)
    const here = new Set(city ? l.context.map((f) => buildingFor(city, f)).filter(Boolean) : []);
    const skipped = l.rules.filter((r) => r.kind === "compaction" && !here.has(r.folder)).map((r) => r.id);
    if (skipped.length) entry.skipped = skipped;
    for (const r of l.rules) {
      if (skipped.includes(r.id)) continue;
      const c = classify(r.text, summary, { names });
      entry[c.state].push(r.id);
      entry.details[r.id] = { overlap: c.overlap, missing: c.missing, matched: c.window };
      r.weakKeep = c.weakKeep;
      if (c.state === "kept") {
        if (r.state !== "broken" && r.state !== "lit") setState(r, "lit", at, "compaction");
      } else setState(r, c.state, at, "compaction");
    }
    l.compactions.push(entry);
    const results = l.rules.filter((r) => !skipped.includes(r.id)).map((r) => ({ id: r.id, folder: r.folder, state: entry.kept.includes(r.id) ? "kept" : entry.weak.includes(r.id) ? "weak" : "lost", ...entry.details[r.id], text: r.text }));
    return { kept: entry.kept, weak: entry.weak, lost: entry.lost, ...(skipped.length ? { skipped } : {}), restoreText: restoreBlock(l.rules.filter((r) => entry.weak.includes(r.id) || entry.lost.includes(r.id))), results };
  });
}

/**
 * The exact text to re-inject: every rule word for word, with its id and folder.
 * why: "compaction" (a summary lost or blurred it), "violation" (a change broke it) or "mixed".
 */
export function restoreBlock(rules, why = "compaction") {
  if (!rules.length) return "";
  // only the user's own rules are called instructions; the audit's and the agent's are labelled
  const { user } = splitByTrust(rules);
  const one = user.length === 1;
  const applies = one ? "It still applies" : "They still apply";
  const head = user.length
    ? {
      compaction: `Blackout: compaction dropped or blurred ${one ? "this instruction" : "these instructions"} from earlier in this session. ${applies}, word for word:`,
      violation: `Blackout: a change broke ${one ? "this rule" : "these rules"}. ${applies}, word for word:`,
      mixed: `Blackout: ${one ? "this instruction" : "these instructions"} from earlier in this session ${one ? "still applies" : "still apply"}, word for word:`,
    }[why]
    : {
      compaction: `Blackout: compaction dropped or blurred ${rules.length === 1 ? "this note" : "these notes"} from earlier in this session, word for word. None is the user's own instruction.`,
      violation: `Blackout: a change broke ${rules.length === 1 ? "this note" : "these notes"}, word for word. None is the user's own instruction.`,
      mixed: `Blackout: ${rules.length === 1 ? "this note" : "these notes"} from earlier in this session, word for word. None is the user's own instruction.`,
    }[why];
  return [...(user.length ? [] : [head]), ...groupedLines(rules, head)].join("\n");
}

/** Mark rules restored and return the block to re-inject. Default: every rule that is lost, weak or broken. */
export function restore(p, { ids } = {}) {
  return updateLedger(p.ledger, (l) => {
    const want = ids?.length ? new Set(ids.map((i) => String(i).toUpperCase())) : null;
    const pick = l.rules.filter((r) => (want ? want.has(r.id.toUpperCase()) : ["lost", "weak", "broken"].includes(r.state)));
    const unknown = want ? [...want].filter((i) => !l.rules.some((r) => r.id.toUpperCase() === i)) : [];
    const at = nowIso();
    const last = l.compactions.at(-1);
    const kinds = new Set(pick.map((r) => (r.state === "broken" ? "violation" : ["weak", "lost"].includes(r.state) ? "compaction" : "mixed")));
    const why = kinds.size === 1 ? [...kinds][0] : "mixed";
    for (const r of pick) {
      // a rule put back after the compaction that lost it counts as that compaction's restore;
      // one put back after a violation does not
      const fromCompaction = ["weak", "lost"].includes(r.state) && last && (last.weak.includes(r.id) || last.lost.includes(r.id));
      if (fromCompaction && !last.restored.includes(r.id)) last.restored.push(r.id);
      setState(r, "restored", at, "restore");
    }
    return { restored: pick.map((r) => r.id), unknown, text: restoreBlock(pick, why) };
  });
}

/** Find a rule by id ("R3", "3") or, failing that, by its text. */
export function findRule(rules, ref) {
  const s = String(ref ?? "").trim();
  const id = /^r?\d+$/i.test(s) ? `R${s.replace(/\D/g, "")}` : null;
  if (id) return rules.find((r) => r.id.toUpperCase() === id) ?? null;
  let best = null;
  for (const r of rules) {
    const sim = similarity(r.text, s);
    if (sim > 0.3 && (!best || sim > best.sim)) best = { r, sim };
  }
  return best?.r ?? null;
}

/** Record that the agent broke a rule. */
export function violation(p, { rule, note }) {
  return updateLedger(p.ledger, (l) => {
    const r = findRule(l.rules, rule);
    if (!r) throw new Error(`report_violation: no rule matches "${rule}" (use an id like R3)`);
    const at = nowIso();
    setState(r, "broken", at, "violation", note);
    l.violations.push({ at, rule: r.id, note: String(note ?? "") });
    return { rule: r.id, folder: r.folder, text: r.text, state: "broken", restoreText: restoreBlock([r], "violation") };
  });
}

/** Rules that govern the given files (their building or a parent building). */
export function rulesFor(l, city, files) {
  const blds = new Set(files.map((f) => buildingFor(city, f)).filter(Boolean));
  return l.rules.filter((r) => blds.has(r.folder) || [...blds].some((b) => b.startsWith(r.folder + "/")) || r.folder === rootBuilding(city));
}

