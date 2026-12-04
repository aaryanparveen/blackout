/*
 * blackout/forecast.mjs: "what would be lost if Kiro compacted now?"
 *
 * A heuristic, not a measurement. It scores each rule in the ledger for the features that a
 * conversation summary tends to drop or flatten: enumerations, exact values and identifiers,
 * hard negatives ("no", "only", "never"), rules about folders the agent is not working in,
 * the oldest rules, and rules that a past compaction already lost. Rules promoted to Kiro
 * steering are safe: Kiro reloads steering after a compaction.
 *
 * Pure: no I/O, no Node built-ins, so the viewer can import it as well as the CLI and MCP server.
 *
 *   import { forecast } from "./forecast.mjs";
 *   const f = forecast(ledger, { city });     // city.json is optional; it lets code names count
 *   f.rules   → [{ id, folder, text, risk, band, fragile, reasons }], riskiest first
 *   f.atRisk  → ids with band "lost" or "weak"
 *
 * band: "lost" (risk ≥ 0.55: likely dropped), "weak" (≥ 0.3: likely paraphrased), "safe".
 * fragile: indices into text.split(/\s+/) of the words most likely to go missing in a
 * paraphrase: the same indexing as a rule's `weakKeep`.
 */

export const BANDS = { lost: 0.55, weak: 0.3 };
const NEGATIVE = new Set(["no", "not", "never", "don't", "dont", "only", "without", "nothing", "none", "except", "cannot", "can't", "mustn't"]);
const LIST_WORDS = new Set(["and", "or", "nor"]);

const sigmoid = (x) => 1 / (1 + Math.exp(-x));
const clean = (w) => w.replace(/^[^\w`"'(]+|[^\w`"')]+$/g, "");

/** Words exactly as indexed by weakKeep. */
export const words = (text) => String(text ?? "").trim().split(/\s+/).filter(Boolean);

/** A token that only survives a summary if it is copied exactly. */
function isLiteral(raw) {
  const w = clean(raw);
  if (!w) return false;
  return (
    /\d/.test(w) || //                                   numbers, versions, limits
    /^[A-Z]{2,}$/.test(w) || //                          GET, HEAD, JSON
    /[a-z][A-Z]/.test(w) || //                           camelCase, AxiosError
    /^[A-Z][a-z]+[A-Z]/.test(w) || //                    PascalCase
    /[._/()=`"']/.test(w) //                             axios.create(), retry_count, "x"
  );
}

/**
 * Find a list of three or more one-word items: "GET, HEAD, OPTIONS, PUT, DELETE" or
 * "http, xhr and fetch". Returns the word indices of the items, the longest list in the text.
 */
function enumeration(ws) {
  const comma = (w) => /,$/.test(w ?? "");
  const joiner = (w) => LIST_WORDS.has(clean(w ?? "").toLowerCase());
  let best = [];
  for (let i = 0; i < ws.length; i++) {
    if (!comma(ws[i])) continue;
    const items = [i];
    let j = i + 1;
    while (j < ws.length && comma(ws[j])) items.push(j++);
    if (joiner(ws[j])) j++; //                                 "x, y, and z"
    if (j < ws.length) {
      items.push(j); //                                        the item after the last comma
      if (joiner(ws[j + 1]) && j + 2 < ws.length) items.push((j += 2)); // "x, y and z"
    }
    if (items.length >= 3 && items.length > best.length) best = items;
    i = j;
  }
  return best;
}

/**
 * File stems and folder leaves of the codebase, lower-cased, for "names code". `city` is city.json
 * ({ folders: [{ path, files }] }) or the viewer's CityData ({ folders: Map(path → { files }) }).
 */
export function codeNames(city) {
  const names = new Set();
  const folders = city?.folders instanceof Map ? [...city.folders].map(([path, f]) => ({ path, ...f })) : city?.folders ?? [];
  for (const f of folders) {
    const leaf = String(f.path ?? "").split("/").pop();
    if (leaf && leaf.length > 2) names.add(leaf.toLowerCase());
    for (const [name] of f.files ?? []) {
      const stem = String(name).split("/").pop().replace(/\.[^.]+$/, "");
      if (stem.length > 2 && stem !== "index") names.add(stem.toLowerCase());
    }
  }
  return names;
}

const under = (file, folder) => !folder || folder === "." || file === folder || file.startsWith(folder.replace(/\/$/, "") + "/");

/** Count how often each rule was lost or weakened by past compactions. */
function history(ledger) {
  const lost = new Map(), weak = new Map();
  for (const c of ledger?.compactions ?? []) {
    for (const id of c.lost ?? []) lost.set(id, (lost.get(id) ?? 0) + 1);
    for (const id of c.weak ?? []) weak.set(id, (weak.get(id) ?? 0) + 1);
  }
  return { lost, weak };
}

/** Score one rule. `ctx`: { names: Set, context: string[], ageRank: 0..1, lost: n, weak: n } */
export function scoreRule(rule, ctx = {}) {
  const ws = words(rule.text);
  const reasons = [];
  const fragile = new Set();
  if (rule.promoted) {
    return { id: rule.id, folder: rule.folder, text: rule.text, risk: 0, band: "safe", fragile: [], reasons: ["in Kiro steering, which Kiro reloads after a compaction"] };
  }
  let x = -1.6;

  const list = enumeration(ws);
  if (list.length >= 3) {
    x += Math.min(1.9, 1.3 + 0.15 * (list.length - 3));
    list.forEach((i) => fragile.add(i));
    reasons.push(`lists ${list.length} items: ${list.map((i) => clean(ws[i])).join(", ")}`);
  }

  const literals = [];
  const named = [];
  ws.forEach((w, i) => {
    if (isLiteral(w)) literals.push(i);
    else if (ctx.names?.has(clean(w).toLowerCase())) named.push(i);
  });
  if (literals.length) {
    x += Math.min(1, 0.25 * literals.length);
    literals.forEach((i) => fragile.add(i));
    const own = literals.filter((i) => !list.includes(i)); // the list's items are already named
    if (own.length) reasons.push(`exact value${own.length > 1 ? "s" : ""}: ${own.map((i) => clean(ws[i])).join(", ")}`);
    else reasons[reasons.length - 1] += ", each an exact value";
  }
  if (named.length) {
    x += Math.min(0.9, 0.3 * named.length);
    named.forEach((i) => fragile.add(i));
    reasons.push(`names code: ${named.map((i) => clean(ws[i])).join(", ")}`);
  }

  const neg = ws.findIndex((w) => NEGATIVE.has(clean(w).toLowerCase()));
  if (neg >= 0) {
    x += 0.5;
    fragile.add(neg);
    reasons.push(`hard "${clean(ws[neg]).toLowerCase()}", which summaries soften`);
  }

  if (ws.length > 8) x += Math.min(0.4, 0.04 * (ws.length - 8));

  const context = ctx.context ?? [];
  if (context.length && !context.some((f) => under(f, rule.folder))) {
    x += 0.6;
    reasons.push(`${rule.folder || "the repo root"} is not in the agent's current context`);
  }

  if (ctx.ageRank) {
    x += 0.4 * ctx.ageRank;
    if (ctx.ageRank > 0.66) reasons.push("one of the oldest rules in the session");
  }
  if (ctx.lost) {
    x += Math.min(1.6, 0.8 * ctx.lost);
    reasons.push(`lost by ${ctx.lost} earlier compaction${ctx.lost > 1 ? "s" : ""}`);
  }
  if (ctx.weak) {
    x += Math.min(0.8, 0.4 * ctx.weak);
    reasons.push(`paraphrased by ${ctx.weak} earlier compaction${ctx.weak > 1 ? "s" : ""}`);
  }

  const risk = +sigmoid(x).toFixed(3);
  const band = risk >= BANDS.lost ? "lost" : risk >= BANDS.weak ? "weak" : "safe";
  return { id: rule.id, folder: rule.folder, text: rule.text, risk, band, fragile: [...fragile].sort((a, b) => a - b), reasons };
}

/** Forecast the whole ledger. Rules already lost (and not restored) are left out: they are gone. */
export function forecast(ledger, { city = null } = {}) {
  const names = codeNames(city);
  const { lost, weak } = history(ledger);
  const live = (ledger?.rules ?? []).filter((r) => r.state !== "lost");
  // age: by createdAt when present, else ledger order (older first)
  const order = live
    .map((r, i) => ({ r, i, t: Date.parse(r.createdAt ?? "") }))
    .sort((a, b) => (Number.isFinite(a.t) && Number.isFinite(b.t) ? a.t - b.t : a.i - b.i));
  const rank = new Map(order.map((o, k) => [o.r.id, order.length > 1 ? 1 - k / (order.length - 1) : 0]));
  const rules = live
    .map((r) => scoreRule(r, { names, context: ledger?.context ?? [], ageRank: rank.get(r.id), lost: lost.get(r.id) ?? 0, weak: weak.get(r.id) ?? 0 }))
    .sort((a, b) => b.risk - a.risk || String(a.id).localeCompare(String(b.id), undefined, { numeric: true }));
  return {
    kind: "heuristic",
    note: "A forecast from the rules' wording and the session's history, not a measurement.",
    rules,
    atRisk: rules.filter((r) => r.band !== "safe").map((r) => r.id),
  };
}

/** One line per rule, for a terminal or a hook's output. */
export function formatForecast(f) {
  if (!f.rules.length) return "Blackout forecast: no rules in the ledger.";
  const head = f.atRisk.length
    ? `Blackout forecast: if Kiro compacted now, ${f.atRisk.length} of ${f.rules.length} rules are at risk (heuristic).`
    : `Blackout forecast: all ${f.rules.length} rules look safe (heuristic).`;
  const lines = f.rules.map((r) => {
    const tag = r.band === "lost" ? "LIKELY LOST" : r.band === "weak" ? "MAY WEAKEN " : "safe       ";
    return `  ${tag} ${String(Math.round(r.risk * 100)).padStart(3)}%  ${r.id}  ${r.text}${r.reasons.length ? `\n${" ".repeat(20)}${r.reasons.join("; ")}` : ""}`;
  });
  return [head, ...lines].join("\n");
}
