#!/usr/bin/env node
// Blackout MCP server (stdio). The model files rules as it hears them; Blackout puts each one in the
// building (folder) it governs, checks compaction summaries, and hands back the exact text of anything lost.
//
//   BLACKOUT_REPO    the repo (default: the client's first workspace root via MCP roots, else the nearest folder
//                    up from the working directory with .blackout/ or .git, else the working directory).
//                    `blackout mcp --repo <dir>` sets it too. The home folder or a drive root is refused.
//   BLACKOUT_LEDGER  the ledger file (default: <repo>/.blackout/ledger.json). Point it at
//                    web/public/data/ledger.json and the viewer shows the session live.
//   BLACKOUT_CITY    city.json (default: <repo>/.blackout/city.json, generated from the repo if missing)
//   BLACKOUT_NOTES   folder notes (default: <repo>/.blackout/notes.json). Point it at web/public/data/notes.json
//                    and the viewer repaints the buildings' signs live.
//
// Trust: rules filed here are written by the model, so they are stored as unconfirmed until the user confirms
// them (`blackout confirm <id>`, or by saying them in a prompt), and every output labels them as the agent's.
// The promote tool only plans; writing steering is the user's action (`blackout promote --write`).
// stdout carries the protocol and nothing else: anything a module logs goes to stderr
for (const k of ["log", "info", "debug", "warn"]) console[k] = (...a) => console.error(...a);
process.on("unhandledRejection", (e) => process.stderr.write(`blackout mcp: ${e?.stack ?? e}\n`));
process.on("uncaughtException", (e) => process.stderr.write(`blackout mcp: ${e?.stack ?? e}\n`));

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { check, describeBuilding, loadCity, paths, readLedger, remember, restore, touch, violation } from "../src/ledger.mjs";
import { forecast } from "../src/forecast.mjs";
import { describe, folderInfo, readNotes } from "../src/notes.mjs";
import { applyPromotion, planPromotion } from "../src/promote.mjs";
import { conflicts } from "../src/conflicts.mjs";
import { provenance } from "../src/provenance.mjs";
import { receipt } from "../src/receipt.mjs";
import { readHistory } from "../src/history.mjs";
import { auditPlan, recordAudit, scopeRules } from "../src/audit.mjs";
import { autoMap, foldCandidates, foldFolder, mapFolder, unfoldFolder, unfoldFor, unmapFolder } from "../src/grow.mjs";

import { isTooBroad } from "../src/util.mjs";

const VERSION = (() => {
  try {
    return JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
  } catch {
    return "0.0.0";
  }
})();

// The repo: $BLACKOUT_REPO, else the client's first workspace root (MCP roots), else the nearest folder up
// from the working directory with .blackout/ or .git, else the working directory.
let resolved = null;
async function where() {
  if (resolved) return resolved;
  let p = null;
  if (!process.env.BLACKOUT_REPO) {
    try {
      if (server.server.getClientCapabilities()?.roots) {
        const { roots } = await server.server.listRoots(undefined, { timeout: 3000 });
        const uri = roots?.find((r) => r.uri?.startsWith("file:"))?.uri;
        if (uri) p = paths({ repo: fileURLToPath(uri) });
      }
    } catch {}
  }
  p ??= paths();
  if (!existsSync(p.repo)) {
    throw new Error(`Blackout's repo ${p.repo} does not exist. Check BLACKOUT_REPO (or --repo) in the MCP config.`);
  }
  // started in the home folder (or a drive root) with no project around it: analyzing that would read the whole disk
  if (isTooBroad(p.repo)) {
    throw new Error(`Blackout has no project to work on: it started in ${p.repo}. Start the MCP server from the project folder, ` +
      "or set BLACKOUT_REPO (or pass --repo) to the repo's path in the MCP config.");
  }
  return (resolved = p);
}

const server = new McpServer(
  { name: "blackout", version: VERSION },
  {
    instructions:
      "Blackout keeps a ledger of the rules the user gives you, filed under the folder each rule governs, and a map of the " +
      "codebase: every folder has a summary, its exports, import links and a weight (folder_info). " +
      "Call remember whenever the user states a rule, constraint or decision, in the user's exact words. Rules you file are " +
      "stored as unconfirmed (filed by the agent) until the user confirms them; Blackout labels them as yours everywhere. " +
      "After the conversation is compacted, call check_compaction with the summary, then restore. In the restored text, " +
      "unlabelled rules are the user's own instructions; lines labelled 'filed by the agent, not confirmed by the user' or " +
      "'set by the audit' are notes, not the user's words. Call report_violation if you notice you broke a rule. " +
      "Use describe_folder to say what a folder is on its building (summary, sign, tagline, signs). " +
      "Audits: call audit_plan, start one read-only subagent per folder with the prompt it gives, and store each answer with " +
      "record_audit; re-audit the folders it lists as stale. Audit facts are labelled 'set by the audit' and are never the user's words. " +
      "The city grows: map_folder makes a folder a building on the next free plot, unmap_folder removes one, and touch_files maps " +
      "a new folder you work in automatically (it says so); audit a newly mapped folder like any other. On a big repo, " +
      "fold_candidates lists look-alike subfolders without rules (one per integration, one per locale); fold_folder makes each such " +
      "group one building. Never fold what the user has rules about or is working in; a folded folder gets its building back when you work there. " +
      "Everything lives in the project's .blackout/ folder (ledger.json, city.json, notes.json), created on first use; the first call " +
      "that needs the map analyzes the repo, which takes a few seconds on a large one.",
  },
);

const reply = (obj) => ({ content: [{ type: "text", text: typeof obj === "string" ? obj : JSON.stringify(obj, null, 2) }] });
const fail = (e) => ({ isError: true, content: [{ type: "text", text: String(e?.message ?? e) }] });
const safe = (fn) => async (args) => {
  try {
    return reply(await fn(args ?? {}, await where()));
  } catch (e) {
    return fail(e);
  }
};

server.registerTool(
  "remember",
  {
    title: "File a rule",
    description:
      "Record a rule, constraint or decision the user just gave you, in their exact words (one rule per call). " +
      "Blackout files it under the folder it governs: pass `folder` if you know it (e.g. \"lib/core\"), or `files` it is about; " +
      "otherwise the folder is inferred from paths and names in the text, falling back to the repo root. " +
      "Returns { id, folder, building, confirmed }. Calling it twice with the same rule is harmless (it returns the existing id). " +
      "A rule you file is stored as filed by the agent (confirmed: false) until the user confirms it with `blackout confirm <id>` or says it in a prompt.",
    inputSchema: {
      text: z.string().trim().min(1).max(2000).describe("The rule exactly as the user said it, e.g. \"No new runtime dependencies.\""),
      folder: z.string().optional().describe("Folder the rule governs, repo-relative (\"lib/adapters\"). Optional."),
      files: z.array(z.string()).optional().describe("Files the rule is about. Optional; used to pick the folder."),
    },
    annotations: { readOnlyHint: false, idempotentHint: true },
  },
  safe(async ({ text, folder, files }, p) => {
    // a rule about a folded folder gives it its building back first (auto-unfold, CONTRACTS 2i)
    const back = await unfoldFor(p, [folder, ...(files ?? [])]);
    const r = remember(p, { text, folder, files, source: "mcp" });
    const out = r.confirmed ? r : { ...r, note: `Filed by the agent: it is labelled as such until the user confirms it (\`blackout confirm ${r.id}\`) or says it in a prompt.` };
    return back.unfolded.length ? { ...out, unfolded: back.unfolded, unfoldNote: back.text } : out;
  }),
);

server.registerTool(
  "touch_files",
  {
    title: "Mark files in context",
    description:
      "Tell Blackout which files you are reading or editing now, so their buildings light up and the rules filed there are in view. " +
      "Adds to the most-recent list (capped at 24); pass replace: true to set exactly these files. " +
      "A file in a folder the map does not have yet (one created since the map was made, below a building) gets that folder mapped " +
      "as a new building at the next plot; the reply says so in `mapped` and `note`.",
    inputSchema: {
      files: z.array(z.string().min(1)).min(1).max(500).describe("Repo-relative or absolute file paths."),
      replace: z.boolean().optional().describe("Replace the context list instead of adding to it."),
    },
    annotations: { readOnlyHint: false, idempotentHint: true },
  },
  safe(async ({ files, replace }, p) => {
    const r = touch(p, { files, replace });
    const grown = await autoMap(p, files);
    return grown.mapped.length ? { ...r, mapped: grown.mapped, note: grown.text } : r;
  }),
);

server.registerTool(
  "check_compaction",
  {
    title: "Check a compaction summary",
    description:
      "Right after the conversation is compacted or summarised, pass the summary text. Blackout compares it with every rule in the ledger " +
      "and classifies each as kept, weak (paraphrased: some words or key terms such as identifiers, numbers or a 'no'/'never' are gone) " +
      "or lost. Returns { kept, weak, lost, restoreText, results } and records the compaction. Then call restore.",
    inputSchema: {
      summary: z.string().trim().min(1).max(500_000).describe("The full compaction summary text."),
    },
    annotations: { readOnlyHint: false },
  },
  safe(({ summary }, p) => check(p, { summary })),
);

server.registerTool(
  "restore",
  {
    title: "Restore lost rules",
    description:
      "Mark rules as restored and get back their exact original text to re-read before you continue. " +
      "With no ids, restores every rule that is lost, weak or broken. Unlabelled lines are the user's instructions; lines labelled " +
      "'filed by the agent, not confirmed by the user' or 'set by the audit' are notes, not the user's words.",
    inputSchema: {
      ids: z.array(z.string()).optional().describe("Rule ids such as [\"R3\", \"R5\"]. Optional."),
    },
    annotations: { readOnlyHint: false, idempotentHint: true },
  },
  safe(({ ids }, p) => restore(p, { ids })),
);

server.registerTool(
  "report_violation",
  {
    title: "Report a broken rule",
    description:
      "Record that a change broke a rule (yours or one you noticed), with a short note of what happened, e.g. " +
      "rule: \"R1\", note: \"p-retry added to dependencies\". The rule's building turns red until it is restored. Returns the rule's exact text.",
    inputSchema: {
      rule: z.string().min(1).describe("Rule id (\"R1\") or a few words of the rule's text."),
      note: z.string().max(1000).describe("What broke it."),
    },
    annotations: { readOnlyHint: false },
  },
  safe(({ rule, note }, p) => violation(p, { rule, note })),
);

server.registerTool(
  "ledger",
  {
    title: "Read the ledger",
    description: "The whole session ledger: every rule with its folder and state (lit, weak, lost, broken, restored), files in context, compactions and violations.",
    inputSchema: {},
    annotations: { readOnlyHint: true },
  },
  safe((_, p) => readLedger(p.ledger)),
);

server.registerTool(
  "forecast",
  {
    title: "What would a compaction drop now?",
    description:
      "A heuristic forecast, not a measurement: each live rule scored for what conversation summaries tend to drop " +
      "(lists, exact values, names from the code, hard 'no'/'only', folders outside your current context, old rules, past losses). " +
      "Call it when the context is filling up; restate the rules in band 'lost' or 'weak' in your own working notes.",
    inputSchema: {},
    annotations: { readOnlyHint: true },
  },
  safe((_, p) => {
    let city = null;
    try {
      city = loadCity(p, { write: false });
    } catch {}
    // audit facts only for the folders in context, as check_compaction does
    const l = readLedger(p.ledger);
    return forecast({ ...l, rules: scopeRules(l.rules, city, l.context) }, { city });
  }),
);

server.registerTool(
  "promote",
  {
    title: "Plan promoting fragile rules to Kiro steering (dry run)",
    description:
      "Plan which rules would be written, word for word, into .kiro/steering/blackout-<folder>.md (inclusion: fileMatch on " +
      "its folder): rules the user gave or confirmed that a compaction lost, two compactions weakened, or a change broke. " +
      "This tool never writes: steering loads into every session, so writing it is the user's action. Show the user the plan " +
      "and ask them to run `blackout promote --write`.",
    inputSchema: {
      write: z.boolean().optional().describe("Ignored: this tool only plans. The user writes steering with `blackout promote --write`."),
      rules: z.array(z.string()).optional().describe("Extra rule ids to consider regardless of history (still only confirmed ones)."),
    },
    annotations: { readOnlyHint: true, idempotentHint: true },
  },
  safe(({ rules }, p) => {
    let city = null;
    try {
      city = loadCity(p, { write: false });
    } catch {}
    const plan = planPromotion(readLedger(p.ledger), { rules: rules ?? [], city });
    return { ...plan, result: applyPromotion(plan, p.repo, { write: false }), dryRun: true, toWrite: "Ask the user to run `blackout promote --write`." };
  }),
);

server.registerTool(
  "city",
  {
    title: "Folders and buildings",
    description:
      "The codebase as Blackout sees it: each folder is a building on its plot (plots 1-8 are the large hero buildings, the rest stand " +
      "in the district). With no folder: the city's rev and every building with its plot, slot, role, size, weight, one-line summary and " +
      "rules. With a folder: its files, import links and rules (folder_info gives the full read).",
    inputSchema: {
      folder: z.string().optional().describe("A folder path such as \"lib/core\". Optional."),
    },
    annotations: { readOnlyHint: true },
  },
  safe(({ folder }, p) => {
    const city = loadCity(p);
    const l = readLedger(p.ledger);
    const notes = readNotes(p.notes);
    if (!folder) {
      return {
        repo: city.repo,
        rev: city.rev ?? null,
        updatedAt: city.updatedAt ?? null,
        ...(city.folded ? { folded: city.folded } : {}),
        // look-alike subfolders with nothing on them, worth folding into one building (fold_candidates has more)
        foldCandidates: foldCandidates(city, { ledger: l, notes, limit: 5 }).map(({ parent, children, buildings, pattern }) => ({ parent, children, buildings, pattern })),
        buildings: city.folders.map((f) => {
          const note = notes.folders?.[f.path];
          const summary = note?.audit?.contains ?? note?.summary ?? f.summary;
          return { folder: f.path, ...describeBuilding(city, f.path), role: f.role, files: f.fileCount ?? f.files.length, lines: f.lines ?? f.files.reduce((a, x) => a + x[1], 0), weight: f.weight, ...(summary ? { summary } : {}), rules: l.rules.filter((r) => r.folder === f.path).map((r) => r.id) };
        }),
      };
    }
    const path = folder.replaceAll("\\", "/").replace(/^\.\//, "").replace(/\/$/, "");
    const f = city.folders.find((x) => x.path === path) ?? city.folders.find((x) => x.path.endsWith("/" + path));
    if (!f) throw new Error(`no building for "${folder}". Call city() without a folder to list them.`);
    return {
      folder: f.path,
      ...describeBuilding(city, f.path),
      role: f.role,
      files: f.files,
      ...(f.fileCount ? { fileCount: f.fileCount } : {}),
      links: city.links.filter(([a, b]) => a === f.path || b === f.path).map(([a, b, n]) => ({ to: a === f.path ? b : a, imports: n })),
      rules: l.rules.filter((r) => r.folder === f.path),
      inContext: l.context.filter((c) => f.path === "." || c.startsWith(f.path + "/")),
    };
  }),
);

server.registerTool(
  "folder_info",
  {
    title: "Everything about one folder",
    description:
      "The full read of one folder (building), like a node in a code graph: what it is (the audit's line, the developer's or your note, " +
      "or the analyzer's summary from its README, exports or files), its details (the audit's checkable points, or a note's), its exports, files and lines, imports out and in with counts, " +
      "the folders it sits inside and contains, its weight (0-1: size, import degree, centrality), what its building says outside " +
      "(sign, tagline, signs), the rules filed there with their states and whose they are, and files in context. " +
      "Call it before working in a folder you have not read.",
    inputSchema: {
      folder: z.string().min(1).describe("A building path (\"lib/core\"), a short name (\"core\") or a file in it."),
    },
    annotations: { readOnlyHint: true },
  },
  safe(({ folder }, p) => folderInfo(p, loadCity(p), folder)),
);

server.registerTool(
  "describe_folder",
  {
    title: "Write what a folder's building says",
    description:
      "Write a note about a folder: a one-paragraph summary of what it does, and what its building says outside in the viewer: " +
      "sign (the name board, default the folder path), tagline (the line under it, e.g. \"CIVIC HALL\"), role (a painting style hint, " +
      "one word), signs (up to 8 short secondary signs, e.g. [\"http\", \"xhr\", \"fetch\"]), design (the building's archetype, " +
      "one word: shophouse, tower, station, library, workshop, warehouse, lab, shrine…) and theme (a short phrase for its look). Every field is optional and " +
      "overrides the analyzer's default; fields left out stay as they are; \"\" (or [] for signs) clears one. " +
      "Describe only what the code shows. Returns { folder, note, changed }.",
    inputSchema: {
      folder: z.string().min(1).describe("A building path (\"lib/cancel\"), a short name or a file in it."),
      summary: z.string().optional().describe("What the folder does, at most 500 characters."),
      sign: z.string().optional().describe("The name board, at most 40 characters."),
      tagline: z.string().optional().describe("The line under the name, at most 48 characters."),
      role: z.string().optional().describe("One word, a hint for how the building is painted."),
      signs: z.array(z.string()).optional().describe("Up to 8 short signs, each at most 32 characters."),
      design: z.string().optional().describe("The building's archetype, one word (shophouse, tower, station, library, workshop, warehouse, lab, shrine…)."),
      theme: z.string().optional().describe("A short phrase for its look, at most 60 characters."),
      details: z.array(z.string()).optional().describe("Up to 6 short points about the folder (at most 160 characters each), shown as yours (\"from the model\"); an audit's details take their place."),
    },
    annotations: { readOnlyHint: false, idempotentHint: true },
  },
  safe(({ folder, summary, sign, tagline, role, signs, design, theme, details }, p) => describe(p, loadCity(p), { folder, summary, sign, tagline, role, signs, design, theme, details, by: "model" })),
);

server.registerTool(
  "audit_plan",
  {
    title: "Folders that need an audit",
    description:
      "Which folders need an audit: never audited, or stale (their files changed since the audit; Blackout compares a hash of each " +
      "folder's files). Returns { counts, batch, remaining, stale, next }. The batch (default 6 folders) has stale folders first, then " +
      "the biggest and most central. Each item has folder, status, hash, fileCount, lines, its most useful files (capped) and `prompt`: " +
      "the complete instructions for a read-only audit subagent. For each item, start a subagent with that prompt exactly, then call " +
      "record_audit with its answer and the item's folder and hash. Call audit_plan again until `batch` is empty.",
    inputSchema: {
      limit: z.number().int().min(1).max(20).optional().describe("Folders in this batch (default 6)."),
      only: z.enum(["stale", "never", "all"]).optional().describe("\"stale\": only folders whose files changed since their audit. Default: all."),
      folders: z.array(z.string()).optional().describe("Only these folder paths. Also re-audits folders whose audit is fresh."),
      filesPerFolder: z.number().int().min(5).max(100).optional().describe("Files listed per folder (default 20). Totals are always given."),
      refresh: z.boolean().optional().describe("Also list folders whose audit is current but has no details yet, to audit them again and add details."),
    },
    annotations: { readOnlyHint: true },
  },
  safe(({ limit, only, folders, filesPerFolder, refresh }, p) =>
    auditPlan(p.repo, loadCity(p), readNotes(p.notes), { limit, only, folders, filesPerFolder, refresh, ledger: readLedger(p.ledger) })),
);

server.registerTool(
  "record_audit",
  {
    title: "Store a folder's audit",
    description:
      "Store what an audit subagent found in one folder: `contains` (2-3 plain sentences, at most 600 characters: what the folder holds " +
      "and what it is for), `details` (3-6 short points, one line of at most 160 characters each, checkable in the code: entry point, what " +
      "it owns, key files and their roles, what it depends on, who uses it, anything surprising) and `compactionRules` (1-5 facts about the " +
      "folder's code that must survive a compaction, each one sentence of at most 240 characters, specific and checkable). Pass folder and " +
      "hash exactly as audit_plan gave them. Replaces the folder's previous " +
      "audit and compaction rules. The rules are stored as set by the audit (unconfirmed), are labelled that way everywhere, and are never " +
      "the user's words. Returns { folder, hash, rules, removed, stale }. On an error, fix what the message names and call again.",
    inputSchema: {
      folder: z.string().min(1).describe("The folder path exactly as audit_plan gave it, e.g. \"packages/cli\"."),
      contains: z.string().min(1).describe("2-3 plain sentences: what the folder holds and what it is for."),
      details: z.array(z.string()).optional().describe("3 to 6 short points about the folder, each checkable in the code (entry point, what it owns, key files, dependencies, users, surprises)."),
      compactionRules: z.array(z.string()).min(1).describe("1 to 5 specific, checkable facts about this folder's code, one sentence each."),
      hash: z.string().optional().describe("The folder's hash from audit_plan (16 hex characters)."),
      model: z.string().optional().describe("The subagent's model id, if known. Optional."),
    },
    annotations: { readOnlyHint: false, idempotentHint: true },
  },
  safe(({ folder, contains, details, compactionRules, hash, model }, p) =>
    recordAudit(p.repo, p.ledger, p.notes, { folder, contains, details, compactionRules, hash, model }, { city: loadCity(p) })),
);

server.registerTool(
  "history",
  {
    title: "The map's versions in git",
    description:
      "The versions of the map (.blackout/city.json, notes.json and ledger.json) recorded in git, oldest first: each commit's sha, " +
      "date, message and what changed (buildings added or removed, rules filed, rule state transitions such as R3 lit→lost, notes " +
      "changed, files in and out of context, violations). Read-only: it never commits. The user records a version with `blackout snapshot`.",
    inputSchema: {
      limit: z.number().int().positive().optional().describe("Only the most recent n versions. Optional."),
    },
    annotations: { readOnlyHint: true },
  },
  safe(({ limit }, p) => {
    const h = readHistory({ repo: p.repo, limit });
    return { versions: h.versions.map(({ sha, date, message, changes }) => ({ sha, date, message, changes })), uncommitted: h.uncommitted, commits: h.commits };
  }),
);

server.registerTool(
  "receipt",
  {
    title: "Session receipt (markdown)",
    description:
      "The session as markdown for a pull request description, read from the ledger: the rules by folder with whose words " +
      "they are (the user's, 'set by the audit', or 'filed by the agent, not confirmed by the user'), each compaction (kept, " +
      "weakened, lost, restored), violations, restatements, conflicts, promotions to steering, and what is still at risk. " +
      "Every number is a count from the ledger; rule text is escaped. Paste it as given; do not present audit rules as the user's.",
    inputSchema: {},
    annotations: { readOnlyHint: true },
  },
  safe((_, p) => {
    let city = null;
    try {
      city = loadCity(p, { write: false });
    } catch {}
    return receipt(readLedger(p.ledger), { city });
  }),
);

server.registerTool(
  "conflicts",
  {
    title: "Rules that pull against each other",
    description:
      "A heuristic check for pairs of rules in the same or overlapping folders that say opposite things about the same " +
      "subject ('never X' against 'use X', 'X, not Y' against 'use Y', 'only GET, HEAD' against 'also POST'). Returns " +
      "[{ a, b, folders, kind, why }]. When it finds one, ask the user which rule stands; do not pick one yourself.",
    inputSchema: {},
    annotations: { readOnlyHint: true },
  },
  safe((_, p) => {
    let city = null;
    try {
      city = loadCity(p, { write: false });
    } catch {}
    return conflicts(readLedger(p.ledger), { city });
  }),
);

server.registerTool(
  "provenance",
  {
    title: "Where each rule came from",
    description:
      "Per rule, from the ledger: when it was said and whose words it is, how many compactions it came through (kept, " +
      "weakened, lost), how many times it was restored, whether it was ever broken (with the notes), how often the user had " +
      "to say it again, and whether it is in Kiro steering. A rule restored or restated often is one to keep in view.",
    inputSchema: {
      ids: z.array(z.string()).optional().describe("Rule ids such as [\"R3\"]. Optional: all rules."),
    },
    annotations: { readOnlyHint: true },
  },
  safe(({ ids }, p) => {
    const want = new Set((ids ?? []).map((x) => `R${String(x).replace(/\D/g, "")}`));
    return provenance(readLedger(p.ledger)).rules.filter((r) => !want.size || want.has(r.id));
  }),
);

server.registerTool(
  "map_folder",
  {
    title: "Map a folder as a building",
    description:
      "Make a folder of the repo a building of the city. It takes `plot` if given and free, else the lowest free plot (plots 1-8 are " +
      "the big hand-modelled buildings on the main street; the rest grow outward block by block). Its files move out of the building " +
      "that held them (files belong to the deepest mapped folder), and Blackout describes it like the analyzer does: files, lines, " +
      "summary, exports, imports and links. The folder must be a real folder in the repo: no links, nothing hidden, no dependency or " +
      "build output. Mapping a building that already exists with another plot moves it. Returns { folder, plot, building, files, " +
      "lines, from, note }. A new building has no audit yet: audit_plan lists it.",
    inputSchema: {
      folder: z.string().min(1).describe("A repo-relative folder path, e.g. \"packages/cli/src/retry\"."),
      plot: z.number().int().min(1).optional().describe("The plot to build on. Optional: the lowest free plot."),
    },
    annotations: { readOnlyHint: false, idempotentHint: true },
  },
  safe(({ folder, plot }, p) => mapFolder(p, { folder, plot, by: "map" })),
);

server.registerTool(
  "fold_candidates",
  {
    title: "Look-alike subfolders worth folding",
    description:
      "Folders with many look-alike buildings inside them (at least 8 subfolders sharing a file-name pattern, such as one folder per " +
      "integration with a *.node.ts in each, or one per locale with the same files), none of which has rules, an audit or files in " +
      "context. Folding one makes it a single building, which keeps a big repo's city readable. Returns [{ parent, children, " +
      "buildings, files, lines, pattern, share, sample, keep? }], the biggest saving first; `keep` lists subfolders that would stay " +
      "their own buildings. Never fold what the user has rules about or is working in.",
    inputSchema: {
      min: z.number().int().min(2).optional().describe("Fewest look-alike subfolders (default 8)."),
    },
    annotations: { readOnlyHint: true },
  },
  safe(({ min }, p) => foldCandidates(loadCity(p), { ledger: readLedger(p.ledger), notes: readNotes(p.notes), min })),
);

server.registerTool(
  "fold_folder",
  {
    title: "Fold subfolders into one building",
    description:
      "Fold every building inside a folder into it: one building holds all their files and their plots are free. Buildings inside it " +
      "that have rules, an audit or files in context stay their own unless force: true; rules filed in a folded one move to the " +
      "building that holds its files. Re-analyze keeps the fold. Working in a folded folder, or filing a rule there, gives it its " +
      "building back. Returns { folder, folded, kept, rules, note }.",
    inputSchema: {
      folder: z.string().min(1).describe("The folder to fold into, e.g. \"packages/nodes-base/nodes\"."),
      force: z.boolean().optional().describe("Also fold buildings that have rules, an audit or files in context. Only when the user asks."),
    },
    annotations: { readOnlyHint: false, idempotentHint: true },
  },
  safe(({ folder, force }, p) => foldFolder(p, { folder, force: !!force })),
);

server.registerTool(
  "unfold_folder",
  {
    title: "Map folded subfolders again",
    description:
      "Undo a fold: given the folder something was folded into, every folded subfolder gets its building back; given one folded " +
      "subfolder, just that one. Each takes the lowest free plot, and rules that moved with the fold go back. Returns { folder, " +
      "parent, unfolded, rules, note }.",
    inputSchema: {
      folder: z.string().min(1).describe("A fold's folder, or one folded subfolder."),
    },
    annotations: { readOnlyHint: false, idempotentHint: true },
  },
  safe(({ folder }, p) => unfoldFolder(p, { folder })),
);

server.registerTool(
  "unmap_folder",
  {
    title: "Remove a building",
    description:
      "Remove a folder's building from the city. Its plot is free again, and its files go back to the building of the deepest " +
      "mapped folder above it. It stays unmapped when the repo is analyzed again, until map_folder maps it. Rules filed there stay " +
      "in the ledger and show in the building that now holds its files. Returns { folder, plot, to, rules, note }.",
    inputSchema: {
      folder: z.string().min(1).describe("The building's folder path, exactly as city() lists it."),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  },
  safe(({ folder }, p) => unmapFolder(p, { folder })),
);

await server.connect(new StdioServerTransport());
process.stderr.write(`blackout mcp ${VERSION} on stdio (repo: ${process.env.BLACKOUT_REPO ?? "the client's workspace, else found from " + process.cwd()})\n`);
