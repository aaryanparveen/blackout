// The hook with agent hook payloads that name their event and carry a transcript path (hook_event_name in the
// JSON, the compaction summary in the transcript),
// and the hook command's promise never to block the agent: exit 0, and no waiting on a stdin left open.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { compactSummaryFrom, handleHook } from "../src/hook.mjs";
import { paths, readLedger, remember } from "../src/ledger.mjs";
import { CITY, tmp } from "./helpers.mjs";

const BIN = fileURLToPath(new URL("../bin/blackout.mjs", import.meta.url));

function repo() {
  const root = tmp("blackout cc ");
  writeFileSync(join(root, "city.json"), JSON.stringify(CITY));
  return { root, p: paths({ repo: root, city: join(root, "city.json"), ledger: join(root, ".blackout", "ledger.json"), env: {} }) };
}

test("hook: the event comes from the payload's hook_event_name when the command names none", async () => {
  const { root, p } = repo();
  const out = await handleHook(p, undefined, JSON.stringify({ hook_event_name: "UserPromptSubmit", cwd: root, prompt: "Never commit secrets to the repo." }), {});
  assert.match(out, /Blackout filed this rule/);
  assert.equal(readLedger(p.ledger).rules[0].text, "Never commit secrets to the repo.");
});

test("hook: a payload's PostToolUse event lights the file it edited", async () => {
  const { root, p } = repo();
  await handleHook(p, undefined, JSON.stringify({ hook_event_name: "PostToolUse", tool_name: "Edit", tool_input: { file_path: join(root, "lib", "core", "Axios.js") } }), {});
  assert.deepEqual(readLedger(p.ledger).context, ["lib/core/Axios.js"]);
});

test("hook: after a compaction, the new session's start checks the summary in the transcript", async () => {
  const { root, p } = repo();
  remember(p, { text: "Only retry idempotent methods: GET, HEAD, OPTIONS, PUT, DELETE.", folder: "lib/core", source: "cli" });
  remember(p, { text: "Retries are off by default: retry: 0.", folder: "lib/defaults", source: "cli" });
  const transcript = join(root, "session.jsonl");
  writeFileSync(transcript, [
    JSON.stringify({ type: "user", message: { role: "user", content: "add retries" } }),
    JSON.stringify({ type: "user", isCompactSummary: true, message: { role: "user", content: [{ type: "text", text: "Summary: adding retries with backoff. Retries default to 0 (retry: 0)." }] } }),
    "",
  ].join("\n"));
  assert.match(compactSummaryFrom(transcript), /retry: 0/);
  const out = await handleHook(p, "SessionStart", JSON.stringify({ hook_event_name: "SessionStart", source: "compact", transcript_path: transcript }), {});
  assert.match(out, /GET, HEAD, OPTIONS, PUT, DELETE/, "the rule the summary dropped is handed back word for word");
  assert.equal(readLedger(p.ledger).compactions.length, 1);
  // a plain session start (no compaction) only lists the rules in force
  const plain = await handleHook(p, "SessionStart", JSON.stringify({ source: "startup" }), {});
  assert.match(plain, /rules in force/);
  assert.equal(compactSummaryFrom(join(root, "missing.jsonl")), "");
});

/** Run the hook command; resolves { code, stdout, stderr, ms }. `close: false` leaves stdin open. */
function runHook(args, input, { close = true } = {}) {
  return new Promise((done) => {
    const t0 = Date.now();
    const c = spawn(process.execPath, [BIN, "hook", ...args], { stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "", stderr = "";
    c.stdout.on("data", (d) => (stdout += d));
    c.stderr.on("data", (d) => (stderr += d));
    c.on("exit", (code) => done({ code, stdout, stderr, ms: Date.now() - t0 }));
    c.stdin.write(input);
    if (close) c.stdin.end();
  });
}

test("hook command: an unknown event, or none at all, still exits 0", { timeout: 20_000 }, async () => {
  const { root } = repo();
  const a = await runHook(["--repo", root], JSON.stringify({ hook_event_name: "Notification", message: "hi" }));
  assert.equal(a.code, 0);
  assert.match(a.stderr, /unknown hook event "Notification"/);
  const b = await runHook(["no-such-event", "--repo", root], "not json at all");
  assert.equal(b.code, 0);
});

test("hook command: a runner that leaves stdin open does not hang it", { timeout: 20_000 }, async () => {
  const { root } = repo();
  const r = await runHook(["prompt-submit", "--repo", root, "--city", join(root, "city.json")], JSON.stringify({ prompt: "Never use eval in lib." }), { close: false });
  assert.equal(r.code, 0);
  assert.ok(r.ms < 5000, `took ${r.ms} ms`);
  assert.match(r.stdout, /Never use eval in lib\./);
  assert.ok(JSON.parse(readFileSync(join(root, ".blackout", "ledger.json"), "utf8")).rules.length === 1);
});
