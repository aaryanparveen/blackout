// blackout provenance (U9): where each rule came from and what it has been through, from the ledger alone.
//
// Per rule: when it was said and by whom, how many compactions it came through (and how each one treated
// it), how many times it was restored, whether it was ever broken, how often the user had to say it
// again, and whether it now lives in Kiro steering. The viewer paints these as tape marks on the rule's
// notice: one strip of tape per restore.
//
// Pure: no imports, no I/O, so the viewer can import it as well as the CLI and the MCP server.
//
//   import { provenance } from "./provenance.mjs";
//   const p = provenance(ledger);
//   p.rules → [{ id, folder, kind, by, said, state, compactions: { through, kept, weak, lost },
//               restored, tape, broken, violations: [{ at, note }], restated, confirmedAt, promoted, marks }]
//   p.byId  → { R3: <the same entry> }
//
// `marks` is the rule's timeline, oldest first: { at, mark, note? } with mark one of
// said | confirmed | kept | weak | lost | restored | broken | restated. A mark without a time (a ledger
// written by hand) sorts last. Every count comes from the ledger; nothing is estimated.

const AUDIT = "set by the audit";
const AGENT = "filed by the agent, not confirmed by the user";
const MODEL_SOURCES = new Set(["mcp", "agent", "audit"]);

/** Whose words the rule is, in the words trust.mjs uses (kept in step with it; this file has no imports). */
export function ruleBy(r) {
  if (r?.kind === "compaction") return AUDIT;
  const confirmed = typeof r?.confirmed === "boolean" ? r.confirmed : !MODEL_SOURCES.has(String(r?.source ?? "agent"));
  return confirmed ? "the user" : AGENT;
}

const time = (at) => {
  const t = Date.parse(at ?? "");
  return Number.isFinite(t) ? t : Infinity;
};
const ids = (list) => (Array.isArray(list) ? list.map(String) : []);

/** The provenance of one rule. `ledger` gives the compactions, violations and restatements it is matched against. */
export function ruleProvenance(r, ledger = {}) {
  const id = String(r?.id ?? "");
  const history = Array.isArray(r?.history) ? r.history : [];
  const marks = [];
  const said = r?.createdAt ?? history[0]?.at ?? null;
  marks.push({ at: said, mark: "said" });
  if (r?.confirmedAt) marks.push({ at: r.confirmedAt, mark: "confirmed" }); // the user confirmed a rule a model filed

  const compactions = { through: 0, kept: 0, weak: 0, lost: 0 };
  for (const c of Array.isArray(ledger.compactions) ? ledger.compactions : []) {
    const state = ids(c.kept).includes(id) ? "kept" : ids(c.weak).includes(id) ? "weak" : ids(c.lost).includes(id) ? "lost" : null;
    if (!state) continue;
    compactions.through++;
    compactions[state]++;
    marks.push({ at: c.at ?? null, mark: state });
  }

  // restores: the rule's own history when it has one, else the compactions' restored lists
  const restoredAt = history.filter((h) => h?.state === "restored").map((h) => h.at ?? null);
  const fromCompactions = (Array.isArray(ledger.compactions) ? ledger.compactions : []).filter((c) => ids(c.restored).includes(id)).map((c) => c.at ?? null);
  const restores = history.length ? restoredAt : fromCompactions;
  for (const at of restores) marks.push({ at, mark: "restored" });

  const violations = (Array.isArray(ledger.violations) ? ledger.violations : [])
    .filter((v) => String(v?.rule ?? "") === id)
    .map((v) => ({ at: v.at ?? null, note: String(v.note ?? "") }));
  for (const v of violations) marks.push({ at: v.at, mark: "broken", ...(v.note ? { note: v.note } : {}) });
  // a break recorded only in the rule's history (no violation entry) still counts
  const brokenInHistory = history.filter((h) => h?.state === "broken" && !violations.some((v) => v.at === h.at));
  for (const h of brokenInHistory) marks.push({ at: h.at ?? null, mark: "broken", ...(h.note ? { note: String(h.note) } : {}) });

  const restated = (Array.isArray(ledger.restatements) ? ledger.restatements : []).filter((x) => String(x?.rule ?? "") === id);
  for (const x of restated) marks.push({ at: x.at ?? null, mark: "restated" });

  marks.sort((a, b) => time(a.at) - time(b.at)); // stable: equal times keep the order above
  const broken = violations.length + brokenInHistory.length > 0 || r?.state === "broken";
  return {
    id,
    folder: r?.folder ?? null,
    kind: r?.kind === "compaction" ? "compaction" : "user",
    by: ruleBy(r),
    said,
    state: r?.state ?? null,
    compactions,
    restored: restores.length,
    tape: restores.length, // the viewer's tape marks: one per restore
    broken,
    violations,
    restated: restated.length,
    confirmedAt: r?.confirmedAt ?? null,
    promoted: r?.promoted ? String(r.promoted) : null,
    marks,
  };
}

/** Provenance for every rule in the ledger, in ledger order. */
export function provenance(ledger) {
  const rules = (Array.isArray(ledger?.rules) ? ledger.rules : []).map((r) => ruleProvenance(r, ledger ?? {}));
  return { rules, byId: Object.fromEntries(rules.map((r) => [r.id, r])) };
}

/** One plain line: "said 2026-12-04T10:12:26Z · through 1 compaction (1 lost) · restored 1 time". Ledger text is not quoted. */
export function provenanceLine(p) {
  const parts = [];
  if (p.said) parts.push(`said ${p.said}`);
  const c = p.compactions;
  if (c.through) {
    const how = ["kept", "weak", "lost"].filter((k) => c[k]).map((k) => `${c[k]} ${k === "weak" ? "weakened" : k}`).join(", ");
    parts.push(`through ${c.through} compaction${c.through > 1 ? "s" : ""} (${how})`);
  } else parts.push("no compaction yet");
  if (p.restored) parts.push(`restored ${p.restored} time${p.restored > 1 ? "s" : ""}`);
  if (p.broken) parts.push(p.violations.length > 1 ? `broken ${p.violations.length} times` : "broken");
  if (p.restated) parts.push(`restated by the user ${p.restated} time${p.restated > 1 ? "s" : ""}`);
  if (p.promoted) parts.push("in Kiro steering");
  return parts.join(" · ");
}
