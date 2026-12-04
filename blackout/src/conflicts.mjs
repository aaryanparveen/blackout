// blackout conflicts (U7): rules that pull against each other.
//
// Two rules conflict when they govern the same or overlapping folders (the same building, one inside
// the other, or one filed at the repo root) and say opposite things about the same subject:
//
//   opposite    "Never use named exports."              against "Always use named exports."
//               "No new runtime dependencies."          against "Add p-retry as a runtime dependency."
//               "Use fetch, not xhr."                   against "Use xhr for file uploads."
//   only-also   "Only retry GET, HEAD, OPTIONS."        against "Also retry POST requests."
//   two-lists   "Only retry GET and HEAD."              against "Only retry GET, HEAD, OPTIONS, PUT, DELETE."
//
// A heuristic on words, tuned to stay quiet when unsure (a false alarm costs the developer's trust):
//   - each rule is split into claims: "X, not Y" / "X instead of Y" / "X rather than Y" give a positive
//     claim on X and a negative one on Y; "except …", "unless …", "other than …" carve out exceptions;
//   - a claim is negative ("no", "never", "don't", "avoid", …), "only" (positive, restricted to a list)
//     or positive; its subject is its content words (text.mjs stems) minus filler such as new/add/any;
//   - opposite: the negative claim's subject is wholly inside the positive one's (the positive asks for
//     something the prohibition covers), and no exception of either rule touches the other's subject;
//     a one-word subject must be a code name or at least three letters long;
//   - only-also: an "only" claim with listed items, and a positive claim that names an item of the same
//     shape outside the list, about the same thing (it says also/too/as well, or uses no other words);
//   - two-lists: two "only" claims about the same thing with different lists.
// It does not know synonyms, so "keep dependencies minimal" against "add p-retry" is not found.
//
// Pure: imports only text.mjs (pure), so the viewer can import it for the red string between buildings.
//
//   import { conflicts } from "./conflicts.mjs";
//   conflicts(ledger, { city })  → [{ a: "R3", b: "R8", folders: ["lib/core", "lib/core"], kind, subject, why }]

import { ruleTerms, stem, tokens } from "./text.mjs";

// words that carry no subject of their own (beyond text.mjs's stopwords)
const FILLER = new Set(
  ("new add adds added adding introduce introduces introducing any more extra again please fine ok okay allowed allow allows " +
    "permitted acceptable required require requires need needs prefer preferred instead ever rule rules thing things else other others " +
    "too well additionally plus addition").split(" "),
);
const FILLER_STEMS = new Set([...FILLER].map((w) => stem(w)));
const ADDITIVE = /\b(also|too|as well|additionally|in addition|plus)\b/i;
const ONLY = /\b(only|solely|exclusively)\b/i;
// "only X, nothing else" is still an "only" claim, not a negative one
const ONLY_TAIL = /[,;:]?\s*\b(?:and\s+)?(?:nothing|none)\s+else\b|[,;:]?\s*\b(?:and\s+)?no\s+others?\b|[,;:]?\s*\bnot\s+(?:any\s+)?others?\b|[,;:]?\s*\bnothing\s+more\b/gi;
const SPLIT = /\s*,\s*(?:but\s+)?(?:not|never)\s+|\s+instead\s+of\s+|\s+rather\s+than\s+/i;
const EXCEPT = /\s*,?\s*\b(?:except(?:\s+for)?|unless|other\s+than|apart\s+from|but\s+not|excluding)\b\s*/i;

const isRoot = (f) => f == null || f === "" || f === "." || f === "/";

/** The repo root's building, as ledger.mjs rootBuilding (repeated here so this module stays pure). */
function rootOf(city) {
  if (!city?.folders?.length) return ".";
  if (city.folders.some((f) => f.path === ".")) return ".";
  return city.folders.find((f) => f.slot === "building 1")?.path ?? ".";
}

/** Same building, one inside the other, or either at the repo root. */
export function overlaps(a, b, root = ".") {
  const x = String(a ?? "."), y = String(b ?? ".");
  if (isRoot(x) || isRoot(y) || x === root || y === root || x === y) return true;
  return x.startsWith(y + "/") || y.startsWith(x + "/");
}

/** Item shape, so "POST" counts as one more of "GET, HEAD" but "ECONNRESET" next to "http, xhr" does not. */
const shape = (raw) =>
  /^\d/.test(raw) ? "number" : /^[A-Z][A-Z0-9_]+$/.test(raw) ? "caps" : /[._/()]/.test(raw) ? "path" : /[a-z][A-Z]/.test(raw) ? "camel" : /^[A-Z]/.test(raw) ? "title" : "word";

/** Words in comma lists ("http, xhr and fetch", "GET, HEAD, OPTIONS") as lower-case stems. */
function listWords(text) {
  const out = new Set();
  const ws = String(text).split(/\s+/).filter(Boolean);
  const clean = (w) => (w ?? "").replace(/^[^\w`]+|[^\w`)]+$/g, "");
  for (let i = 0; i < ws.length; i++) {
    if (!/,$/.test(ws[i])) continue;
    const items = [i];
    let j = i + 1;
    while (j < ws.length && /,$/.test(ws[j])) items.push(j++);
    if (/^(and|or|nor)$/i.test(clean(ws[j]))) j++;
    if (j < ws.length) {
      items.push(j);
      if (/^(and|or|nor)$/i.test(clean(ws[j + 1])) && j + 2 < ws.length) items.push((j += 2));
    }
    if (items.length >= 2) for (const k of items) if (clean(ws[k])) out.add(clean(ws[k]));
    i = j;
  }
  return out;
}

/** One claim of a clause: { pol: "neg" | "only" | "pos", subject: Map(stem → word), items: Map(stem → raw), core, except, additive }. */
function claim(text, pol, except = "") {
  const t = ruleTerms(text);
  const listed = listWords(text);
  const subject = new Map();
  const items = new Map();
  for (const tok of t.content) {
    if (FILLER.has(tok.norm) || FILLER_STEMS.has(tok.stem)) continue;
    if (!subject.has(tok.stem)) subject.set(tok.stem, tok.raw);
    if (tok.code || /\d/.test(tok.raw) || listed.has(tok.raw)) items.set(tok.stem, tok.raw);
  }
  const core = new Map([...subject].filter(([s]) => !items.has(s)));
  const ex = new Set(except ? ruleTerms(except).content.map((x) => x.stem) : []);
  return { pol, subject, items, core, except: ex, additive: ADDITIVE.test(text), code: new Set(t.content.filter((x) => x.code).map((x) => x.stem)) };
}

/** A rule's claims. "Use fetch, not xhr." → [pos {fetch}, neg {xhr}]. */
export function claims(text) {
  const out = [];
  let src = String(text ?? "").replace(/[\r\n]+/g, " ");
  const only = ONLY.test(src);
  if (only) src = src.replace(ONLY_TAIL, "");
  const [head, ...negs] = src.split(SPLIT);
  const [main, except = ""] = head.split(EXCEPT);
  out.push(claim(main, ONLY.test(main) ? "only" : ruleTerms(main).neg ? "neg" : "pos", except));
  for (const n of negs) {
    const [body, ex = ""] = n.split(EXCEPT);
    if (body.trim()) out.push(claim(body, "neg", ex));
  }
  return out.filter((c) => c.subject.size);
}

const keys = (m) => [...m.keys()];
const inside = (small, big) => keys(small).every((s) => big.has(s));
const touches = (ex, subject) => keys(subject).some((s) => ex.has(s));
const words = (m, limit = 6) => [...m.values()].slice(0, limit).join(" ");
const label = (r) => `${r.id}${r.kind === "compaction" ? " (set by the audit)" : ""}`;

/** Why two claims conflict, or null. a is from rule ra, b from rule rb. */
function clash(ra, ca, rb, cb) {
  // opposite: a prohibition that covers what the other rule asks for
  for (const [N, P, rn, rp] of [[ca, cb, ra, rb], [cb, ca, rb, ra]]) {
    if (N.pol !== "neg" || P.pol === "neg") continue;
    if (!inside(N.subject, P.subject)) continue;
    if (N.subject.size === 1) {
      const [s] = keys(N.subject);
      if (!(N.code.has(s) || N.items.has(s) || s.length >= 3)) continue;
    }
    if (touches(N.except, P.subject) || touches(P.except, N.subject)) continue;
    // an "only" list does not ask for the prohibited item unless it lists it
    if (P.pol === "only" && P.items.size && N.items.size && !keys(N.items).some((s) => P.items.has(s))) continue;
    return { kind: "opposite", subject: [...N.subject.values()], why: `${label(rn)} rules out "${words(N.subject)}", which ${label(rp)} asks for` };
  }
  // only-also and two-lists
  for (const [O, B, ro, rb2] of [[ca, cb, ra, rb], [cb, ca, rb, ra]]) {
    if (O.pol !== "only" || !O.items.size || B.pol === "neg" || !B.items.size) continue;
    const shapes = new Set([...O.items.values()].map(shape));
    const extra = [...B.items].filter(([s, raw]) => !O.items.has(s) && shapes.has(shape(raw)));
    if (!extra.length) continue;
    const sharedCore = keys(B.core).filter((s) => O.core.has(s));
    if (!sharedCore.length) continue;
    if (B.pol === "only") {
      const [small, big] = B.core.size <= O.core.size ? [B.core, O.core] : [O.core, B.core];
      if (!inside(small, big)) continue;
      const a = [...O.items.values()].join(", "), b = [...B.items.values()].join(", ");
      return { kind: "two-lists", subject: sharedCore.map((s) => O.core.get(s)), why: `${label(ro)} and ${label(rb2)} give different lists for "${sharedCore.map((s) => O.core.get(s)).join(" ")}": ${a} against ${b}` };
    }
    if (!(B.additive || inside(B.core, O.core))) continue;
    if (touches(O.except, B.subject)) continue;
    return { kind: "only-also", subject: sharedCore.map((s) => O.core.get(s)), why: `${label(ro)} allows only ${[...O.items.values()].join(", ")} for "${sharedCore.map((s) => O.core.get(s)).join(" ")}"; ${label(rb2)} adds ${extra.map(([, raw]) => raw).join(", ")}` };
  }
  return null;
}

const num = (id) => +String(id).replace(/\D/g, "") || 0;
const byId = (a, b) => num(a) - num(b) || String(a).localeCompare(String(b));

/**
 * Every conflicting pair in the ledger, a before b in id order, deterministic.
 * options.city  city.json, when known: its root building overlaps every folder.
 */
export function conflicts(ledger, { city = null } = {}) {
  const root = rootOf(city);
  const rules = (ledger?.rules ?? []).filter((r) => r && r.id != null && String(r.text ?? "").trim());
  const parsed = rules.map((r) => ({ r, cs: claims(r.text) })).sort((x, y) => byId(x.r.id, y.r.id));
  const out = [];
  for (let i = 0; i < parsed.length; i++) {
    for (let j = i + 1; j < parsed.length; j++) {
      const { r: ra, cs: as } = parsed[i], { r: rb, cs: bs } = parsed[j];
      if (ra.id === rb.id || !overlaps(ra.folder, rb.folder, root)) continue;
      let found = null;
      for (const ca of as) {
        for (const cb of bs) if ((found = clash(ra, ca, rb, cb))) break;
        if (found) break;
      }
      if (found) out.push({ a: String(ra.id), b: String(rb.id), folders: [ra.folder ?? ".", rb.folder ?? "."], ...found });
    }
  }
  return out;
}

/** One line per conflict, for a terminal. Rule text is not repeated; ids point into the ledger. */
export function formatConflicts(list) {
  if (!list.length) return "Blackout conflicts: none found (a heuristic: opposite instructions on the same words, in overlapping folders).";
  return [
    `Blackout conflicts: ${list.length} pair${list.length > 1 ? "s" : ""} of rules pull against each other (a heuristic; check them with the user):`,
    ...list.map((c) => `  ${c.a} <> ${c.b}  ${c.kind}  ${c.why.replace(/[\r\n]+/g, " ")}`),
  ].join("\n");
}
