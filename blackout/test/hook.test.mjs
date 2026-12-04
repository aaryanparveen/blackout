import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { readLedger } from "../src/ledger.mjs";
import { CITY, tmp } from "./helpers.mjs";

const BIN = fileURLToPath(new URL("../bin/blackout.mjs", import.meta.url));

function setup() {
  const repo = tmp();
  writeFileSync(join(repo, "city.json"), JSON.stringify(CITY));
  mkdirSync(join(repo, "lib", "core"), { recursive: true });
  writeFileSync(join(repo, "lib", "core", "Axios.js"), "export default 1;\n");
  const env = { ...process.env, BLACKOUT_REPO: repo, BLACKOUT_CITY: join(repo, "city.json"), BLACKOUT_LEDGER: join(repo, "ledger.json") };
  delete env.USER_PROMPT;
  const hook = (event, payload, extra = {}) => {
    const r = spawnSync(process.execPath, [BIN, "hook", event], { env: { ...env, ...extra }, input: typeof payload === "string" ? payload : JSON.stringify(payload), encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  const cli = (...args) => spawnSync(process.execPath, [BIN, ...args], { env, encoding: "utf8" });
  return { repo, env, hook, cli, ledger: () => readLedger(env.BLACKOUT_LEDGER) };
}

test("Prompt Submit files the rule-like sentences (prompt from USER_PROMPT or JSON)", () => {
  const s = setup();
  const out = s.hook("prompt-submit", "", { USER_PROMPT: "Add retries to axios. No new runtime dependencies. http, xhr and fetch must retry the same way." });
  assert.match(out, /Blackout filed these rules/);
  assert.deepEqual(s.ledger().rules.map((r) => [r.id, r.folder]), [["R1", "lib"], ["R2", "lib/adapters"]]);
  // the same rule again (CLI V3 JSON payload) is not filed twice
  // saying it again is a restatement (restate.mjs): recorded and handed back word for word, not filed twice
  const again = s.hook("UserPromptSubmit", { hook_event_name: "UserPromptSubmit", prompt: "No new runtime dependencies." });
  assert.match(again, /^Blackout: the user just repeated a rule from earlier in this session[\s\S]*\n- R1 \(lib\): No new runtime dependencies\.$/);
  assert.deepEqual(s.ledger().restatements.map((x) => x.rule), ["R1"]);
  assert.equal(s.hook("UserPromptSubmit", { prompt: "No new runtime dependencies." }, { BLACKOUT_RESTATE: "0" }), "");
  assert.equal(s.ledger().rules.length, 2);
});

test("Post Tool Use marks the files the tool touched", () => {
  const s = setup();
  s.hook("PostToolUse", { hook_event_name: "PostToolUse", tool_name: "fs_read", tool_input: { path: join(s.repo, "lib", "core", "Axios.js") } });
  s.hook("post-tool-use", { tool_name: "fs_write", tool_input: { file_path: "lib/adapters/http.js", content: "x" } });
  assert.deepEqual(s.ledger().context, ["lib/adapters/http.js", "lib/core/Axios.js"]);
});

test("Pre Compaction prints the rules; Post Compaction checks the summary and restores", () => {
  const s = setup();
  s.cli("remember", "No new runtime dependencies.");
  s.cli("remember", "Only retry idempotent methods: GET, HEAD, OPTIONS, PUT, DELETE.", "--folder", "lib/core");
  assert.match(s.hook("PreCompact", { hook_event_name: "PreCompact" }), /Keep these rules word for word[\s\S]*R2 \(lib\/core\)/);
  const summaryPath = join(s.repo, "summary.md");
  writeFileSync(summaryPath, "We are adding retries. Keep dependencies minimal.");
  const out = s.hook("PostCompact", { hook_event_name: "PostCompact", summary: "(truncated)", summary_path: summaryPath });
  assert.match(out, /compaction dropped or blurred these instructions/);
  assert.match(out, /- R2 \(lib\/core\): Only retry idempotent methods: GET, HEAD, OPTIONS, PUT, DELETE\./);
  const l = s.ledger();
  assert.deepEqual(l.compactions[0].lost, ["R2"]);
  assert.deepEqual(l.compactions[0].weak, ["R1"]);
  assert.deepEqual(l.rules.map((r) => r.state), ["restored", "restored"]);
  // a summary that keeps everything
  assert.match(s.hook("post-compaction", { summary: "No new runtime dependencies. Only retry idempotent methods: GET, HEAD, OPTIONS, PUT, DELETE." }), /kept all 2 rules/);
});

test("Agent Stop lists the rules to check; unknown events and bad input never fail the agent", () => {
  const s = setup();
  assert.equal(s.hook("Stop", {}), "", "no rules yet: silent");
  s.cli("remember", "Every failure is an AxiosError with a code.");
  assert.match(s.hook("agent-stop", { hook_event_name: "Stop" }), /before you finish[\s\S]*R1 \(lib\/core\)/);
  const r = spawnSync(process.execPath, [BIN, "hook", "nonsense"], { env: s.env, input: "{not json", encoding: "utf8" });
  assert.equal(r.status, 0);
  assert.match(r.stderr, /unknown hook event/);
});
