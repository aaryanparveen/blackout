#!/usr/bin/env node
// blackout: the CLI. `blackout help` for usage.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { analyzeAsync, parseSlots, readCityFile, saveCity } from "../src/analyze.mjs";
import { foldCandidates, foldFolder, formatCandidates, mapFolder, unfoldFolder, unfoldFor, unmapFolder } from "../src/grow.mjs";
import { readNotes } from "../src/notes.mjs";
import { handleHook } from "../src/hook.mjs";
import { check, confirm, loadCity, paths, readLedger, remember, restore, touch, updateLedger, violation } from "../src/ledger.mjs";
import { describe, folderInfo, formatInfo } from "../src/notes.mjs";
import { forecast, formatForecast } from "../src/forecast.mjs";
import { applyPromotion, formatPromotion, planPromotion } from "../src/promote.mjs";
import { showLedger } from "../src/show.mjs";
import { conflicts, formatConflicts } from "../src/conflicts.mjs";
import { provenance, provenanceLine } from "../src/provenance.mjs";
import { receipt } from "../src/receipt.mjs";
import { writeup } from "../src/writeup.mjs";
import { exportHistory, readHistory, snapshot, summarize } from "../src/history.mjs";
import { runAudit } from "../src/audit.mjs";
import { isTooBroad, readStdin } from "../src/util.mjs";

// analyze reads every file of the repo in parallel: more threads for fs (before the first fs call)
process.env.UV_THREADPOOL_SIZE ??= "16";

const HELP = `blackout: a ledger of the rules you gave your coding agent, filed by folder, checked after every compaction.

Usage
  blackout analyze [repo] [--out city.json] [--slots slots.json] [--folders list] [--ignore a,b]
                   [--count nonblank|code] [--name owner/repo] [--commit sha] [--date YYYY-MM-DD]
                   [--fresh] [--split-at 3000] [--min-child 300] [--max-depth 8] [--min-keep 100] [--file-cap 400]
                                                                     (plots are kept from the --out file unless --fresh)
  blackout map <folder> [--plot n] [--json]                          (make a folder a building: the given or the lowest free plot)
  blackout unmap <folder> [--json]                                   (remove a building; its files go back to the folder above)
  blackout fold --candidates [--json]                                (folders with 8+ look-alike subfolders and no rules: worth folding)
  blackout fold <folder> [--force] [--json]                          (its buildings become one; those with rules, audits or context stay)
  blackout unfold <folder> [--json]                                  (map a fold's subfolders again, or one folded subfolder)
  blackout remember "<rule text>" [--folder lib/core] [--files a.js,b.js]
  blackout confirm <R3> [R5 ...]                                     (confirm rules the agent filed: they become your rules)
  blackout touch <file>... [--replace]
  blackout check [--summary "<text>" | --file summary.md | -]      (- or no flag: read stdin)
  blackout restore [R3 R5 ...]
  blackout violation <R1|rule text> "<what happened>"
  blackout show [--json]
  blackout info <folder> [--json]                                    (everything about one folder: summary, exports, links, rules)
  blackout describe <folder> [--summary …] [--tagline …] [--sign …] [--signs a,b] [--role r] [--design d] [--theme …] [--detail … ...]
                                                                     (what its building says outside; "" clears a field)
  blackout forecast [--json]                                         (which rules a compaction now would likely drop: a heuristic)
  blackout receipt [--out file] [--json]                             (the session as markdown for a pull request description)
  blackout conflicts [--json]                                        (rules that pull against each other in overlapping folders: a heuristic)
  blackout provenance [R3 ...] [--json]                              (when each rule was said, compactions it came through, restores, breaks)
  blackout writeup [--out file] [--power dir]                        (draft "How we used Kiro" from .kiro/, the Kiro power and the ledger)
  blackout promote [--write] [R3 ...]                                (graduate lost, twice-weakened or broken rules into .kiro/steering)
  blackout audit plan [--limit 6] [--only stale|never] [--folder f ...] [--refresh] [--json] [--prompts]
                                                                     (folders never audited or stale; --folder re-audits one, --refresh adds details)
  blackout audit record <folder> --contains "…" --detail "…" [--detail "…" ...] --rule "…" [--rule "…"] [--hash h]
                                                                     (store an audit: 3-6 details, 1-5 rules)
  blackout audit stale [file ...]                                    (flag audited folders whose files changed)
  blackout hook <prompt-submit|post-tool-use|pre-compaction|post-compaction|agent-stop|file-saved>   (event JSON on stdin)
  blackout snapshot [-m "message"] [--date ISO]                     (commit .blackout/ and nothing else: one version of the map)
  blackout history [--out history.json] [--limit n] [--json]         (the map's versions in git; --out writes them for the viewer)
  blackout mcp [--repo <dir>]                                        (MCP server on stdio; the repo: --repo, $BLACKOUT_REPO,
                                                                     the client's workspace, else found up from the current folder)
  blackout version                                                   (the installed version)

Options for every command
  --repo <dir>     the repo (default: $BLACKOUT_REPO, else the nearest folder up from here with .blackout/ or .git, never above the repo root)
  --ledger <file>  the ledger (default: $BLACKOUT_LEDGER or <repo>/.blackout/ledger.json)
  --city <file>    the city (default: $BLACKOUT_CITY or <repo>/.blackout/city.json, generated if missing)
  --notes <file>   folder notes (default: $BLACKOUT_NOTES or <repo>/.blackout/notes.json)
`;

/** Flags that may repeat; they collect into a list. */
const REPEATED = new Set(["detail"]);

function parseArgs(argv) {
  const pos = [];
  const opt = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-") pos.push(a);
    else if (a.startsWith("--")) {
      const [k, v0] = a.slice(2).split(/=(.*)/s);
      let v = v0;
      if (v === undefined) v = i + 1 < argv.length && !argv[i + 1].startsWith("--") ? argv[++i] : true;
      if (REPEATED.has(k)) (opt[k] ??= []).push(v);
      else opt[k] = v;
    } else pos.push(a);
  }
  return { pos, opt };
}

const list = (v) => (v == null || v === true ? [] : String(v).split(",").map((s) => s.trim()).filter(Boolean));
const readList = (v) => {
  if (v == null || v === true) return [];
  try {
    const text = readFileSync(v, "utf8");
    const t = text.trim();
    return t.startsWith("[") ? JSON.parse(t) : t.split(/\r?\n/).map((s) => s.replace(/#.*/, "").trim()).filter(Boolean);
  } catch (e) {
    if (e.code === "ENOENT") return list(v);
    throw e;
  }
};
const out = (x) => process.stdout.write(typeof x === "string" ? (x.endsWith("\n") || !x ? x : x + "\n") : JSON.stringify(x, null, 2) + "\n");
/** --out file: write the text there (folders created), say so on stderr; else print it. */
const outTo = (file, text) => {
  if (typeof file !== "string") return out(text);
  const abs = resolve(file);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, text.endsWith("\n") ? text : text + "\n");
  process.stderr.write(`wrote ${abs}\n`);
};

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const { pos, opt } = parseArgs(rest);
  // --ledger, --city and --notes are paths from the current folder (like `blackout audit`), not from --repo
  const here = (v) => (typeof v === "string" ? resolve(v) : undefined);
  const p = paths({ repo: opt.repo, ledger: here(opt.ledger), city: here(opt.city), notes: here(opt.notes) });
  // (the MCP server says so itself, and may yet be given the client's workspace; a hook never blocks)
  if (cmd && isTooBroad(p.repo) && !["mcp", "hook", "help", "--help", "-h", "version", "--version", "-v"].includes(cmd)) {
    console.error(`blackout: ${p.repo} is a home folder or a drive root, not a project. Run it inside a repo, or pass --repo <dir>.`);
    process.exit(2);
  }
  // a mistyped --repo or $BLACKOUT_REPO must not quietly make a new folder tree
  if (cmd !== "analyze" && cmd !== "hook" && cmd !== "mcp" && cmd && !["help", "--help", "-h", "version", "--version", "-v"].includes(cmd) && !existsSync(p.repo)) {
    throw new Error(`the repo ${p.repo} does not exist (check --repo or BLACKOUT_REPO)`);
  }

  switch (cmd) {
    case "analyze": {
      const started = Date.now();
      const repo = resolve(pos[0] ?? opt.repo ?? ".");
      const file = opt.out === "-" ? null : resolve(typeof opt.out === "string" ? opt.out : resolve(repo, ".blackout", "city.json"));
      // the last city.json keeps every folder's plot, and the folders mapped or unmapped by hand
      const prior = file && !opt.fresh ? readCityFile(file) : null;
      const num = (k) => (opt[k] != null && opt[k] !== true ? +opt[k] : undefined);
      const slots = opt.slots ? parseSlots(JSON.parse(readFileSync(opt.slots, "utf8"))) : {};
      const city = await analyzeAsync(repo, {
        folders: readList(opt.folders),
        slots,
        prior,
        ignore: list(opt.ignore),
        count: opt.count === "code" ? "code" : "nonblank",
        name: typeof opt.name === "string" ? opt.name : undefined,
        commit: typeof opt.commit === "string" ? opt.commit : undefined,
        date: typeof opt.date === "string" ? opt.date : undefined,
        splitAt: num("split-at"),
        minChild: num("min-child"),
        maxDepth: num("max-depth"),
        minKeep: num("min-keep"),
        fileCap: num("file-cap"),
      });
      if (!file) return out(city);
      const saved = saveCity(file, city, { prior, fixed: slots, fresh: !!opt.fresh });
      const heroes = saved.folders.filter((f) => f.slot).sort((a, b) => a.plot - b.plot);
      const added = prior ? saved.folders.filter((f) => !(prior.folders ?? []).some((o) => o.path === f.path)).length : saved.folders.length;
      process.stderr.write(
        `wrote ${file} (rev ${saved.rev}, ${((Date.now() - started) / 1000).toFixed(1)} s)\n` +
          `  ${saved.repo.name} @ ${saved.repo.commit ?? "?"}: ${saved.folders.length} buildings, ${saved.links.length} import routes` +
          (prior ? `, ${added} new since the last map (plots kept)` : "") + "\n" +
          heroes.map((f) => `  ${f.slot.padEnd(11)} ${f.path} (${f.role}, ${f.fileCount ?? f.files.length} files, ${f.lines} lines)`).join("\n") + "\n",
      );
      return;
    }
    case "map": {
      if (!pos[0]) throw new Error("map: which folder? e.g. blackout map lib/retry [--plot 12]");
      const plot = opt.plot != null && opt.plot !== true ? +opt.plot : undefined;
      const r = await mapFolder(p, { folder: pos[0], plot, by: "map" });
      return out(opt.json ? r : r.note);
    }
    case "unmap": {
      if (!pos[0]) throw new Error("unmap: which folder? e.g. blackout unmap lib/retry");
      const r = await unmapFolder(p, { folder: pos[0] });
      return out(opt.json ? r : r.note);
    }
    case "remember": {
      const text = pos.join(" ") || (await readStdin());
      const folder = typeof opt.folder === "string" ? opt.folder : undefined;
      // a rule about a folded folder gives it its building back first (auto-unfold)
      const back = await unfoldFor(p, [folder, ...list(opt.files)]);
      if (back.text) process.stderr.write(back.text + "\n");
      out(remember(p, { text, folder, files: list(opt.files), source: "cli" }));
      return;
    }
    case "fold": {
      if (opt.candidates) {
        const c = foldCandidates(loadCity(p), { ledger: readLedger(p.ledger), notes: readNotes(p.notes), min: opt.min ? +opt.min : undefined });
        return out(opt.json ? c : formatCandidates(c));
      }
      if (!pos[0]) throw new Error("fold: which folder? e.g. blackout fold packages/nodes-base/nodes, or blackout fold --candidates");
      const r = await foldFolder(p, { folder: pos[0], force: !!opt.force });
      return out(opt.json ? r : r.note);
    }
    case "unfold": {
      if (!pos[0]) throw new Error("unfold: which folder? the fold's folder, or one folded subfolder");
      const r = await unfoldFolder(p, { folder: pos[0] });
      return out(opt.json ? r : r.note);
    }
    case "confirm": {
      const r = confirm(p, { ids: pos, by: "cli" });
      if (opt.json) return out(r);
      if (r.confirmed.length) out(`confirmed ${r.confirmed.join(" ")}: now your rules`);
      if (r.already.length) out(`already yours: ${r.already.join(" ")}`);
      if (r.unknown.length) process.stderr.write(`no such rule: ${r.unknown.join(", ")}
`);
      return;
    }
    case "info": {
      if (!pos[0]) throw new Error("info: which folder? e.g. blackout info lib/core");
      const i = folderInfo(p, loadCity(p), pos[0]);
      return out(opt.json ? i : formatInfo(i));
    }
    case "describe": {
      if (!pos[0]) throw new Error("describe: which folder? e.g. blackout describe lib/cancel --tagline CLOSED");
      const str = (k) => (opt[k] === undefined ? undefined : opt[k] === true ? "" : String(opt[k]));
      const signs = opt.signs === undefined ? undefined : opt.signs === true ? [] : list(opt.signs);
      // --detail "…" (repeatable) sets the note's details; a bare --detail clears them
      const details = opt.detail === undefined ? undefined : opt.detail.filter((d) => typeof d === "string");
      return out(describe(p, loadCity(p), { folder: pos[0], summary: str("summary"), sign: str("sign"), tagline: str("tagline"), role: str("role"), signs, design: str("design"), theme: str("theme"), details, by: "cli" }));
    }
    case "touch":
      out(touch(p, { files: [...pos, ...list(opt.files)], replace: !!opt.replace }));
      return;
    case "check": {
      let summary = typeof opt.summary === "string" ? opt.summary : null;
      if (summary == null && typeof opt.file === "string") summary = readFileSync(opt.file, "utf8");
      if (summary == null) summary = pos.length && pos[0] !== "-" ? pos.join(" ") : await readStdin();
      const r = check(p, { summary });
      if (opt.json) return out(r);
      for (const x of r.results) out(`${x.state.padEnd(5)} ${x.id.padEnd(4)} ${x.folder.padEnd(22)} overlap ${x.overlap.toFixed(2)}${x.missing.length ? `  missing: ${x.missing.join(", ")}` : ""}\n      ${x.text}`);
      out(`\nkept ${r.kept.join(" ") || "-"} · weak ${r.weak.join(" ") || "-"} · lost ${r.lost.join(" ") || "-"}`);
      if (r.restoreText) out(`\nRun \`blackout restore\` to put these back:\n${r.restoreText}`);
      return;
    }
    case "restore": {
      const r = restore(p, { ids: pos });
      if (opt.json) return out(r);
      if (r.unknown.length) process.stderr.write(`no such rule: ${r.unknown.join(", ")}\n`);
      out(r.text || "Nothing to restore: no rule is lost, weak or broken.");
      return;
    }
    case "violation": {
      const [rule, ...note] = pos;
      out(violation(p, { rule, note: note.join(" ") || (typeof opt.note === "string" ? opt.note : "") }));
      return;
    }
    case "show": {
      const l = readLedger(p.ledger);
      if (opt.json) return out(l);
      let city = null;
      try {
        city = loadCity(p, { write: false });
      } catch {}
      out(showLedger(l, city, p.ledger));
      return;
    }
    case "forecast": {
      let city = null;
      try {
        city = loadCity(p, { write: false });
      } catch {}
      const f = forecast(readLedger(p.ledger), { city });
      return out(opt.json ? f : formatForecast(f));
    }
    case "promote": {
      let city = null;
      try {
        city = loadCity(p, { write: false });
      } catch {}
      const plan = planPromotion(readLedger(p.ledger), { rules: pos, city });
      const result = applyPromotion(plan, p.repo, { write: !!opt.write });
      if (result.promoted && opt.write) {
        updateLedger(p.ledger, (l) => {
          for (const r of l.rules) if (result.promoted[r.id]) r.promoted = result.promoted[r.id];
        });
      }
      return out(opt.json ? { ...plan, result } : formatPromotion(plan, result, { write: !!opt.write }));
    }
    case "audit":
      out(runAudit(rest));
      return;
    case "snapshot": {
      // an explicit user action: stages .blackout/ and commits only that
      const message = typeof opt.message === "string" ? opt.message : (pos[0] === "-m" ? pos.slice(1) : pos).join(" ");
      const r = snapshot({ repo: p.repo, message, date: typeof opt.date === "string" ? opt.date : undefined });
      if (opt.json) return out(r);
      out(r.committed ? `committed ${r.sha}: ${r.message}` : r.reason);
      return;
    }
    case "history": {
      const limit = opt.limit ? +opt.limit : undefined;
      if (typeof opt.out === "string") {
        const r = exportHistory({ repo: p.repo, out: opt.out, limit });
        if (opt.json) return out(r.history);
        out(`wrote ${r.file}: ${r.versions} versions, ${r.files} snapshot files${r.uncommitted ? "\n.blackout/ has changes not yet committed: blackout snapshot -m \"…\"" : ""}`);
        return;
      }
      const h = readHistory({ repo: p.repo, limit });
      if (opt.json) return out({ versions: h.versions.map(({ sha, date, message, changes }) => ({ sha, date, message, changes })), uncommitted: h.uncommitted });
      if (!h.versions.length) return out(h.commits ? "No commit has touched .blackout/ yet. `blackout snapshot` makes the first version." : "No commits yet. `blackout snapshot -m \"…\"` commits .blackout/ as the first version.");
      for (const v of h.versions) out(`${v.sha}  ${v.date.slice(0, 16).replace("T", " ")}  ${v.message}\n         ${summarize(v.changes) || "no map changes"}`);
      if (h.uncommitted) out("\n.blackout/ has changes not yet committed.");
      return;
    }
    case "receipt": {
      let city = null;
      try {
        city = loadCity(p, { write: false });
      } catch {}
      const l = readLedger(p.ledger);
      if (opt.json) return out({ provenance: provenance(l).rules, conflicts: conflicts(l, { city }) });
      return outTo(opt.out, receipt(l, { city }));
    }
    case "conflicts": {
      let city = null;
      try {
        city = loadCity(p, { write: false });
      } catch {}
      const c = conflicts(readLedger(p.ledger), { city });
      return out(opt.json ? c : formatConflicts(c));
    }
    case "provenance": {
      const want = new Set(pos.map((x) => `R${String(x).replace(/\D/g, "")}`));
      const list = provenance(readLedger(p.ledger)).rules.filter((r) => !want.size || want.has(r.id));
      if (opt.json) return out(list);
      return out(list.map((r) => `${r.id.padEnd(4)} ${r.folder}  (${r.by})\n     ${provenanceLine(r)}`).join("\n") || "No rules in the ledger.");
    }
    case "writeup": {
      // the ledger's numbers only when a ledger file exists (--ledger web/public/data/ledger.json for the demo's)
      const ledger = existsSync(p.ledger) ? readLedger(p.ledger) : null;
      const md = writeup(p.repo, { ledger, ledgerPath: ledger ? relative(p.repo, p.ledger).replaceAll("\\", "/") : null, power: typeof opt.power === "string" ? opt.power : undefined });
      return outTo(opt.out, md);
    }
    case "city":
      out(loadCity(p));
      return;
    case "hook": {
      // never fail the agent: errors go to stderr, exit 0
      try {
        // a runner that leaves stdin open must not hang the hook (and the agent with it)
        const raw = await readStdin({ idleMs: 400 });
        // Kiro sends the session's cwd in the event JSON: it is the repo unless told otherwise
        let cwd;
        try {
          cwd = JSON.parse(raw)?.cwd;
        } catch {}
        const hp = paths({ repo: opt.repo ?? process.env.BLACKOUT_REPO ?? cwd, ledger: here(opt.ledger), city: here(opt.city), notes: here(opt.notes) });
        const text = await handleHook(hp, pos[0], raw);
        if (text) out(text);
      } catch (e) {
        process.stderr.write(`blackout hook: ${e.message}\n`);
      }
      // a stdin left open would keep the process alive: let go of it
      try { process.stdin.destroy(); } catch {}
      return;
    }
    case "version":
    case "--version":
    case "-v":
      out(JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version);
      return;
    case "mcp":
      if (opt.repo) process.env.BLACKOUT_REPO = resolve(opt.repo);
      if (opt.ledger) process.env.BLACKOUT_LEDGER = resolve(opt.ledger);
      if (opt.city) process.env.BLACKOUT_CITY = resolve(opt.city);
      if (opt.notes) process.env.BLACKOUT_NOTES = resolve(opt.notes);
      await import("../mcp/server.mjs");
      return;
    case undefined:
    case "help":
    case "--help":
    case "-h":
      out(HELP);
      return;
    default:
      process.stderr.write(`unknown command "${cmd}"\n\n${HELP}`);
      process.exitCode = 2;
  }
}

main().catch((e) => {
  process.stderr.write(`blackout: ${e.message}\n`);
  process.exitCode = 1;
});
