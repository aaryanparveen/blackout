/*
 * O3, plant your own rule (Explore). One chip in the band, "Plant a rule", opens a sandbox in the
 * band's place:
 *   - the visitor types a rule; it is filed into a building by the folder inference `blackout remember`
 *     uses (ledger.mjs inferFolder, ported below: ledger.mjs reads files, so it cannot load here);
 *   - the rule lands in an in-browser copy of the live ledger, applied with city.applyLedger. Nothing is
 *     written anywhere: not to disk, not to data/ledger.json;
 *   - "Compact now" writes a simulated summary, labelled as one, that drops and paraphrases rules (the
 *     visitor's first), then runs the real checker (blackout/src/text.mjs) on it. The city shows the
 *     fallen and torn notices; "Restore" puts them back word for word;
 *   - leaving the sandbox (its button, or another tab) puts the live ledger back.
 */
import "./plant.css";
import { similarity, ruleTerms } from "../../../blackout/src/text.mjs";
import { forecast } from "../../../blackout/src/forecast.mjs";
import { ledgerIndex } from "../ui/data.js";
import { buildingShot } from "../shots.js";
import { elevation } from "../director.js";
import { cityOf, cityNames, checkAll, stemOf, NOT_NAMES } from "./checker.js";

// ───────────── where a rule goes: ledger.mjs inferFolder, line for line ─────────────
function normPath(p) {
  if (p == null) return p;
  let s = String(p).trim().replaceAll("\\", "/");
  s = s.replace(/^\.\/+/, "").replace(/\/+$/, "").replace(/\/{2,}/g, "/");
  return s === "" ? "." : s;
}
function buildingFor(city, path) {
  const p = normPath(path);
  const set = new Set(city.folders.map((f) => f.path));
  if (set.has(p)) return p;
  for (let d = p; d.includes("/"); ) {
    d = d.slice(0, d.lastIndexOf("/"));
    if (set.has(d)) return d;
  }
  return set.has(".") ? "." : null;
}
function rootBuilding(city) {
  if (city.folders.some((f) => f.path === ".")) return ".";
  const door = city.folders.find((f) => f.slot === "building 1");
  if (door) return door.path;
  return [...city.folders].sort((a, b) => a.path.split("/").length - b.path.split("/").length || (a.path < b.path ? -1 : 1))[0]?.path ?? ".";
}
const singular = (w) => w.toLowerCase().replace(/ies$/, "y").replace(/(?<!s)s$/, "");

/** Each name in the text votes for the buildings it matches; best score >= 2.5 wins, else the repo root. */
export function inferFolder(city, text) {
  const folders = city.folders;
  const roleOf = new Map(folders.map((f) => [f.path, f.role]));
  const talks = {
    tests: /\b(tests?|specs?|testing)\b/i.test(text),
    docs: /\b(docs?|documentation|readme)\b/i.test(text),
    examples: /\b(examples?|sandbox|scripts?|demo)\b/i.test(text),
  };
  const offTopic = (p) => {
    const r = roleOf.get(p);
    if (r === "tests") return !talks.tests;
    if (r === "docs") return !talks.docs;
    if (["examples", "sandbox", "scripts"].includes(r)) return !talks.examples;
    return false;
  };
  const prefer = talks.tests ? (p) => roleOf.get(p) === "tests" : talks.docs ? (p) => roleOf.get(p) === "docs" : (p) => !offTopic(p);
  const score = new Map();
  const why = new Map();
  const add = (paths, pts, reason) => {
    let ps = [...new Set(paths)];
    if (!ps.length) return;
    const preferred = ps.filter(prefer);
    if (preferred.length) ps = preferred;
    else if (ps.every(offTopic)) pts /= 2;
    for (const p of ps) {
      score.set(p, (score.get(p) ?? 0) + pts / ps.length);
      if (!why.has(p)) why.set(p, reason);
    }
  };
  const fullFiles = [];
  for (const f of folders) for (const [n] of f.files) fullFiles.push({ folder: f.path, full: f.path === "." ? n : `${f.path}/${n}`, name: n.split("/").at(-1), stem: stemOf(n) });
  const raw = String(text).match(/[A-Za-z0-9_@.\-\/]+/g) ?? [];
  const seen = new Set();
  for (let tok of raw) {
    tok = tok.replace(/^[./]+(?=\w)/, "").replace(/[.,;:)]+$/, "").replace(/\/$/, "");
    if (!tok || seen.has(tok.toLowerCase())) continue;
    seen.add(tok.toLowerCase());
    const low = tok.toLowerCase();
    if (tok.includes("/")) {
      const exact = folders.filter((f) => f.path.toLowerCase() === low).map((f) => f.path);
      if (exact.length) { add(exact, 10, `"${tok}" names the folder`); continue; }
      const file = fullFiles.filter((f) => f.full.toLowerCase() === low);
      if (file.length) { add(file.map((f) => f.folder), 10, `"${tok}" is a file there`); continue; }
      const tailF = folders.filter((f) => f.path.toLowerCase().endsWith("/" + low)).map((f) => f.path);
      if (tailF.length) { add(tailF, 8, `"${tok}" names the folder`); continue; }
      const tail = fullFiles.filter((f) => f.full.toLowerCase().endsWith("/" + low));
      if (tail.length) { add([...new Set(tail.map((f) => f.folder))], 8, `"${tok}" is a file there`); continue; }
      const inner = buildingFor(city, tok);
      if (inner && inner !== ".") { add([inner], 6, `"${tok}" is inside it`); continue; }
    }
    if (/\.\w{1,5}$/.test(tok)) {
      const byName = fullFiles.filter((f) => f.name.toLowerCase() === low);
      if (byName.length) { add([...new Set(byName.map((f) => f.folder))], 6, `"${tok}" is a file there`); continue; }
    }
    const word = low.replace(/\(\)$/, "").split(".").at(-1);
    if (word.length < 3 || NOT_NAMES.has(word)) continue;
    const byFolder = folders.filter((f) => singular(f.path.split("/").at(-1)) === singular(word)).map((f) => f.path);
    add(byFolder, 4, `"${tok}" names the folder`);
    const ident = low.replace(/\(\)$/, "");
    const byStem = [...new Set(fullFiles.filter((f) => f.stem === ident || f.stem === word || singular(f.stem) === singular(word)).map((f) => f.folder))];
    add(byStem, 3, `"${tok}" matches a file there`);
  }
  const slotRank = (p) => (folders.find((f) => f.path === p)?.slot ? 0 : 1);
  const ranked = [...score].sort((a, b) => b[1] - a[1] || slotRank(a[0]) - slotRank(b[0]) || a[0].length - b[0].length || (a[0] < b[0] ? -1 : 1));
  if (ranked.length && ranked[0][1] >= 2.5) return { folder: ranked[0][0], how: why.get(ranked[0][0]) };
  return { folder: rootBuilding(city), how: "no folder or file named; filed at the repo root" };
}

// ───────────── the simulated summary ─────────────
/** A summary's paraphrase: the rule's plain words without its key terms, its "no" or its "only". */
function paraphrase(text, names) {
  const r = ruleTerms(text, names);
  const keys = new Set(r.keys.map((t) => t.stem));
  const plain = r.content.filter((t) => !keys.has(t.stem)).map((t) => t.raw.toLowerCase());
  // a rule with nothing to lose but words loses half of them
  const kept = keys.size || r.neg || r.only ? plain : plain.slice(0, Math.max(1, Math.floor(r.content.length * 0.45)));
  return kept.length ? `The user mentioned ${kept.join(" ")}.` : "The user gave one more rule.";
}

/**
 * Which rules the simulated summary drops and paraphrases. Ranked by the forecast's risk: of the
 * visitor's rules the riskiest is dropped and the rest paraphrased; of the ledger's own, the riskiest
 * is dropped and the next paraphrased. Everything else is kept word for word.
 */
function plan(rules, planted, risk) {
  const order = new Map((risk?.rules ?? []).map((r, i) => [r.id, i]));
  const ranked = [...rules].sort((a, b) => (order.get(a.id) ?? 1e9) - (order.get(b.id) ?? 1e9));
  const mine = ranked.filter((r) => planted.has(r.id));
  const theirs = ranked.filter((r) => !planted.has(r.id));
  const fate = new Map(rules.map((r) => [r.id, "keep"]));
  mine.forEach((r, i) => fate.set(r.id, i === 0 ? "drop" : "paraphrase"));
  theirs.forEach((r, i) => i < 2 && fate.set(r.id, i === 0 ? "drop" : "paraphrase"));
  return fate;
}

function summaryText(rules, fate, names, repo) {
  const kept = rules.filter((r) => fate.get(r.id) === "keep");
  const para = rules.filter((r) => fate.get(r.id) === "paraphrase");
  const out = [`A simulated summary, written by this page in place of Kiro's. The user is working on ${repo || "this codebase"} with the agent.`];
  if (kept.length) out.push("Rules and decisions:", ...kept.map((r) => `- ${r.text}`));
  // a line between the two lists, so no paraphrase shares a window with a rule kept word for word
  if (para.length) out.push("Open threads:", ...para.map((r) => `- ${paraphrase(r.text, names)}`));
  out.push("Next: carry on with the current task.");
  return out.join("\n");
}

// ───────────── the panel ─────────────
const el = (tag, cls, ...kids) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k);
  return e;
};
const button = (cls, label, onclick) => {
  const b = el("button", cls, label);
  b.type = "button";
  b.addEventListener("click", onclick);
  return b;
};
const STATE = { lit: "Lit", weak: "Weak", lost: "Lost", restored: "Restored", broken: "Broken" };
const stateTag = (s) => {
  const t = el("span", "state", el("span", `mark mark--${s}`), STATE[s] ?? s);
  t.dataset.state = s;
  return t;
};
/** The band's way of showing a weak rule: the words its paraphrase dropped, struck. */
function ruleText(r) {
  const p = el("span", "rule__text");
  if (r.state !== "weak" || !r.weakKeep?.length) return (p.textContent = r.text), p;
  const keep = new Set(r.weakKeep);
  r.text.split(/\s+/).filter(Boolean).forEach((w, i) => {
    if (i) p.append(" ");
    p.append(keep.has(i) ? w : el("s", "rule__gone", w));
  });
  return p;
}
const PIN = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M9.6 1.8l4.6 4.6-1.4.5-2.6 2.6.3 3-1.1 1.1-2.9-2.9-3.4 3.4-.9-.9 3.4-3.4-2.9-2.9 1.1-1.1 3 .3 2.6-2.6z" fill="currentColor"/></svg>';
const nowIso = () => new Date().toISOString();
const nextId = (rules) => `R${rules.reduce((m, r) => Math.max(m, +String(r.id).replace(/\D/g, "") || 0), 0) + 1}`;
const list = (ids) => (ids.length < 2 ? ids.join("") : `${ids.slice(0, -1).join(", ")} and ${ids.at(-1)}`);

export function create(ctx) {
  const info = document.getElementById("info");
  const band = info?.parentElement;
  if (!info || !band) return null;
  const city = cityOf(ctx.data);
  const names = cityNames(city);

  let sandbox = null; // the in-browser ledger (raw, as city.applyLedger reads it)
  let planted = new Set();
  let reassert = false;
  let last = null; // { summary, results } of the last simulated compaction
  let note = null; // the line under the input

  // ── the entry point: one chip in the band's actions ──
  const entry = button("chip pl-entry", "", () => enter());
  entry.innerHTML = `${PIN}Plant a rule`;
  // only in Explore's rest state and a building's read: not the clock's, a room's or a rule's
  const wanted = (read) => !!read && (read.classList.contains("info--idle") ? !!read.querySelector(".info__lead .goto")
    : ![...read.classList].some((c) => c.startsWith("kg-")) && !!read.querySelector("[aria-label='Import links']"));
  const mount = () => {
    if (sandbox || ctx.tab !== "explore") return entry.remove();
    const read = info.querySelector(":scope > .info");
    const lead = wanted(read) && read.querySelector(":scope > .info__lead");
    if (!lead) return entry.remove();
    const actions = lead.querySelector(".actions");
    if (actions) {
      if (entry.parentElement !== actions) actions.append(entry);
    } else {
      const goto = lead.querySelector(".goto");
      if (entry.parentElement !== lead) goto ? lead.insertBefore(entry, goto) : lead.append(entry);
    }
  };
  new MutationObserver(mount).observe(info, { childList: true });

  // ── the panel, in the band's place ──
  const panel = el("div", "pl");
  panel.hidden = true;
  panel.setAttribute("role", "region");
  panel.setAttribute("aria-label", "Plant a rule: a sandbox");
  band.append(panel);
  const input = el("input", "pl__input");
  input.type = "text";
  input.placeholder = "Never log request bodies in http.js";
  input.setAttribute("aria-label", "A rule, in your words");
  input.maxLength = 240;
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") plant();
    e.stopPropagation(); // typing is not a shortcut (M for sound, Space for the player)
  });

  /** The sandbox as the views read it: folders resolved the way main.js resolves the live one. */
  function normalised() {
    const folder = (f) => ctx.city.folderOf?.(f)?.path ?? f;
    const file = (f) => ctx.city.fileKey?.(f) ?? f;
    return { ...sandbox, raw: sandbox, rules: sandbox.rules.map((r) => ({ ...r, folder: folder(r.folder), history: r.history ?? [] })), context: (sandbox.context ?? []).map(file) };
  }
  function apply() {
    if (!sandbox) return;
    sandbox.updatedAt = nowIso();
    ctx.city.applyLedger?.(sandbox);
    ctx.world.refresh();
    const l = normalised();
    let risk = null;
    try {
      risk = forecast(l, { city: ctx.data });
    } catch {}
    ctx.band.setLedger(l, ledgerIndex(l, ctx.data), risk);
    render();
  }

  function enter() {
    const live = ctx.ledger?.raw ?? ctx.ledger;
    sandbox = JSON.parse(JSON.stringify({ rules: [], context: [], compactions: [], violations: [], ...(live ?? {}) }));
    sandbox.sandbox = true;
    planted = new Set();
    last = null;
    note = null;
    entry.remove();
    panel.hidden = false;
    apply();
    input.focus();
  }

  function leave() {
    if (!sandbox) return;
    sandbox = null;
    panel.hidden = true;
    const live = ctx.ledger;
    if (live) {
      ctx.city.applyLedger?.(live.raw ?? live);
      ctx.world.refresh();
      ctx.band.setLedger(live, ctx.ix, ctx.risk);
    }
    if (ctx.tab === "explore") ctx.selected ? ctx.band.building(ctx.selected, { selected: true }) : ctx.band.idle("explore");
    mount();
  }

  function plant() {
    const text = input.value.replace(/\s+/g, " ").trim();
    if (!sandbox || !text) return;
    const dup = sandbox.rules.find((r) => similarity(r.text, text) >= 0.8);
    if (dup) {
      note = { id: dup.id, folder: dup.folder, how: "already in the ledger" };
      render();
      return showRule(dup.id);
    }
    const placed = inferFolder(city, text);
    const at = nowIso();
    const rule = {
      id: nextId(sandbox.rules), folder: placed.folder, text, kind: "user", state: "lit", weakKeep: [], createdAt: at,
      history: [{ at, state: "lit", via: "remember" }], source: "viewer", confirmed: true,
    };
    sandbox.rules.push(rule);
    planted.add(rule.id);
    note = { id: rule.id, folder: rule.folder, how: placed.how };
    input.value = "";
    if (ctx.sound?.enabled) ctx.sound.play?.([{ cue: "filed" }]);
    apply();
    showRule(rule.id);
  }

  /** Open the rule's building and fly to its room: a flat elevation about three rooms wide. */
  function showRule(id) {
    const r = sandbox?.rules.find((x) => x.id === id);
    if (!r) return;
    const path = ctx.city.folderOf?.(r.folder)?.path ?? r.folder;
    ctx.focus(path); // selects it, opens the cutaway, reads it in the band
    const b = ctx.world.get(path);
    const room = b?.interior?.rooms?.find((x) => x.rule?.id === id);
    if (!room || !b.frame || !ctx.director.flyTo) return;
    const base = buildingShot(b);
    const frameH = Math.min(base.frameH, Math.max(7, 15 / Math.max(0.6, ctx.camera.aspect)));
    const shot = { ...elevation(b.frame, { name: id, u: room.cx, v: room.cy, frameH, clip: base.clip }), id: `plant:${id}`, push: 0, explore: true, approach: base.approach };
    ctx.director.flyTo(shot, { duration: 1.2 });
    if (!ctx.director.orbit) ctx.director.enableOrbit(new ctx.THREE.Vector3().fromArray(shot.target));
  }

  /** ledger.mjs check(), on the simulated summary: the same states, weakKeep and compaction entry. */
  function compact() {
    if (!sandbox || !planted.size) return;
    const l = normalised();
    let risk = null;
    try {
      risk = forecast(l, { city: ctx.data });
    } catch {}
    const fate = plan(sandbox.rules, planted, risk);
    const summary = summaryText(sandbox.rules, fate, names, ctx.data.repo?.name);
    const results = checkAll(sandbox.rules, summary, names);
    const at = nowIso();
    const entryC = { at, kept: [], weak: [], lost: [], restored: [], summaryChars: summary.length, details: {}, simulated: true };
    for (const { rule: r, ...c } of results) {
      entryC[c.state].push(r.id);
      entryC.details[r.id] = { overlap: c.overlap, missing: c.missing, matched: c.window };
      r.weakKeep = c.weakKeep;
      const to = c.state === "kept" ? (r.state !== "broken" && r.state !== "lit" ? "lit" : null) : c.state;
      if (to) {
        r.state = to;
        (r.history ??= []).push({ at, state: to, via: "compaction" });
      }
    }
    sandbox.compactions = [...(sandbox.compactions ?? []), entryC];
    last = { summary, entry: entryC };
    if (ctx.sound?.enabled) ctx.sound.play?.([{ cue: "midnight" }, ...entryC.lost.map(() => ({ cue: "lost" })), ...entryC.weak.map(() => ({ cue: "weak" }))]);
    apply();
    // fly to the visitor's hardest-hit rule, else the first rule the summary lost
    const hit = [...planted].reverse().find((id) => entryC.lost.includes(id)) ?? [...planted].reverse().find((id) => entryC.weak.includes(id)) ?? entryC.lost[0] ?? entryC.weak[0];
    if (hit) showRule(hit);
  }

  /** ledger.mjs restore(): every lost or weak rule back, word for word. */
  function restore() {
    if (!sandbox || !last) return;
    const at = nowIso();
    const back = sandbox.rules.filter((r) => r.state === "lost" || r.state === "weak");
    for (const r of back) {
      if (!last.entry.restored.includes(r.id)) last.entry.restored.push(r.id);
      r.state = "restored";
      (r.history ??= []).push({ at, state: "restored", via: "restore" });
    }
    last.back = back.map((r) => r.id);
    if (ctx.sound?.enabled) ctx.sound.play?.(back.map(() => ({ cue: "restored" })));
    apply();
  }

  function render() {
    if (!sandbox) return;
    const mine = sandbox.rules.filter((r) => planted.has(r.id));
    // one next step at a time: compact, then restore, then compact again
    const next = !last
      ? button("chip chip--go", "Compact now", () => compact())
      : !last.back ? button("chip chip--go", "Restore", () => restore()) : button("chip chip--go", "Compact again", () => compact());
    next.disabled = !mine.length;
    const lead = el("div", "info__lead",
      el("p", "pl__title", "Plant a rule"),
      el("p", "muted small", "A sandbox in this browser: nothing is written to the ledger. Leaving it puts the live city back."),
      el("div", "actions", next, button("chip", "Leave the sandbox", () => leave())));

    const where = (r) => ctx.city.folderOf?.(r.folder)?.path ?? r.folder;
    const form = el("section", "col",
      el("h3", null, "Your rule"),
      el("div", "pl__form", input, button("chip chip--go", "Plant", () => plant())),
      note ? el("p", "pl__note", el("code", null, note.id), note.how === "already in the ledger" ? " is already in the ledger, in " : " filed in ",
        button("linkish", el("code", null, note.folder), () => showRule(note.id)),
        note.how === "already in the ledger" ? "." : `: ${note.how}.`)
        : el("p", "pl__note muted", "Filed the way ", el("code", null, "blackout remember"), " files it: by the folders and files the rule names."));

    const plantedCol = el("section", "col",
      el("h3", null, "Planted", mine.length ? el("span", "num", String(mine.length)) : null),
      mine.length
        ? el("ul", "rules", mine.map((r) => {
          const li = el("li", "rule", el("span", "rule__id", r.id), stateTag(r.state), ruleText(r),
            el("p", "said", button("linkish", el("code", null, where(r)), () => showRule(r.id))));
          li.dataset.state = r.state;
          return li;
        }))
        : el("p", "muted", "Nothing planted yet."));

    const comp = el("section", "col");
    comp.append(el("h3", null, last ? "Simulated compaction" : "Compaction"));
    if (!last) comp.append(el("p", "small muted", "Compact now writes a summary that drops and paraphrases rules, yours first, then runs the real checker on it."));
    else {
      const e = last.entry;
      const tag = (k, ids, label) => {
        if (!ids.length) return null;
        const t = stateTag(k);
        if (label) t.lastChild.textContent = label;
        return el("span", "pl__res", t, el("span", "pl__ids", ids.join(", ")));
      };
      comp.append(el("pre", "pl__summary", last.summary), el("p", "pl__rows", tag("lit", e.kept, "Kept"), tag("weak", e.weak), tag("lost", e.lost)));
      if (last.back) comp.append(el("p", "small pl__back", last.back.length ? `Put back ${list(last.back)}, word for word.` : "Nothing to put back."));
    }
    const focused = document.activeElement === input;
    panel.replaceChildren(el("div", "info pl__grid", lead, form, plantedCol, comp));
    if (focused) input.focus();
  }

  return {
    update() {
      if (!sandbox || !reassert) return;
      // main.js applied a new live ledger under the sandbox: put the sandbox back
      reassert = false;
      apply();
    },
    onLedger() {
      if (sandbox) reassert = true;
    },
    onTab(name) {
      if (name === "explore") return mount();
      if (name !== "how") leave(); // the page lies over everything; the sandbox waits under it
    },
  };
}
