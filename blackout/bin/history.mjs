#!/usr/bin/env node
// Map history in git: a separate entry point until `history` and `snapshot` join bin/blackout.mjs.
//   node blackout/bin/history.mjs history  [--repo dir] [--out web/public/data/history.json] [--limit n] [--json]
//   node blackout/bin/history.mjs snapshot [--repo dir] [-m "message"] [--date 2026-12-04T10:12:00Z]
import { exportHistory, readHistory, snapshot, summarize } from "../src/history.mjs";

const HELP = `Map history in git: <repo>/.blackout/ (city.json, notes.json, ledger.json) is versioned with the repo.

Usage
  history  [--repo dir] [--out history.json] [--limit n] [--json]
           Read every commit that changed .blackout/. With --out, write history.json and
           versions/<sha>/*.json next to it for the viewer (web/public/data/history.json).
  snapshot [--repo dir] [-m "message"] [--date ISO]
           Stage .blackout/ and commit it, nothing else. The default message says what changed.

--repo defaults to $BLACKOUT_REPO or the current folder. Only commit hashes, dates and subjects are
read from git: no author names or emails.
`;

function parseArgs(argv) {
  const pos = [];
  const opt = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const take = () => (i + 1 < argv.length ? argv[++i] : true);
    if (a === "-m") opt.message = take();
    else if (a.startsWith("--")) {
      const [k, v] = a.slice(2).split(/=(.*)/s);
      opt[k] = v !== undefined ? v : i + 1 < argv.length && !argv[i + 1].startsWith("-") ? argv[++i] : true;
    } else pos.push(a);
  }
  return { pos, opt };
}

const str = (v) => (typeof v === "string" ? v : undefined);
const out = (s) => process.stdout.write(s.endsWith("\n") ? s : s + "\n");

function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const { opt } = parseArgs(rest);
  const repo = str(opt.repo);
  switch (cmd) {
    case "history": {
      const limit = opt.limit ? +opt.limit : undefined;
      if (str(opt.out)) {
        const r = exportHistory({ repo, out: opt.out, limit });
        if (opt.json) return out(JSON.stringify(r.history, null, 2));
        return out(`wrote ${r.file}: ${r.versions} version${r.versions === 1 ? "" : "s"}, ${r.files} snapshot file${r.files === 1 ? "" : "s"}${r.uncommitted ? "\n.blackout/ has changes not yet committed: blackout snapshot -m \"…\"" : ""}`);
      }
      const h = readHistory({ repo, limit });
      if (opt.json) {
        const versions = h.versions.map(({ sha, date, message, changes }) => ({ sha, date, message, changes }));
        return out(JSON.stringify({ versions, uncommitted: h.uncommitted }, null, 2));
      }
      if (!h.commits) return out("No commits yet. `blackout snapshot -m \"…\"` commits .blackout/ as the first version.");
      if (!h.versions.length) return out("No commit has touched .blackout/ yet. `blackout snapshot` makes the first version.");
      for (const v of h.versions) out(`${v.sha}  ${v.date.slice(0, 16).replace("T", " ")}  ${v.message}\n         ${summarize(v.changes) || "no map changes"}`);
      if (h.uncommitted) out("\n.blackout/ has changes not yet committed.");
      return;
    }
    case "snapshot": {
      const r = snapshot({ repo, message: str(opt.message) ?? str(opt.m), date: str(opt.date) });
      if (opt.json) return out(JSON.stringify(r, null, 2));
      return out(r.committed ? `committed ${r.sha}: ${r.message}` : r.reason);
    }
    case undefined:
    case "help":
    case "--help":
    case "-h":
      return out(HELP);
    default:
      process.stderr.write(`unknown command "${cmd}"\n\n${HELP}`);
      process.exitCode = 2;
  }
}

try {
  main();
} catch (e) {
  process.stderr.write(`blackout: ${e.message}\n`);
  process.exitCode = 1;
}
