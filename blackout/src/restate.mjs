// blackout restate (U6): the user says a rule again. That is a loss nobody recorded.
//
// When a developer repeats an instruction they already gave ("again: only retry GET, HEAD, OPTIONS,
// PUT, DELETE"), the agent has usually stopped following it: the rule fell out of the context, or a
// summary blurred it, without any compaction check noticing. Blackout counts each restatement as an
// unrecorded loss, records it, and lights the rule again.
//
// Only rules the user gave or confirmed can be restated: you can only say again what you said before.
// Rules set by the audit, and rules a model filed that nobody confirmed, are never matched (when the
// user says one of those, the prompt-submit hook confirms it instead: ledger.mjs confirmSeen).
//
// Matching is the same honest word heuristic as the compaction check (text.mjs):
//   - the sentence must not be a question, and must agree with the rule on negation ("no", "never", …);
//   - it must contain every key term of the rule (identifiers, numbers, code names);
//   - coverage = share of the rule's content words in the sentence; it must be ≥ 0.6 when the sentence
//     reads like a rule (must, never, only, always, no new, by default, …), else ≥ 0.85.
//   score = 0.75 × coverage + 0.25 × similarity (Jaccard of content words, text.mjs similarity).
//
// Pure: imports only text.mjs and trust.mjs (both pure).
//
//   import { restated, recordRestatements } from "./restate.mjs";
//   const { restated: found } = restated(prompt, ledger);   // [{ rule: "R3", score, folder, sentence }]
//   updateLedger(file, (l) => recordRestatements(l, found)); // ledger.restatements += …, rules re-lit

import { ruleSentences, ruleTerms, similarity, tokens } from "./text.mjs";
import { isCompaction, isConfirmed } from "./trust.mjs";

export const RESTATE = { ruleLike: 0.6, plain: 0.85, keep: 200 };

/** The sentences of a prompt (lines and bullets count), questions dropped. */
export function promptSentences(prompt) {
  return String(prompt ?? "")
    .split(/\n+|(?<=[.!?;])\s+/)
    .map((s) => s.replace(/^\s*([-*•>]|\d+[.)])\s*/, "").trim())
    .filter((s) => s && !/\?\s*["')\]]*$/.test(s))
    .filter((s) => {
      const n = s.split(/\s+/).length;
      return n >= 2 && n <= 60;
    });
}

/** Every form a sentence's words can be matched in: stems, lower-cased raw tokens, identifier parts. */
function wordSet(text) {
  const set = new Set();
  for (const t of tokens(text)) {
    set.add(t.stem);
    set.add(t.norm.replace(/\(\)$/, ""));
    for (const p of t.parts) set.add(p);
  }
  return set;
}
const present = (set, t) => set.has(t.stem) || set.has(t.norm.replace(/\(\)$/, "")) || (t.parts.length > 1 && t.parts.every((p) => set.has(p)));

/**
 * How strongly `sentence` restates `ruleText`. Returns { score, coverage, keys, ruleLike, match }:
 * match is true when it counts as a restatement.
 */
export function restateScore(ruleText, sentence) {
  const r = ruleTerms(ruleText);
  const s = ruleTerms(sentence);
  const none = { score: 0, coverage: 0, keys: false, ruleLike: false, match: false };
  if (!r.content.length) return none;
  if (r.neg !== s.neg) return none; // a flipped "no"/"never" is the opposite rule, not the same one said again
  const set = wordSet(sentence);
  const hit = r.content.filter((t) => present(set, t)).length;
  const coverage = hit / r.content.length;
  const keys = r.keys.every((t) => present(set, t));
  const ruleLike = ruleSentences(sentence).length > 0;
  const score = +(0.75 * coverage + 0.25 * similarity(ruleText, sentence)).toFixed(2);
  const match = keys && hit >= Math.min(2, r.content.length) && coverage >= (ruleLike ? RESTATE.ruleLike : RESTATE.plain);
  return { score, coverage: +coverage.toFixed(2), keys, ruleLike, match };
}

/**
 * The rules a prompt says again. `ledger` is read, never changed.
 * Returns { restated: [{ rule, score, folder, sentence }] }, best match per rule, highest score first.
 *   options.exclude  rule ids to leave out (for example, ones this same prompt just confirmed)
 */
export function restated(prompt, ledger, { exclude = [] } = {}) {
  const skip = new Set(exclude.map(String));
  const sents = promptSentences(prompt);
  const out = [];
  if (!sents.length) return { restated: out };
  for (const r of ledger?.rules ?? []) {
    if (skip.has(String(r.id)) || isCompaction(r) || !isConfirmed(r) || !String(r.text ?? "").trim()) continue;
    let best = null;
    for (const s of sents) {
      const m = restateScore(r.text, s);
      if (m.match && (!best || m.score > best.score)) best = { rule: r.id, score: m.score, folder: r.folder, sentence: s };
    }
    if (best) out.push(best);
  }
  out.sort((a, b) => b.score - a.score || String(a.rule).localeCompare(String(b.rule), undefined, { numeric: true }));
  return { restated: out };
}

/**
 * Record restatements in a ledger (call inside updateLedger). Each one is appended to
 * `ledger.restatements` as { at, rule, score } (the last RESTATE.keep are kept), and the rule is lit
 * again with a history entry `via: "restatement"`. A broken rule stays broken: saying it again does not
 * undo the change that broke it. Returns the ids whose state changed to lit.
 */
export function recordRestatements(ledger, found, { at = new Date().toISOString().replace(/\.\d{3}Z$/, "Z") } = {}) {
  const list = Array.isArray(found) ? found : found?.restated ?? [];
  if (!list.length) return [];
  ledger.restatements = Array.isArray(ledger.restatements) ? ledger.restatements : [];
  const relit = [];
  for (const x of list) {
    const r = (ledger.rules ?? []).find((y) => y.id === x.rule);
    if (!r) continue;
    ledger.restatements.push({ at, rule: r.id, score: x.score });
    if (r.state !== "broken" && r.state !== "lit") {
      r.state = "lit";
      relit.push(r.id);
    }
    r.history = Array.isArray(r.history) ? r.history : [];
    r.history.push({ at, state: r.state, via: "restatement" });
  }
  if (ledger.restatements.length > RESTATE.keep) ledger.restatements = ledger.restatements.slice(-RESTATE.keep);
  return relit;
}

/** What the prompt-submit hook prints: the restated rules, word for word, from the ledger (the user's own words). */
export function restateNotice(found, ledger) {
  const list = (Array.isArray(found) ? found : found?.restated ?? [])
    .map((x) => (ledger?.rules ?? []).find((r) => r.id === x.rule))
    .filter(Boolean);
  if (!list.length) return "";
  const one = list.length === 1;
  return [
    `Blackout: the user just repeated ${one ? "a rule" : "rules"} from earlier in this session, so ${one ? "it" : "they"} had likely dropped out of your context. ${one ? "It applies" : "They apply"} word for word:`,
    ...list.map((r) => `- ${r.id} (${String(r.folder).replace(/[\r\n]+/g, " ")}): ${String(r.text).replace(/[\r\n]+/g, " ")}`),
  ].join("\n");
}
