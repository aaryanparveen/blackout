// `blackout show`: the ledger as plain text, grouped by building.
import { trustLabel } from "./trust.mjs";
const MARK = { lit: "●", weak: "◐", lost: "○", broken: "✕", restored: "↺" };

export function showLedger(l, city, file) {
  const out = [];
  out.push(`Blackout ledger · ${file}`);
  out.push(`session ${l.session} · updated ${l.updatedAt} · ${l.rules.length} rules · ${l.compactions.length} compactions · ${l.violations.length} violations`);
  const byFolder = new Map();
  for (const r of l.rules) {
    if (!byFolder.has(r.folder)) byFolder.set(r.folder, []);
    byFolder.get(r.folder).push(r);
  }
  for (const [folder, rules] of byFolder) {
    const f = city?.folders.find((x) => x.path === folder);
    out.push("");
    out.push(`${folder}${f?.slot ? `  [${f.slot}]` : f ? "  [district]" : ""}`);
    for (const r of rules) out.push(`  ${MARK[r.state] ?? "?"} ${r.id.padEnd(4)} ${r.state.padEnd(8)} ${r.text}${trustLabel(r) ? `  [${trustLabel(r)}]` : ""}`);
  }
  if (l.context.length) {
    out.push("");
    out.push(`in context: ${l.context.join(", ")}`);
  }
  for (const c of l.compactions) {
    out.push("");
    out.push(`compaction ${c.at}: kept ${c.kept.join(" ") || "-"} · weak ${c.weak.join(" ") || "-"} · lost ${c.lost.join(" ") || "-"} · restored ${c.restored.join(" ") || "-"}`);
  }
  for (const v of l.violations) out.push(`violation ${v.at}: ${v.rule} · ${v.note}`);
  if (!l.rules.length) out.push("\n(no rules yet: `blackout remember \"<rule>\"` or the MCP tool remember)");
  return out.join("\n");
}
