// The compaction check: did a summary keep each rule? An honest, explainable heuristic.
//
// For every rule:
//   1. Content words: the rule's words minus stopwords, lightly stemmed (retries ~ retry).
//   2. Key terms, which carry the meaning and must survive:
//        identifiers  - code-shaped tokens: axios.create(), AxiosError, snake_case, GET, `quoted`,
//                       and names of files or folders in the city (http, xhr, fetch)
//        numbers      - 0, 3, 500ms
//        negations    - no, not, never, without, don't, cannot, avoid ... (one class: any of them counts)
//        restrictions - only, except, unless
//   3. The best window of the summary: the sentence, or pair of adjacent sentences, that covers most
//      of the rule's content words.
//   overlap = share of content words found in that window.
//   kept: every key term is in the window and overlap >= 0.5
//   lost: overlap < 0.3 and (the rule has no key terms, or fewer than half of them are in the window)
//   weak: anything in between (a paraphrase); weakKeep = indices of the rule's words that survived.

const STOP = new Set(
  ("a an the is are was were be been being am to of in on at by for with and or as it its this that these those from into " +
    "than then so such any all each every per must should shall will would can could may might do does did done have has had " +
    "keep kept stay stays use uses using via when where which who whom what how there here we you they i our your their my " +
    "also just still always make sure ensure please let lets one ones same way").split(" "),
);
const NEGATIONS = new Set(["no", "not", "never", "none", "nothing", "nobody", "without", "dont", "don't", "doesnt", "doesn't", "cannot", "can't", "cant",
  "wont", "won't", "mustnt", "mustn't", "shouldnt", "shouldn't", "avoid", "forbid", "forbidden", "prohibit", "prohibited", "nor", "neither", "disallow", "disallowed", "isnt", "isn't", "arent", "aren't"]);
const RESTRICT = new Set(["only", "except", "unless", "solely", "exclusively"]);

/** Light stemmer: plural, -ing, -ed, trailing e, y->i. Enough for retries~retry, failures~failure. */
export function stem(word) {
  let w = word.toLowerCase();
  if (w.length <= 3 || /\d/.test(w)) return w;
  if (w.endsWith("ies")) w = w.slice(0, -3) + "y";
  else if (w.endsWith("sses")) w = w.slice(0, -2);
  else if (w.endsWith("s") && !/(ss|us|is)$/.test(w)) w = w.slice(0, -1);
  if (w.length > 6 && w.endsWith("ion")) w = w.slice(0, -3);
  else if (w.length > 5 && w.endsWith("ing")) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith("ed")) w = w.slice(0, -2);
  if (w.length > 3 && w.endsWith("e")) w = w.slice(0, -1);
  if (w.length > 3 && w.endsWith("y")) w = w.slice(0, -1) + "i";
  return w;
}

/** Split an identifier into word parts: axios.create() -> axios, create; AxiosError -> axios, error; retry_count -> retry, count. */
export function parts(token) {
  return token
    .replace(/\(\)$/, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map(stem);
}

const isIdentifier = (raw) =>
  /[._/]|\(\)/.test(raw.replace(/[.:,;!?]+$/, "")) || /[a-z][A-Z]/.test(raw) || /^[A-Z]{2,}[A-Z0-9]*$/.test(raw) || /^[A-Z][a-z]+[A-Z]/.test(raw);

/** Tokens of a text: { raw, norm, stem, parts, word } where word is the whitespace-word index. */
export function tokens(text) {
  const out = [];
  const words = String(text).split(/\s+/).filter(Boolean);
  words.forEach((w, i) => {
    for (const m of w.matchAll(/`[^`]+`|[A-Za-z0-9_$@][A-Za-z0-9_$@.\/()'-]*/g)) {
      let raw = m[0].replace(/^`|`$/g, "").replace(/[.,;:!?)'-]+$/, "").replace(/^'+/, "");
      if (raw.endsWith("(")) raw += ")";
      if (!raw) continue;
      const norm = raw.toLowerCase().replace(/’/g, "'");
      const code = isIdentifier(raw) || m[0].startsWith("`");
      out.push({ raw, norm, stem: code ? norm.replace(/\(\)$/, "") : stem(norm.replace(/'/g, "")), parts: parts(raw), word: i, code });
    }
  });
  return out;
}

/** The sentences of a summary (bullets and lines count as sentences). */
export function sentences(text) {
  return String(text)
    .split(/\n+|(?<=[.!?;])\s+(?=[A-Z0-9`"'(\-*•])/)
    .map((s) => s.replace(/^\s*([-*•]|\d+[.)])\s*/, "").trim())
    .filter((s) => /[A-Za-z0-9]/.test(s));
}

function bag(text) {
  const set = new Set();
  let neg = false, only = false;
  for (const t of tokens(text)) {
    set.add(t.stem);
    set.add(t.norm.replace(/\(\)$/, ""));
    for (const p of t.parts) set.add(p);
    if (NEGATIONS.has(t.norm)) neg = true;
    if (RESTRICT.has(t.norm)) only = true;
  }
  if (/\bdo not\b|\bdoes not\b|\bmust not\b|\bshould not\b|\bnever\b|\bno\b|\binstead of\b|\brather than\b/i.test(text)) neg = true;
  return { set, neg, only };
}

const has = (b, t) => b.set.has(t.stem) || b.set.has(t.norm.replace(/\(\)$/, "")) || (t.parts.length > 1 && t.parts.every((p) => b.set.has(p)));

/** Analyse a rule's text: content tokens and key terms. `names` = file stems / folder names from the city. */
export function ruleTerms(text, names = new Set()) {
  const toks = tokens(text);
  const content = [];
  const keys = [];
  const seen = new Set();
  let neg = false, only = false;
  for (const t of toks) {
    if (NEGATIONS.has(t.norm)) { neg = true; continue; }
    if (RESTRICT.has(t.norm)) { only = true; continue; }
    if (STOP.has(t.norm)) continue;
    if (!seen.has(t.stem)) {
      seen.add(t.stem);
      content.push(t);
      if (t.code || /\d/.test(t.raw) || names.has(t.norm)) keys.push(t);
    }
  }
  if (/\bdo not\b|\bmust not\b|\bshould not\b/i.test(text)) neg = true;
  // clauses ("...; ...", "...: ...", "... then ..."): a summary keeps the rule only if it keeps each one
  const clauses = [];
  // forbidden: the content words a negation governs (after it, in its clause), minus the words the rule
  // also uses positively ("cache ... 5 minutes; never cache authenticated responses" forbids "authenticated")
  const scoped = new Set(), positive = new Set();
  for (const part of String(text).split(/[;:]|\bthen\b/i)) {
    const ct = [];
    let after = false;
    for (const t of tokens(part)) {
      if (NEGATIONS.has(t.norm)) { after = true; continue; }
      if (t.norm === "not") { after = true; continue; }
      if (RESTRICT.has(t.norm) || STOP.has(t.norm)) continue;
      ct.push(t);
      (after ? scoped : positive).add(t.stem);
    }
    if (ct.length) clauses.push(ct);
  }
  const forbidden = [...scoped].filter((x) => !positive.has(x));
  return { toks, content, keys, neg, only, clauses, forbidden };
}

/** Word pairs where a summary saying one, about a rule that says the other, contradicts it. */
const OPPOSITE = [["off", "enabled"], ["off", "enable"], ["disabled", "enabled"], ["disable", "enable"], ["allow", "forbid"], ["allowed", "forbidden"], ["allow", "deny"], ["true", "false"]];

/**
 * Classify one rule against a summary. Returns
 * { state: kept|weak|lost, overlap, keys: [...], missing: [...], weakKeep: [word indices], window }.
 */
export function classify(ruleText, summary, { names } = {}) {
  const r = ruleTerms(ruleText, names);
  const sents = sentences(summary);
  const windows = [];
  sents.forEach((s, i) => {
    windows.push(s);
    if (i + 1 < sents.length) windows.push(`${s} ${sents[i + 1]}`);
  });
  if (!windows.length) windows.push("");
  const keyNames = [...r.keys.map((t) => t.raw), ...(r.neg ? ["(negation)"] : []), ...(r.only ? ["(only)"] : [])];
  // a rule of common words only ("Always do this.") has nothing to measure: kept when the window quotes it
  const plain = (s) => ` ${String(s).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;
  const quoted = (w) => !r.content.length && !keyNames.length && plain(ruleText).trim() !== "" && plain(w).includes(plain(ruleText));
  // what the rule's state would be if window w were the summary's best match
  const judge = (b, w) => {
    const found = r.content.filter((t) => has(b, t));
    const overlap = r.content.length ? found.length / r.content.length : (r.neg && b.neg) || (r.only && b.only) || quoted(w) ? 1 : 0;
    const missing = [
      ...r.keys.filter((t) => !has(b, t)).map((t) => t.raw),
      ...(r.neg && !b.neg ? ["(negation)"] : []),
      ...(r.only && !b.only ? ["(only)"] : []),
    ];
    const keyShare = keyNames.length ? (keyNames.length - missing.length) / keyNames.length : 1;
    // a clause of two or more content words with fewer than half of them here was dropped
    const dropped = r.clauses.filter((c) => c.length >= 2 && c.filter((t) => has(b, t)).length / c.length < 0.5).length;
    // the window states what the rule forbids, with no negation in it
    const stated = r.forbidden.length > 0 && !b.neg && r.forbidden.filter((x) => b.set.has(x)).length / r.forbidden.length >= 0.5;
    const said = new Set(r.toks.map((t) => t.norm));
    const opposite = OPPOSITE.some(([x, y]) => (said.has(x) && b.set.has(y) && !b.set.has(x)) || (said.has(y) && b.set.has(x) && !b.set.has(y)));
    const state = stated || opposite ? "lost"
      : !missing.length && !dropped && overlap >= 0.5 ? "kept"
      : overlap < 0.3 && (!keyNames.length || keyShare < 0.5) ? "lost" : "weak";
    return { overlap, missing, state, rank: state === "kept" ? 2 : state === "weak" ? 1 : 0 };
  };
  // The best window keeps the rule best, then scores highest, then is shortest. Judging the state
  // first makes the check monotone: more summary text can never demote a rule (test/pbt.test.mjs).
  let best = null;
  for (const w of windows) {
    const b = bag(w);
    const hit = r.content.filter((t) => has(b, t)).length;
    const keyHit = r.keys.filter((t) => has(b, t)).length + (r.neg && b.neg ? 1 : 0) + (r.only && b.only ? 1 : 0);
    const score = hit + keyHit;
    const j = judge(b, w);
    if (!best || j.rank > best.j.rank || (j.rank === best.j.rank && (score > best.score || (score === best.score && w.length < best.w.length)))) best = { w, b, score, j };
  }
  const { b } = best;
  const { overlap, missing, state } = best.j;
  // which of the rule's words survived (the viewer lights them)
  const survived = new Set();
  for (const t of r.toks) {
    if (STOP.has(t.norm)) continue;
    if (NEGATIONS.has(t.norm) ? b.neg : RESTRICT.has(t.norm) ? b.only : has(b, t)) survived.add(t.word);
  }
  return {
    state,
    overlap: +overlap.toFixed(2),
    keys: keyNames,
    missing,
    weakKeep: state === "weak" ? [...survived].sort((x, y) => x - y) : [],
    window: best.w.length > 240 ? best.w.slice(0, 237) + "…" : best.w,
  };
}

/** Jaccard similarity of two texts' content stems (for duplicate detection). */
export function similarity(a, b) {
  const sa = new Set(ruleTerms(a).content.map((t) => t.stem));
  const sb = new Set(ruleTerms(b).content.map((t) => t.stem));
  const na = ruleTerms(a).neg, nb = ruleTerms(b).neg;
  if (!sa.size && !sb.size) return 1;
  let inter = 0;
  for (const s of sa) if (sb.has(s)) inter++;
  const j = inter / (sa.size + sb.size - inter);
  return na === nb ? j : j * 0.5;
}

/** Sentences of a prompt that read like a rule, constraint or decision (for the Prompt Submit hook). */
export function ruleSentences(prompt) {
  const RULE = /\b(must|must not|never|always|do not|don't|dont|only|should not|shouldn't|avoid|no new|stays?|keep|make sure|ensure|forbid|not allowed|required?|instead of|by default|every|each|rule|constraint|decision|decided|from now on|prefer)\b|^(no|never|don't|do not|only|always)\b/i;
  const out = [];
  for (const s of String(prompt).split(/\n+|(?<=[.!?])\s+/)) {
    const t = s.replace(/^\s*([-*•]|\d+[.)])\s*/, "").trim();
    const words = t.split(/\s+/).filter(Boolean).length;
    if (words < 3 || words > 40) continue;
    if (/\?\s*$/.test(t)) continue; // questions are not rules
    if (RULE.test(t)) out.push(t);
  }
  return out;
}
