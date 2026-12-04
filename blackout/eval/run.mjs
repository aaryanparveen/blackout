// How often does the compaction check get it right? Runs the real checker (src/text.mjs classify, the
// same function `blackout check` and the MCP check_compaction tool use) on every labelled case in
// cases.json and prints accuracy, a confusion matrix, per-label precision and recall, and the misses.
//
//   node eval/run.mjs                  dev and holdout numbers; the misses of the dev split
//   node eval/run.mjs --show-holdout   the holdout misses too (only once you're done changing the checker)
//   node eval/run.mjs --json           the numbers as JSON
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { classify } from "../src/text.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const { cases } = JSON.parse(readFileSync(join(here, "cases.json"), "utf8"));
const LABELS = ["kept", "weak", "lost"];
const args = new Set(process.argv.slice(2));

const runs = cases.map((c) => ({ ...c, got: classify(c.rule, c.summary).state }));

function score(list) {
  const m = Object.fromEntries(LABELS.map((t) => [t, Object.fromEntries(LABELS.map((p) => [p, 0]))]));
  for (const r of list) m[r.label][r.got]++;
  const n = list.length, right = LABELS.reduce((a, t) => a + m[t][t], 0);
  const per = Object.fromEntries(LABELS.map((t) => {
    const tp = m[t][t], said = LABELS.reduce((a, x) => a + m[x][t], 0), truth = LABELS.reduce((a, p) => a + m[t][p], 0);
    return [t, { precision: said ? tp / said : null, recall: truth ? tp / truth : null, n: truth }];
  }));
  // the decision Blackout acts on: weak and lost rules are both put back, kept ones are not
  const missedLoss = list.filter((r) => r.label !== "kept" && r.got === "kept").length; // nothing restored
  const falseAlarm = list.filter((r) => r.label === "kept" && r.got !== "kept").length; // an intact rule re-sent
  const needs = list.filter((r) => r.label !== "kept").length;
  const restore = { accuracy: n ? (n - missedLoss - falseAlarm) / n : null, caught: needs ? (needs - missedLoss) / needs : null, needs };
  return { n, accuracy: n ? right / n : null, matrix: m, per, missedLoss, falseAlarm, restore };
}

const all = score(runs), dev = score(runs.filter((r) => r.split === "dev")), hold = score(runs.filter((r) => r.split === "holdout"));

if (args.has("--json")) {
  process.stdout.write(JSON.stringify({ all, dev, holdout: hold }, null, 2) + "\n");
  process.exit(0);
}

const pct = (x) => (x == null ? "-" : `${(100 * x).toFixed(1)}%`);
function show(name, s) {
  console.log("");
  console.log(`${name}: ${s.n} cases`);
  console.log(`  restore decision right: ${pct(s.restore.accuracy)}  (dropped or blurred rules caught: ${pct(s.restore.caught)} of ${s.restore.needs})`);
  console.log(`  missed (a dropped or blurred rule called kept): ${s.missedLoss}   false alarms (a kept rule called weak or lost): ${s.falseAlarm}`);
  console.log(`  three labels right: ${pct(s.accuracy)}`);
  console.log("  truth \\ checker   kept   weak   lost");
  for (const t of LABELS) console.log(`  ${t.padEnd(16)}${LABELS.map((p) => String(s.matrix[t][p]).padStart(7)).join("")}`);
  for (const t of LABELS) console.log(`  ${t.padEnd(5)} precision ${pct(s.per[t].precision).padStart(6)}  recall ${pct(s.per[t].recall).padStart(6)}  (${s.per[t].n})`);
}
show("All", all);
show("Dev (looked at)", dev);
show("Holdout (not looked at)", hold);

const misses = runs.filter((r) => r.got !== r.label && (r.split === "dev" || args.has("--show-holdout")));
console.log("");
console.log(`Misses${args.has("--show-holdout") ? "" : " (dev only)"}: ${misses.length}`);
for (const r of misses) {
  const c = classify(r.rule, r.summary);
  console.log("");
  console.log(`  ${r.id} [${r.split}] truth ${r.label}, checker ${r.got} (overlap ${c.overlap}${c.missing.length ? `, missing ${c.missing.join(", ")}` : ""})`);
  console.log(`    rule:    ${r.rule}`);
  console.log(`    matched: ${c.window}`);
  console.log(`    why:     ${r.reason}`);
}
