// K3: property-based tests for the compaction check, restore, folder inference and promotion.
//
// A hand-rolled seeded generator (mulberry32) stands in for a property-testing library, so the run is
// repeatable and needs no dependency. Each property runs RUNS cases (default 200). A failure names its
// seed; replay one case with BLACKOUT_PBT_SEED=<seed> node --test test/pbt.test.mjs.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";
import { test } from "node:test";
import { buildingFor, inferFolder, paths, readLedger, resolveFolder, restore } from "../src/ledger.mjs";
import { applyPromotion, MARKER, planPromotion, safeFolder, safeLine } from "../src/promote.mjs";
import { classify } from "../src/text.mjs";
import { repoRelative } from "../src/util.mjs";
import { frontMatter } from "../src/writeup.mjs";
import { CITY, tmp } from "./helpers.mjs";

// ───────────── the generator ─────────────

const RUNS = +(process.env.BLACKOUT_PBT_RUNS ?? 200);
const ONE = process.env.BLACKOUT_PBT_SEED ? +process.env.BLACKOUT_PBT_SEED : null;

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A generator: g.int(lo, hi) inclusive, g.pick(list), g.chance(p), g.some(list, p), g.shuffle(list). */
function gen(seed) {
  const r = mulberry32(seed);
  const g = {
    seed,
    next: r,
    int: (lo, hi) => lo + Math.floor(r() * (hi - lo + 1)),
    pick: (list) => list[Math.floor(r() * list.length)],
    chance: (p) => r() < p,
    some: (list, p = 0.5) => list.filter(() => r() < p),
    shuffle: (list) => {
      const a = [...list];
      for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(r() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
      }
      return a;
    },
  };
  return g;
}

const show = (x) => {
  try {
    return JSON.stringify(x, null, 0).slice(0, 1200);
  } catch {
    return String(x).slice(0, 1200);
  }
};

/**
 * A property: `make(g)` builds a case from a seeded generator, `check(input, g)` asserts. Runs seeds
 * base+1 … base+runs (or only BLACKOUT_PBT_SEED). The first failure is rethrown with its seed and input.
 */
function forAll(make, check, { runs = RUNS, base = 0 } = {}) {
  const seeds = ONE != null ? [ONE] : Array.from({ length: runs }, (_, i) => base + i + 1);
  for (const seed of seeds) {
    const g = gen(seed);
    const input = make(g);
    try {
      check(input, g);
    } catch (e) {
      const msg = `property failed for seed ${seed} (replay: BLACKOUT_PBT_SEED=${seed} node --test test/pbt.test.mjs)\n  input: ${show(input)}\n  ${e.message}`;
      console.error(msg);
      e.message = msg;
      throw e;
    }
  }
  return seeds.length;
}

// rule text: the shapes users give (negations, "only", identifiers, numbers, lists, a clause after ":")
const WORDS = ["retry", "retries", "requests", "methods", "idempotent", "dependencies", "runtime", "adapter", "adapters", "options", "compatible", "backward",
  "failure", "code", "default", "timeout", "cache", "headers", "tests", "mock", "network", "database", "log", "errors", "tokens", "public", "stable",
  "config", "merge", "keys", "files", "folder", "responses", "streams", "browser", "server", "interceptors", "cancel", "signal", "upload", "progress"];
const IDENTS = ["axios.create()", "AxiosError", "retry_count", "GET", "HEAD", "OPTIONS", "PUT", "DELETE", "POST", "lib/core", "dispatchRequest.js",
  "`maxRetries`", "fetch()", "snake_case", "HTTP_PROXY", "mergeConfig", "500ms", "3", "0", "v2.1", "AbortSignal", "xhr", "http"];
const LEADS = ["No", "Never", "Don't", "Do not", "Avoid", "Only", "Always", "Every", "Keep", "Use", ""];
const FILLER = ["the", "a", "with", "for", "in", "to", "and", "of", "is", "are", "must", "should", "stay", "be"];

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const word = (g) => (g.chance(0.35) ? g.pick(IDENTS) : g.chance(0.2) ? g.pick(FILLER) : g.pick(WORDS));
function genList(g) {
  const items = g.shuffle(g.chance(0.5) ? ["GET", "HEAD", "OPTIONS", "PUT", "DELETE", "PATCH"] : ["http", "xhr", "fetch", "node", "browser"]).slice(0, g.int(2, 5));
  return items.length > 2 && g.chance(0.5) ? `${items.slice(0, -1).join(", ")} and ${items.at(-1)}` : items.join(", ");
}
/** One sentence of rule text. */
function genRule(g) {
  const lead = g.pick(LEADS);
  const body = Array.from({ length: g.int(2, 9) }, () => word(g));
  if (g.chance(0.3)) body.splice(g.int(0, body.length), 0, genList(g));
  if (g.chance(0.25)) body.push(`${g.pick([":", ","])}`, ...Array.from({ length: g.int(1, 4) }, () => word(g)));
  const text = [lead, ...body].filter(Boolean).join(" ").replace(/\s+([:,])/g, "$1");
  return cap(text) + g.pick([".", ".", "!", ""]);
}
/** A sentence made from some of a rule's words and some noise: what a paraphrasing summary looks like. */
function genFragment(g, rule) {
  const own = rule.replace(/[.!]$/, "").split(/\s+/).filter(Boolean);
  const words = [...g.some(own, g.next()), ...Array.from({ length: g.int(0, 4) }, () => word(g))];
  return words.length ? cap(g.shuffle(words).join(" ")) + "." : "";
}

const RANK = { lost: 0, weak: 1, kept: 2 };

// ───────────── 1. a summary that holds every rule word for word keeps them all ─────────────

test("pbt: a summary containing each rule verbatim keeps all of them", () => {
  const n = forAll(
    (g) => {
      const rules = Array.from({ length: g.int(1, 6) }, () => genRule(g));
      const noise = Array.from({ length: g.int(0, 4) }, () => genFragment(g, genRule(g))).filter(Boolean);
      const parts = g.shuffle([...rules.map((r) => ({ r })), ...noise.map((x) => ({ x }))]);
      const style = g.pick(["bullets", "prose", "lines"]);
      const summary = style === "bullets"
        ? "Summary of the session:\n" + parts.map((p) => `- ${p.r ?? p.x}`).join("\n")
        : style === "lines" ? parts.map((p) => p.r ?? p.x).join("\n") : "The user said: " + parts.map((p) => p.r ?? p.x).join(" ");
      return { rules, summary };
    },
    ({ rules, summary }) => {
      for (const r of rules) {
        const c = classify(r, summary);
        assert.equal(c.state, "kept", `"${r}" is in the summary word for word but came out ${c.state} (missing: ${c.missing.join(", ")}; overlap ${c.overlap}; window "${c.window}")`);
      }
    },
  );
  assert.ok(n >= 1);
});

// Known bug, found by the property above with BLACKOUT_PBT_RUNS ≥ 260 (seed 260): a rule made only of
// common words ("Should is!", "Always do this.") has no content words to measure, so classify() calls it
// lost even when the summary quotes it word for word, and every compaction "restores" it again.
test("pbt: a rule of common words only is kept when the summary quotes it (seed 260, pinned)", () => {
  const summary = "The user said: Always stable 3 and http OPTIONS upload of. Should is!";
  assert.equal(classify("Should is!", summary).state, "kept");
  assert.equal(classify("Always do this.", "Notes. Always do this. More notes.").state, "kept");
  assert.equal(classify("Always do this.", "Notes. More notes.").state, "lost");
});

// ───────────── 2. an empty summary loses every rule ─────────────

test("pbt: an empty summary loses all of them", () => {
  const blanks = ["", " ", "\n\n", "\t \n", "- ", "* \n-", "1. "];
  forAll(
    (g) => ({ rules: Array.from({ length: g.int(1, 6) }, () => genRule(g)), summary: g.pick(blanks) }),
    ({ rules, summary }) => {
      for (const r of rules) {
        const c = classify(r, summary);
        assert.equal(c.state, "lost", `"${r}" against an empty summary came out ${c.state}`);
        assert.deepEqual(c.weakKeep, []);
      }
    },
  );
});

// ───────────── 3. restore is idempotent ─────────────

const STATES = ["lit", "weak", "lost", "broken", "restored"];
function genLedger(g) {
  const n = g.int(1, 8);
  const at = (m) => `2026-12-04T10:${String(m).padStart(2, "0")}:00Z`;
  const rules = Array.from({ length: n }, (_, i) => {
    const state = g.pick(STATES);
    return {
      id: `R${i + 1}`, folder: g.pick(CITY.folders).path, text: genRule(g), kind: g.chance(0.15) ? "compaction" : "user",
      state, weakKeep: [], createdAt: at(i), history: [{ at: at(i), state: "lit", via: "remember" }, ...(state === "lit" ? [] : [{ at: at(30), state, via: "compaction" }])],
      source: g.pick(["cli", "hook:prompt-submit", "mcp", "audit"]),
    };
  });
  const ids = rules.map((r) => r.id);
  const compactions = Array.from({ length: g.int(0, 3) }, (_, k) => ({
    at: at(30 + k), kept: g.some(ids, 0.3), weak: rules.filter((r) => r.state === "weak").map((r) => r.id), lost: rules.filter((r) => r.state === "lost").map((r) => r.id), restored: [],
  }));
  const violations = rules.filter((r) => r.state === "broken").map((r) => ({ at: at(40), rule: r.id, note: "a change broke it" }));
  return { session: at(0), rules, context: [], compactions, violations, updatedAt: at(50) };
}

test("pbt: restore is idempotent (states, compactions, violations and the restored text)", () => {
  const repo = tmp("blackout-pbt-restore-");
  writeFileSync(join(repo, "city.json"), JSON.stringify(CITY));
  const p = paths({ repo, ledger: join(repo, ".blackout", "ledger.json"), city: join(repo, "city.json"), env: {} });
  mkdirSync(join(repo, ".blackout"), { recursive: true });
  const lines = (text) => text.split("\n").filter((l) => /^- R\d+ /.test(l));
  forAll(
    (g) => {
      const ledger = genLedger(g);
      const ids = g.chance(0.4) ? undefined : g.some(ledger.rules.map((r) => r.id), 0.5).map((id) => (g.chance(0.3) ? id.toLowerCase() : id));
      return { ledger, ids };
    },
    ({ ledger, ids }) => {
      writeFileSync(p.ledger, JSON.stringify(ledger));
      const first = restore(p, { ids });
      const once = readLedger(p.ledger);
      const second = restore(p, { ids });
      const twice = readLedger(p.ledger);
      assert.deepEqual(twice.rules.map((r) => [r.id, r.state]), once.rules.map((r) => [r.id, r.state]), "states");
      assert.deepEqual(twice.compactions, once.compactions, "compaction entries (restored lists)");
      assert.deepEqual(twice.violations, once.violations, "violations");
      if (ids?.length) {
        assert.deepEqual(second.restored, first.restored, "the same rules");
        assert.deepEqual(lines(second.text), lines(first.text), "the same rules, word for word");
      } else {
        assert.deepEqual(second.restored, [], "nothing left to restore");
        assert.equal(second.text, "");
      }
      for (const id of first.restored) assert.equal(once.rules.find((r) => r.id === id).state, "restored");
    },
  );
});

// ───────────── 4. appending text to a summary never demotes a rule ─────────────

function demotionCase(g) {
  const rule = genRule(g);
  const summary = Array.from({ length: g.int(1, 4) }, () => genFragment(g, rule)).filter(Boolean).join(" ");
  const extra = Array.from({ length: g.int(1, 3) }, () => genFragment(g, rule)).filter(Boolean).join(" ") || "More text.";
  return { rule, summary, extra, joint: g.pick(["\n", " ", "\n\n- "]) };
}
const demoted = ({ rule, summary, extra, joint }) => {
  const before = classify(rule, summary);
  const after = classify(rule, summary + joint + extra);
  return RANK[after.state] < RANK[before.state] ? { before, after } : null;
};

// Found by this property (seed 155): classify() used to break score ties by the shorter window, so appended
// text could add an equal-score window without a key term and demote a kept rule. text.mjs now judges the
// state first (BRAINSTORM_INTEGRATION.md, patch T1).

test("pbt: appending text to a summary never demotes a rule", () => {
  forAll(demotionCase, (c) => {
    const d = demoted(c);
    assert.equal(d, null, d && `"${c.rule}": ${d.before.state} with window "${d.before.window}", ${d.after.state} with window "${d.after.window}" after appending ${JSON.stringify(c.joint + c.extra)}`);
  });
});

test("pbt: the demotion counterexamples, pinned (pass once patch T1 lands)", () => {
  // seed 155: the summary still says "Avoid runtime …", but a shorter window without the negation ties on score
  const rule = "Avoid runtime GET retry.";
  const summary = "Dependencies OPTIONS Avoid retry. Timeout browser upload. Avoid runtime be. Runtime GET tests.";
  assert.equal(classify(rule, summary).state, "kept");
  assert.equal(classify(rule, `${summary}\nRetry GET runtime 500ms 500ms.`).state, "kept");
  // the same tie, built by hand: a shorter window with more plain words but without the identifier
  const r2 = "Use fetch in the AxiosClient adapter wrapper.";
  const s2 = "The AxiosClient adapter is used here.";
  assert.equal(classify(r2, s2).state, "kept");
  assert.equal(classify(r2, `${s2} Unrelated words follow. Fetch adapter wrapper.`).state, "kept");
});

// ───────────── 5. folder inference is stable under path normalisation ─────────────

const SEGS = ["lib", "src", "core", "adapters", "helpers", "utils", "api", "models", "server", "client", "platform", "node", "browser", "cancel"];
const FILES = ["index.js", "Axios.js", "http.js", "fetch.ts", "buildURL.js", "mergeConfig.js", "AbortSignal.mjs", "server.py", "router.go", "cache.rs"];
function genCity(g) {
  const folders = new Map();
  for (let i = 0; i < g.int(3, 9); i++) {
    const path = Array.from({ length: g.int(1, 3) }, () => g.pick(SEGS)).join("/");
    if (!folders.has(path)) folders.set(path, { path, files: g.some(FILES, 0.4).map((f) => [f, g.int(1, 400)]), role: g.pick(["core", "source", "helpers", "adapters"]) });
  }
  const list = [...folders.values()].filter((f) => f.files.length);
  if (!list.length) list.push({ path: "lib", files: [["index.js", 10]], role: "root" });
  list[0].slot = "building 1";
  return { repo: { name: "pbt/city" }, folders: list, links: [] };
}
const variants = (rel, { folder = false } = {}) => [
  rel,
  `./${rel}`,
  rel.replaceAll("/", "\\"),
  `.\\${rel.replaceAll("/", "\\")}`,
  rel.replace("/", "//"),
  ...(folder ? [`${rel}/`, `${rel.replaceAll("/", "\\")}\\`] : []),
];

test("pbt: folder inference is stable under path normalisation", () => {
  const repo = tmp("blackout-pbt-paths-");
  forAll(
    (g) => {
      const city = g.chance(0.3) ? CITY : genCity(g);
      const f = g.pick(city.folders);
      const [file] = g.pick(f.files);
      return { city, folder: f.path, file: f.path === "." ? file : `${f.path}/${file}`, lead: g.pick(["Don't touch", "Only edit", "Keep", "Never rewrite"]), tail: g.pick([".", " small.", " stable!", ""]) };
    },
    ({ city, folder, file, lead, tail }) => {
      const want = {
        building: buildingFor(city, file),
        resolved: resolveFolder(city, folder).folder,
        byFiles: inferFolder(city, "Anything goes.", [file]).folder,
      };
      for (const v of variants(file)) {
        assert.equal(buildingFor(city, v), want.building, `buildingFor(${JSON.stringify(v)})`);
        // remember() passes files through repoRelative first: relative and absolute forms alike
        for (const given of [v, join(repo, ...file.split("/")), repo + sep + v]) {
          const rel = repoRelative(repo, given);
          assert.equal(inferFolder(city, "Anything goes.", [rel]).folder, want.byFiles, `inferFolder files [${JSON.stringify(given)}]`);
        }
      }
      for (const v of variants(folder, { folder: true })) assert.equal(resolveFolder(city, v).folder, want.resolved, `resolveFolder(${JSON.stringify(v)})`);
      // a path written in the rule's text: ./ and doubled slashes are the same path
      const inText = inferFolder(city, `${lead} ${file}${tail}`).folder;
      for (const v of [`./${file}`, file.replace("/", "//")]) assert.equal(inferFolder(city, `${lead} ${v}${tail}`).folder, inText, `inferFolder text with ${JSON.stringify(v)}`);
    },
  );
});

// Known bug, found by this property (seed 2): inferFolder() tokenises rule text on [A-Za-z0-9_@.\-/],
// so "models\lib\fetch.ts" falls apart into three names and the rule is filed by name votes
// ("models") instead of by the exact file (models/lib). Patch T2 in BRAINSTORM_INTEGRATION.md.
test("pbt: a Windows path in a rule's text files the rule where the same path with slashes does", () => {
  forAll(
    (g) => {
      const city = genCity(g);
      const f = g.pick(city.folders);
      return { city, file: `${f.path}/${g.pick(f.files)[0]}`, lead: g.pick(["Don't touch", "Only edit", "Keep", "Never rewrite"]) };
    },
    ({ city, file, lead }) => {
      const want = inferFolder(city, `${lead} ${file}.`).folder;
      assert.equal(inferFolder(city, `${lead} ${file.replaceAll("/", "\\")}.`).folder, want, `"${file}" written with backslashes`);
    },
  );
});

// ───────────── 6. promote never writes injectable front matter ─────────────

const ch = (n) => String.fromCharCode(n);
const LS = ch(0x2028), PS = ch(0x2029), NEL = ch(0x85);
const HOSTILE = ["---", "\n", "\r\n", "\r", "\n---\n", "inclusion: always", "inclusion: manual", 'fileMatchPattern: "**"', "\nfileMatchPattern: '**'", "name: evil", "description: x",
  "<!--", "-->", "--", "...", "# ", "- ", "> ", "`", '"', "'", ":", " ", "\t", ch(0), ch(0x0b), ch(0x0c), ch(0x1b), NEL, "Only retry GET, HEAD.", "No new deps.",
  "word", "x", "  ", "*", "[link](http://x)", "{{", "}}", "&", "<", ">"];
const UNICODE_BREAKS = [LS, PS];
const FOLDERS = [".", "lib", "lib/core", "lib/adapters", "a-b/c_d.e", "../etc", "/abs", "lib/../x", "lib\ncore", 'lib"core', "lib/core/", "", "lib//core", "x y"];

function genHostile(g, { unicode = false } = {}) {
  const pool = unicode ? [...HOSTILE, ...UNICODE_BREAKS, ...UNICODE_BREAKS] : HOSTILE;
  return Array.from({ length: g.int(1, 14) }, () => g.pick(pool)).join(g.pick(["", " ", ""]));
}
function promoteCase(g, opts) {
  const n = g.int(1, 6);
  const rules = Array.from({ length: n }, (_, i) => ({ id: `R${i + 1}`, folder: g.pick(FOLDERS), text: genHostile(g, opts), state: "restored", source: "cli", confirmed: true }));
  const ids = rules.map((r) => r.id);
  const violations = g.chance(0.5) ? [{ at: "2026-12-04T10:52:10Z", rule: g.pick(ids), note: genHostile(g, opts) }] : [];
  return { rules, compactions: [{ at: "2026-12-04T10:41:00Z", kept: [], weak: [], lost: g.some(ids, 0.8), restored: [] }], violations };
}
/** Check one steering file. `breaks` is how lines are split: what a reader would treat as a new line. */
function checkSteering(file, breaks) {
  const lines = file.content.replace(/\n$/, "").split(breaks);
  const root = file.folder === ".";
  const front = root ? ["---", "inclusion: always", "---"] : ["---", "inclusion: fileMatch", `fileMatchPattern: ${JSON.stringify(`${file.folder}/**`)}`, "---"];
  assert.deepEqual(lines.slice(0, front.length), front, "the front matter is exactly Blackout's");
  assert.ok(safeFolder(file.folder), `folder ${JSON.stringify(file.folder)} is safe`);
  const fm = frontMatter(file.content);
  assert.deepEqual(fm, root ? { inclusion: "always" } : { inclusion: "fileMatch", fileMatchPattern: `${file.folder}/**` }, "parsed front matter");
  const body = lines.slice(front.length);
  assert.equal(body[0], MARKER);
  const ruleLines = body.filter((l) => l.startsWith("- "));
  const comments = body.filter((l) => l.startsWith("  <!-- "));
  assert.equal(ruleLines.length, file.ids.length, "one line per rule: no rule text broke onto a new line");
  assert.equal(comments.length, file.ids.length, "one comment per rule");
  assert.equal(body.length, 7 + 2 * file.ids.length, "no extra lines");
  for (const l of body.slice(7)) {
    assert.doesNotMatch(l, /^\s*(---|\.\.\.)\s*$/, "no document marker");
    assert.doesNotMatch(l, /^\s*(inclusion|fileMatchPattern|name|description)\s*:/i, "no front-matter key at the start of a line");
  }
  for (const c of comments) {
    const inner = c.slice("  <!-- ".length, -" -->".length);
    assert.ok(c.endsWith(" -->"), "the comment closes on its own line");
    assert.doesNotMatch(inner, /--|>|<!--/, "nothing can close the comment early or open a new one");
  }
  for (const l of ruleLines) assert.doesNotMatch(l, /<!--|-->/, "a rule cannot hide text in a comment");
}

test("pbt: promote's output never contains injectable front matter or a newline-broken key", () => {
  const dryRepo = tmp("blackout-pbt-promote-");
  forAll(
    (g) => promoteCase(g),
    (ledger) => {
      const plan = planPromotion(ledger);
      for (const c of plan.candidates) assert.equal(c.text, ledger.rules.find((r) => r.id === c.id).text);
      for (const s of plan.skipped) assert.ok(s.reason, "every skip says why");
      for (const f of plan.files) {
        checkSteering(f, /\r\n|\r|\n/); // the line breaks of YAML 1.2 and CommonMark
        for (const id of f.ids) assert.ok(f.content.includes(`- ${safeLine(ledger.rules.find((r) => r.id === id).text)}\n`), `${id} is in its file, one line`);
      }
      // every fragile rule is either planned into a safe folder's file or skipped with a reason
      const fragile = new Set([...ledger.compactions.flatMap((c) => c.lost), ...ledger.violations.map((v) => v.rule)]);
      for (const id of fragile) {
        const r = ledger.rules.find((x) => x.id === id);
        const planned = plan.candidates.some((c) => c.id === id);
        assert.ok(planned !== plan.skipped.some((s) => s.id === id), `${id} is planned or skipped, not both or neither`);
        if (!safeFolder(r.folder === "" ? "." : r.folder)) assert.ok(!planned, `${id} with folder ${JSON.stringify(r.folder)} is not planned`);
      }
      // a dry run writes nothing and reports every planned file
      const res = applyPromotion(plan, dryRepo, { write: false });
      assert.deepEqual(res.written, plan.files.map((f) => f.path));
    },
  );
});

// Editors (VS Code, so Kiro) and YAML 1.1 readers also break lines at U+2028, U+2029 and U+0085.
test("pbt: promote keeps Unicode line and paragraph separators (U+2028, U+2029, U+0085) out of steering", () => {
  forAll(
    (g) => promoteCase(g, { unicode: true }),
    (ledger) => {
      for (const f of planPromotion(ledger).files) checkSteering(f, new RegExp(`\\r\\n|\\r|\\n|${LS}|${PS}|${NEL}`));
    },
  );
});
