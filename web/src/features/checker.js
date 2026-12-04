/*
 * O1, Try the checker (How it works page). Paste a compaction summary and the real check,
 * blackout/src/text.mjs `classify()`, reads it against a ledger's rules in the browser. Each rule
 * comes back as a paper notice like the ones pinned in the rooms: kept (whole), weak (torn, the
 * dropped words struck) or lost (fallen, every word struck).
 *
 * text.mjs is pure (no imports at all), so the viewer runs the same code as `blackout check`, the
 * MCP's check_compaction and the Post Compaction hook. The key terms come from the city the same way
 * the CLI gets them (ledger.mjs `cityNames`, ported below because ledger.mjs reads files).
 *
 * Also exported for features/plant.js: cityNames, checkAll, noticeEl.
 */
import "./checker.css";
import { classify } from "../../../blackout/src/text.mjs";

// ───────────── the CLI's key terms from the city (ledger.mjs cityNames, analyze.mjs isCode) ─────────────
const CODE_EXT = new Set([
  "js", "mjs", "cjs", "jsx", "ts", "tsx", "mts", "cts", "vue", "svelte", "astro",
  "py", "pyi", "go", "rs", "java", "kt", "kts", "scala", "groovy", "rb", "php", "c", "h", "cc", "cpp", "cxx", "hpp", "hh",
  "m", "mm", "cs", "fs", "swift", "dart", "lua", "r", "jl", "ex", "exs", "erl", "hrl", "hs", "ml", "mli", "clj", "cljs",
  "elm", "zig", "nim", "sol", "sh", "bash", "zsh", "fish", "ps1", "psm1", "pl", "pm", "sql", "graphql", "gql", "proto",
  "css", "scss", "sass", "less", "styl", "html", "htm", "tf", "hcl", "nix",
]);
const extOf = (name) => {
  const i = name.lastIndexOf(".");
  return i > 0 ? name.slice(i + 1).toLowerCase() : "";
};
const isCode = (name) => CODE_EXT.has(extOf(name));
export const stemOf = (name) => name.split("/").at(-1).split(".")[0].toLowerCase();
export const NOT_NAMES = new Set(["index", "main", "readme", "package", "test", "tests", "spec", "types", "init", "__init__", "mod", "lib", "src", "app", "data", "the", "and", "new", "all", "get", "set", "use"]);
const NOT_SOURCE = new Set(["tests", "docs", "examples", "sandbox", "scripts", "data", "repo"]);

/** The city as the CLI reads city.json: [{ path, files: [[name, lines]], role, slot }]. */
export const cityOf = (data) => ({ folders: [...(data?.folders?.values?.() ?? [])].map((f) => ({ path: f.path, files: f.files ?? [], role: f.role ?? "", slot: f.slot ?? null })) });

/** Stems of source files and names of source folders: words that name code, so they count as key terms. */
export function cityNames(city) {
  const names = new Set();
  for (const f of city?.folders ?? []) {
    if (NOT_SOURCE.has(f.role)) continue;
    for (const s of f.path.split("/")) if (s.length >= 3 && !NOT_NAMES.has(s.toLowerCase())) names.add(s.toLowerCase());
    for (const [n] of f.files) {
      if (!isCode(n)) continue;
      const s = stemOf(n);
      if (s.length >= 3 && !NOT_NAMES.has(s)) names.add(s);
    }
  }
  return names;
}

/** classify() every rule: [{ rule, ...result }] in the ledger's order. */
export const checkAll = (rules, summary, names) => rules.map((rule) => ({ rule, ...classify(rule.text, summary, { names }) }));

// ───────────── a paper notice ─────────────
const el = (tag, cls, ...kids) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k);
  return e;
};
const LABEL = { kept: "Kept", weak: "Weak", lost: "Lost" };
const missingWord = (m) => (m === "(negation)" ? "its “no”" : m === "(only)" ? "“only”" : m);

/** The rule's words, the dropped ones struck: weak strikes what weakKeep left out, lost strikes all. */
function words(text, state, keep) {
  const p = el("p", "nt__text");
  const kept = new Set(keep ?? []);
  text.split(/\s+/).filter(Boolean).forEach((w, i) => {
    if (i) p.append(" ");
    const gone = state === "lost" || (state === "weak" && !kept.has(i));
    p.append(gone ? el("s", "nt__gone", w) : w);
  });
  return p;
}

/**
 * A rule as a pinned paper notice. `result` is classify()'s answer (state, overlap, missing,
 * weakKeep); without one the notice is whole. `folder` is the label in its corner.
 */
export function noticeEl(rule, result, { folder = rule.folder, note = true } = {}) {
  const state = result?.state ?? "kept";
  const label = folder && folder !== "." && !folder.includes("/") ? `${folder}/` : folder || "";
  const paper = el("div", "nt__paper",
    el("p", "nt__head", el("span", "nt__id", rule.id), el("span", "nt__folder", label)),
    words(rule.text, result ? state : "kept", result?.weakKeep),
    result ? el("span", "nt__stamp", LABEL[state]) : null,
    state === "kept" ? el("span", "nt__doodle") : null);
  paper.setAttribute("aria-hidden", "true");
  const sr = el("span", "sr", `${rule.id}, ${result ? LABEL[state].toLowerCase() : "pinned"}: ${rule.text}`);
  let why = null;
  if (result && note) {
    const pct = `${Math.round(result.overlap * 100)}% of its words`;
    why = el("p", "nt__why", result.missing.length
      ? [el("span", "nt__miss", `Missing: ${result.missing.map(missingWord).join(", ")}.`), ` ${pct} found.`]
      : !result.keys?.length ? `No key terms to miss; ${pct} found.`
        : state === "kept" ? `Every key term found, and ${pct}.` : `Every key term found, but only ${pct}.`);
  }
  return el("li", `nt nt--${state}`, el("div", "nt__wrap", paper), sr, why);
}

// ───────────── the section on the How it works page ─────────────
const EXAMPLE = `Summary of the conversation so far:

The user asked for retries with exponential backoff in axios.

Decisions so far:
- Wrap dispatchRequest() in a retry loop; the backoff helper lives in lib/helpers.
- axios.create() options stay backward compatible: retry settings are new, optional keys.
- Failures surface as AxiosError, each with its code.
- Retries default to 0, so nothing changes unless a caller opts in.
- Keep dependencies minimal.

Files read: lib/core/Axios.js, lib/core/dispatchRequest.js, lib/adapters/http.js.

Next: write the retry loop, then tests for each adapter.`;

const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const list = (ids) => (ids.length < 2 ? ids.join("") : `${ids.slice(0, -1).join(", ")} and ${ids.at(-1)}`);

export function create(ctx) {
  const page = ctx.page("how");
  const inner = page?.querySelector(".page__inner");
  if (!inner) return null;
  const names = cityNames(cityOf(ctx.data));
  const story = () => (ctx.city.storyLedger?.rules ?? []).filter((r) => r?.text);
  const live = () => (ctx.ledger?.rules ?? []).filter((r) => r?.text);
  // the live ledger's rules when there is a real one, else the Story's
  let source = null;
  const pick = () => source ?? (live().length && !ctx.ledger?.scripted ? "live" : "story");
  const rules = () => (pick() === "live" ? live() : story());

  const area = el("textarea", "ck__summary");
  area.id = "ck-summary";
  area.spellcheck = false;
  area.value = EXAMPLE;
  area.rows = 14;
  const reset = el("button", "ck__reset", "Put the example back");
  reset.type = "button";
  const srcLive = el("button", "ck__src", "the live ledger");
  const srcStory = el("button", "ck__src", "the Story");
  for (const [b, v] of [[srcLive, "live"], [srcStory, "story"]]) {
    b.type = "button";
    b.addEventListener("click", () => {
      source = v;
      run();
    });
  }
  const from = el("p", "ck__from");
  const notices = el("ul", "ck__notices");
  notices.setAttribute("aria-label", "Each rule, as the checker reads the summary");
  const tally = el("p", "ck__tally");
  tally.setAttribute("aria-live", "polite");

  const lede = el("p", "ck__lede",
    "Paste a compaction summary. The check that runs after every compaction, ",
    el("code", null, "blackout/src/text.mjs"),
    ", reads it here in your browser and marks each rule kept, weak or lost. Struck words are the ones the summary dropped.");
  const note = el("p", "read__note",
    "A heuristic, and every notice says why: the share of its words in the closest sentence, and the key terms (names from the code, numbers, “no”, “only”) it could not find. It knows no synonyms, so “keep dependencies minimal” only half keeps “No new runtime dependencies”.");
  const label = el("label", "ck__label", "The summary");
  label.htmlFor = "ck-summary";
  const section = el("section", "ck",
    el("h3", null, "Try the checker"),
    lede,
    el("div", "ck__in", el("div", "ck__bar", label, reset), area),
    from,
    notices,
    tally,
    note);
  section.setAttribute("aria-labelledby", "ck-title");
  section.querySelector("h3").id = "ck-title";

  // after the five hooks: before "Reading the city", else before the footnote
  const anchor = [...inner.querySelectorAll("h3")].find((h) => /reading the city/i.test(h.textContent)) ?? inner.querySelector(".page__foot");
  anchor ? inner.insertBefore(section, anchor) : inner.append(section);

  let last = "";
  function run() {
    const rs = rules();
    const which = pick();
    const key = `${which}|${rs.map((r) => r.id + r.text).join("|")}|${area.value}`;
    if (key === last) return;
    last = key;
    const hasLive = live().length > 0 && !ctx.ledger?.scripted;
    from.replaceChildren(
      `Checked against ${plural(rs.length, "rule")} from `,
      el("strong", null, which === "live" ? "the live ledger" : "the Story"),
      hasLive ? [". Use ", which === "live" ? srcStory : srcLive, " instead."] : ".");
    if (!area.value.trim()) {
      notices.replaceChildren(...rs.map((r) => noticeEl(r, { state: "lost", overlap: 0, missing: [], weakKeep: [] }, { note: false })));
      tally.textContent = "An empty summary keeps nothing: every rule would be put back.";
      return;
    }
    const res = checkAll(rs, area.value, names);
    notices.replaceChildren(...res.map((r) => noticeEl(r.rule, r)));
    const by = (s) => res.filter((r) => r.state === s).map((r) => r.rule.id);
    const [kept, weak, lost] = [by("kept"), by("weak"), by("lost")];
    const back = [...weak, ...lost].sort((a, b) => +a.replace(/\D/g, "") - +b.replace(/\D/g, ""));
    tally.replaceChildren(
      el("span", "state", el("span", "mark mark--lit"), `${kept.length} kept`), " ",
      el("span", "state", el("span", "mark mark--weak"), `${weak.length} weak`), " ",
      el("span", "state", el("span", "mark mark--lost"), `${lost.length} lost`), " ",
      el("span", "ck__then", back.length ? `Post Compaction would put back ${list(back)}, word for word.` : "Nothing to put back."));
    tally.querySelectorAll(".state").forEach((s, i) => (s.dataset.state = ["lit", "weak", "lost"][i]));
  }

  let timer = 0;
  area.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(run, 120);
  });
  reset.addEventListener("click", () => {
    area.value = EXAMPLE;
    run();
  });
  run();

  return {
    onTab: (name) => name === "how" && run(),
    onLedger: () => run(),
  };
}
