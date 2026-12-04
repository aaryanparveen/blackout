// blackout writeup (K6): draft the Devpost section "How we used Kiro" from what is on disk.
//
// It reads, never runs: `.kiro/` (specs, hooks, steering, settings/mcp.json, powers, agents), the Kiro
// power in `blackout/kiro-power/` (POWER.md, mcp.json, hooks, steering), the MCP tools registered in
// `blackout/mcp/server.mjs`, property tests in `blackout/test/`, the licence file and `.gitignore`, and a
// ledger when one is given. Every line of the draft is a fact found there, and a closing list says what
// was not found, so nothing is claimed that the repo does not show.
//
// Files are data: names and values are escaped into inert markdown (receipt.mjs mdText / mdCode),
// symlinks are not followed, and files over 256 KB are skipped.
//
//   import { scanKiro, writeup } from "./writeup.mjs";
//   scanKiro(repo, { ledger })   → the facts (plain object)
//   writeup(repo, { ledger })    → markdown

import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { mdCode, mdText } from "./receipt.mjs";
import { isCompaction, isConfirmed } from "./trust.mjs";

const MAX_BYTES = 256 * 1024;
const MAX_ENTRIES = 200;

const stat = (abs) => {
  try {
    return lstatSync(abs);
  } catch {
    return null;
  }
};
const isDir = (abs) => !!stat(abs)?.isDirectory();
/** A regular file's text (no symlinks, at most MAX_BYTES), else null. */
function readText(abs) {
  const st = stat(abs);
  if (!st?.isFile() || st.size > MAX_BYTES) return null;
  try {
    return readFileSync(abs, "utf8");
  } catch {
    return null;
  }
}
const readJsonFile = (abs) => {
  const t = readText(abs);
  if (t == null) return { ok: false, missing: !stat(abs) };
  try {
    return { ok: true, value: JSON.parse(t) };
  } catch {
    return { ok: false, missing: false };
  }
};
/** Directory entries, sorted, symlinks left out. */
function entries(abs) {
  if (!isDir(abs)) return [];
  try {
    return readdirSync(abs, { withFileTypes: true })
      .filter((d) => !d.isSymbolicLink())
      .map((d) => ({ name: d.name, dir: d.isDirectory(), file: d.isFile() }))
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
      .slice(0, MAX_ENTRIES);
  } catch {
    return [];
  }
}

/** The YAML front matter of a markdown file, flat keys only (`key: value`, and `key:` followed by `- item` lines). */
export function frontMatter(text) {
  const lines = String(text ?? "").split(/\r?\n/);
  if (lines[0]?.trim() !== "---") return null;
  const out = {};
  let list = null;
  for (let i = 1; i < lines.length && i < 200; i++) {
    const line = lines[i];
    if (line.trim() === "---") return out;
    const item = /^\s+-\s+(.*)$/.exec(line);
    if (item && list) {
      out[list].push(unquote(item[1]));
      continue;
    }
    const kv = /^([A-Za-z][\w-]*)\s*:\s*(.*)$/.exec(line);
    if (!kv) continue;
    list = null;
    if (kv[2] === "") {
      out[kv[1]] = [];
      list = kv[1];
    } else out[kv[1]] = unquote(kv[2]);
  }
  return null; // never closed: not front matter
}
function unquote(v) {
  const s = String(v).trim();
  if (/^".*"$/.test(s)) {
    try {
      return JSON.parse(s);
    } catch {}
  }
  return s.replace(/^'(.*)'$/, "$1");
}

/** Hooks in one file: the v1 format { hooks: [{ name, trigger, action }] } or an IDE hook { name, when, then }. */
function hooksIn(json) {
  const out = [];
  const one = (h) => ({
    name: String(h?.name ?? ""),
    trigger: String(h?.trigger ?? h?.when?.type ?? ""),
    patterns: Array.isArray(h?.when?.patterns) ? h.when.patterns.map(String) : h?.matcher ? [String(h.matcher)] : [],
    action: String(h?.action?.type ?? h?.then?.type ?? ""),
    command: String(h?.action?.command ?? h?.then?.command ?? ""),
    prompt: !!(h?.action?.prompt ?? h?.then?.prompt),
    enabled: h?.enabled !== false,
  });
  if (Array.isArray(json?.hooks)) for (const h of json.hooks) out.push(one(h));
  else if (json && typeof json === "object" && (json.when || json.trigger)) out.push(one(json));
  return out;
}

function steeringIn(absDir) {
  return entries(absDir)
    .filter((e) => e.file && /\.md$/i.test(e.name))
    .map((e) => {
      const text = readText(join(absDir, e.name)) ?? "";
      const fm = frontMatter(text) ?? {};
      return {
        file: e.name,
        inclusion: fm.inclusion ? String(fm.inclusion) : null,
        fileMatchPattern: fm.fileMatchPattern ? String(fm.fileMatchPattern) : null,
        managed: text.includes("<!-- blackout:managed -->"),
      };
    });
}

function mcpServersIn(json) {
  const servers = json?.mcpServers && typeof json.mcpServers === "object" ? json.mcpServers : {};
  return Object.entries(servers).slice(0, 50).map(([name, s]) => ({
    name,
    command: [s?.command, ...(Array.isArray(s?.args) ? s.args : [])].filter((x) => x != null).map(String).join(" "),
    url: s?.url ? String(s.url) : null,
    autoApprove: Array.isArray(s?.autoApprove) ? s.autoApprove.map(String) : [],
    disabled: s?.disabled === true,
  }));
}

/** Ledger numbers, all counts of entries. */
export function ledgerStats(l) {
  if (!l || !Array.isArray(l.rules)) return null;
  const comps = Array.isArray(l.compactions) ? l.compactions : [];
  const sum = (k) => comps.reduce((n, c) => n + (Array.isArray(c[k]) ? c[k].length : 0), 0);
  return {
    rules: l.rules.length,
    user: l.rules.filter((r) => !isCompaction(r) && isConfirmed(r)).length,
    audit: l.rules.filter(isCompaction).length,
    agent: l.rules.filter((r) => !isCompaction(r) && !isConfirmed(r)).length,
    folders: new Set(l.rules.map((r) => String(r.folder ?? "."))).size,
    compactions: comps.length,
    kept: sum("kept"),
    weak: sum("weak"),
    lost: sum("lost"),
    restored: sum("restored"),
    violations: Array.isArray(l.violations) ? l.violations.length : 0,
    restatements: Array.isArray(l.restatements) ? l.restatements.length : 0,
    promoted: l.rules.filter((r) => r.promoted).length,
    demo: l.rules.length > 0 && l.rules.every((r) => r.source === "demo"),
  };
}

/**
 * Everything the draft is built from. options (paths relative to the repo):
 *   power   the Kiro power folder (default blackout/kiro-power)
 *   server  the MCP server source (default blackout/mcp/server.mjs)
 *   tests   the test folder (default blackout/test)
 *   ledger  a parsed ledger, or null
 *   ledgerPath  where it came from (repo-relative), for the draft
 */
export function scanKiro(repo, { power = "blackout/kiro-power", server = "blackout/mcp/server.mjs", tests = "blackout/test", ledger = null, ledgerPath = null } = {}) {
  const kiro = join(repo, ".kiro");
  const facts = { kiro: { exists: isDir(kiro), entries: entries(kiro).map((e) => e.name + (e.dir ? "/" : "")) } };

  // specs: .kiro/specs/<name>/{requirements,design,tasks}.md
  facts.specs = entries(join(kiro, "specs")).filter((e) => e.dir).map((e) => {
    const dir = join(kiro, "specs", e.name);
    const req = readText(join(dir, "requirements.md"));
    const design = readText(join(dir, "design.md"));
    const tasks = readText(join(dir, "tasks.md"));
    return {
      name: e.name,
      requirements: req != null,
      design: design != null,
      tasks: tasks != null,
      shall: req ? (req.match(/\bSHALL\b/g) ?? []).length : 0,
      done: tasks ? (tasks.match(/^\s*[-*]\s+\[[xX]\]/gm) ?? []).length : 0,
      open: tasks ? (tasks.match(/^\s*[-*]\s+\[ \]/gm) ?? []).length : 0,
    };
  });

  // hooks: .kiro/hooks/*.json (v1) and *.kiro.hook (IDE)
  facts.hooks = [];
  for (const e of entries(join(kiro, "hooks")).filter((x) => x.file && /\.(json|kiro\.hook)$/i.test(x.name))) {
    const j = readJsonFile(join(kiro, "hooks", e.name));
    if (!j.ok) facts.hooks.push({ file: e.name, unreadable: true, hooks: [] });
    else facts.hooks.push({ file: e.name, hooks: hooksIn(j.value) });
  }

  facts.steering = steeringIn(join(kiro, "steering"));
  const mcp = readJsonFile(join(kiro, "settings", "mcp.json"));
  facts.mcp = mcp.ok ? mcpServersIn(mcp.value) : null;
  facts.powers = entries(join(kiro, "powers")).filter((e) => e.dir).map((e) => ({ name: e.name, powerMd: readText(join(kiro, "powers", e.name, "POWER.md")) != null }));
  facts.agents = entries(join(kiro, "agents")).filter((e) => e.file && /\.json$/i.test(e.name)).map((e) => e.name);

  // the Kiro power this repo ships
  const pdir = join(repo, power);
  if (isDir(pdir)) {
    const md = readText(join(pdir, "POWER.md"));
    const fm = md ? frontMatter(md) ?? {} : {};
    const pm = readJsonFile(join(pdir, "mcp.json"));
    const hooks = [];
    for (const e of entries(join(pdir, "hooks")).filter((x) => x.file && /\.(json|kiro\.hook)$/i.test(x.name))) {
      const j = readJsonFile(join(pdir, "hooks", e.name));
      hooks.push({ file: e.name, unreadable: !j.ok, hooks: j.ok ? hooksIn(j.value) : [] });
    }
    facts.power = {
      path: power,
      powerMd: md != null,
      name: fm.name ? String(fm.name) : null,
      displayName: fm.displayName ? String(fm.displayName) : null,
      keywords: Array.isArray(fm.keywords) ? fm.keywords.map(String) : [],
      mcp: pm.ok ? mcpServersIn(pm.value) : null,
      hooks,
      steering: steeringIn(join(pdir, "steering")),
    };
  } else facts.power = null;

  // the MCP server's tools, from its source
  const src = readText(join(repo, server));
  facts.server = src == null ? null : { path: server, tools: [...new Set([...src.matchAll(/registerTool\(\s*["'`]([\w-]{1,60})["'`]/g)].map((m) => m[1]))] };

  // property tests: test files with a seeded generator (a seed, PRNG arithmetic, and a generator or forAll)
  facts.pbt = entries(join(repo, tests))
    .filter((e) => e.file && /\.test\.m?[jt]s$/.test(e.name))
    .map((e) => ({ file: e.name, text: readText(join(repo, tests, e.name)) ?? "" }))
    .filter((f) => /\bseed\b/i.test(f.text) && />>>\s*0|Math\.imul/.test(f.text) && /\b(rng|mulberry\w*|forAll|property|properties)\b/.test(f.text))
    .map((f) => ({ file: `${tests}/${f.file}`, tests: (f.text.match(/^\s*test\(/gm) ?? []).length }));

  facts.license = entries(repo).filter((e) => e.file && /^(licen[cs]e|copying)(\.\w+)?$/i.test(e.name)).map((e) => e.name);
  const gi = readText(join(repo, ".gitignore")) ?? "";
  facts.kiroIgnored = gi.split(/\r?\n/).map((s) => s.trim()).filter((s) => /^\/?\.kiro(\/(\*\*?)?)?$/.test(s));
  facts.ledger = ledger ? { path: ledgerPath, ...ledgerStats(ledger) } : null;
  return facts;
}

const code = (s) => mdCode(s);
const text = (s, max) => mdText(s, { max });
const hookLine = (h) => {
  const trig = h.trigger ? code(h.trigger) : "(no trigger)";
  const what = h.command ? `runs ${code(h.command)}` : h.prompt ? "asks the agent (a prompt)" : h.action ? `action ${code(h.action)}` : "no action";
  const pat = h.patterns.length ? ` on ${h.patterns.slice(0, 4).map(code).join(", ")}` : "";
  return `${trig}${pat} ${what}${h.name ? ` (${code(h.name)})` : ""}${h.enabled ? "" : ", disabled"}`;
};
const steerLine = (s, where) => `${code(`${where}/${s.file}`)}: ${s.inclusion ? `inclusion ${code(s.inclusion)}` : "no inclusion set"}${s.fileMatchPattern ? `, ${code(s.fileMatchPattern)}` : ""}${s.managed ? ", written by `blackout promote`" : ""}`;

/** The draft, from scanKiro's facts. */
export function formatWriteup(f) {
  const out = ["## How we used Kiro", "", "<!-- Drafted by `blackout writeup` from the files in this repo. Each line is something found on disk; the last list is what was not found. Edit before submitting. -->", ""];
  const missing = [];

  // the power
  if (f.power) {
    const p = f.power;
    out.push(`### A Kiro power: ${p.displayName ? text(p.displayName, 60) : p.name ? text(p.name, 60) : code(p.path)}`, "");
    out.push(`Blackout ships as a Kiro power in ${code(p.path)}${p.powerMd ? ` (${code("POWER.md")}${p.name ? `, name ${code(p.name)}` : ""}${p.keywords.length ? `, ${p.keywords.length} activation keywords: ${p.keywords.slice(0, 12).map((k) => text(k, 30)).join(", ")}` : ""})` : ", without a POWER.md"}. It bundles:`, "");
    for (const s of p.mcp ?? []) {
      const tools = f.server?.tools ?? [];
      out.push(`- **MCP server** ${code(s.name)}: ${s.command ? `command ${code(s.command)}` : s.url ? `at ${code(s.url)}` : "no command"}.` +
        (tools.length ? ` Its source, ${code(f.server.path)}, registers ${tools.length} tools: ${tools.map(code).join(", ")}.` : "") +
        (s.autoApprove.length ? ` Auto-approved: ${s.autoApprove.map(code).join(", ")}.` : ""));
    }
    if (!p.mcp) missing.push(`No readable ${code(`${p.path}/mcp.json`)}.`);
    for (const h of p.hooks) {
      if (h.unreadable) {
        missing.push(`${code(`${p.path}/hooks/${h.file}`)} is not valid JSON.`);
        continue;
      }
      out.push(`- **Hooks** (${code(`hooks/${h.file}`)}), ${h.hooks.length}:`);
      for (const x of h.hooks) out.push(`  - ${hookLine(x)}`);
    }
    if (!p.hooks.length) missing.push(`No hook files in ${code(`${p.path}/hooks/`)}.`);
    for (const s of p.steering) out.push(`- **Steering**: ${steerLine(s, "steering")}`);
    if (!p.steering.length) missing.push(`No steering in ${code(`${p.path}/steering/`)}.`);
    out.push("");
  } else missing.push("No Kiro power folder (looked for `blackout/kiro-power/`).");

  // .kiro in the repo
  out.push("### In this repo's `.kiro/`", "");
  if (!f.kiro.exists) {
    out.push("Not present: the repo has no `.kiro/` folder yet.", "");
    missing.push("No `.kiro/` folder at the repo root. The submission rules ask for it to be committed (and never gitignored).");
  } else {
    out.push(`Entries: ${f.kiro.entries.length ? f.kiro.entries.map(code).join(", ") : "none"}.`, "");
    if (f.specs.length) {
      out.push(`- **Specs** (${f.specs.length}):`);
      for (const s of f.specs) {
        const parts = ["requirements", "design", "tasks"].filter((k) => s[k]).map((k) => `${k}.md`);
        out.push(`  - ${code(s.name)}: ${parts.length ? parts.map(code).join(", ") : "no spec files"}${s.shall ? `; ${s.shall} SHALL statements` : ""}${s.done + s.open ? `; tasks ${s.done} done, ${s.open} open` : ""}`);
      }
    } else missing.push("No specs in `.kiro/specs/`.");
    const hooks = f.hooks.flatMap((h) => h.hooks.map((x) => ({ ...x, file: h.file })));
    if (hooks.length) {
      out.push(`- **Hooks** (${hooks.length}):`);
      for (const h of hooks) out.push(`  - ${hookLine(h)} in ${code(h.file)}`);
    } else missing.push("No hooks in `.kiro/hooks/`" + (f.power?.hooks?.length ? ` (the power's ${code(`hooks/${f.power.hooks[0].file}`)} is not installed here).` : "."));
    for (const h of f.hooks.filter((x) => x.unreadable)) missing.push(`${code(`.kiro/hooks/${h.file}`)} is not valid JSON.`);
    if (f.steering.length) {
      out.push(`- **Steering** (${f.steering.length}):`);
      for (const s of f.steering) out.push(`  - ${steerLine(s, ".kiro/steering")}`);
    } else missing.push("No steering files in `.kiro/steering/`.");
    if (f.mcp?.length) {
      out.push(`- **MCP servers** in ${code(".kiro/settings/mcp.json")}: ${f.mcp.map((s) => `${code(s.name)}${s.command ? ` (${code(s.command)})` : ""}${s.disabled ? ", disabled" : ""}`).join(", ")}`);
    } else missing.push("No MCP servers configured in `.kiro/settings/mcp.json`.");
    if (f.powers.length) out.push(`- **Powers** in ${code(".kiro/powers/")}: ${f.powers.map((p) => code(p.name)).join(", ")}`);
    if (f.agents.length) out.push(`- **Custom agents** in ${code(".kiro/agents/")}: ${f.agents.map(code).join(", ")}`);
    out.push("");
  }

  // property tests
  if (f.pbt.length) {
    out.push("### Property-based tests", "");
    for (const t of f.pbt) out.push(`- ${code(t.file)}: a seeded random generator, ${t.tests} test${t.tests === 1 ? "" : "s"} in the file (node:test, no property-testing library).`);
    out.push("");
    if (!f.specs.length) missing.push("Nothing on disk ties the property tests to a Kiro spec (no `.kiro/specs/`), so do not present them as Kiro's spec-driven PBT unless they were.");
  }

  // ledger
  if (f.ledger) {
    const l = f.ledger;
    out.push(`### Numbers from the ledger${l.path ? ` (${code(l.path)})` : ""}`, "");
    if (l.demo) out.push("_This is the scripted demo session, not a recorded Kiro session. Say so wherever these numbers appear._", "");
    out.push(
      `- ${l.rules} rules in ${l.folders} folders: ${l.user} from the user, ${l.audit} set by the audit, ${l.agent} filed by the agent and not confirmed.`,
      `- ${l.compactions} compaction${l.compactions === 1 ? "" : "s"} checked: ${l.kept} kept, ${l.weak} weakened, ${l.lost} lost, ${l.restored} restored by Blackout.`,
      `- ${l.violations} violation${l.violations === 1 ? "" : "s"}, ${l.restatements} restatement${l.restatements === 1 ? "" : "s"}, ${l.promoted} rule${l.promoted === 1 ? "" : "s"} promoted to steering.`,
      "",
    );
    if (l.demo) missing.push("No ledger from a recorded Kiro session: the only numbers are the scripted demo's.");
  } else missing.push("No session ledger was read, so the draft has no numbers from a session.");

  if (!f.license.length) missing.push("No licence file at the repo root (the submission asks for a visible open-source licence).");
  if (f.kiroIgnored.length) missing.push(`${code(".gitignore")} ignores ${f.kiroIgnored.map(code).join(", ")}: the submission needs \`.kiro/\` committed.`);

  out.push("### Not found on disk", "");
  out.push(...(missing.length ? missing.map((m) => `- ${m}`) : ["- Nothing: every part looked for is present."]), "");
  return out.join("\n");
}

/** The draft for a repo. Same options as scanKiro. */
export function writeup(repo, opts = {}) {
  return formatWriteup(scanKiro(repo, opts));
}
