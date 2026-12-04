// blackout promote: graduate fragile chat rules into Kiro steering.
//
// Kiro already reloads steering files after a compaction. Rules typed into chat get no such
// protection: they survive only as the summary's paraphrase. A rule that a compaction has lost,
// that two compactions have weakened, or that the agent has broken has shown it is fragile, so
// Blackout writes it, word for word, into a steering file scoped to the folder it governs:
//
//   .kiro/steering/blackout-lib-core.md
//   ---
//   inclusion: fileMatch
//   fileMatchPattern: "lib/core/**"
//   ---
//
// Kiro then loads the rule whenever it works on files in that folder, after every compaction,
// in this session and the next. Rules filed at the repo root get `inclusion: always`.
//
//   import { planPromotion, applyPromotion } from "./promote.mjs";
//   const plan = planPromotion(ledger);              // pure: { candidates, files, skipped }
//   applyPromotion(plan, repoDir, { write: true });  // writes only files Blackout manages
//
// The plan is deterministic (same ledger, same files), so running it twice changes nothing.
//
// Steering is loaded into every session, so what goes in is checked: only rules the user gave or
// confirmed (never a rule a model filed and nobody confirmed), only folders that are plain paths (and,
// when city.json is known, buildings in it), one line per rule, and the YAML pattern JSON-quoted.
// Writing stays a human action: the CLI's --write or the opt-in BLACKOUT_PROMOTE=1 hook. The MCP tool
// only plans.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isConfirmed } from "./trust.mjs";

export const MARKER = "<!-- blackout:managed -->";
export const STEERING_DIR = join(".kiro", "steering");

const isRoot = (folder) => !folder || folder === "." || folder === "/";
const byId = (a, b) => String(a.id).localeCompare(String(b.id), undefined, { numeric: true });

/** A folder that is safe in a file name, a YAML pattern and a heading: [A-Za-z0-9._/-], no "..", not absolute. */
export function safeFolder(folder) {
  const f = String(folder ?? "");
  if (isRoot(f)) return true;
  return /^[A-Za-z0-9._/-]{1,200}$/.test(f) && !f.startsWith("/") && !f.endsWith("/") && !f.includes("//") && !f.split("/").some((s) => s === ".." || s === ".");
}

/**
 * A rule's text as one safe line: newlines and control characters become spaces, a leading "---" or
 * "..." (a YAML document marker) and a leading "key:" that looks like front matter are dropped, and
 * HTML comment markers are broken so nothing can be hidden from the person reading the file.
 */
export function safeLine(text) {
  let t = String(text ?? "").replace(/[\x00-\x1f\x7f\x85]+/g, " ").replace(/\s+/g, " ").trim();
  for (let prev = null; prev !== t; ) {
    prev = t;
    t = t.replace(/^(?:-{3,}|\.{3,}|[-*+>#]\s*)+/, "").replace(/^(?:inclusion|fileMatchPattern|name|description)\s*:\s*/i, "").trim();
  }
  return t.replace(/<!--/g, "<! --").replace(/-->/g, "-- >");
}

/** Text inside an HTML comment: one line, no "--". */
const safeComment = (text) => safeLine(text).replace(/-{2,}/g, "-").replace(/>/g, "›");

/** `lib/core` → `blackout-lib-core.md`; the root → `blackout-root.md`. */
export function steeringName(folder) {
  if (isRoot(folder)) return "blackout-root.md";
  const slug = String(folder).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return `blackout-${slug || "root"}.md`;
}

/** Why each rule has earned a place in steering, from the ledger's own history. */
export function fragility(ledger) {
  const why = new Map();
  const add = (id, reason) => {
    if (!why.has(id)) why.set(id, []);
    if (!why.get(id).includes(reason)) why.get(id).push(reason);
  };
  const lost = new Map(), weak = new Map();
  for (const c of ledger?.compactions ?? []) {
    for (const id of c.lost ?? []) lost.set(id, [...(lost.get(id) ?? []), c.at]);
    for (const id of c.weak ?? []) weak.set(id, [...(weak.get(id) ?? []), c.at]);
  }
  for (const [id, ats] of lost) add(id, `lost by ${ats.length} compaction${ats.length > 1 ? "s" : ""}${ats[0] ? ` (first ${ats[0]})` : ""}`);
  for (const [id, ats] of weak) if (ats.length >= 2) add(id, `paraphrased by ${ats.length} compactions`);
  for (const v of ledger?.violations ?? []) if (v.rule) add(v.rule, `broken${v.note ? `: ${v.note}` : ""}`);
  const again = new Map();
  for (const x of ledger?.restatements ?? []) if (x?.rule) again.set(x.rule, (again.get(x.rule) ?? 0) + 1);
  for (const [id, n] of again) add(id, `said again by the user ${n} time${n > 1 ? "s" : ""}`);
  for (const r of ledger?.rules ?? []) if (r.state === "broken") add(r.id, "broken");
  return why;
}

/** The text of one steering file for one folder's rules. */
export function steeringFile(folder, rules) {
  if (!safeFolder(folder)) throw new Error(`promote: unsafe folder name ${JSON.stringify(folder)}`);
  const front = isRoot(folder)
    ? ["---", "inclusion: always", "---"]
    : ["---", "inclusion: fileMatch", `fileMatchPattern: ${JSON.stringify(`${folder}/**`)}`, "---"];
  const where = isRoot(folder) ? "everywhere in this repo" : `whenever it works on files in \`${folder}\``;
  const lines = [
    ...front,
    MARKER,
    `# Rules for ${isRoot(folder) ? "this repo" : folder}`,
    "",
    "The developer gave these rules in chat. Each one has been lost or weakened by a context compaction, or broken,",
    `so Blackout keeps it here word for word. Kiro loads this file ${where}, and again after every compaction.`,
    "Edit or delete rules freely; Blackout rewrites this file only while the marker above is still in it.",
    "",
  ];
  for (const r of rules) {
    lines.push(`- ${safeLine(r.text)}`);
    lines.push(`  <!-- ${safeComment(r.id)}: ${r.kind === "compaction" ? "a fact set by the Blackout audit, confirmed by the developer; " : ""}${safeComment(r.why.join("; "))} -->`);
  }
  return lines.join("\n") + "\n";
}

/**
 * Decide which rules to promote and what to write. Pure.
 *   options.rules   extra rule ids to promote regardless of history
 *   options.dir     where steering lives, relative to the repo (default .kiro/steering)
 *   options.city    city.json, when known: only its folders (and the root) can get a steering file
 * Rules a model filed that the user never confirmed are skipped, whatever their history.
 */
export function planPromotion(ledger, { rules: extra = [], dir = STEERING_DIR, city = null } = {}) {
  const why = fragility(ledger);
  for (const id of extra) if (!why.has(id)) why.set(id, ["promoted by hand"]);
  const known = city?.folders?.length ? new Set(city.folders.map((f) => f.path)) : null;
  const candidates = [];
  const skipped = [];
  for (const r of ledger?.rules ?? []) {
    if (!why.has(r.id)) continue;
    const folder = isRoot(r.folder) ? "." : String(r.folder);
    const reason = !safeLine(r.text) ? "no text"
      : !/^R\d+$/.test(String(r.id)) ? "not a rule id"
      : !isConfirmed(r) ? (r.kind === "compaction" ? "set by the audit, not confirmed by the user" : "filed by the agent, not confirmed by the user")
      : !safeFolder(folder) ? "unsafe folder name"
      : known && folder !== "." && !known.has(folder) ? "folder is not a building in city.json"
      : null;
    if (reason) {
      skipped.push({ id: r.id, reason });
      continue;
    }
    candidates.push({ id: r.id, folder, text: r.text, why: why.get(r.id), ...(r.kind === "compaction" ? { kind: "compaction" } : {}) });
  }
  for (const id of why.keys()) if (!(ledger?.rules ?? []).some((r) => r.id === id)) skipped.push({ id, reason: "not in the ledger" });
  candidates.sort(byId);

  const folders = new Map();
  for (const c of candidates) folders.set(c.folder, [...(folders.get(c.folder) ?? []), c]);
  const files = [...folders.keys()].sort().map((folder) => ({
    path: join(dir, steeringName(folder)).replaceAll("\\", "/"),
    folder,
    ids: folders.get(folder).map((c) => c.id),
    content: steeringFile(folder, folders.get(folder)),
  }));
  return { candidates, files, skipped };
}

/**
 * Write the plan under `repo`. Only files that do not exist yet, or that still carry MARKER,
 * are written. Returns { written, unchanged, refused } (repo-relative paths), and `promoted`:
 * rule id → steering path, for the ledger.
 */
export function applyPromotion(plan, repo, { write = false } = {}) {
  const out = { written: [], unchanged: [], refused: [], promoted: {} };
  for (const f of plan.files) {
    const abs = join(repo, f.path);
    const old = existsSync(abs) ? readFileSync(abs, "utf8") : null;
    if (old != null && !old.includes(MARKER)) {
      out.refused.push(f.path);
      continue;
    }
    for (const id of f.ids) out.promoted[id] = f.path;
    if (old === f.content) {
      out.unchanged.push(f.path);
      continue;
    }
    if (write) {
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, f.content);
    }
    out.written.push(f.path);
  }
  return out;
}

/** A short report for the terminal or a hook's output. */
export function formatPromotion(plan, result, { write = false } = {}) {
  if (!plan.candidates.length) return "Blackout promote: no rule has been lost, weakened twice or broken yet. Nothing to promote.";
  const lines = [`Blackout promote: ${plan.candidates.length} rule${plan.candidates.length > 1 ? "s" : ""} ${write ? "written to" : "would go to"} Kiro steering.`];
  for (const f of plan.files) {
    const state = result.refused.includes(f.path) ? "refused (not managed by Blackout)" : result.unchanged.includes(f.path) ? "unchanged" : write ? "written" : "would write";
    lines.push(`  ${f.path}  ${f.ids.join(", ")}  ${state}`);
  }
  for (const c of plan.candidates) lines.push(`    ${c.id}  ${c.text}\n        ${c.why.join("; ")}`);
  if (!write) lines.push("Run again with --write to write the files.");
  return lines.join("\n");
}
