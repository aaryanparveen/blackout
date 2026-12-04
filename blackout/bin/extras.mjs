#!/usr/bin/env node
// Two more Blackout commands, runnable on their own until they join bin/blackout.mjs:
//
//   node blackout/bin/extras.mjs forecast [--json] [--reinforce]
//       If Kiro compacted now, which rules would the summary most likely drop or paraphrase?
//       A heuristic (blackout/src/forecast.mjs), labelled as one. --reinforce prints only the
//       at-risk rules, word for word, as a block a Pre Compaction hook can hand to the agent.
//
//   node blackout/bin/extras.mjs promote [--write] [--rule R3 ...] [--json]
//       Graduate rules that a compaction lost, two compactions weakened, or the agent broke into
//       Kiro steering files scoped to their folders (.kiro/steering/blackout-<folder>.md).
//       Dry run unless --write. Never touches a steering file Blackout did not write.
//
// Paths follow the other commands: BLACKOUT_REPO, BLACKOUT_LEDGER, BLACKOUT_CITY, or --repo,
// --ledger, --city.
import { loadCity, paths, readLedger } from "../src/ledger.mjs";
import { forecast, formatForecast } from "../src/forecast.mjs";
import { applyPromotion, formatPromotion, planPromotion } from "../src/promote.mjs";

function parse(argv) {
  const o = { _: [], rule: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) o._.push(a);
    else if (["write", "json", "reinforce"].includes(a.slice(2))) o[a.slice(2)] = true;
    else if (a === "--rule") o.rule.push(argv[++i]);
    else o[a.slice(2)] = argv[++i];
  }
  return o;
}

const o = parse(process.argv.slice(2));
const p = paths({ repo: o.repo, ledger: o.ledger, city: o.city });
const ledger = readLedger(p.ledger);

switch (o._[0]) {
  case "forecast": {
    let city = null;
    try { city = loadCity(p, { write: false }); } catch { /* names from the code are optional */ }
    const f = forecast(ledger, { city });
    if (o.json) console.log(JSON.stringify(f, null, 2));
    else if (o.reinforce) {
      const risky = f.rules.filter((r) => r.band !== "safe");
      if (risky.length) {
        console.log("Rules from earlier in this session that must survive the summary word for word:");
        for (const r of risky) console.log(`- ${r.id} (${r.folder}): ${r.text}`);
      }
    } else console.log(formatForecast(f));
    break;
  }
  case "promote": {
    const plan = planPromotion(ledger, { rules: o.rule });
    const result = applyPromotion(plan, p.repo, { write: !!o.write });
    if (o.json) console.log(JSON.stringify({ ...plan, result }, null, 2));
    else console.log(formatPromotion(plan, result, { write: !!o.write }));
    // exit 0 even when a file was refused: a non-zero exit from a Kiro hook can block the agent
    if (result.refused.length) console.error(`Blackout promote: left ${result.refused.join(", ")} alone (no ${"<!-- blackout:managed -->"} marker).`);
    break;
  }
  default:
    console.log("usage: extras.mjs forecast [--json] [--reinforce] | promote [--write] [--rule R3] [--json]");
    process.exitCode = o._[0] ? 1 : 0;
}
