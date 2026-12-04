// blackout receipt (U5): the session as markdown, for a pull request description.
//
// Everything in it is read from the ledger, and every number is a count of ledger entries:
//   - the rules by folder, each with its kind and whose words it is (the user's, "set by the audit",
//     or "filed by the agent, not confirmed by the user"), its state and its provenance;
//   - each compaction: kept, weakened, lost and restored, and what the summary was missing;
//   - violations, restatements (the user had to say a rule again), conflicts, promotions to steering;
//   - what is still at risk: rules lost, weak or broken now; fragile rules that live only in chat;
//     unconfirmed notes; and the forecast, which is a heuristic and is labelled as one, without numbers.
//
// Rule text, notes, folders and ids come from the ledger, which a model can write to. They are quoted
// as escaped text: no HTML, links, images, mentions, emphasis or table breaks, one line each.
//
//   import { receipt } from "./receipt.mjs";
//   receipt(ledger, { city })   → "## Blackout session receipt\n…"

import { conflicts as findConflicts } from "./conflicts.mjs";
import { forecast } from "./forecast.mjs";
import { fragility } from "./promote.mjs";
import { provenance, provenanceLine } from "./provenance.mjs";
import { isCompaction, isConfirmed, trustLabel } from "./trust.mjs";

// ───────────── markdown that cannot be hijacked ─────────────

const INVISIBLE = /[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g; // zero-width and bidi controls
const BREAKS = /[\x00-\x1f\x7f-\x9f\u2028\u2029]+/g; //                         newlines and control characters

/** Untrusted text as one line of inert markdown. `max` caps the length (an ellipsis marks a cut). */
export function mdText(value, { max = 600 } = {}) {
  let t = String(value ?? "").replace(INVISIBLE, "").replace(BREAKS, " ").replace(/\s+/g, " ").trim();
  if (t.length > max) t = t.slice(0, max - 1).trimEnd() + "…";
  return t
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/[\\`*_[\]|~$#]/g, (c) => "\\" + c) //  no code, emphasis, links, tables, strike, math, headings
    .replace(/^([-+=]|\d+[.)])/, "\\$1") //          never starts a list or a setext heading
    .replace(/@(?=[A-Za-z0-9_-])/g, "@\u200b") //    no @mentions in a pull request
    .replace(/\b(https?|ftp|file|javascript|data):\/\//gi, "$1:\u200b//") // no autolinks
    .replace(/\bwww\./gi, "www\u200b.");
}

/** Untrusted text as an inline code span (folder paths, file names): one line, a fence longer than any backtick run. */
export function mdCode(value, { max = 200 } = {}) {
  let t = String(value ?? "").replace(INVISIBLE, "").replace(BREAKS, " ").replace(/\s+/g, " ").trim();
  if (t.length > max) t = t.slice(0, max - 1) + "…";
  if (!t) return "(none)";
  const run = Math.max(0, ...[...t.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = "`".repeat(run + 1);
  const pad = t.startsWith("`") || t.endsWith("`") ? " " : "";
  return `${fence}${pad}${t}${pad}${fence}`; // not for table cells: a | there would split the cell
}

/** A rule id: R<number> as is, anything else escaped. */
export const mdId = (id) => (/^R\d{1,6}$/.test(String(id)) ? String(id) : mdText(id, { max: 24 }));

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/;

/** An ISO time as "2026-12-04 10:41:00Z"; anything else escaped. */
export const mdTime = (at) => {
  const s = String(at ?? "");
  return ISO.test(s) ? s.replace("T", " ") : at ? mdText(s, { max: 40 }) : "(no time)";
};

const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const idList = (list) => (list?.length ? list.map(mdId).join(" ") : "-");
const num = (id) => +String(id).replace(/\D/g, "") || 0;

/** Whose words a rule is, for the receipt. */
export function sourceOf(r) {
  if (isCompaction(r)) return "set by the audit";
  if (!isConfirmed(r)) return "filed by the agent, not confirmed by the user";
  const s = String(r.source ?? "");
  if (s === "hook:prompt-submit") return "from the user, via a prompt";
  if (s === "cli") return "from the user, via the CLI";
  if (s === "demo") return "from the user (scripted demo)";
  if (["mcp", "agent", "audit"].includes(s)) return "filed by the agent, confirmed by the user";
  return "from the user";
}

function building(city, folder) {
  const f = city?.folders?.find?.((x) => x.path === folder);
  if (!city?.folders) return "";
  if (!f) return " (not a building in city.json)";
  return f.slot ? ` (${mdText(f.slot, { max: 20 })})` : " (district)";
}

// ───────────── the receipt ─────────────

/**
 * The receipt. options:
 *   city    city.json, when known: building names, and the root building for conflicts
 *   title   the heading (default "Blackout session receipt")
 *   forecast  false to leave the heuristic forecast out
 */
export function receipt(ledger, { city = null, title = "Blackout session receipt", forecast: withForecast = true } = {}) {
  const l = ledger ?? {};
  const rules = Array.isArray(l.rules) ? l.rules : [];
  const compactions = Array.isArray(l.compactions) ? l.compactions : [];
  const violations = Array.isArray(l.violations) ? l.violations : [];
  const restatements = Array.isArray(l.restatements) ? l.restatements : [];
  const prov = provenance(l).byId;
  const out = [`## ${mdText(title, { max: 80 })}`, ""];

  // ── the summary line ──
  const user = rules.filter((r) => !isCompaction(r) && isConfirmed(r)).length;
  const audit = rules.filter(isCompaction).length;
  const agent = rules.length - user - audit;
  const folders = [...new Set(rules.map((r) => String(r.folder ?? ".")))];
  const promoted = rules.filter((r) => r.promoted);
  const sum = (k) => compactions.reduce((n, c) => n + (Array.isArray(c[k]) ? c[k].length : 0), 0);
  if (l.session || l.updatedAt) out.push(`Session ${mdTime(l.session)}, ledger last updated ${mdTime(l.updatedAt)}.`, "");
  out.push(
    `- **${plural(rules.length, "rule")}** in ${plural(folders.length, "folder")}: ${user} from the user, ${audit} set by the audit, ${agent} filed by the agent and not confirmed.`,
    `- **${plural(compactions.length, "compaction")}**${compactions.length ? `: ${sum("kept")} kept, ${sum("weak")} weakened, ${sum("lost")} lost, ${sum("restored")} restored by Blackout` : ""}.`,
    `- **${plural(violations.length, "violation")}**, **${plural(restatements.length, "restatement")}** (the user said a rule again), **${promoted.length} promoted** to Kiro steering.`,
    "",
  );
  if (rules.length && rules.every((r) => r.source === "demo")) out.push("_This ledger is the scripted demo session, not a recorded one._", "");

  // ── rules by folder ──
  out.push("### Rules by folder", "");
  if (!rules.length) out.push("No rules were filed in this session.", "");
  const byFolder = new Map();
  for (const r of rules) byFolder.set(String(r.folder ?? "."), [...(byFolder.get(String(r.folder ?? ".")) ?? []), r]);
  for (const [folder, list] of byFolder) {
    out.push(`**${mdCode(folder)}**${building(city, folder)}`, "");
    for (const r of [...list].sort((a, b) => num(a.id) - num(b.id))) {
      const kind = isCompaction(r) ? "compaction rule" : "user rule";
      out.push(`- **${mdId(r.id)}** ${mdText(r.state ?? "?", { max: 12 })} · ${kind}, ${sourceOf(r)}: ${mdText(r.text)}`);
      const p = prov[String(r.id)];
      if (p) out.push(`  - ${mdText(provenanceLine({ ...p, said: ISO.test(String(p.said)) ? String(p.said).replace("T", " ") : p.said }), { max: 400 })}`);
    }
    out.push("");
  }

  // ── compactions ──
  out.push("### Compactions", "");
  if (!compactions.length) out.push("No compaction was checked in this session.", "");
  else {
    out.push("| # | At | Kept | Weakened | Lost | Restored |", "|---|---|---|---|---|---|");
    compactions.forEach((c, i) => out.push(`| ${i + 1} | ${mdTime(c.at)} | ${idList(c.kept)} | ${idList(c.weak)} | ${idList(c.lost)} | ${idList(c.restored)} |`));
    out.push("");
    const missing = [];
    compactions.forEach((c, i) => {
      for (const id of [...(c.weak ?? []), ...(c.lost ?? [])]) {
        const d = c.details?.[id];
        if (!d?.missing?.length) continue;
        const state = (c.lost ?? []).includes(id) ? "lost" : "weakened";
        missing.push(`- #${i + 1} ${mdId(id)} ${state}; the summary was missing: ${d.missing.map((m) => mdText(m, { max: 60 })).join(", ")}`);
      }
    });
    if (missing.length) out.push(...missing, "");
  }

  // ── violations ──
  out.push("### Violations", "");
  if (!violations.length) out.push("None recorded.", "");
  else {
    for (const v of violations) {
      const r = rules.find((x) => x.id === v.rule);
      const now = r ? (r.state === "broken" ? "still broken" : `now ${mdText(r.state, { max: 12 })}`) : "rule not in the ledger";
      out.push(`- ${mdTime(v.at)} · **${mdId(v.rule)}** · ${mdText(v.note || "(no note)", { max: 300 })} · ${now}`);
    }
    out.push("");
  }

  // ── restatements ──
  if (restatements.length) {
    out.push("### Said again by the user", "", "Each one is a loss no compaction check recorded: the user had to repeat the rule.", "");
    const count = new Map();
    for (const x of restatements) count.set(x.rule, (count.get(x.rule) ?? 0) + 1);
    for (const [id, n] of count) out.push(`- **${mdId(id)}** ${plural(n, "time")}, last ${mdTime(restatements.filter((x) => x.rule === id).at(-1)?.at)}`);
    out.push("");
  }

  // ── conflicts ──
  const conflicts = findConflicts(l, { city });
  out.push("### Conflicts", "");
  if (!conflicts.length) out.push("None found (a heuristic: opposite instructions on the same words, in overlapping folders).", "");
  else {
    out.push("A heuristic on the rules' words; ask the user which one stands.", "");
    for (const c of conflicts) out.push(`- **${mdId(c.a)}** and **${mdId(c.b)}** (${mdText(c.kind, { max: 20 })}): ${mdText(c.why, { max: 300 })}`);
    out.push("");
  }

  // ── promotions ──
  out.push("### Promoted to Kiro steering", "");
  if (!promoted.length) out.push("None.", "");
  else {
    for (const r of promoted) out.push(`- **${mdId(r.id)}** → ${mdCode(r.promoted)}`);
    out.push("");
  }

  // ── still at risk ──
  out.push("### Still at risk", "");
  const risk = [];
  const open = rules.filter((r) => ["lost", "weak", "broken"].includes(r.state));
  risk.push(open.length
    ? `- **Not restored:** ${open.map((r) => `${mdId(r.id)} (${mdText(r.state, { max: 12 })})`).join(", ")}. Run \`blackout restore\`.`
    : "- **Not restored:** none. Every rule is lit or restored.");
  const why = fragility(l);
  const chatOnly = rules.filter((r) => why.has(r.id) && !r.promoted);
  if (chatOnly.length) {
    risk.push(`- **Fragile, still only in chat:** ${chatOnly.map((r) => `${mdId(r.id)} (${mdText(why.get(r.id).join("; "), { max: 160 })}${trustLabel(r) ? `; ${trustLabel(r)}` : ""})`).join(", ")}. \`blackout promote\` shows the steering plan for the user's rules.`);
  }
  const unconfirmed = rules.filter((r) => !isCompaction(r) && !isConfirmed(r));
  if (unconfirmed.length) risk.push(`- **Not confirmed by the user:** ${unconfirmed.map((r) => mdId(r.id)).join(", ")}. They are the agent's notes until the user confirms them (\`blackout confirm <id>\`).`);
  if (conflicts.length) risk.push(`- **Conflicting:** ${conflicts.map((c) => `${mdId(c.a)}/${mdId(c.b)}`).join(", ")}.`);
  if (withForecast && rules.length) {
    const f = forecast(l, { city });
    const lost = f.rules.filter((r) => r.band === "lost").map((r) => mdId(r.id));
    const weak = f.rules.filter((r) => r.band === "weak").map((r) => mdId(r.id));
    risk.push(lost.length || weak.length
      ? `- **Forecast** (a heuristic from the rules' wording and history, not a measurement): if the session were compacted now, ${[lost.length ? `likely dropped: ${lost.join(", ")}` : "", weak.length ? `may be paraphrased: ${weak.join(", ")}` : ""].filter(Boolean).join("; ")}.`
      : "- **Forecast** (a heuristic, not a measurement): no rule looks at risk.");
  }
  out.push(...risk, "");
  out.push("<sub>Generated by `blackout receipt` from the session ledger. Rules set by the audit are facts about the code, not the user's words.</sub>");
  return out.join("\n") + "\n";
}
